import { historicalPayoutPcts, seriesFilledBySatellite } from '../farms/historical-payouts';
import {
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CampaignMode,
  Prisma,
  ProductVersionStatus,
  Quote,
} from '@prisma/client';
import {
  buildExplanation,
  calculatePremium,
  evaluateWindow,
  isSatelliteSeries,
  PremiumBreakdown,
  ProductSchemaConfig,
  TwoLayerExplanation,
} from '@shared/engine';
import Decimal from 'decimal.js';
import { AuditService } from '../../common/audit/audit.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { ClockService } from '../../common/clock/clock.service';
import { RuleException } from '../../common/filters/rule-exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  AngolaClimateDataService,
  normalsOfResolvedConfig,
} from '../farms/angola-climate-data.service';
import { CreateQuoteDto } from './dto/create-quote.dto';

const MS_PER_DAY = 86_400_000;

export function parseMonthDay(monthDay: string): { month: number; day: number } {
  const parts = monthDay.split('-');
  const month = Number(parts[0]);
  const day = Number(parts[1]);
  if (!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) {
    throw new RuleException(
      'INVALID_SUBSCRIPTION_WINDOW',
      `Formato de janela de subscrição inválido: ${monthDay}`,
      'RN-04',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  return { month, day };
}

export function computeSubscriptionWindowTimestamps(
  referenceNow: Date,
  startMonthDay: string,
  endMonthDay: string,
): { startMs: number; endMs: number } {
  const startMd = parseMonthDay(startMonthDay);
  const endMd = parseMonthDay(endMonthDay);
  const year = referenceNow.getUTCFullYear();
  const nowMonth = referenceNow.getUTCMonth() + 1;
  const nowDay = referenceNow.getUTCDate();

  const wrapsYear =
    endMd.month < startMd.month ||
    (endMd.month === startMd.month && endMd.day < startMd.day);

  let startYear = year;
  let endYear = year;

  if (wrapsYear) {
    const beforeOrOnEnd =
      nowMonth < endMd.month || (nowMonth === endMd.month && nowDay <= endMd.day);
    if (beforeOrOnEnd) {
      startYear = year - 1;
      endYear = year;
    } else {
      startYear = year;
      endYear = year + 1;
    }
  }

  return {
    startMs: Date.UTC(startYear, startMd.month - 1, startMd.day, 0, 0, 0, 0),
    endMs: Date.UTC(endYear, endMd.month - 1, endMd.day, 23, 59, 59, 999),
  };
}

const MONTHS_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];
const dayMonthPt = (ms: number) => {
  const d = new Date(ms);
  return `${d.getUTCDate()} de ${MONTHS_PT[d.getUTCMonth()]}`;
};
const dayMonthYearPt = (ms: number) => `${dayMonthPt(ms)} de ${new Date(ms).getUTCFullYear()}`;

export interface SubscriptionStatus {
  open: boolean;
  /** Início e fim do período de adesão em curso, ou do próximo quando está fechado (ISO, UTC). */
  opensAt: string;
  closesAt: string;
  /** Frase simples para o agricultor (RN-89). */
  message: string;
  rule: 'RN-04';
}

/**
 * RN-04 dito em linguagem simples: se a adesão está aberta agora e, se não, quando abre. Usa o mesmo cálculo
 * que recusa a adesão, para a app não deixar o agricultor chegar ao fim para só aí saber que está fechada.
 */
export function subscriptionStatus(
  now: Date,
  startMonthDay: string,
  endMonthDay: string,
  cropLabel: string,
): SubscriptionStatus {
  let win = computeSubscriptionWindowTimestamps(now, startMonthDay, endMonthDay);
  const t = now.getTime();
  if (t > win.endMs) {
    // Já fechou este ano: o próximo período é o do ano seguinte.
    // (Só acontece em períodos dentro do mesmo ano; os que passam o ano novo nunca ficam para trás.)
    win = computeSubscriptionWindowTimestamps(new Date(Date.UTC(now.getUTCFullYear() + 1, 0, 1)), startMonthDay, endMonthDay);
  }
  const open = t >= win.startMs && t <= win.endMs;
  const crop = cropLabel.trim() || 'esta cultura';
  const message = open
    ? `Pode aderir ao seguro de ${crop} até ${dayMonthYearPt(win.endMs)}.`
    : `A adesão ao seguro de ${crop} está fechada. Abre a ${dayMonthYearPt(win.startMs)} e fecha a ${dayMonthYearPt(win.endMs)}.`;
  return {
    open,
    opensAt: new Date(win.startMs).toISOString(),
    closesAt: new Date(win.endMs).toISOString(),
    message,
    rule: 'RN-04',
  };
}

export function resolveCampaignSeason(
  now: Date,
  replayActive: boolean,
  replaySeason: string | null,
): string {
  if (replayActive && replaySeason && replaySeason.trim().length > 0) {
    return replaySeason.trim();
  }
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const startYear = month >= 8 ? year : year - 1;
  return `${startYear}/${String((startYear + 1) % 100).padStart(2, '0')}`;
}

@Injectable()
export class QuotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly clockService: ClockService,
    private readonly climateData: AngolaClimateDataService,
  ) { }

  private serializeQuote(quote: Quote, label: 'REAL' | 'SIMULADO' = 'REAL') {
    const explanation = quote.explanationJson as unknown as TwoLayerExplanation;
    const severityTable = quote.severityTableJson as unknown as Array<
      Record<string, unknown>
    >;

    return {
      id: quote.id,
      userId: quote.userId,
      farmId: quote.farmId,
      productVersionId: quote.productVersionId,
      campaignMode: quote.campaignMode,
      season: quote.season,
      simulationLabel: quote.campaignMode === CampaignMode.REPLAY ? 'SIMULADO' : label,
      capitalKz: quote.capitalKz,
      pureRatePct: quote.pureRatePct.toString(),
      commercialRatePct: quote.commercialRatePct.toString(),
      finalRatePct: quote.finalRatePct.toString(),
      totalPremiumKz: quote.totalPremiumKz,
      sponsorShareKz: quote.sponsorShareKz,
      farmerShareKz: quote.farmerShareKz,
      subsidyPct: quote.subsidyPct.toString(),
      triggerT: quote.triggerT.toString(),
      exitE: quote.exitE.toString(),
      historicalTriggerCount: quote.historicalTriggerCount,
      historicalTotalYears: quote.historicalTotalYears,
      severityTable,
      severityTableJson: severityTable,
      summary: explanation.summary,
      calculation: explanation.calculation,
      explanation,
      explanationJson: explanation,
      // Anexo A.3: PP, PR, PC, PT, σ, λ e versão dos parâmetros (null no modelo antigo).
      pricingModel: quote.pricingBreakdownJson
        ? 'ANEXO_A_4_CAMADAS'
        : 'CARREGAMENTO_SIMPLES',
      premiumBreakdown:
        (quote.pricingBreakdownJson as unknown as PremiumBreakdown | null) ?? null,
      expiresAt: quote.expiresAt.toISOString(),
      status: quote.status,
      createdAt: quote.createdAt.toISOString(),
    };
  }

  async create(currentUser: AuthenticatedUser, dto: CreateQuoteDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: currentUser.id },
      select: { id: true, isActive: true },
    });
    if (!user || !user.isActive) {
      throw new RuleException(
        'USER_INACTIVE',
        'Conta de cliente inactiva ou inexistente.',
        'RN-01',
        HttpStatus.FORBIDDEN,
      );
    }

    const farm = await this.prisma.farm.findUnique({
      where: { id: dto.farmId },
    });
    if (!farm) {
      throw new NotFoundException({
        code: 'FARM_NOT_FOUND',
        message: 'Lavra não encontrada.',
        rule: 'RN-02',
      });
    }
    if (farm.ownerId !== currentUser.id) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_FARM_ACCESS',
        message: 'Sem permissão para cotar esta lavra.',
        rule: 'RN-AUTH',
      });
    }

    let productVersion = null;
    if (dto.productVersionId) {
      productVersion = await this.prisma.productVersion.findUnique({
        where: { id: dto.productVersionId },
        include: { product: true },
      });
      if (!productVersion) {
        throw new NotFoundException({
          code: 'PRODUCT_VERSION_NOT_FOUND',
          message: 'Versão de produto não encontrada.',
          rule: 'RN-08',
        });
      }
      if (
        productVersion.status !== ProductVersionStatus.PUBLISHED ||
        !productVersion.product.active
      ) {
        throw new RuleException(
          'PRODUCT_NOT_PUBLISHED',
          'Apenas versões publicadas de produtos activos podem ser cotadas.',
          'RN-08',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
    } else if (dto.productId) {
      productVersion = await this.prisma.productVersion.findFirst({
        where: {
          productId: dto.productId,
          status: ProductVersionStatus.PUBLISHED,
          product: { active: true },
        },
        include: { product: true },
        orderBy: { version: 'desc' },
      });
      if (!productVersion) {
        throw new RuleException(
          'PRODUCT_NOT_PUBLISHED',
          'Produto sem versão publicada ou inactivo.',
          'RN-08',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
    } else {
      const candidates = await this.prisma.productVersion.findMany({
        where: {
          status: ProductVersionStatus.PUBLISHED,
          product: { active: true },
        },
        include: { product: true },
        orderBy: [{ product: { isPilot: 'desc' } }, { version: 'desc' }],
      });

      const regionMatches = candidates.filter((pv) =>
        this.climateData.doesProductCoverLocation(
          pv.configJson as unknown as ProductSchemaConfig,
          farm.province,
          farm.municipality,
          farm.climateZone,
          farm.pixelId,
        ),
      );
      if (regionMatches.length === 0) {
        throw new RuleException(
          'REGION_NOT_COVERED',
          'Região ainda não coberta por nenhum produto publicado.',
          'RN-02',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      productVersion =
        regionMatches.find((pv) =>
          this.climateData.doesCropMatch(
            farm.declaredCrop,
            (pv.configJson as unknown as ProductSchemaConfig).inametParams?.crop ?? '',
          ),
        ) ?? regionMatches[0];
    }

    const rawConfig = productVersion.configJson as unknown as ProductSchemaConfig;

    // RN-02: Region compatibility
    if (
      !this.climateData.doesProductCoverLocation(
        rawConfig,
        farm.province,
        farm.municipality,
        farm.climateZone,
        farm.pixelId,
      )
    ) {
      throw new RuleException(
        'REGION_NOT_COVERED',
        'A região da lavra não é coberta pelo produto seleccionado.',
        'RN-02',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    // Anexo A.5: limites em % da normal convertidos em mm da estação de referência da lavra.
    const config = this.climateData.resolveProductConfig(rawConfig, farm.pixelId);

    // RN-03: Crop compatibility
    if (!this.climateData.doesCropMatch(farm.declaredCrop, config.inametParams?.crop ?? '')) {
      throw new RuleException(
        'CROP_MISMATCH',
        `A cultura da lavra ("${farm.declaredCrop}") não corresponde à cultura coberta pelo produto ("${config.inametParams?.crop}").`,
        'RN-03',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const clockMeta = await this.clockService.getClockMetadata();
    const now = await this.clockService.now();
    const campaignMode = clockMeta.replayActive
      ? CampaignMode.REPLAY
      : CampaignMode.PRODUCTION;
    const season = resolveCampaignSeason(
      now,
      clockMeta.replayActive,
      clockMeta.replaySeason,
    );

    const series = this.climateData.getSeasonSeriesForQuote(
      farm.pixelId,
      farm.province,
      productVersion.product.code,
      config,
    );

    // Anexo A.2: r(ano) de cada época histórica, avaliado só pelo @shared/engine (Decimal)
    const historicalPayouts = historicalPayoutPcts(config, series);

    const effectiveConfig: ProductSchemaConfig =
      dto.ensoLoading && !config.ensoLoadingPct
        ? { ...config, ensoLoadingPct: '10' }
        : config;

    const capitalStr = new Decimal(String(dto.capitalKz)).toString();
    const subsidyStr =
      dto.subsidyPct !== undefined
        ? new Decimal(String(dto.subsidyPct)).toString()
        : undefined;

    // R15/R11: série que não vem de estação INAMET (ex.: CHIRPS) conta como preenchida por satélite → λ agravado.
    const pricing = calculatePremium(
      effectiveConfig,
      historicalPayouts,
      capitalStr,
      subsidyStr,
      { seriesFilledBySatellite: seriesFilledBySatellite(series) },
    );

    // R18: acima da taxa comercial máxima não há cotação; a taxa nunca é cortada.
    if (!pricing.sellable) {
      throw new RuleException(
        'TAXA_ACIMA_DO_MAXIMO',
        pricing.breakdown?.blockedReason ??
          'Taxa comercial acima do máximo permitido: o produto não se vende nestas condições.',
        'R18',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const primaryWin = config.windows[0];
    const explanation = buildExplanation({
      mode: 'QUOTE',
      crop: config.inametParams.crop,
      regionName: config.inametParams.regionName,
      direction: primaryWin.direction,
      triggerMm: primaryWin.triggerT,
      exitMm: primaryWin.exitE,
      excessTriggerMm: primaryWin.excessTriggerT,
      excessExitMm: primaryWin.excessExitE,
      indemnityKz: '0',
      capitalKz: pricing.capitalKz,
      historicalTriggerCount: pricing.historicalTriggerCount,
      historicalTotalYears: pricing.historicalTotalYears,
      totalPremiumKz: pricing.totalPremiumKz,
      farmerShareKz: pricing.farmerShareKz,
      sponsorShareKz: pricing.sponsorShareKz,
      ruleCodes: ['RN-10', 'RN-11', 'RN-12', 'RN-13', 'RN-14', 'RN-60', 'RN-62'],
      sourceCode: series.sourceCode,
      datasetHash: series.datasetHash,
    });

    const normalsByWindowId = normalsOfResolvedConfig(config);

    const severityTableWithPayout = pricing.severityTable.map((row) => ({
      ...row,
      payoutKz: row.indemnityKz,
    }));

    // RN-12: 7 days validity, never exceeding subscription window end if quoted inside window
    const sevenDaysLater = await this.clockService.nowPlusMs(7 * MS_PER_DAY);
    const subWindow = computeSubscriptionWindowTimestamps(
      now,
      config.subscriptionStartMonthDay,
      config.subscriptionEndMonthDay,
    );
    const expiresAt =
      now.getTime() <= subWindow.endMs &&
        sevenDaysLater.getTime() > subWindow.endMs
        ? await this.clockService.nowPlusMs(subWindow.endMs - now.getTime())
        : sevenDaysLater;

    const created = await this.prisma.$transaction(async (tx) => {
      const quote = await tx.quote.create({
        data: {
          userId: currentUser.id,
          farmId: farm.id,
          productVersionId: productVersion.id,
          campaignMode,
          season,
          capitalKz: Number(pricing.capitalKz),
          pureRatePct: pricing.pureRatePct,
          commercialRatePct: pricing.commercialRatePct,
          finalRatePct: pricing.finalRatePct,
          totalPremiumKz: Number(pricing.totalPremiumKz),
          sponsorShareKz: Number(pricing.sponsorShareKz),
          farmerShareKz: Number(pricing.farmerShareKz),
          subsidyPct: pricing.subsidyPct,
          triggerT: primaryWin.triggerT,
          exitE: primaryWin.exitE,
          historicalTriggerCount: pricing.historicalTriggerCount,
          historicalTotalYears: pricing.historicalTotalYears,
          severityTableJson: severityTableWithPayout as unknown as Prisma.InputJsonValue,
          explanationJson: explanation as unknown as Prisma.InputJsonValue,
          ...(pricing.breakdown || normalsByWindowId
            ? {
                // RN-23: as normais da estação ficam congeladas na cotação e na apólice.
                pricingBreakdownJson: {
                  ...(pricing.breakdown ?? {}),
                  ...(normalsByWindowId
                    ? { normalsByWindowId, referenceStation: series.referenceStation ?? null }
                    : {}),
                } as unknown as Prisma.InputJsonValue,
              }
            : {}),
          expiresAt,
        },
      });

      await this.auditService.record(tx, {
        actorId: currentUser.id,
        actorRole: currentUser.role,
        action: 'QUOTE_CREATED',
        entityType: 'Quote',
        entityId: quote.id,
        ruleCode: 'RN-13',
        payloadJson: {
          farmId: farm.id,
          productVersionId: productVersion.id,
          campaignMode,
          season,
          capitalKz: quote.capitalKz,
          totalPremiumKz: quote.totalPremiumKz,
          farmerShareKz: quote.farmerShareKz,
          sponsorShareKz: quote.sponsorShareKz,
          expiresAt: expiresAt.toISOString(),
        },
      });

      return quote;
    });

    return {
      ...this.serializeQuote(created, clockMeta.label),
      subscription: subscriptionStatus(
        now,
        config.subscriptionStartMonthDay,
        config.subscriptionEndMonthDay,
        config.inametParams?.crop ?? '',
      ),
    };
  }

  async findOne(quoteId: string, currentUser: AuthenticatedUser) {
    const quote = await this.prisma.quote.findUnique({
      where: { id: quoteId },
    });
    if (!quote) {
      throw new NotFoundException({
        code: 'QUOTE_NOT_FOUND',
        message: 'Cotação não encontrada.',
        rule: 'RN-12',
      });
    }
    if (currentUser.role === 'CLIENT' && quote.userId !== currentUser.id) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_QUOTE_ACCESS',
        message: 'Sem permissão para aceder a esta cotação.',
        rule: 'RN-AUTH',
      });
    }
    const label = (await this.clockService.isSimulated()) ? 'SIMULADO' : 'REAL';
    return this.serializeQuote(quote, label);
  }
}
