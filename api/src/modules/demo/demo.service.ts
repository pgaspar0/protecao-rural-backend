import {
  AngolaClimateDataService,
  normalsOfResolvedConfig,
} from '../farms/angola-climate-data.service';
import { historicalPayoutPcts, seriesFilledBySatellite } from '../farms/historical-payouts';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CampaignMode,
  ClimateZoneCode,
  ClockMode,
  NotificationChannel,
  ObservationVariable,
  PolicyStatus,
  Prisma,
  ProductVersionStatus,
  QualityFlag,
  QuoteStatus,
  SettlementPhase,
  SponsorReceivableStatus,
  UserRole,
} from '@prisma/client';
import { buildExplanation, calculatePremium, ProductSchemaConfig } from '@shared/engine';
import { createHash } from 'crypto';
import Decimal from 'decimal.js';
import { AuditService } from '../../common/audit/audit.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { ClockService } from '../../common/clock/clock.service';
import { RuleException } from '../../common/filters/rule-exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { EvaluationService } from '../evaluation/evaluation.service';
import { ObservationsService } from '../observations/observations.service';
import { SourcesService } from '../sources/sources.service';
import {
  InjectFailureDto,
  RunReplayDto,
  SetClockDto,
  SmsOutboxQueryDto,
} from './dto/demo.dto';

export interface DemoActor {
  id?: string | null;
  role: string;
}

/** Demonstração: CS-MILHO na estação INAMET de Cela EEAC (Cuanza Sul). */
const DEMO_PRODUCT_CODE = 'CS-MILHO';
const DEMO_PIXEL_ID = 'AO-CSU-CELA-EEAC';
const DEMO_CAPITAL_KZ = '100000';

