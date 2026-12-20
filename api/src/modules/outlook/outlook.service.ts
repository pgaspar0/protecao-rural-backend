import { ForbiddenException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { CampaignMode, PolicyStatus } from '@prisma/client';
import {
  assertPlainLanguage,
  ProductSchemaConfig,
  ProductWindowConfig,
  projectRainOutlook,
  RainOutlookResult,
} from '@shared/engine';
import { createHash } from 'crypto';
import Decimal from 'decimal.js';
import * as fs from 'fs';
import * as path from 'path';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { ClockService } from '../../common/clock/clock.service';
import { RuleException } from '../../common/filters/rule-exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { resolveWindowDateRange } from '../evaluation/evaluation.service';
import { AngolaClimateDataService } from '../farms/angola-climate-data.service';
import { GenericCacheAdapter } from '../sources/generic-cache.adapter';

export const RAIN_OUTLOOK_FILE = 'rain_outlook_cuanza_sul.json';
const RULE = 'RN-85';
const PREVISAO_LABEL = 'PREVISAO';
const DISCLAIMER =
  'Previsão informativa. O pagamento é sempre calculado com a chuva medida no fim da época, pelas regras do contrato.';

export interface RainOutlookSnapshot {
  schemaVersion: string;
  generatedAtUtc: string;
  decidesPayment: boolean;
  source: {
    name: string;
    author: string;
    model: string | null;
    trainingPeriod: string | null;
    limitation: string;
  };
  comparedWith: { file: string; sha256: string };
  stations: Record<
    string,
    {
      apiStation: string;
      monthlyExpectedMm: Record<string, string>;
      agreementWithInametNormal: Record<string, { productCode: string; modelPctOfNormal: string }>;
    }
  >;
  excludedStations: Record<string, { apiStation: string; peakMonth: number; reason: string }>;
}

export interface WindowOutlook extends RainOutlookResult {
  windowId: string;
  label: string;
  windowFromDate: string;
  windowToDate: string;
  observedThroughDate: string | null;
  triggerMm: string;
  sourceCode: string | null;
}

/**
 * Chuva esperada até ao fim da época (RN-85): chuva medida + chuva esperada pelo modelo da equipa
 * (retrato versionado em data/ml/). É só um aviso antecipado: nunca cria, altera ou adianta pagamentos.
 */
@Injectable()
export class OutlookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clockService: ClockService,
    private readonly climateData: AngolaClimateDataService,
    private readonly cacheAdapter: GenericCacheAdapter,
  ) {}

  /** Lê o retrato e devolve-o com o SHA-256 dos bytes lidos (evidência no detalhe técnico). */
  readSnapshot(): { snapshot: RainOutlookSnapshot; sha256: string } {
    const file = path.join(this.cacheAdapter.resolveDataDir(), 'ml', RAIN_OUTLOOK_FILE);
    if (!fs.existsSync(file)) {
      throw new RuleException(
        'RAIN_OUTLOOK_NOT_FOUND',
        `Retrato da chuva esperada (data/ml/${RAIN_OUTLOOK_FILE}) não encontrado.`,
        RULE,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    const raw = fs.readFileSync(file);
    const snapshot = JSON.parse(raw.toString('utf8')) as RainOutlookSnapshot;
    if (snapshot.decidesPayment !== false) {
      throw new RuleException(
        'RAIN_OUTLOOK_INVALID',
        'O retrato da chuva esperada tem de declarar decidesPayment = false.',
        RULE,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return { snapshot, sha256: createHash('sha256').update(raw).digest('hex') };
  }

  /** Fonte, estações cobertas, concordância com as normais INAMET e estações excluídas. */
  getSourceInfo() {
    const { snapshot, sha256 } = this.readSnapshot();
    return {
      label: PREVISAO_LABEL,
      decidesPayment: false,
      rule: RULE,
      file: `data/ml/${RAIN_OUTLOOK_FILE}`,
      sha256,
      generatedAtUtc: snapshot.generatedAtUtc,
      source: snapshot.source,
      comparedWith: snapshot.comparedWith,
      stations: Object.entries(snapshot.stations).map(([pixelId, s]) => ({
        pixelId,
        apiStation: s.apiStation,
        monthlyExpectedMm: s.monthlyExpectedMm,
        agreementWithInametNormal: s.agreementWithInametNormal,
      })),
      excludedStations: Object.entries(snapshot.excludedStations).map(([name, s]) => ({
        apiStation: name,
        peakMonth: s.peakMonth,
        reason: s.reason,
      })),
    };
  }

  async getPolicyOutlook(policyId: string, currentUser: AuthenticatedUser) {
    const policy = await this.prisma.policy.findUnique({
      where: { id: policyId },
      include: {
        farm: true,
        quote: true,
        productVersion: { include: { product: true } },
        indexReadings: { orderBy: [{ asOfDate: 'asc' }, { createdAt: 'asc' }] },
      },
    });
    if (!policy) {
      throw new NotFoundException({ code: 'POLICY_NOT_FOUND', message: 'Apólice não encontrada.', rule: 'RN-23' });
    }
    if (currentUser.role === 'CLIENT' && policy.userId !== currentUser.id) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_POLICY_ACCESS',
        message: 'Sem permissão para aceder aos dados desta apólice.',
        rule: 'RN-AUTH',
      });
    }

    const { snapshot, sha256 } = this.readSnapshot();
    const station = Object.prototype.hasOwnProperty.call(snapshot.stations, policy.farm.pixelId)
      ? snapshot.stations[policy.farm.pixelId]
      : undefined;
    if (!station) {
      throw new RuleException(
        'RAIN_OUTLOOK_NOT_AVAILABLE',
        'Ainda não há chuva esperada para a estação desta lavra.',
        RULE,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const clock = await this.clockService.getClockMetadata();
    const asOfDate = clock.now.slice(0, 10);
    const config = this.climateData.resolveForContract(
      policy.productVersion.configJson as unknown as ProductSchemaConfig,
      policy,
    );
    const windows = this.projectWindows(config, policy, station.monthlyExpectedMm, asOfDate);
    const totalKz = windows.reduce((acc, w) => acc.add(w.projectedKz), new Decimal(0)).toFixed(0);
    const main = windows[0];

    const summary = this.buildSummary(main, totalKz, config.inametParams?.crop ?? policy.productVersion.product.name);
    assertPlainLanguage(summary);

    return {
      label: PREVISAO_LABEL,
      clockLabel: clock.label,
      decidesPayment: false,
      disclaimer: DISCLAIMER,
      policyId: policy.id,
      policyNumber: policy.policyNumber,
      campaignMode: policy.campaignMode,
      season: policy.season,
      asOfDate,
      summary,
      calculation: {
        mode: 'RAIN_OUTLOOK',
        rules: [RULE, 'RN-57', 'RN-23', 'RN-89'],
        formula:
          'projecção = chuva medida + Σ (chuva esperada do mês × dias que faltam ÷ dias do mês × normal ÷ soma do modelo na janela); escalão pela curva do contrato',
        projectedTotalKz: totalKz,
        windows,
        source: {
          name: snapshot.source.name,
          author: snapshot.source.author,
          model: snapshot.source.model,
          trainingPeriod: snapshot.source.trainingPeriod,
          apiStation: station.apiStation,
          limitation: snapshot.source.limitation,
          file: `data/ml/${RAIN_OUTLOOK_FILE}`,
          fileSha256: sha256,
          generatedAtUtc: snapshot.generatedAtUtc,
        },
      },
    };
  }

  /** Visão da carteira: quantas apólices activas devem cair em cada escalão e a reserva estimada. */
  async getPortfolioOutlook(campaignMode: CampaignMode = CampaignMode.PRODUCTION) {
    const { snapshot, sha256 } = this.readSnapshot();
    const clock = await this.clockService.getClockMetadata();
    const asOfDate = clock.now.slice(0, 10);

    // RN-92: nunca misturar REPLAY com PRODUCTION.
    const policies = await this.prisma.policy.findMany({
      where: { status: PolicyStatus.ACTIVA, campaignMode },
      include: {
        farm: true,
        quote: true,
        productVersion: { include: { product: true } },
        indexReadings: { orderBy: [{ asOfDate: 'asc' }, { createdAt: 'asc' }] },
      },
    });

    const byTier: Record<string, { policies: number; projectedKz: Decimal }> = {};
    const byStation: Record<string, { policies: number; capitalKz: Decimal; projectedKz: Decimal }> = {};
    const atRisk: Array<Record<string, unknown>> = [];
    const skipped: Array<{ policyNumber: string; pixelId: string; reason: string }> = [];
    let capitalTotal = new Decimal(0);
    let reserveTotal = new Decimal(0);

    for (const policy of policies) {
      const station = Object.prototype.hasOwnProperty.call(snapshot.stations, policy.farm.pixelId)
        ? snapshot.stations[policy.farm.pixelId]
        : undefined;
      if (!station) {
        skipped.push({ policyNumber: policy.policyNumber, pixelId: policy.farm.pixelId, reason: 'SEM_CHUVA_ESPERADA' });
        continue;
      }
      let windows: WindowOutlook[];
      try {
        const config = this.climateData.resolveForContract(
          policy.productVersion.configJson as unknown as ProductSchemaConfig,
          policy,
        );
        windows = this.projectWindows(config, policy, station.monthlyExpectedMm, asOfDate);
      } catch (err) {
        skipped.push({
          policyNumber: policy.policyNumber,
          pixelId: policy.farm.pixelId,
          reason: err instanceof Error ? err.message : 'ERRO',
        });
        continue;
      }
      const policyKz = windows.reduce((acc, w) => acc.add(w.projectedKz), new Decimal(0));
      const worst = windows.reduce((a, b) => (new Decimal(b.projectedPayoutPct).gt(a.projectedPayoutPct) ? b : a));
      const tier = `${worst.projectedPayoutPct}%`;

      byTier[tier] ??= { policies: 0, projectedKz: new Decimal(0) };
      byTier[tier].policies += 1;
      byTier[tier].projectedKz = byTier[tier].projectedKz.add(policyKz);

      byStation[station.apiStation] ??= { policies: 0, capitalKz: new Decimal(0), projectedKz: new Decimal(0) };
      byStation[station.apiStation].policies += 1;
      byStation[station.apiStation].capitalKz = byStation[station.apiStation].capitalKz.add(policy.capitalKz);
      byStation[station.apiStation].projectedKz = byStation[station.apiStation].projectedKz.add(policyKz);

      capitalTotal = capitalTotal.add(policy.capitalKz);
      reserveTotal = reserveTotal.add(policyKz);

      if (policyKz.gt(0)) {
        atRisk.push({
          policyId: policy.id,
          policyNumber: policy.policyNumber,
          productCode: policy.productVersion.product.code,
          pixelId: policy.farm.pixelId,
          capitalKz: String(policy.capitalKz),
          projectedIndexPct: worst.projectedIndexPct,
          projectedPayoutPct: worst.projectedPayoutPct,
          projectedKz: policyKz.toFixed(0),
          status: worst.status,
        });
      }
    }

    const alertCount = atRisk.length;
    return {
      label: PREVISAO_LABEL,
      clockLabel: clock.label,
      decidesPayment: false,
      disclaimer: DISCLAIMER,
      campaignMode,
      asOfDate,
      summary: this.buildPortfolioSummary(alertCount, policies.length - skipped.length, reserveTotal.toFixed(0)),
      totals: {
        activePolicies: policies.length,
        projectedPolicies: policies.length - skipped.length,
        capitalKz: capitalTotal.toFixed(0),
        estimatedReserveKz: reserveTotal.toFixed(0),
        estimatedReservePctOfCapital: capitalTotal.gt(0)
          ? reserveTotal.div(capitalTotal).mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN).toFixed(2)
          : '0.00',
      },
      byTier: Object.entries(byTier).map(([payoutPct, v]) => ({
        payoutPct,
        policies: v.policies,
        projectedKz: v.projectedKz.toFixed(0),
      })),
      byStation: Object.entries(byStation).map(([apiStation, v]) => ({
        apiStation,
        policies: v.policies,
        capitalKz: v.capitalKz.toFixed(0),
        projectedKz: v.projectedKz.toFixed(0),
      })),
      alerts: atRisk,
      skipped,
      calculation: {
        rules: [RULE, 'RN-57', 'RN-92'],
        file: `data/ml/${RAIN_OUTLOOK_FILE}`,
        fileSha256: sha256,
        generatedAtUtc: snapshot.generatedAtUtc,
        model: snapshot.source.model,
        limitation: snapshot.source.limitation,
      },
    };
  }

  private projectWindows(
    config: ProductSchemaConfig,
    policy: {
      season: string;
      capitalKz: number;
      indexReadings: Array<{ windowId: string; asOfDate: Date; accumulatedMm: Decimal | { toString(): string }; sourceCode: string }>;
    },
    monthlyExpectedMm: Record<string, string>,
    asOfDate: string,
  ): WindowOutlook[] {
    return (config.windows ?? []).map((win: ProductWindowConfig) => {
      const { fromDate, toDate } = resolveWindowDateRange(policy.season, win);
      const readings = policy.indexReadings.filter((r) => r.windowId === win.windowId);
      const latest = readings.length > 0 ? readings[readings.length - 1] : null;
      const observedThroughDate = latest ? latest.asOfDate.toISOString().slice(0, 10) : null;
      const weightedCapital = new Decimal(policy.capitalKz)
        .mul(win.weightPct ?? '100')
        .div(100)
        .toDecimalPlaces(0, Decimal.ROUND_DOWN)
        .toFixed(0);

      const result = projectRainOutlook({
        windowCfg: win,
        windowFromDate: fromDate,
        windowToDate: toDate,
        asOfDate,
        observedThroughDate,
        accumulatedMm: latest ? latest.accumulatedMm.toString() : '0',
        monthlyExpectedMm,
        capitalKz: weightedCapital,
      });
      return {
        windowId: win.windowId,
        label: win.label,
        windowFromDate: fromDate,
        windowToDate: toDate,
        observedThroughDate,
        triggerMm: win.triggerT,
        sourceCode: latest ? latest.sourceCode : null,
        ...result,
      };
    });
  }

  private buildPortfolioSummary(alerts: number, projected: number, reserveKz: string): string {
    const apolices = (n: number) => (n === 1 ? '1 apólice activa' : `${n} apólices activas`);
    if (projected === 0) {
      return 'Não há apólices activas com chuva esperada para projectar.';
    }
    if (alerts === 0) {
      return projected === 1
        ? 'Se o resto da época for normal, a apólice activa não deve receber pagamento.'
        : `Se o resto da época for normal, nenhuma das ${apolices(projected)} deve receber pagamento.`;
    }
    return `Se o resto da época for normal, ${alerts} de ${apolices(projected)} ${alerts === 1 ? 'deve' : 'devem'} receber pagamento, num total estimado de ${reserveKz} Kz.`;
  }

  /** Camada simples (RN-89): sem as palavras proibidas no ecrã do cliente. */
  private buildSummary(w: WindowOutlook, totalKz: string, crop: string): string {
    const pct = new Decimal(w.projectedIndexPct).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0);
    if (w.status === 'ANTES_DA_JANELA') {
      return `A protecção do seu ${crop.toLowerCase()} começa a ${w.windowFromDate}. Num ano normal esperamos ${w.projectedMm} mm de chuva na época.`;
    }
    if (w.status === 'JANELA_TERMINADA') {
      return `A época terminou com ${w.observedMm} mm de chuva medida. O valor final é calculado com a chuva medida, pelas regras do contrato.`;
    }
    if (new Decimal(totalKz).gt(0)) {
      return `Até agora caíram ${w.observedMm} mm. Mesmo que o resto da época seja normal, a sua lavra deve ficar com ${pct}% da chuva habitual. Se assim for, deve receber cerca de ${totalKz} Kz no fim da época.`;
    }
    return `Até agora caíram ${w.observedMm} mm. Se o resto da época for normal, a sua lavra deve chegar a ${pct}% da chuva habitual e não haverá pagamento.`;
  }
}