@Injectable()
export class DemoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clockService: ClockService,
    private readonly auditService: AuditService,
    private readonly sourcesService: SourcesService,
    private readonly observationsService: ObservationsService,
    private readonly evaluationService: EvaluationService,
    private readonly climateData: AngolaClimateDataService,
  ) { }

  async getClock() {
    return this.clockService.getClockMetadata();
  }

  async setClock(dto: SetClockDto, actor: DemoActor) {
    const meta = await this.clockService.setClock({
      isoDate: dto.isoDate,
      advanceDays: dto.advanceDays,
      mode: dto.mode,
    });

    await this.auditService.record(this.prisma, {
      actorId: actor.id ?? null,
      actorRole: actor.role,
      action: 'DEMO_CLOCK_UPDATED',
      entityType: 'SystemClockState',
      entityId: '1',
      ruleCode: 'RN-90',
      payloadJson: {
        mode: meta.mode,
        now: meta.now,
        label: meta.label,
      },
    });

    return meta;
  }

  async injectFailure(dto: InjectFailureDto, actor: DemoActor) {
    const currentState = await this.clockService.getState();
    const existing =
      currentState.injectedFailuresJson &&
        typeof currentState.injectedFailuresJson === 'object' &&
        !Array.isArray(currentState.injectedFailuresJson)
        ? { ...(currentState.injectedFailuresJson as Record<string, unknown>) }
        : {};

    if (dto.type === 'CLEAR' || dto.clear === true) {
      await this.clockService.setInjectedFailures({});
      await this.auditService.record(this.prisma, {
        actorId: actor.id ?? null,
        actorRole: actor.role,
        action: 'DEMO_FAILURES_CLEARED',
        entityType: 'SystemClockState',
        entityId: '1',
        ruleCode: 'RN-93',
        payloadJson: { cleared: true },
      });
      return { cleared: true, injectedFailures: {} };
    }

    const activeFailures = Array.isArray(existing.activeFailures)
      ? [...(existing.activeFailures as Array<Record<string, unknown>>)]
      : [];

    const unavailableSet = new Set<string>(
      Array.isArray(existing.unavailableSources)
        ? (existing.unavailableSources as unknown[]).map((s) => String(s))
        : [],
    );

    if (dto.type === 'FONTE_INDISPONIVEL') {
      const targetSource =
        dto.sourceCode?.trim() || 'FONTE_COMBINADA_NACIONAL';
      unavailableSet.add(targetSource);
      existing.unavailableSources = Array.from(unavailableSet);
      activeFailures.push({
        type: 'FONTE_INDISPONIVEL',
        sourceCode: targetSource,
      });
    } else if (dto.type === 'PAYMENT_FAIL') {
      existing.PAYMENT_FAIL = true;
      activeFailures.push({ type: 'PAYMENT_FAIL' });
    } else {
      existing[dto.type] = {
        active: true,
        sourceCode: dto.sourceCode ?? null,
        value: dto.value ?? null,
        missingDays: dto.missingDays ?? null,
      };
      activeFailures.push({
        type: dto.type,
        sourceCode: dto.sourceCode ?? null,
        value: dto.value ?? null,
        missingDays: dto.missingDays ?? null,
      });
    }

    existing.type = dto.type;
    existing.activeFailures = activeFailures;

    await this.clockService.setInjectedFailures(existing);
    await this.auditService.record(this.prisma, {
      actorId: actor.id ?? null,
      actorRole: actor.role,
      action: 'DEMO_FAILURE_INJECTED',
      entityType: 'SystemClockState',
      entityId: '1',
      ruleCode: 'RN-93',
      payloadJson: {
        type: dto.type,
        sourceCode: dto.sourceCode ?? null,
        unavailableSources: Array.from(unavailableSet),
      },
    });

    return {
      injected: true,
      type: dto.type,
      injectedFailures: existing,
    };
  }

  private async ensureReplayPolicyForSeason(season: string) {
    const existing = await this.prisma.policy.findFirst({
      where: {
        campaignMode: CampaignMode.REPLAY,
        season,
        status: { not: PolicyStatus.CANCELADA },
      },
      include: {
        farm: true,
        productVersion: {
          include: { product: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (existing) {
      return existing;
    }

    const demoClient =
      (await this.prisma.user.findUnique({
        where: { phone: '+244900000003' },
      })) ??
      (await this.prisma.user.findFirst({
        where: { role: UserRole.CLIENT },
      })) ??
      (await this.prisma.user.findFirst());

    if (!demoClient) {
      throw new RuleException(
        'DEMO_SEED_USER_MISSING',
        'Utilizador cliente de demonstração não encontrado na base de dados.',
        'RN-91',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    const productVersion = await this.prisma.productVersion.findFirst({
      where: {
        status: ProductVersionStatus.PUBLISHED,
        product: { code: DEMO_PRODUCT_CODE },
      },
      include: { product: true },
      orderBy: { version: 'desc' },
    });

    if (!productVersion) {
      throw new RuleException(
        'DEMO_PRODUCT_A_MISSING',
        `Produto piloto ${DEMO_PRODUCT_CODE} não encontrado.`,
        'RN-91',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    // Lavra de demonstração junto à estação INAMET de Cela EEAC (Cuanza Sul).
    const station = this.climateData.loadCuanzaSulCache()?.data.pixels[DEMO_PIXEL_ID];
    if (!station) {
      throw new RuleException(
        'DEMO_STATION_MISSING',
        `Estação de referência ${DEMO_PIXEL_ID} não encontrada na cache do Cuanza Sul.`,
        'RN-91',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    let farm = await this.prisma.farm.findFirst({
      where: {
        ownerId: demoClient.id,
        pixelId: DEMO_PIXEL_ID,
      },
    });

    if (!farm) {
      const location = this.climateData.resolveFarmLocation({
        province: 'Cuanza Sul',
        municipality: station.municipality,
        lat: Number(station.lat),
        lon: Number(station.lon),
      });
      farm = await this.prisma.farm.create({
        data: {
          ownerId: demoClient.id,
          name: 'Lavra Piloto da Cela (Demo)',
          province: location.province,
          municipality: location.municipality,
          climateZone: location.climateZone,
          lat: Number(station.lat),
          lon: Number(station.lon),
          pixelId: location.pixelId,
          nearestInametStationId: location.nearestInametStationId,
          declaredAreaHa: '1.50',
          declaredCrop: 'milho',
          ggpenEstimatedAreaHa: location.ggpenEstimatedAreaHa,
          ggpenCropType: location.ggpenCropType,
          ggpenLandUseClass: location.ggpenLandUseClass,
          ggpenNdviBaseline: location.ggpenNdviBaseline,
          ggpenNdviTier: location.ggpenNdviTier,
          slopePct: location.slopePct,
          elevationM: location.elevationM,
          drainageClass: location.drainageClass,
        },
      });
    }

    // Prémio calculado pelo motor (Anexo A), com as normais da estação de referência.
    const config = this.climateData.resolveProductConfig(
      productVersion.configJson as unknown as ProductSchemaConfig,
      farm.pixelId,
    );
    const primaryWin = config.windows[0];
    const series = this.climateData.getSeasonSeriesForQuote(
      farm.pixelId,
      farm.province,
      productVersion.product.code,
      config,
    );
    const pricing = calculatePremium(
      config,
      historicalPayoutPcts(config, series),
      DEMO_CAPITAL_KZ,
      config.defaultSubsidyPct,
      { seriesFilledBySatellite: seriesFilledBySatellite(series) },
    );
    const normalsByWindowId = normalsOfResolvedConfig(config);
    const now = await this.clockService.now();
    const seasonSlug = season.replace('/', '');
    const policyNumber = `NS-PAR-REP-${seasonSlug}-000001`;

    const explanation = buildExplanation({
      mode: 'QUOTE',
      crop: config.inametParams.crop,
      regionName: config.inametParams.regionName,
      direction: primaryWin.direction,
      triggerMm: primaryWin.triggerT,
      exitMm: primaryWin.exitE,
      indemnityKz: '0',
      capitalKz: pricing.capitalKz,
      historicalTriggerCount: pricing.historicalTriggerCount,
      historicalTotalYears: pricing.historicalTotalYears,
      totalPremiumKz: pricing.totalPremiumKz,
      farmerShareKz: pricing.farmerShareKz,
      sponsorShareKz: pricing.sponsorShareKz,
      ruleCodes: ['RN-91', 'RN-92'],
      sourceCode: 'REPLAY_SOURCE',
      datasetHash: createHash('sha256').update(`REPLAY-${season}`).digest('hex'),
    });

    const createdPolicy = await this.prisma.$transaction(async (tx) => {
      const quote = await tx.quote.create({
        data: {
          userId: demoClient.id,
          farmId: farm.id,
          productVersionId: productVersion.id,
          campaignMode: CampaignMode.REPLAY,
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
          severityTableJson: pricing.severityTable as unknown as Prisma.InputJsonValue,
          pricingBreakdownJson: {
            ...(pricing.breakdown ?? {}),
            normalsByWindowId,
            referenceStation: series.referenceStation ?? null,
          } as unknown as Prisma.InputJsonValue,
          explanationJson: explanation as unknown as Prisma.InputJsonValue,
          expiresAt: now,
          status: QuoteStatus.ACCEPTED,
        },
      });

      const policy = await tx.policy.create({
        data: {
          policyNumber,
          userId: demoClient.id,
          farmId: farm.id,
          productVersionId: productVersion.id,
          quoteId: quote.id,
          campaignMode: CampaignMode.REPLAY,
          season,
          status: PolicyStatus.ACTIVA,
          capitalKz: Number(pricing.capitalKz),
          farmerShareKz: Number(pricing.farmerShareKz),
          sponsorShareKz: Number(pricing.sponsorShareKz),
          sponsorReceivableStatus: SponsorReceivableStatus.A_RECEBER,
          acceptedAt: now,
          acceptedTermsVersion: 'v1.0',
          issuedAt: now,
          externalIssuanceRef: `SIM-REP-${seasonSlug}`,
        },
        include: {
          farm: true,
          productVersion: {
            include: { product: true },
          },
        },
      });

      return policy;
    });

    return createdPolicy;
  }

  async runReplay(dto: RunReplayDto, actor: DemoActor) {
    const rows = this.sourcesService.readReplayCsv(dto.season);
    if (rows.length === 0) {
      throw new RuleException(
        'REPLAY_DATA_EMPTY',
        `Ficheiro de replay sem décadas para ${dto.season}.`,
        'RN-91',
        HttpStatus.NOT_FOUND,
      );
    }

    const policy = await this.ensureReplayPolicyForSeason(dto.season);
    const config = this.climateData.resolveForContract(
      policy.productVersion.configJson as unknown as ProductSchemaConfig,
      policy,
    );
    const windowCfg = config.windows[0];
    // Normal da janela distribuída pelas décadas (só para o gráfico "normal até à data").
    const normalMm = new Decimal(windowCfg.normalMm ?? '0');

    let targetCount = rows.length;
    if (dto.dekadKey) {
      const idx = rows.findIndex((r) => r.dekadKey === dto.dekadKey);
      if (idx < 0) {
        throw new RuleException(
          'INVALID_DEKAD_KEY',
          `Década ${dto.dekadKey} não encontrada na época ${dto.season}.`,
          'RN-91',
          HttpStatus.BAD_REQUEST,
        );
      }
      targetCount = idx + 1;
    } else if (dto.step === true || dto.speed === 'decada') {
      const existingCount = await this.prisma.indexReading.count({
        where: {
          policyId: policy.id,
          campaignMode: CampaignMode.REPLAY,
        },
      });
      targetCount = Math.min(rows.length, existingCount + 1);
    }

    await this.clockService.setReplayState({
      replaySeason: dto.season,
      replayActive: true,
    });

    const existingAdvances =
      typeof this.prisma.claim?.findMany === 'function'
        ? await this.prisma.claim.findMany({
          where: {
            policyId: policy.id,
            settlementPhase: SettlementPhase.ADVANCE,
          },
          select: { dekadKey: true },
        })
        : [];
    const existingAdvanceDekads = new Set(
      existingAdvances.map((c) => c.dekadKey),
    );

    const seasonSlug = dto.season.replace('/', '_');
    const replayDatasetVersion = `replay-${seasonSlug}`;
    const generatedClaims: Array<Record<string, unknown>> = [];
    let advancesGenerated = 0;

    for (let i = 0; i < targetCount; i += 1) {
      const row = rows[i];
      await this.clockService.setClock({
        isoDate: `${row.dekadEnd}T12:00:00.000Z`,
        mode: 'SIMULATED',
      });

      const obsSha = createHash('sha256')
        .update(`replay:${dto.season}:${row.dekadKey}:${row.rainfallMm}`)
        .digest('hex');

      await this.observationsService.ingestObservations(actor, {
        sourceCode: 'REPLAY_SOURCE',
        datasetVersion: replayDatasetVersion,
        pixelId: policy.farm.pixelId,
        isSimulated: true,
        observations: [
          {
            pixelId: policy.farm.pixelId,
            observedDate: row.dekadEnd,
            variable: ObservationVariable.PRECIP_MM,
            valueDecimal: row.rainfallMm,
            unit: 'mm',
            rawFileRef: `${seasonSlug}.csv`,
            rawFileSha256: obsSha,
          },
          {
            pixelId: policy.farm.pixelId,
            observedDate: row.dekadEnd,
            variable: ObservationVariable.NDVI,
            valueDecimal: row.ndvi,
            unit: 'index',
            rawFileRef: `${seasonSlug}.csv`,
            rawFileSha256: obsSha,
          },
          {
            pixelId: policy.farm.pixelId,
            observedDate: row.dekadEnd,
            variable: ObservationVariable.SPI_3,
            valueDecimal: row.spi3,
            unit: 'z-score',
            rawFileRef: `${seasonSlug}.csv`,
            rawFileSha256: obsSha,
          },
        ],
      });

      const asOfIso = `${row.dekadEnd}T00:00:00.000Z`;
      const normalToDate = normalMm
        .mul(i + 1)
        .div(rows.length)
        .toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN)
        .toFixed(1);

      await this.prisma.indexReading.upsert({
        where: {
          policyId_windowId_asOfDate_sourceCode: {
            policyId: policy.id,
            windowId: windowCfg.windowId,
            asOfDate: asOfIso,
            sourceCode: 'REPLAY_SOURCE',
          },
        },
        update: {
          dekadIndex: i + 1,
          accumulatedMm: row.accumulatedMm,
          normalToDateMm: normalToDate,
          p95RemainingMm: row.p95RemainingMm,
          validDays: i + 1,
          totalDays: rows.length,
        },
        create: {
          policyId: policy.id,
          windowId: windowCfg.windowId,
          asOfDate: asOfIso,
          dekadIndex: i + 1,
          accumulatedMm: row.accumulatedMm,
          normalToDateMm: normalToDate,
          p95RemainingMm: row.p95RemainingMm,
          validDays: i + 1,
          totalDays: rows.length,
          sourceCode: 'REPLAY_SOURCE',
          campaignMode: CampaignMode.REPLAY,
        },
      });

      const dekadNum = i + 1;
      const minElapsed = config.earlyPayout?.minElapsedDekads ?? 3;
      if (dekadNum >= minElapsed && dekadNum < rows.length) {
        const advClaim = await this.evaluationService.evaluateReplayAdvance(
          policy.id,
          row.dekadKey,
          row.accumulatedMm,
          row.p95RemainingMm,
          actor,
        );
        if (advClaim) {
          if (!existingAdvanceDekads.has(row.dekadKey)) {
            advancesGenerated += 1;
            existingAdvanceDekads.add(row.dekadKey);
          }
          generatedClaims.push(advClaim as unknown as Record<string, unknown>);
        }
      }

      if (dekadNum === rows.length) {
        const finClaim = await this.evaluationService.evaluateReplayFinal(
          policy.id,
          rows,
          actor,
        );
        if (finClaim) {
          generatedClaims.push(finClaim as unknown as Record<string, unknown>);
        }
      }
    }

    const lastRow = rows[targetCount - 1];

    await this.auditService.record(this.prisma, {
      actorId: actor.id ?? null,
      actorRole: actor.role,
      action: 'DEMO_REPLAY_EXECUTED',
      entityType: 'Policy',
      entityId: policy.id,
      ruleCode: 'RN-91',
      payloadJson: {
        season: dto.season,
        speed: dto.speed ?? 'full',
        dekadsProcessed: targetCount,
        currentDekad: lastRow.dekadKey,
        accumulatedMm: lastRow.accumulatedMm,
        claimsCount: generatedClaims.length,
      },
    });

    return {
      season: dto.season,
      campaignMode: CampaignMode.REPLAY,
      label: 'SIMULADO',
      replayActive: true,
      policyId: policy.id,
      policyNumber: policy.policyNumber,
      currentDekad: lastRow.dekadKey,
      dekadIndex: targetCount,
      accumulatedMm: lastRow.accumulatedMm,
      p95RemainingMm: lastRow.p95RemainingMm,
      advancesGenerated,
      claimsGenerated: generatedClaims.length,
      claims: generatedClaims,
    };
  }

  async getReplayStatus() {
    const clock = await this.clockService.getClockMetadata();
    const policies = await this.prisma.policy.findMany({
      where: {
        campaignMode: CampaignMode.REPLAY,
        ...(clock.replaySeason ? { season: clock.replaySeason } : {}),
      },
      include: {
        indexReadings: {
          orderBy: [{ dekadIndex: 'asc' }, { asOfDate: 'asc' }],
        },
        claims: {
          orderBy: { evaluatedAt: 'asc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const primary = policies[0] ?? null;
    const latestReading =
      primary && primary.indexReadings.length > 0
        ? primary.indexReadings[primary.indexReadings.length - 1]
        : null;

    return {
      replayActive: clock.replayActive,
      replaySeason: clock.replaySeason,
      campaignMode: CampaignMode.REPLAY,
      label: 'SIMULADO',
      currentDekad: latestReading ? latestReading.dekadIndex : 0,
      accumulatedMm: latestReading
        ? latestReading.accumulatedMm.toString()
        : '0.0',
      p95RemainingMm: latestReading?.p95RemainingMm
        ? latestReading.p95RemainingMm.toString()
        : null,
      claims: (primary?.claims ?? []).map((c) => ({
        id: c.id,
        policyId: c.policyId,
        windowId: c.windowId,
        settlementPhase: c.settlementPhase,
        dekadKey: c.dekadKey,
        status: c.status,
        ruleCode: c.ruleCode,
        decisionRainfallMm: c.decisionRainfallMm.toString(),
        neighbourStationId: c.neighbourStationId ?? null,
        neighbourRainfallMm: c.neighbourRainfallMm ? c.neighbourRainfallMm.toString() : null,
        neighbourPayoutPct: c.neighbourPayoutPct ? c.neighbourPayoutPct.toString() : null,
        basisRiskQuadrant: c.basisRiskQuadrant ?? null,
        payoutPct: c.payoutPct.toString(),
        indemnityKz: c.indemnityKz,
        alreadyPaidAdvanceKz: c.alreadyPaidAdvanceKz,
        netPayableKz: c.netPayableKz,
        severityLabel: c.severityLabel,
        receiptJson: c.receiptJson,
        receiptHash: c.receiptHash,
      })),
      indexReadings: (primary?.indexReadings ?? []).map((r) => ({
        dekadIndex: r.dekadIndex,
        asOfDate: r.asOfDate.toISOString().slice(0, 10),
        accumulatedMm: r.accumulatedMm.toString(),
        p95RemainingMm: r.p95RemainingMm ? r.p95RemainingMm.toString() : null,
      })),
    };
  }

  async resetDemo(actor: DemoActor) {
    const counts = await this.prisma.$transaction(async (tx) => {
      const paymentOrders = await tx.paymentOrder.deleteMany({
        where: { policy: { campaignMode: CampaignMode.REPLAY } },
      });
      const exceptionCases = await tx.exceptionCase.deleteMany({
        where: { policy: { campaignMode: CampaignMode.REPLAY } },
      });
      const claims = await tx.claim.deleteMany({
        where: { campaignMode: CampaignMode.REPLAY },
      });
      const indexReadings = await tx.indexReading.deleteMany({
        where: { campaignMode: CampaignMode.REPLAY },
      });
      const notifications = await tx.notification.deleteMany({
        where: { policy: { campaignMode: CampaignMode.REPLAY } },
      });
      const policies = await tx.policy.deleteMany({
        where: { campaignMode: CampaignMode.REPLAY },
      });
      const quotes = await tx.quote.deleteMany({
        where: { campaignMode: CampaignMode.REPLAY },
      });
      const observations = await tx.observation.deleteMany({
        where: {
          OR: [
            { sourceCode: 'REPLAY_SOURCE' },
            { qualityFlag: QualityFlag.SIMULATED },
          ],
        },
      });

      await tx.systemClockState.upsert({
        where: { id: 1 },
        update: {
          mode: ClockMode.REAL,
          simulatedNowIso: null,
          replaySeason: null,
          replayActive: false,
          injectedFailuresJson: {},
        },
        create: {
          id: 1,
          mode: ClockMode.REAL,
          simulatedNowIso: null,
          replaySeason: null,
          replayActive: false,
          injectedFailuresJson: {},
        },
      });

      await this.auditService.record(tx, {
        actorId: actor.id ?? null,
        actorRole: actor.role,
        action: 'DEMO_RESET',
        entityType: 'SystemClockState',
        entityId: '1',
        ruleCode: 'RN-93',
        payloadJson: {
          clearedCampaignMode: 'REPLAY',
          deletedPolicies: policies.count,
          deletedClaims: claims.count,
          deletedObservations: observations.count,
          productionPreserved: true,
          auditChainPreserved: true,
        },
      });

      return {
        paymentOrders: paymentOrders.count,
        exceptionCases: exceptionCases.count,
        claims: claims.count,
        indexReadings: indexReadings.count,
        notifications: notifications.count,
        policies: policies.count,
        quotes: quotes.count,
        observations: observations.count,
      };
    });

    return {
      reset: true,
      campaignModeCleared: CampaignMode.REPLAY,
      auditPreserved: true,
      deleted: counts,
    };
  }

  async getSmsInbox(phone: string) {
    const since = new Date(Date.now() - 15 * 60 * 1000);
    const rows = await this.prisma.notification.findMany({
      where: {
        channel: NotificationChannel.SMS,
        phoneNumber: phone.trim(),
        createdAt: { gte: since },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
    return rows.map((row) => ({
      id: row.id,
      phoneNumber: row.phoneNumber,
      messageType: row.messageType,
      summaryText: row.summaryText,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async getSmsOutbox(
    query: SmsOutboxQueryDto = {},
    currentUser?: AuthenticatedUser,
  ) {
    const where: Prisma.NotificationWhereInput = {
      channel: NotificationChannel.SMS,
    };

    if (currentUser?.role === UserRole.CLIENT) {
      where.userId = currentUser.id;
    }

    if (query.phone && query.phone.trim().length > 0) {
      where.phoneNumber = query.phone.trim();
    }

    const rows = await this.prisma.notification.findMany({
      where,
      orderBy: { createdAt: 'asc' },
    });

    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      policyId: row.policyId,
      channel: row.channel,
      phoneNumber: row.phoneNumber,
      messageType: row.messageType,
      summaryText: row.summaryText,
      payloadJson: row.payloadJson,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}
