import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  CampaignMode,
  Claim,
  ClaimStatus,
  ExceptionCase,
  ExceptionReason,
  ExceptionStatus,
  NotificationChannel,
  Policy,
  PolicyStatus,
  Prisma,
  QualityFlag,
  SettlementModel,
  SettlementPhase,
  SeverityLabel,
} from '@prisma/client';
import {
  BasisRiskQuadrant,
  basisRiskQuadrant,
  buildExplanation,
  createVerificationReceipt,
  DailyObsInput,
  detectIndexConflictPp,
  IndexConflictResult,
  EngineRuleError,
  evaluateEarlyAdvance,
  evaluateWindow,
  ProductSchemaConfig,
  ProductWindowConfig,
  ReceiptVerificationResult,
  VerificationReceipt,
  verifyVerificationReceipt,
} from '@shared/engine';
import { createHash } from 'crypto';
import Decimal from 'decimal.js';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { RuleException } from '../../common/filters/rule-exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AngolaClimateDataService } from '../farms/angola-climate-data.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  ObservationsService,
  SerializedObservation,
} from '../observations/observations.service';
import { PaymentsService } from '../payments/payments.service';
import { ReplayDekadRow } from '../sources/source-adapter.interface';
import { SourcesService } from '../sources/sources.service';
import { RunEvaluationDto } from './dto/evaluation.dto';

export interface EvaluationActor {
  id?: string | null;
  role: string;
}

type PolicyWithRelations = Policy & {
  user: { id: string; name: string; phone: string | null };
  farm: {
    id: string;
    name: string;
    province: string;
    municipality: string;
    pixelId: string;
    nearestInametStationId: string;
    ggpenNdviBaseline: Prisma.Decimal | null;
    slopePct: Prisma.Decimal | null;
  };
  productVersion: {
    id: string;
    version: number;
    settlementModel: SettlementModel;
    configJson: Prisma.JsonValue;
    product: { id: string; code: string; name: string };
  };
};

interface EvaluatedIndicator {
  id: string;
  name: string;
  source: string;
  value: string | null;
  threshold: string;
  operator: string;
  unit: string;
  inStress: boolean;
}

const MS_PER_DAY = 86_400_000;
const ZERO = new Decimal(0);
const DEFAULT_CONFLICT_DELTA_MM = new Decimal('25.0');
const PORTFOLIO_CAP_RATIO = new Decimal('0.30');

function parseSeasonStartYear(season: string): number {
  const m = /^(\d{4})\/(\d{2})$/.exec(season.trim());
  if (m) {
    return Number.parseInt(m[1], 10);
  }
  return 2026;
}

function parseMonthDayParts(md: string): { month: number; day: number } {
  const [mStr, dStr] = md.split('-');
  return {
    month: Number.parseInt(mStr, 10) || 1,
    day: Number.parseInt(dStr, 10) || 1,
  };
}

const CAMPAIGN_START_MONTH = 9;

/** Anexo A (R30) / RN-50: dias entre o fim da janela e a decisão final (dados consolidados). */
export const FINAL_DECISION_DELAY_DAYS = 10;

/** Data (AAAA-MM-DD) a partir da qual a janela que termina em `windowEnd` pode ser decidida. */
export function finalDecisionDate(windowEnd: string): string {
  const ms = Date.parse(`${windowEnd}T00:00:00Z`) + FINAL_DECISION_DELAY_DAYS * MS_PER_DAY;
  return new Date(ms).toISOString().slice(0, 10);
}

export function resolveWindowDateRange(
  season: string,
  windowCfg: ProductWindowConfig,
): { fromDate: string; toDate: string; expectedDays: number } {
  const campaignYear = parseSeasonStartYear(season);
  const startMd = parseMonthDayParts(windowCfg.startMonthDay);
  const endMd = { ...parseMonthDayParts(windowCfg.endMonthDay) };

  // Campanha agrícola de Setembro a Agosto: Set–Dez no 1.º ano da época, Jan–Ago no 2.º
  // (ex.: 2026/27 → feijão de 2.ª época de 1/2/2027 a 30/4/2027).
  const startYear = startMd.month >= CAMPAIGN_START_MONTH ? campaignYear : campaignYear + 1;
  let endYear = endMd.month >= CAMPAIGN_START_MONTH ? campaignYear : campaignYear + 1;
  if (Date.UTC(endYear, endMd.month - 1, endMd.day) < Date.UTC(startYear, startMd.month - 1, startMd.day)) {
    endYear += 1;
  }
  // Fim "28 de Fevereiro" = último dia de Fevereiro (29 em ano bissexto), como no pipeline.
  if (endMd.month === 2 && endMd.day === 28 && endYear % 4 === 0 && (endYear % 100 !== 0 || endYear % 400 === 0)) {
    endMd.day = 29;
  }

  const fromDate = `${startYear}-${String(startMd.month).padStart(2, '0')}-${String(startMd.day).padStart(2, '0')}`;
  const toDate = `${endYear}-${String(endMd.month).padStart(2, '0')}-${String(endMd.day).padStart(2, '0')}`;

  const startMs = Date.UTC(startYear, startMd.month - 1, startMd.day);
  const endMs = Date.UTC(endYear, endMd.month - 1, endMd.day);
  const expectedDays = Math.round((endMs - startMs) / MS_PER_DAY) + 1;

  return { fromDate, toDate, expectedDays };
}

const PRECIP_SOURCE_PRIORITY = [
  'FONTE_COMBINADA_NACIONAL',
  'CHIRPS_V3_FINAL',
  'CHIRPS_V3_PRELIM',
  'ERA5_LAND',
  'REPLAY_SOURCE',
] as const;

function precipSourceRank(sourceCode: string): number {
  const idx = PRECIP_SOURCE_PRIORITY.indexOf(
    sourceCode as (typeof PRECIP_SOURCE_PRIORITY)[number],
  );
  return idx >= 0 ? idx : PRECIP_SOURCE_PRIORITY.length;
}

export function deduplicatePrecipByDateAndPriority(
  precipObservations: SerializedObservation[],
): SerializedObservation[] {
  const byDate = new Map<string, SerializedObservation>();
  for (const row of precipObservations) {
    if (row.qualityFlag === QualityFlag.INVALID) {
      continue;
    }
    const existing = byDate.get(row.observedDate);
    if (
      !existing ||
      precipSourceRank(row.sourceCode) < precipSourceRank(existing.sourceCode)
    ) {
      byDate.set(row.observedDate, row);
    }
  }
  return Array.from(byDate.values()).sort((a, b) =>
    a.observedDate.localeCompare(b.observedDate),
  );
}

function daysInCalendarMonth(year: number, month: number): number {
  if (month === 2) {
    const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return isLeap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export function resolveDekadP95IndexAndEndDate(
  dekadKey: string,
  season: string,
  windowCfg: ProductWindowConfig,
  fromDate: string,
  windowEndDate: string,
  p95Length: number,
): { dekadIndex: number; effectiveToDate: string } {
  const fallbackIndex = p95Length > 0 ? Math.min(7, p95Length - 1) : 0;
  const match = /^(?:(\d{4})-)?(\d{2})-D([123])$/.exec(dekadKey.trim());
  if (!match) {
    return { dekadIndex: fallbackIndex, effectiveToDate: windowEndDate };
  }

  const explicitYear = match[1] ? Number.parseInt(match[1], 10) : null;
  const month = Number.parseInt(match[2], 10);
  const dekadNum = Number.parseInt(match[3], 10);
  if (month < 1 || month > 12 || dekadNum < 1 || dekadNum > 3) {
    return { dekadIndex: fallbackIndex, effectiveToDate: windowEndDate };
  }

  const startMd = parseMonthDayParts(windowCfg.startMonthDay);
  const monthOffset = (month - startMd.month + 12) % 12;
  const dekadIndex = monthOffset * 3 + (dekadNum - 1);
  if (p95Length <= 0 || dekadIndex < 0 || dekadIndex >= p95Length) {
    return { dekadIndex: fallbackIndex, effectiveToDate: windowEndDate };
  }

  const startYear = parseSeasonStartYear(season);
  const year = explicitYear ?? (month < startMd.month ? startYear + 1 : startYear);
  const endDay =
    dekadNum === 1
      ? 10
      : dekadNum === 2
        ? 20
        : daysInCalendarMonth(year, month);
  const candidateTo = `${year}-${String(month).padStart(2, '0')}-${String(endDay).padStart(2, '0')}`;

  let effectiveToDate =
    candidateTo < windowEndDate ? candidateTo : windowEndDate;
  if (effectiveToDate < fromDate) {
    effectiveToDate = fromDate;
  }

  return { dekadIndex, effectiveToDate };
}

function compareIndicatorValue(
  val: Decimal,
  operator: string,
  threshold: Decimal,
): boolean {
  switch (operator) {
    case '<=':
      return val.lte(threshold);
    case '<':
      return val.lt(threshold);
    case '>=':
      return val.gte(threshold);
    case '>':
      return val.gt(threshold);
    default:
      return false;
  }
}

function computeCddAndP30(
  precipObservations: SerializedObservation[],
): { cdd: number; p30Mm: Decimal | null } {
  const validRows = deduplicatePrecipByDateAndPriority(precipObservations);

  if (validRows.length === 0) {
    return { cdd: 0, p30Mm: null };
  }

  let maxDryStreak = 0;
  let currentStreak = 0;
  for (const row of validRows) {
    const val = new Decimal(row.valueDecimal);
    if (val.lt(1)) {
      currentStreak += 1;
      if (currentStreak > maxDryStreak) {
        maxDryStreak = currentStreak;
      }
    } else {
      currentStreak = 0;
    }
  }

  const tail30 = validRows.slice(-30);
  let p30Sum = ZERO;
  for (const row of tail30) {
    p30Sum = p30Sum.plus(new Decimal(row.valueDecimal));
  }

  return {
    cdd: maxDryStreak,
    p30Mm: p30Sum.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN),
  };
}

function detectStrictConflictRn36(
  decisionMm: Decimal,
  confirmationMm: Decimal,
  windowCfg: ProductWindowConfig,
  delta: Decimal,
): boolean {
  if (windowCfg.direction === 'SECA' || windowCfg.direction === 'AMBOS') {
    const dryT = new Decimal(windowCfg.triggerT);
    if (decisionMm.lt(dryT) && confirmationMm.gte(dryT.plus(delta))) {
      return true;
    }
    if (decisionMm.gte(dryT) && confirmationMm.lte(dryT.minus(delta))) {
      return true;
    }
  }

  if (windowCfg.direction === 'EXCESSO' || windowCfg.direction === 'AMBOS') {
    const excessT = new Decimal(
      windowCfg.direction === 'AMBOS'
        ? windowCfg.excessTriggerT ?? windowCfg.triggerT
        : windowCfg.triggerT,
    );
    if (decisionMm.gt(excessT) && confirmationMm.lte(excessT.minus(delta))) {
      return true;
    }
    if (decisionMm.lte(excessT) && confirmationMm.gte(excessT.plus(delta))) {
      return true;
    }
  }

  return false;
}

function isWithinPrelimUncertaintyBand(
  prelimMm: Decimal,
  windowCfg: ProductWindowConfig,
): boolean {
  const lowerFactor = new Decimal('0.9');
  const upperFactor = new Decimal('1.1');

  if (windowCfg.direction === 'SECA' || windowCfg.direction === 'AMBOS') {
    const dryT = new Decimal(windowCfg.triggerT);
    if (
      prelimMm.gte(dryT.mul(lowerFactor)) &&
      prelimMm.lte(dryT.mul(upperFactor))
    ) {
      return true;
    }
  }

  if (windowCfg.direction === 'EXCESSO' || windowCfg.direction === 'AMBOS') {
    const excT = new Decimal(
      windowCfg.direction === 'AMBOS'
        ? windowCfg.excessTriggerT ?? windowCfg.triggerT
        : windowCfg.triggerT,
    );
    if (
      prelimMm.gte(excT.mul(lowerFactor)) &&
      prelimMm.lte(excT.mul(upperFactor))
    ) {
      return true;
    }
  }

  return false;
}

function serializeClaim(claim: Claim) {
  return {
    id: claim.id,
    policyId: claim.policyId,
    windowId: claim.windowId,
    settlementPhase: claim.settlementPhase,
    dekadKey: claim.dekadKey,
    campaignMode: claim.campaignMode,
    status: claim.status,
    ruleCode: claim.ruleCode,
    decisionSourceCode: claim.decisionSourceCode,
    decisionRainfallMm: claim.decisionRainfallMm.toString(),
    confirmationSourceCode: claim.confirmationSourceCode,
    confirmationRainfallMm: claim.confirmationRainfallMm
      ? claim.confirmationRainfallMm.toString()
      : null,
    neighbourStationId: claim.neighbourStationId ?? null,
    neighbourRainfallMm: claim.neighbourRainfallMm ? claim.neighbourRainfallMm.toString() : null,
    neighbourPayoutPct: claim.neighbourPayoutPct ? claim.neighbourPayoutPct.toString() : null,
    basisRiskQuadrant: claim.basisRiskQuadrant ?? null,
    payoutPct: claim.payoutPct.toString(),
    indemnityKz: claim.indemnityKz,
    alreadyPaidAdvanceKz: claim.alreadyPaidAdvanceKz,
    netPayableKz: claim.netPayableKz,
    severityLabel: claim.severityLabel,
    explanationJson: claim.explanationJson,
    receiptJson: claim.receiptJson,
    receiptHash: claim.receiptHash,
    evaluatedAt: claim.evaluatedAt.toISOString(),
  };
}

function serializeException(exc: ExceptionCase) {
  return {
    id: exc.id,
    policyId: exc.policyId,
    claimId: exc.claimId,
    reason: exc.reason,
    status: exc.status,
    evidenceJson: exc.evidenceJson,
    operatorId: exc.operatorId,
    chosenSourceCode: exc.chosenSourceCode,
    justification: exc.justification,
    deadlineAt: exc.deadlineAt ? exc.deadlineAt.toISOString() : null,
    decidedAt: exc.decidedAt ? exc.decidedAt.toISOString() : null,
    createdAt: exc.createdAt.toISOString(),
    updatedAt: exc.updatedAt.toISOString(),
  };
}

@Injectable()
export class EvaluationService {
  private readonly logger = new Logger(EvaluationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clockService: ClockService,
    private readonly auditService: AuditService,
    private readonly sourcesService: SourcesService,
    private readonly observationsService: ObservationsService,
    private readonly paymentsService: PaymentsService,
    private readonly notificationsService: NotificationsService,
    private readonly climateData: AngolaClimateDataService,
  ) { }

  private hasSyntheticFailure(
    failuresRaw: unknown,
    targetTypes: string[],
  ): boolean {
    if (!failuresRaw || typeof failuresRaw !== 'object') {
      return false;
    }
    const obj = failuresRaw as Record<string, unknown>;
    if (typeof obj.type === 'string' && targetTypes.includes(obj.type)) {
      return true;
    }
    for (const key of targetTypes) {
      if (obj[key] === true || (typeof obj[key] === 'object' && obj[key] !== null)) {
        return true;
      }
    }
    if (Array.isArray(obj.activeFailures)) {
      for (const item of obj.activeFailures) {
        if (
          item &&
          typeof item === 'object' &&
          typeof (item as Record<string, unknown>).type === 'string' &&
          targetTypes.includes(String((item as Record<string, unknown>).type))
        ) {
          return true;
        }
      }
    }
    return false;
  }

  private getConflictDeltaMm(): Decimal {
    try {
      const pilot = this.sourcesService.readParamsPilot();
      return new Decimal(
        pilot.productA?.conflictToleranceDeltaMm ?? DEFAULT_CONFLICT_DELTA_MM,
      );
    } catch {
      return DEFAULT_CONFLICT_DELTA_MM;
    }
  }

  private async evaluateSecondOpinion(
    policy: PolicyWithRelations,
    fromDate: string,
    toDate: string,
  ): Promise<{
    stressCount: number;
    thresholdK: number;
    totalIndicators: number;
    triggeredIndicators: string[];
    indicators: EvaluatedIndicator[];
    modelVersion: string;
    uncertaintyPct: string;
  }> {
    const soConfig = this.sourcesService.readSecondOpinionConfig();
    const snapshot = await this.observationsService.getEvidenceSnapshot(
      policy.farm.pixelId,
      fromDate,
      toDate,
    );

    const { cdd, p30Mm } = computeCddAndP30(snapshot.precipObservations);
    const ndviStr =
      snapshot.ndvi ??
      (policy.farm.ggpenNdviBaseline
        ? policy.farm.ggpenNdviBaseline.toString()
        : null);
    const slopeStr = policy.farm.slopePct
      ? policy.farm.slopePct.toString()
      : null;

    const evaluatedIndicators: EvaluatedIndicator[] = [];
    const triggeredIndicators: string[] = [];

    for (const ind of soConfig.indicators) {
      let rawVal: string | null = null;
      switch (ind.id) {
        case 'GGPEN_NDVI':
          rawVal = ndviStr;
          break;
        case 'SPI_3':
          rawVal = snapshot.spi3;
          break;
        case 'CDD':
          rawVal = p30Mm !== null ? String(cdd) : null;
          break;
        case 'P30':
          rawVal = p30Mm !== null ? p30Mm.toFixed(1) : null;
          break;
        case 'ERA5_SOIL_MOISTURE_ANOMALY':
          rawVal = snapshot.soilMoistureAnomaly;
          break;
        case 'RELIEF_RUNOFF_RISK':
          rawVal = slopeStr;
          break;
        default:
          rawVal = null;
      }

      let inStress = false;
      if (rawVal !== null) {
        try {
          const valDec = new Decimal(rawVal);
          const thresholdDec = new Decimal(ind.threshold);
          inStress = compareIndicatorValue(valDec, ind.operator, thresholdDec);
        } catch {
          inStress = false;
        }
      }

      if (inStress) {
        triggeredIndicators.push(ind.id);
      }

      evaluatedIndicators.push({
        id: ind.id,
        name: ind.name,
        source: ind.source,
        value: rawVal,
        threshold: ind.threshold,
        operator: ind.operator,
        unit: ind.unit,
        inStress,
      });
    }

    const stressCount = triggeredIndicators.length;
    const totalIndicators = soConfig.decisionRule.totalIndicators;
    const uncertaintyPct = new Decimal(stressCount)
      .mul(100)
      .div(totalIndicators > 0 ? totalIndicators : 6)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN)
      .toFixed(2);

    return {
      stressCount,
      thresholdK: soConfig.decisionRule.kThreshold,
      totalIndicators,
      triggeredIndicators,
      indicators: evaluatedIndicators,
      modelVersion: soConfig.modelVersion,
      uncertaintyPct,
    };
  }

  /**
   * Risco de base (RN-88): o que a estação vizinha (até 40 km) pagaria na mesma janela e o quadrante Q1–Q4.
   * Réplica: época da cache. Produção: chuva da vizinha na mesma fonte, com pelo menos 90% dos dias válidos.
   * Só informa: nunca muda o valor do pagamento (RN-82, RN-85).
   */
  private async neighbourBasisRisk(
    policy: PolicyWithRelations,
    windowId: string,
    decisionPayoutPct: string,
    ctx: { fromDate: string; toDate: string; expectedDays: number; sourceCode: string | null },
  ): Promise<{
    neighbourStationId: string;
    neighbourStationName: string;
    neighbourDistanceKm: string;
    neighbourRainfallMm: string;
    neighbourPayoutPct: string;
    basisRiskQuadrant: BasisRiskQuadrant;
  } | null> {
    let outcome: ReturnType<AngolaClimateDataService['getNeighbourOutcome']> = null;
    if (policy.campaignMode === CampaignMode.REPLAY) {
      outcome = this.climateData.getNeighbourOutcome(policy.farm.pixelId, windowId, { season: policy.season });
    } else {
      const nb = this.climateData.findNeighbourStation(policy.farm.pixelId);
      if (nb && ctx.sourceCode && ctx.sourceCode !== 'REPLAY_SOURCE') {
        const rows = await this.observationsService.getWindowObservations(
          nb.pixelId,
          ctx.sourceCode,
          ctx.fromDate,
          ctx.toDate,
        );
        const valid = rows.filter((o) => o.qualityFlag !== QualityFlag.INVALID);
        if (valid.length > 0 && ctx.expectedDays > 0 && new Decimal(valid.length).div(ctx.expectedDays).gte('0.90')) {
          let sum = ZERO;
          for (const o of valid) sum = sum.plus(new Decimal(o.valueDecimal));
          outcome = this.climateData.getNeighbourOutcome(policy.farm.pixelId, windowId, {
            rainfallMm: sum.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1),
          });
        }
      }
    }
    if (!outcome) {
      return null;
    }
    return {
      neighbourStationId: outcome.pixelId,
      neighbourStationName: outcome.stationName,
      neighbourDistanceKm: outcome.distanceKm,
      neighbourRainfallMm: outcome.rainfallMm,
      neighbourPayoutPct: outcome.payoutPct,
      basisRiskQuadrant: basisRiskQuadrant(decisionPayoutPct, outcome.payoutPct),
    };
  }

  /** Q2: a referência não paga e a vizinha pagaria. O caso vai ao Operador, que analisa e responde por escrito. */
  private async openBasisRiskException(
    policy: PolicyWithRelations,
    claim: Claim,
    windowId: string,
    decisionRainfallMm: string,
    nb: NonNullable<Awaited<ReturnType<EvaluationService['neighbourBasisRisk']>>>,
    actor: EvaluationActor,
  ): Promise<ExceptionCase | null> {
    if (nb.basisRiskQuadrant !== 'Q2') {
      return null;
    }
    return this.openExceptionOnce(
      policy.id,
      ExceptionReason.RISCO_DE_BASE,
      {
        policyId: policy.id,
        claimId: claim.id,
        windowId,
        season: policy.season,
        referenceStationId: policy.farm.pixelId,
        decisionRainfallMm,
        decisionPayoutPct: claim.payoutPct.toString(),
        neighbourStationId: nb.neighbourStationId,
        neighbourStationName: nb.neighbourStationName,
        neighbourDistanceKm: nb.neighbourDistanceKm,
        neighbourRainfallMm: nb.neighbourRainfallMm,
        neighbourPayoutPct: nb.neighbourPayoutPct,
        quadrant: nb.basisRiskQuadrant,
        message:
          'A estação de referência não paga e a estação vizinha pagaria: possível perda sem pagamento. ' +
          'O Operador analisa e responde ao cliente por escrito; o valor do contrato não muda (RN-82).',
      },
      actor,
      'RN-88',
      claim.id,
    );
  }

  /**
   * Falhas injectadas na demonstração (RN-93) aplicadas também às réplicas: sem isto a réplica pagava mesmo com
   * a fonte em baixo, com dias em falta ou com fontes em conflito.
   */
  private async replayInjectedFailures(): Promise<{
    unavailableSources: string[];
    missingOrInvalid: boolean;
    conflict: boolean;
  }> {
    const state = await this.clockService.getState();
    const failures = state.injectedFailuresJson;
    const unavailable = await this.sourcesService.getUnavailableSourceCodes();
    // A réplica usa a série da estação INAMET de referência: qualquer destas fontes em baixo bloqueia a decisão.
    const decisionCodes = ['REPLAY_SOURCE', 'FONTE_COMBINADA_NACIONAL', 'INAMET_STATION'];
    return {
      unavailableSources: decisionCodes.filter((c) => unavailable.has(c)),
      missingOrInvalid: this.hasSyntheticFailure(failures, [
        'DIAS_EM_FALTA',
        'MISSING_DAYS',
        'VALOR_INVALIDO',
        'INVALID_VALUE',
      ]),
      conflict: this.hasSyntheticFailure(failures, ['CONFLITO_FONTES']),
    };
  }

  private async openExceptionOnce(
    policyId: string,
    reason: ExceptionReason,
    evidenceJson: Record<string, unknown>,
    actor: EvaluationActor,
    ruleCode: string,
    claimId?: string | null,
  ): Promise<ExceptionCase> {
    const existing = await this.prisma.exceptionCase.findFirst({
      where: {
        policyId,
        reason,
        status: { in: [ExceptionStatus.ABERTA, ExceptionStatus.AGUARDANDO_DADOS] },
        ...(claimId ? { claimId } : {}),
      },
    });
    if (existing) {
      return existing;
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const exc = await tx.exceptionCase.create({
        data: {
          policyId,
          claimId: claimId ?? null,
          reason,
          status: ExceptionStatus.ABERTA,
          evidenceJson: evidenceJson as Prisma.InputJsonValue,
        },
      });

      await this.auditService.record(tx, {
        actorId: actor.id ?? null,
        actorRole: actor.role,
        action: `EXCEPTION_OPENED_${reason}`,
        entityType: 'ExceptionCase',
        entityId: exc.id,
        ruleCode,
        payloadJson: {
          policyId,
          claimId: claimId ?? null,
          reason,
          evidenceJson,
        },
      });

      return exc;
    });

    return created;
  }

  async runEvaluation(
    dto: RunEvaluationDto = {},
    actor: EvaluationActor = { role: 'SYSTEM' },
  ) {
    const clockState = await this.clockService.getState();
    const now = await this.clockService.now();
    const unavailable = await this.sourcesService.getUnavailableSourceCodes();
    const fallbackOrder = this.sourcesService.getFallbackOrder();
    const conflictDeltaMm = this.getConflictDeltaMm();
    const isBatchPortfolioRun = !dto.policyId;

    const wherePolicy: Prisma.PolicyWhereInput = {
      status: PolicyStatus.ACTIVA,
    };
    if (dto.policyId) {
      wherePolicy.id = dto.policyId;
    }
    if (dto.campaignMode) {
      wherePolicy.campaignMode = dto.campaignMode;
    }
    if (dto.season) {
      wherePolicy.season = dto.season.trim();
    }

    const policies = (await this.prisma.policy.findMany({
      where: wherePolicy,
      include: {
        user: { select: { id: true, name: true, phone: true } },
        farm: {
          select: {
            id: true,
            name: true,
            province: true,
            municipality: true,
            pixelId: true,
            nearestInametStationId: true,
            ggpenNdviBaseline: true,
            slopePct: true,
          },
        },
        productVersion: {
          include: { product: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    })) as PolicyWithRelations[];

    const claims: Array<ReturnType<typeof serializeClaim>> = [];
    const newlyCreatedClaimIds = new Set<string>();
    const exceptions: Array<ReturnType<typeof serializeException>> = [];
    let duplicatesRejected = 0;

    const newlySettledFullPayoutClaims: Array<{
      claim: Claim;
      policy: PolicyWithRelations;
      payoutPct: string;
    }> = [];

    const syntheticMissingDays = this.hasSyntheticFailure(
      clockState.injectedFailuresJson,
      ['DIAS_EM_FALTA', 'MISSING_DAYS'],
    );
    const syntheticInvalidValue = this.hasSyntheticFailure(
      clockState.injectedFailuresJson,
      ['VALOR_INVALIDO', 'INVALID_VALUE'],
    );
    const syntheticConflict = this.hasSyntheticFailure(
      clockState.injectedFailuresJson,
      ['CONFLITO_FONTES'],
    );

    for (const policy of policies) {
      const config = this.climateData.resolveForContract(
        policy.productVersion.configJson as unknown as ProductSchemaConfig,
        policy,
      );
      const targetWindows = dto.windowId
        ? config.windows.filter((w) => w.windowId === dto.windowId)
        : config.windows;

      for (const windowCfg of targetWindows) {
        const phase = dto.settlementPhase ?? SettlementPhase.FINAL_SETTLEMENT;
        const dekadKey =
          phase === SettlementPhase.ADVANCE
            ? dto.dekadKey?.trim() || '2027-02-D2'
            : 'FULL';

        // RN-51: check duplicate claim before re-evaluating
        const existingClaim = await this.prisma.claim.findUnique({
          where: {
            policyId_windowId_settlementPhase_dekadKey: {
              policyId: policy.id,
              windowId: windowCfg.windowId,
              settlementPhase: phase,
              dekadKey,
            },
          },
        });

        if (existingClaim) {
          duplicatesRejected += 1;
          await this.auditService.record(this.prisma, {
            actorId: actor.id ?? null,
            actorRole: actor.role,
            action: 'CLAIM_DUPLICATE_REJECTED',
            entityType: 'Claim',
            entityId: existingClaim.id,
            ruleCode: 'RN-51',
            payloadJson: {
              message:
                'Sinistro duplicado rejeitado por chave única idempotente (RN-51).',
              policyId: policy.id,
              windowId: windowCfg.windowId,
              settlementPhase: phase,
              dekadKey,
            },
          });
          claims.push(serializeClaim(existingClaim));
          continue;
        }

        // ADVANCE phase (RN-95)
        if (phase === SettlementPhase.ADVANCE) {
          if (!config.earlyPayout?.enabled) {
            continue;
          }

          const { fromDate, toDate } = resolveWindowDateRange(
            policy.season,
            windowCfg,
          );
          const p95Series = this.sourcesService.getP95RemainingByDekad(
            policy.farm.pixelId,
            windowCfg.windowId,
          );
          const { dekadIndex, effectiveToDate } =
            resolveDekadP95IndexAndEndDate(
              dekadKey,
              policy.season,
              windowCfg,
              fromDate,
              toDate,
              p95Series.length,
            );
          const decisionCandidates =
            policy.campaignMode === CampaignMode.REPLAY
              ? ['REPLAY_SOURCE', ...fallbackOrder]
              : fallbackOrder;

          let chosenSource: string | null = null;
          let obsRows: SerializedObservation[] = [];
          for (const src of decisionCandidates) {
            if (unavailable.has(src)) {
              continue;
            }
            const found = await this.observationsService.getWindowObservations(
              policy.farm.pixelId,
              src,
              fromDate,
              effectiveToDate,
            );
            if (found.length > 0) {
              chosenSource = src;
              obsRows = found;
              break;
            }
          }

          if (!chosenSource) {
            const anyDecisionUnavailable = decisionCandidates.some((src) =>
              unavailable.has(src),
            );
            const exc = await this.openExceptionOnce(
              policy.id,
              anyDecisionUnavailable
                ? ExceptionReason.FONTE_INDISPONIVEL
                : ExceptionReason.DADOS_INSUFICIENTES,
              {
                policyId: policy.id,
                pixelId: policy.farm.pixelId,
                season: policy.season,
                settlementPhase: phase,
                dekadKey,
                unavailableSources: Array.from(unavailable),
              },
              actor,
              anyDecisionUnavailable ? 'RN-35' : 'RN-33',
            );
            exceptions.push(serializeException(exc));
            continue;
          }

          const validObs = obsRows.filter(
            (o) => o.qualityFlag !== QualityFlag.INVALID,
          );
          if (
            validObs.length === 0 ||
            new Decimal(validObs.length).div(obsRows.length).lt('0.90')
          ) {
            const exc = await this.openExceptionOnce(
              policy.id,
              ExceptionReason.DADOS_INSUFICIENTES,
              {
                policyId: policy.id,
                pixelId: policy.farm.pixelId,
                decisionSourceCode: chosenSource,
                settlementPhase: phase,
                dekadKey,
                receivedRows: obsRows.length,
                validRows: validObs.length,
              },
              actor,
              'RN-33',
            );
            exceptions.push(serializeException(exc));
            continue;
          }

          let accSum = ZERO;
          for (const o of validObs) {
            accSum = accSum.plus(new Decimal(o.valueDecimal));
          }
          const accStr = accSum
            .toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN)
            .toFixed(1);
          const p95Str = p95Series[dekadIndex] ?? '190.0';

          const priorAdvances = await this.prisma.claim.findMany({
            where: {
              policyId: policy.id,
              windowId: windowCfg.windowId,
              settlementPhase: SettlementPhase.ADVANCE,
              status: { in: [ClaimStatus.APROVADO, ClaimStatus.PAGO] },
            },
            select: { netPayableKz: true },
          });
          let alreadyPaidAdvanceDec = ZERO;
          for (const c of priorAdvances) {
            alreadyPaidAdvanceDec = alreadyPaidAdvanceDec.plus(c.netPayableKz);
          }
          const alreadyPaidAdvanceStr = alreadyPaidAdvanceDec
            .toDecimalPlaces(0, Decimal.ROUND_DOWN)
            .toFixed(0);
          const alreadyPaidAdvanceKz = Number.parseInt(
            alreadyPaidAdvanceStr,
            10,
          );

          const adv = evaluateEarlyAdvance(
            windowCfg,
            accStr,
            p95Str,
            String(policy.capitalKz),
            alreadyPaidAdvanceStr,
            dekadKey,
          );

          if (!adv.triggered || new Decimal(adv.advancePayableKz).lte(ZERO)) {
            continue;
          }

          const dailyObsInputs: DailyObsInput[] = obsRows.map((o) => ({
            valueMm: o.valueDecimal,
            observedDate: o.observedDate,
            qualityFlag: o.qualityFlag,
            valid: o.qualityFlag !== QualityFlag.INVALID,
            isDaily: false,
          }));
          const rawSha =
            obsRows[0]?.rawFileSha256 ??
            createHash('sha256')
              .update(`${policy.id}:${chosenSource}:${dekadKey}`)
              .digest('hex');
          const datasetVersion = obsRows[0]?.datasetVersion ?? 'v3.0-2026';

          const receipt = createVerificationReceipt({
            policyNumber: policy.policyNumber,
            productCode: policy.productVersion.product.code,
            productVersion: policy.productVersion.version,
            capitalKz: String(policy.capitalKz),
            windowConfig: windowCfg,
            settlementPhase: 'ADVANCE',
            alreadyPaidKz: String(alreadyPaidAdvanceKz),
            observations: dailyObsInputs,
            dekadKey,
            accumulatedMm: accStr,
            p95RemainingMm: p95Str,
            sourceCode: chosenSource,
            datasetVersion,
            rawFileSha256: rawSha,
            ruleCodesApplied: ['RN-95', 'RN-57', 'RN-96'],
          });

          const explanation = buildExplanation({
            mode: 'ADVANCE',
            crop: config.inametParams.crop,
            regionName: config.inametParams.regionName,
            direction: windowCfg.direction,
            accumulatedMm: accStr,
            p95RemainingMm: p95Str,
            maxPossibleMm: adv.maxPossibleMm,
            triggerMm: windowCfg.triggerT,
            exitMm: windowCfg.exitE,
            indemnityKz: adv.grossGuaranteedKz,
            alreadyPaidKz: String(alreadyPaidAdvanceKz),
            netPayableKz: adv.advancePayableKz,
            capitalKz: String(policy.capitalKz),
            payoutPct: adv.guaranteedPct,
            severityLabel: adv.severityLabel,
            ruleCodes: ['RN-95', 'RN-57'],
            sourceCode: chosenSource,
            datasetHash: rawSha,
          });

          let createdAdv: Claim;
          try {
            createdAdv = await this.prisma.$transaction(
              async (tx) => {
                const c = await tx.claim.create({
                  data: {
                    policyId: policy.id,
                    windowId: windowCfg.windowId,
                    settlementPhase: SettlementPhase.ADVANCE,
                    dekadKey,
                    campaignMode: policy.campaignMode,
                    status: ClaimStatus.APROVADO,
                    ruleCode: 'RN-95',
                    decisionSourceCode: chosenSource,
                    decisionRainfallMm: accStr,
                    payoutPct: adv.guaranteedPct,
                    indemnityKz: Number.parseInt(
                      new Decimal(adv.grossGuaranteedKz)
                        .toDecimalPlaces(0, Decimal.ROUND_DOWN)
                        .toFixed(0),
                      10,
                    ),
                    alreadyPaidAdvanceKz,
                    netPayableKz: Number.parseInt(
                      new Decimal(adv.advancePayableKz)
                        .toDecimalPlaces(0, Decimal.ROUND_DOWN)
                        .toFixed(0),
                      10,
                    ),
                    severityLabel: adv.severityLabel as SeverityLabel,
                    explanationJson: explanation as unknown as Prisma.InputJsonValue,
                    receiptJson: receipt as unknown as Prisma.InputJsonValue,
                    receiptHash: receipt.receiptHash,
                    evaluatedAt: now,
                  },
                });

                await this.auditService.record(tx, {
                  actorId: actor.id ?? null,
                  actorRole: actor.role,
                  action: 'CLAIM_ADVANCE_APPROVED',
                  entityType: 'Claim',
                  entityId: c.id,
                  ruleCode: 'RN-95',
                  payloadJson: {
                    policyId: policy.id,
                    dekadKey,
                    accumulatedMm: accStr,
                    p95RemainingMm: p95Str,
                    netPayableKz: c.netPayableKz,
                    receiptHash: c.receiptHash,
                  },
                });

                return c;
              },
              { maxWait: 15000, timeout: 30000 },
            );
          } catch (err: unknown) {
            const code = (err as { code?: string })?.code;
            if (code === 'P2002') {
              const dup = await this.prisma.claim.findUniqueOrThrow({
                where: {
                  policyId_windowId_settlementPhase_dekadKey: {
                    policyId: policy.id,
                    windowId: windowCfg.windowId,
                    settlementPhase: SettlementPhase.ADVANCE,
                    dekadKey,
                  },
                },
              });
              duplicatesRejected += 1;
              await this.auditService.record(this.prisma, {
                actorId: actor.id ?? null,
                actorRole: actor.role,
                action: 'CLAIM_DUPLICATE_REJECTED',
                entityType: 'Claim',
                entityId: dup.id,
                ruleCode: 'RN-51',
                payloadJson: {
                  message:
                    'Sinistro duplicado rejeitado por concorrência (RN-51).',
                  policyId: policy.id,
                  windowId: windowCfg.windowId,
                  settlementPhase: SettlementPhase.ADVANCE,
                  dekadKey,
                },
              });
              claims.push(serializeClaim(dup));
              continue;
            }
            throw err;
          }

          const serializedAdv = serializeClaim(createdAdv);
          if (new Decimal(createdAdv.netPayableKz).gt(ZERO)) {
            const payRes = await this.paymentsService.createAndDispatchForClaim(
              {
                id: createdAdv.id,
                policyId: policy.id,
                netPayableKz: createdAdv.netPayableKz,
                userId: policy.userId,
                phoneNumber: policy.user.phone,
                policyNumber: policy.policyNumber,
              },
              actor,
            );
            if (payRes && payRes.status === 'CONFIRMADO') {
              serializedAdv.status = ClaimStatus.PAGO;
            }
          }

          claims.push(serializedAdv);
          continue;
        }

        // FINAL_SETTLEMENT phase
        const { fromDate, toDate, expectedDays } = resolveWindowDateRange(
          policy.season,
          windowCfg,
        );

        // RN-50 / Anexo A (R30): a decisão final só se toma no fim da janela + 10 dias
        // (dados consolidados). Antes disso o índice é só estado provisório e nada se paga.
        // O REPLAY reproduz épocas já fechadas e não espera.
        if (policy.campaignMode !== CampaignMode.REPLAY) {
          const decisionDate = finalDecisionDate(toDate);
          if (now.getTime() < Date.parse(`${decisionDate}T00:00:00Z`)) {
            await this.auditService.record(this.prisma, {
              actorId: actor.id ?? null,
              actorRole: actor.role,
              action: 'EVALUATION_WAITING_WINDOW_END',
              entityType: 'Policy',
              entityId: policy.id,
              ruleCode: 'RN-50',
              payloadJson: {
                windowId: windowCfg.windowId,
                windowEnd: toDate,
                decisionDate,
                message: 'A decisão só se toma 10 dias depois do fim do período coberto.',
              },
            });
            continue;
          }
        }

        const decisionCandidates =
          policy.campaignMode === CampaignMode.REPLAY
            ? ['REPLAY_SOURCE', ...fallbackOrder]
            : fallbackOrder;

        let decisionSourceCode: string | null = null;
        let decisionObs: SerializedObservation[] = [];

        for (const src of decisionCandidates) {
          if (unavailable.has(src)) {
            continue;
          }
          const found = await this.observationsService.getWindowObservations(
            policy.farm.pixelId,
            src,
            fromDate,
            toDate,
          );
          if (found.length > 0) {
            decisionSourceCode = src;
            decisionObs = found;
            break;
          }
        }

        if (!decisionSourceCode) {
          const allPrimaryUnavailable = fallbackOrder.every((src) =>
            unavailable.has(src),
          );
          const useFonteIndisponivel =
            allPrimaryUnavailable ||
            decisionCandidates.some((src) => unavailable.has(src));
          const reason = useFonteIndisponivel
            ? ExceptionReason.FONTE_INDISPONIVEL
            : ExceptionReason.DADOS_INSUFICIENTES;
          const ruleCode = useFonteIndisponivel ? 'RN-35' : 'RN-33';

          const exc = await this.openExceptionOnce(
            policy.id,
            reason,
            {
              policyId: policy.id,
              pixelId: policy.farm.pixelId,
              season: policy.season,
              windowId: windowCfg.windowId,
              unavailableSources: Array.from(unavailable),
              message: useFonteIndisponivel
                ? 'Fontes de decisão indisponíveis; ERA5_LAND não promovido para evitar violação de RN-35.'
                : 'Sem observações disponíveis para avaliação da janela (RN-33).',
            },
            actor,
            ruleCode,
          );
          exceptions.push(serializeException(exc));
          continue;
        }

        // Synthetic failure injection for missing days / invalid values
        let workingObs = [...decisionObs];
        if (syntheticMissingDays && workingObs.length > 20) {
          workingObs = workingObs.slice(0, Math.floor(workingObs.length * 0.8));
        }
        if (syntheticInvalidValue && workingObs.length > 0) {
          workingObs = workingObs.map((o, idx) =>
            idx < Math.ceil(workingObs.length * 0.15)
              ? { ...o, qualityFlag: QualityFlag.INVALID, valueDecimal: '-5.0' }
              : o,
          );
        }

        // For REPLAY_SOURCE dekadal rows (12 rows across season), pass expectedDays = workingObs.length
        // when <= 12 rows represent dekads; for daily series, pass exact calendar expectedDays (121/122).
        const isReplayDekadalSeries =
          decisionSourceCode === 'REPLAY_SOURCE' && workingObs.length <= 12;
        const effectiveExpectedDays = isReplayDekadalSeries
          ? workingObs.length
          : expectedDays;

        const dailyObsInputs: DailyObsInput[] = workingObs.map((o) => ({
          valueMm: o.valueDecimal,
          observedDate: o.observedDate,
          qualityFlag: o.qualityFlag,
          valid: o.qualityFlag !== QualityFlag.INVALID,
          isDaily: !isReplayDekadalSeries,
        }));

        // Prior approved advances for RN-95 deduction
        const priorAdvances = await this.prisma.claim.findMany({
          where: {
            policyId: policy.id,
            windowId: windowCfg.windowId,
            settlementPhase: SettlementPhase.ADVANCE,
            status: { in: [ClaimStatus.APROVADO, ClaimStatus.PAGO] },
          },
          select: { netPayableKz: true },
        });
        let alreadyPaidAdvanceDec = ZERO;
        for (const c of priorAdvances) {
          alreadyPaidAdvanceDec = alreadyPaidAdvanceDec.plus(c.netPayableKz);
        }
        const alreadyPaidAdvanceStr = alreadyPaidAdvanceDec
          .toDecimalPlaces(0, Decimal.ROUND_DOWN)
          .toFixed(0);
        const alreadyPaidAdvanceKz = Number.parseInt(
          alreadyPaidAdvanceStr,
          10,
        );

        const effectiveSettlementModel =
          config.settlementModel ?? policy.productVersion.settlementModel;
        const effectiveDeductiblePct =
          windowCfg.deductiblePct ?? config.deductiblePct;

        let evalRes;
        try {
          evalRes = evaluateWindow(
            windowCfg,
            dailyObsInputs,
            String(policy.capitalKz),
            String(alreadyPaidAdvanceKz),
            effectiveExpectedDays,
            {
              settlementModel: effectiveSettlementModel,
              deductiblePct: effectiveDeductiblePct,
            },
          );
        } catch (err) {
          if (err instanceof EngineRuleError && err.rule === 'RN-33') {
            const exc = await this.openExceptionOnce(
              policy.id,
              ExceptionReason.DADOS_INSUFICIENTES,
              {
                policyId: policy.id,
                pixelId: policy.farm.pixelId,
                decisionSourceCode,
                expectedDays: effectiveExpectedDays,
                receivedRows: workingObs.length,
                error: err.message,
              },
              actor,
              'RN-33',
            );
            exceptions.push(serializeException(exc));
            continue;
          }
          throw err;
        }

        // RN-34: CHIRPS_V3_PRELIM inside [0.9*T, 1.1*T] waits for CHIRPS_V3_FINAL
        const decisionRainfallDec = new Decimal(evalRes.observedRainfallMm);
        if (
          decisionSourceCode === 'CHIRPS_V3_PRELIM' &&
          isWithinPrelimUncertaintyBand(decisionRainfallDec, windowCfg)
        ) {
          await this.auditService.record(this.prisma, {
            actorId: actor.id ?? null,
            actorRole: actor.role,
            action: 'EVALUATION_WAITING_CHIRPS_FINAL',
            entityType: 'Policy',
            entityId: policy.id,
            ruleCode: 'RN-34',
            payloadJson: {
              decisionSourceCode,
              observedRainfallMm: evalRes.observedRainfallMm,
              triggerT: windowCfg.triggerT,
              message:
                'Valor preliminar dentro da banda de incerteza ±10%; aguarda CHIRPS_V3_FINAL.',
            },
          });
          continue;
        }

        // Confirmation source (ERA5_LAND) & RN-36 conflict check
        let confirmationSourceCode: string | null = null;
        let confirmationRainfallMm: string | null = null;
        let hasConflict = syntheticConflict;
        // Anexo R35/R42: em janelas em % da normal o conflito mede-se em p.p. de I, não em mm.
        let indexConflict: IndexConflictResult | null = null;

        if (!unavailable.has('ERA5_LAND')) {
          const confirmObs = await this.observationsService.getWindowObservations(
            policy.farm.pixelId,
            'ERA5_LAND',
            fromDate,
            toDate,
          );
          if (confirmObs.length > 0) {
            const validConfirm = confirmObs.filter(
              (o) => o.qualityFlag !== QualityFlag.INVALID,
            );
            if (
              validConfirm.length > 0 &&
              new Decimal(validConfirm.length).div(expectedDays).gte('0.90')
            ) {
              let confSum = ZERO;
              for (const o of validConfirm) {
                confSum = confSum.plus(new Decimal(o.valueDecimal));
              }
              const confDec = confSum.toDecimalPlaces(
                1,
                Decimal.ROUND_HALF_EVEN,
              );
              confirmationSourceCode = 'ERA5_LAND';
              confirmationRainfallMm = confDec.toFixed(1);

              if (windowCfg.indexBasis === 'PERCENT_OF_NORMAL' && windowCfg.normalMm) {
                indexConflict = detectIndexConflictPp(
                  evalRes.observedRainfallMm,
                  confirmationRainfallMm,
                  windowCfg.normalMm,
                  windowCfg.sourceConflictPp,
                  {
                    confirmationNormalMm: windowCfg.confirmationNormalMm,
                    direction: windowCfg.direction === 'AMBOS' ? undefined : windowCfg.direction,
                    tiers: windowCfg.indexTiers,
                  },
                );
                if (indexConflict.requiresOperator) {
                  hasConflict = true;
                }
              } else if (
                detectStrictConflictRn36(
                  decisionRainfallDec,
                  confDec,
                  windowCfg,
                  conflictDeltaMm,
                )
              ) {
                hasConflict = true;
              }
            }
          }
        }

        const rawSha =
          workingObs[0]?.rawFileSha256 ??
          createHash('sha256')
            .update(`${policy.id}:${decisionSourceCode}:${policy.season}`)
            .digest('hex');
        const datasetVersion = workingObs[0]?.datasetVersion ?? 'v3.0-2026';

        const ruleCodesApplied = [...evalRes.ruleCodesApplied, 'RN-96'];
        if (hasConflict) {
          ruleCodesApplied.push('RN-36');
          if (indexConflict?.requiresOperator) {
            ruleCodesApplied.push('R35');
          }
        }

        const receipt = createVerificationReceipt({
          policyNumber: policy.policyNumber,
          productCode: policy.productVersion.product.code,
          productVersion: policy.productVersion.version,
          capitalKz: String(policy.capitalKz),
          windowConfig: windowCfg,
          settlementPhase: 'FINAL_SETTLEMENT',
          alreadyPaidKz: String(alreadyPaidAdvanceKz),
          observations: dailyObsInputs,
          expectedDays: effectiveExpectedDays,
          settlementModel: effectiveSettlementModel,
          deductiblePct: effectiveDeductiblePct,
          sourceCode: decisionSourceCode,
          datasetVersion,
          rawFileSha256: rawSha,
          ruleCodesApplied,
        });

        const explanation = buildExplanation({
          mode: 'FINAL_SETTLEMENT',
          crop: config.inametParams.crop,
          regionName: config.inametParams.regionName,
          direction: windowCfg.direction,
          observedMm: evalRes.observedRainfallMm,
          triggerMm: windowCfg.triggerT,
          exitMm: windowCfg.exitE,
          excessTriggerMm: windowCfg.excessTriggerT,
          excessExitMm: windowCfg.excessExitE,
          indemnityKz: evalRes.indemnityKz,
          alreadyPaidKz: String(alreadyPaidAdvanceKz),
          netPayableKz: evalRes.netPayableKz,
          capitalKz: String(policy.capitalKz),
          payoutPct: evalRes.payoutPct,
          severityLabel: evalRes.severityLabel,
          ruleCodes: ruleCodesApplied,
          sourceCode: decisionSourceCode,
          datasetHash: rawSha,
        });

        // Second Opinion evaluation (RN-85) — NEVER alters payout values
        const secondOpinion = await this.evaluateSecondOpinion(
          policy,
          fromDate,
          toDate,
        );
        const indemnityDec = new Decimal(evalRes.indemnityKz);
        const triggersSecondOpinion =
          indemnityDec.eq(ZERO) &&
          secondOpinion.stressCount >= secondOpinion.thresholdK;

        // RN-88: resultado da estação vizinha (só informa; não muda o valor).
        const nbRisk = await this.neighbourBasisRisk(policy, windowCfg.windowId, evalRes.payoutPct, {
          fromDate,
          toDate,
          expectedDays: effectiveExpectedDays,
          sourceCode: decisionSourceCode,
        });

        const initialStatus = hasConflict
          ? ClaimStatus.EM_ANALISE
          : ClaimStatus.APROVADO;
        const claimRuleCode = hasConflict
          ? 'RN-36'
          : triggersSecondOpinion
            ? 'RN-85'
            : indemnityDec.gt(ZERO)
              ? 'RN-50'
              : 'RN-56';

        let createdClaim: Claim;
        try {
          createdClaim = await this.prisma.$transaction(
            async (tx) => {
              const c = await tx.claim.create({
                data: {
                  policyId: policy.id,
                  windowId: windowCfg.windowId,
                  settlementPhase: SettlementPhase.FINAL_SETTLEMENT,
                  dekadKey: 'FULL',
                  campaignMode: policy.campaignMode,
                  status: initialStatus,
                  ruleCode: claimRuleCode,
                  decisionSourceCode,
                  decisionRainfallMm: evalRes.observedRainfallMm,
                  confirmationSourceCode,
                  confirmationRainfallMm,
                  ...(nbRisk
                    ? {
                        neighbourStationId: nbRisk.neighbourStationId,
                        neighbourRainfallMm: nbRisk.neighbourRainfallMm,
                        neighbourPayoutPct: nbRisk.neighbourPayoutPct,
                        basisRiskQuadrant: nbRisk.basisRiskQuadrant,
                      }
                    : {}),
                  payoutPct: evalRes.payoutPct,
                  indemnityKz: Number.parseInt(
                    indemnityDec
                      .toDecimalPlaces(0, Decimal.ROUND_DOWN)
                      .toFixed(0),
                    10,
                  ),
                  alreadyPaidAdvanceKz,
                  netPayableKz: Number.parseInt(
                    new Decimal(evalRes.netPayableKz)
                      .toDecimalPlaces(0, Decimal.ROUND_DOWN)
                      .toFixed(0),
                    10,
                  ),
                  severityLabel: evalRes.severityLabel as SeverityLabel,
                  explanationJson: explanation as unknown as Prisma.InputJsonValue,
                  receiptJson: receipt as unknown as Prisma.InputJsonValue,
                  receiptHash: receipt.receiptHash,
                  evaluatedAt: now,
                },
              });

              await this.auditService.record(tx, {
                actorId: actor.id ?? null,
                actorRole: actor.role,
                action: hasConflict
                  ? 'CLAIM_CONFLICT_DETECTED'
                  : 'CLAIM_EVALUATED',
                entityType: 'Claim',
                entityId: c.id,
                ruleCode: claimRuleCode,
                payloadJson: {
                  policyId: policy.id,
                  windowId: windowCfg.windowId,
                  decisionSourceCode,
                  decisionRainfallMm: evalRes.observedRainfallMm,
                  confirmationSourceCode,
                  confirmationRainfallMm,
                  indemnityKz: c.indemnityKz,
                  netPayableKz: c.netPayableKz,
                  status: c.status,
                  receiptHash: c.receiptHash,
                },
              });

              return c;
            },
            { maxWait: 15000, timeout: 30000 },
          );
        } catch (err: unknown) {
          const code = (err as { code?: string })?.code;
          if (code === 'P2002') {
            const dup = await this.prisma.claim.findUniqueOrThrow({
              where: {
                policyId_windowId_settlementPhase_dekadKey: {
                  policyId: policy.id,
                  windowId: windowCfg.windowId,
                  settlementPhase: SettlementPhase.FINAL_SETTLEMENT,
                  dekadKey: 'FULL',
                },
              },
            });
            duplicatesRejected += 1;
            await this.auditService.record(this.prisma, {
              actorId: actor.id ?? null,
              actorRole: actor.role,
              action: 'CLAIM_DUPLICATE_REJECTED',
              entityType: 'Claim',
              entityId: dup.id,
              ruleCode: 'RN-51',
              payloadJson: {
                message:
                  'Sinistro duplicado rejeitado por concorrência (RN-51).',
                policyId: policy.id,
                windowId: windowCfg.windowId,
              },
            });
            claims.push(serializeClaim(dup));
            continue;
          }
          throw err;
        }

        if (nbRisk && !hasConflict) {
          const brExc = await this.openBasisRiskException(
            policy,
            createdClaim,
            windowCfg.windowId,
            evalRes.observedRainfallMm,
            nbRisk,
            actor,
          );
          if (brExc) {
            exceptions.push(serializeException(brExc));
          }
        }

        if (hasConflict) {
          const confExc = await this.openExceptionOnce(
            policy.id,
            ExceptionReason.CONFLITO_FONTES,
            {
              policyId: policy.id,
              claimId: createdClaim.id,
              decisionSourceCode,
              decisionRainfallMm: evalRes.observedRainfallMm,
              confirmationSourceCode: confirmationSourceCode ?? 'ERA5_LAND',
              confirmationRainfallMm,
              triggerT: windowCfg.triggerT,
              excessTriggerT: windowCfg.excessTriggerT ?? null,
              deltaMm: conflictDeltaMm.toFixed(1),
              syntheticConflict,
              ruleCode: 'RN-36',
              // R35/R42: presente só nas janelas em % da normal.
              ...(indexConflict
                ? {
                    indexRule: 'R35',
                    decisionIndexPct: indexConflict.decisionIndexPct,
                    confirmationIndexPct: indexConflict.confirmationIndexPct,
                    differencePp: indexConflict.differencePp,
                    thresholdPp: indexConflict.thresholdPp,
                    decisionPayoutPct: indexConflict.decisionPayoutPct ?? null,
                    confirmationPayoutPct: indexConflict.confirmationPayoutPct ?? null,
                  }
                : {}),
            },
            actor,
            'RN-36',
            createdClaim.id,
          );
          exceptions.push(serializeException(confExc));
        }

        if (triggersSecondOpinion) {
          const soExc = await this.openExceptionOnce(
            policy.id,
            ExceptionReason.SEGUNDA_OPINIAO,
            {
              ...secondOpinion,
              policyId: policy.id,
              claimId: createdClaim.id,
              decisionRainfallMm: evalRes.observedRainfallMm,
              triggerT: windowCfg.triggerT,
              neverAltersPayout: true,
              ruleCode: 'RN-85',
            },
            actor,
            'RN-85',
            createdClaim.id,
          );
          exceptions.push(serializeException(soExc));
        }

        if (new Decimal(evalRes.payoutPct).gte(100) && !hasConflict) {
          newlySettledFullPayoutClaims.push({
            claim: createdClaim,
            policy,
            payoutPct: evalRes.payoutPct,
          });
        }

        newlyCreatedClaimIds.add(createdClaim.id);
        claims.push(serializeClaim(createdClaim));
      }
    }

    // RN-54: Portfolio cap check ONLY on batch runs (!dto.policyId)
    const portfolioCapClaimIds = new Set<string>();
    if (isBatchPortfolioRun && newlySettledFullPayoutClaims.length >= 2) {
      const targetMode = dto.campaignMode ?? policies[0]?.campaignMode;
      const totalActivePolicies = await this.prisma.policy.count({
        where: {
          status: PolicyStatus.ACTIVA,
          ...(targetMode ? { campaignMode: targetMode } : {}),
          ...(dto.season ? { season: dto.season.trim() } : {}),
        },
      });
      const fullCount = newlySettledFullPayoutClaims.length;
      if (
        totalActivePolicies > 0 &&
        new Decimal(fullCount).div(totalActivePolicies).gt(PORTFOLIO_CAP_RATIO)
      ) {
        const ratioStr = new Decimal(fullCount)
          .div(totalActivePolicies)
          .toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN)
          .toString();

        for (const item of newlySettledFullPayoutClaims) {
          portfolioCapClaimIds.add(item.claim.id);
          await this.prisma.claim.update({
            where: { id: item.claim.id },
            data: { status: ClaimStatus.EM_ANALISE, ruleCode: 'RN-54' },
          });

          const capExc = await this.openExceptionOnce(
            item.policy.id,
            ExceptionReason.LIMITE_CARTEIRA,
            {
              policyId: item.policy.id,
              claimId: item.claim.id,
              fullPayoutPoliciesCount: fullCount,
              totalActivePolicies,
              ratio: ratioStr,
              thresholdRatio: '0.30',
              ruleCode: 'RN-54',
            },
            actor,
            'RN-54',
            item.claim.id,
          );
          exceptions.push(serializeException(capExc));

          const idx = claims.findIndex((c) => c.id === item.claim.id);
          if (idx >= 0) {
            claims[idx] = {
              ...claims[idx],
              status: ClaimStatus.EM_ANALISE,
              ruleCode: 'RN-54',
            };
          }
        }
      }
    }

    // Post-commit payment dispatch for approved FINAL_SETTLEMENT claims not held by RN-36 / RN-54
    for (const claimItem of claims) {
      if (!newlyCreatedClaimIds.has(claimItem.id)) {
        continue;
      }
      if (
        claimItem.settlementPhase === SettlementPhase.FINAL_SETTLEMENT &&
        claimItem.status === ClaimStatus.APROVADO &&
        new Decimal(claimItem.netPayableKz).gt(ZERO) &&
        !portfolioCapClaimIds.has(claimItem.id)
      ) {
        const policyRef = policies.find((p) => p.id === claimItem.policyId);
        const payRes = await this.paymentsService.createAndDispatchForClaim(
          {
            id: claimItem.id,
            policyId: claimItem.policyId,
            netPayableKz: claimItem.netPayableKz,
            userId: policyRef?.userId,
            phoneNumber: policyRef?.user?.phone ?? null,
            policyNumber: policyRef?.policyNumber,
          },
          actor,
        );
        if (payRes && payRes.status === 'CONFIRMADO') {
          claimItem.status = ClaimStatus.PAGO;
        }
      } else if (
        claimItem.settlementPhase === SettlementPhase.FINAL_SETTLEMENT &&
        claimItem.status === ClaimStatus.APROVADO &&
        new Decimal(claimItem.netPayableKz).eq(ZERO) &&
        !portfolioCapClaimIds.has(claimItem.id)
      ) {
        const policyRef = policies.find((p) => p.id === claimItem.policyId);
        if (policyRef) {
          await this.notificationsService.sendClientNotification({
            userId: policyRef.userId,
            policyId: policyRef.id,
            channel: NotificationChannel.IN_APP,
            phoneNumber: policyRef.user.phone,
            messageType: 'SEASON_COMPLETED_NO_PAYOUT',
            summaryText: `Epoca concluida para a apolice ${policyRef.policyNumber}: chuva medida de ${claimItem.decisionRainfallMm} mm, sem lugar a pagamento.`,
            payloadJson: {
              claimId: claimItem.id,
              decisionRainfallMm: claimItem.decisionRainfallMm,
            },
          });
        }
      }
    }

    return {
      evaluatedPolicies: policies.length,
      claims,
      exceptions,
      duplicatesRejected,
      clockMode: clockState.mode,
    };
  }

  async evaluateReplayAdvance(
    policyId: string,
    dekadKey: string,
    accumulatedMm: string,
    p95RemainingMm: string,
    actor: EvaluationActor = { role: 'MANAGER' },
  ) {
    const policy = (await this.prisma.policy.findUnique({
      where: { id: policyId },
      include: {
        user: { select: { id: true, name: true, phone: true } },
        farm: {
          select: {
            id: true,
            name: true,
            province: true,
            municipality: true,
            pixelId: true,
            nearestInametStationId: true,
            ggpenNdviBaseline: true,
            slopePct: true,
          },
        },
        productVersion: {
          include: { product: true },
        },
      },
    })) as PolicyWithRelations | null;

    if (!policy) {
      throw new RuleException(
        'POLICY_NOT_FOUND',
        'Apólice REPLAY não encontrada.',
        'RN-91',
        HttpStatus.NOT_FOUND,
      );
    }

    const config = this.climateData.resolveForContract(
      policy.productVersion.configJson as unknown as ProductSchemaConfig,
      policy,
    );
    const windowCfg = config.windows[0];
    if (!config.earlyPayout?.enabled) {
      return null;
    }
    // RN-93: com uma falha injectada não há adiantamento; a liquidação final abre a excepção certa.
    const advFailures = await this.replayInjectedFailures();
    if (advFailures.unavailableSources.length > 0 || advFailures.missingOrInvalid || advFailures.conflict) {
      return null;
    }

    const existing = await this.prisma.claim.findUnique({
      where: {
        policyId_windowId_settlementPhase_dekadKey: {
          policyId: policy.id,
          windowId: windowCfg.windowId,
          settlementPhase: SettlementPhase.ADVANCE,
          dekadKey,
        },
      },
    });
    if (existing) {
      return serializeClaim(existing);
    }

    const priorAdvances = await this.prisma.claim.findMany({
      where: {
        policyId: policy.id,
        windowId: windowCfg.windowId,
        settlementPhase: SettlementPhase.ADVANCE,
        status: { in: [ClaimStatus.APROVADO, ClaimStatus.PAGO] },
      },
      select: { netPayableKz: true },
    });
    let alreadyPaidAdvanceDec = ZERO;
    for (const c of priorAdvances) {
      alreadyPaidAdvanceDec = alreadyPaidAdvanceDec.plus(c.netPayableKz);
    }
    const alreadyPaidAdvanceStr = alreadyPaidAdvanceDec
      .toDecimalPlaces(0, Decimal.ROUND_DOWN)
      .toFixed(0);
    const alreadyPaidAdvanceKz = Number.parseInt(alreadyPaidAdvanceStr, 10);

    const adv = evaluateEarlyAdvance(
      windowCfg,
      accumulatedMm,
      p95RemainingMm,
      String(policy.capitalKz),
      alreadyPaidAdvanceStr,
      dekadKey,
    );

    if (!adv.triggered || new Decimal(adv.advancePayableKz).lte(ZERO)) {
      return null;
    }

    const now = await this.clockService.now();
    const rawSha = createHash('sha256')
      .update(`REPLAY:${policy.season}:${dekadKey}:${accumulatedMm}`)
      .digest('hex');

    const receipt = createVerificationReceipt({
      policyNumber: policy.policyNumber,
      productCode: policy.productVersion.product.code,
      productVersion: policy.productVersion.version,
      capitalKz: String(policy.capitalKz),
      windowConfig: windowCfg,
      settlementPhase: 'ADVANCE',
      alreadyPaidKz: alreadyPaidAdvanceStr,
      observations: [
        { valueMm: accumulatedMm, valid: true, isDaily: false },
      ],
      dekadKey,
      accumulatedMm,
      p95RemainingMm,
      sourceCode: 'REPLAY_SOURCE',
      datasetVersion: `replay-${policy.season.replace('/', '_')}`,
      rawFileSha256: rawSha,
      ruleCodesApplied: ['RN-95', 'RN-57', 'RN-96'],
    });

    const explanation = buildExplanation({
      mode: 'ADVANCE',
      crop: config.inametParams.crop,
      regionName: config.inametParams.regionName,
      direction: windowCfg.direction,
      accumulatedMm,
      p95RemainingMm,
      maxPossibleMm: adv.maxPossibleMm,
      triggerMm: windowCfg.triggerT,
      exitMm: windowCfg.exitE,
      indemnityKz: adv.grossGuaranteedKz,
      alreadyPaidKz: alreadyPaidAdvanceStr,
      netPayableKz: adv.advancePayableKz,
      capitalKz: String(policy.capitalKz),
      payoutPct: adv.guaranteedPct,
      severityLabel: adv.severityLabel,
      ruleCodes: ['RN-95', 'RN-57'],
      sourceCode: 'REPLAY_SOURCE',
      datasetHash: rawSha,
    });

    let created: Claim;
    try {
      created = await this.prisma.$transaction(
        async (tx) => {
          const c = await tx.claim.create({
            data: {
              policyId: policy.id,
              windowId: windowCfg.windowId,
              settlementPhase: SettlementPhase.ADVANCE,
              dekadKey,
              campaignMode: CampaignMode.REPLAY,
              status: ClaimStatus.APROVADO,
              ruleCode: 'RN-95',
              decisionSourceCode: 'REPLAY_SOURCE',
              decisionRainfallMm: accumulatedMm,
              payoutPct: adv.guaranteedPct,
              indemnityKz: Number.parseInt(
                new Decimal(adv.grossGuaranteedKz)
                  .toDecimalPlaces(0, Decimal.ROUND_DOWN)
                  .toFixed(0),
                10,
              ),
              alreadyPaidAdvanceKz,
              netPayableKz: Number.parseInt(
                new Decimal(adv.advancePayableKz)
                  .toDecimalPlaces(0, Decimal.ROUND_DOWN)
                  .toFixed(0),
                10,
              ),
              severityLabel: adv.severityLabel as SeverityLabel,
              explanationJson: explanation as unknown as Prisma.InputJsonValue,
              receiptJson: receipt as unknown as Prisma.InputJsonValue,
              receiptHash: receipt.receiptHash,
              evaluatedAt: now,
            },
          });

          await this.auditService.record(tx, {
            actorId: actor.id ?? null,
            actorRole: actor.role,
            action: 'REPLAY_ADVANCE_CREATED',
            entityType: 'Claim',
            entityId: c.id,
            ruleCode: 'RN-95',
            payloadJson: {
              policyId: policy.id,
              season: policy.season,
              dekadKey,
              accumulatedMm,
              p95RemainingMm,
              netPayableKz: c.netPayableKz,
            },
          });

          return c;
        },
        { maxWait: 15000, timeout: 30000 },
      );
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === 'P2002') {
        const dup = await this.prisma.claim.findUniqueOrThrow({
          where: {
            policyId_windowId_settlementPhase_dekadKey: {
              policyId: policy.id,
              windowId: windowCfg.windowId,
              settlementPhase: SettlementPhase.ADVANCE,
              dekadKey,
            },
          },
        });
        await this.auditService.record(this.prisma, {
          actorId: actor.id ?? null,
          actorRole: actor.role,
          action: 'CLAIM_DUPLICATE_REJECTED',
          entityType: 'Claim',
          entityId: dup.id,
          ruleCode: 'RN-51',
          payloadJson: {
            message: 'Sinistro duplicado rejeitado por concorrência (RN-51).',
            policyId: policy.id,
            windowId: windowCfg.windowId,
            settlementPhase: SettlementPhase.ADVANCE,
            dekadKey,
          },
        });
        return serializeClaim(dup);
      }
      throw err;
    }

    if (created.netPayableKz > 0) {
      await this.paymentsService.createAndDispatchForClaim(
        {
          id: created.id,
          policyId: policy.id,
          netPayableKz: created.netPayableKz,
          userId: policy.userId,
          phoneNumber: policy.user.phone,
          policyNumber: policy.policyNumber,
        },
        actor,
      );
    }

    const refreshed = await this.prisma.claim.findUnique({
      where: { id: created.id },
    });
    return serializeClaim(refreshed ?? created);
  }

  async evaluateReplayFinal(
    policyId: string,
    replayRows: ReplayDekadRow[],
    actor: EvaluationActor = { role: 'MANAGER' },
  ) {
    const policy = (await this.prisma.policy.findUnique({
      where: { id: policyId },
      include: {
        user: { select: { id: true, name: true, phone: true } },
        farm: {
          select: {
            id: true,
            name: true,
            province: true,
            municipality: true,
            pixelId: true,
            nearestInametStationId: true,
            ggpenNdviBaseline: true,
            slopePct: true,
          },
        },
        productVersion: {
          include: { product: true },
        },
      },
    })) as PolicyWithRelations | null;

    if (!policy) {
      throw new RuleException(
        'POLICY_NOT_FOUND',
        'Apólice REPLAY não encontrada.',
        'RN-91',
        HttpStatus.NOT_FOUND,
      );
    }

    const config = this.climateData.resolveForContract(
      policy.productVersion.configJson as unknown as ProductSchemaConfig,
      policy,
    );
    const windowCfg = config.windows[0];

    const existing = await this.prisma.claim.findUnique({
      where: {
        policyId_windowId_settlementPhase_dekadKey: {
          policyId: policy.id,
          windowId: windowCfg.windowId,
          settlementPhase: SettlementPhase.FINAL_SETTLEMENT,
          dekadKey: 'FULL',
        },
      },
    });
    if (existing) {
      return serializeClaim(existing);
    }

    // RN-93: falhas injectadas também valem na réplica.
    const failures = await this.replayInjectedFailures();
    if (failures.unavailableSources.length > 0) {
      await this.openExceptionOnce(
        policy.id,
        ExceptionReason.FONTE_INDISPONIVEL,
        {
          policyId: policy.id,
          season: policy.season,
          windowId: windowCfg.windowId,
          unavailableSources: failures.unavailableSources,
          simulated: true,
          message: 'Fonte de decisão indisponível: sem decisão nem pagamento até a fonte voltar (RN-35).',
        },
        actor,
        'RN-35',
      );
      return null;
    }
    if (failures.missingOrInvalid) {
      await this.openExceptionOnce(
        policy.id,
        ExceptionReason.DADOS_INSUFICIENTES,
        {
          policyId: policy.id,
          season: policy.season,
          windowId: windowCfg.windowId,
          simulated: true,
          message: 'Dias em falta ou valores inválidos na série da estação: sem pagamento automático (RN-33).',
        },
        actor,
        'RN-33',
      );
      return null;
    }

    const priorAdvances = await this.prisma.claim.findMany({
      where: {
        policyId: policy.id,
        windowId: windowCfg.windowId,
        settlementPhase: SettlementPhase.ADVANCE,
        status: { in: [ClaimStatus.APROVADO, ClaimStatus.PAGO] },
      },
      select: { netPayableKz: true },
    });
    let alreadyPaidAdvanceDec = ZERO;
    for (const c of priorAdvances) {
      alreadyPaidAdvanceDec = alreadyPaidAdvanceDec.plus(c.netPayableKz);
    }
    const alreadyPaidAdvanceStr = alreadyPaidAdvanceDec
      .toDecimalPlaces(0, Decimal.ROUND_DOWN)
      .toFixed(0);
    const alreadyPaidAdvanceKz = Number.parseInt(alreadyPaidAdvanceStr, 10);

    const obsInputs: DailyObsInput[] = replayRows.map((r) => ({
      valueMm: r.rainfallMm,
      observedDate: r.dekadEnd,
      qualityFlag: QualityFlag.SIMULATED,
      valid: true,
      isDaily: false,
    }));

    const evalRes = evaluateWindow(
      windowCfg,
      obsInputs,
      String(policy.capitalKz),
      alreadyPaidAdvanceStr,
      replayRows.length,
      {
        settlementModel: config.settlementModel,
        deductiblePct: windowCfg.deductiblePct ?? config.deductiblePct,
      },
    );

    const now = await this.clockService.now();
    const rawSha = createHash('sha256')
      .update(`REPLAY:${policy.season}:FINAL:${evalRes.observedRainfallMm}`)
      .digest('hex');

    const receipt = createVerificationReceipt({
      policyNumber: policy.policyNumber,
      productCode: policy.productVersion.product.code,
      productVersion: policy.productVersion.version,
      capitalKz: String(policy.capitalKz),
      windowConfig: windowCfg,
      settlementPhase: 'FINAL_SETTLEMENT',
      alreadyPaidKz: alreadyPaidAdvanceStr,
      observations: obsInputs,
      expectedDays: replayRows.length,
      settlementModel: config.settlementModel,
      deductiblePct: windowCfg.deductiblePct ?? config.deductiblePct,
      sourceCode: 'REPLAY_SOURCE',
      datasetVersion: `replay-${policy.season.replace('/', '_')}`,
      rawFileSha256: rawSha,
      ruleCodesApplied: [...evalRes.ruleCodesApplied, 'RN-96'],
    });

    const explanation = buildExplanation({
      mode: 'FINAL_SETTLEMENT',
      crop: config.inametParams.crop,
      regionName: config.inametParams.regionName,
      direction: windowCfg.direction,
      observedMm: evalRes.observedRainfallMm,
      triggerMm: windowCfg.triggerT,
      exitMm: windowCfg.exitE,
      indemnityKz: evalRes.indemnityKz,
      alreadyPaidKz: alreadyPaidAdvanceStr,
      netPayableKz: evalRes.netPayableKz,
      capitalKz: String(policy.capitalKz),
      payoutPct: evalRes.payoutPct,
      severityLabel: evalRes.severityLabel,
      ruleCodes: [...evalRes.ruleCodesApplied, 'RN-96'],
      sourceCode: 'REPLAY_SOURCE',
      datasetHash: rawSha,
    });

    const indemnityDec = new Decimal(evalRes.indemnityKz);
    // RN-88: estação vizinha (só informa).
    const nbRisk = await this.neighbourBasisRisk(policy, windowCfg.windowId, evalRes.payoutPct, {
      fromDate: '',
      toDate: '',
      expectedDays: 0,
      sourceCode: 'REPLAY_SOURCE',
    });
    // Conflito simulado (RN-36): a confirmação difere da decisão além da tolerância; o caso vai ao Operador
    // e nada se paga até ele decidir. O valor da confirmação é simulado e fica marcado como tal.
    const confirmationRainfallMm = failures.conflict
      ? new Decimal(evalRes.observedRainfallMm).mul('1.25').toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1)
      : null;
    let created: Claim;
    try {
      created = await this.prisma.$transaction(
        async (tx) => {
          const c = await tx.claim.create({
            data: {
              policyId: policy.id,
              windowId: windowCfg.windowId,
              settlementPhase: SettlementPhase.FINAL_SETTLEMENT,
              dekadKey: 'FULL',
              campaignMode: CampaignMode.REPLAY,
              status: failures.conflict ? ClaimStatus.EM_ANALISE : ClaimStatus.APROVADO,
              ruleCode: failures.conflict ? 'RN-36' : indemnityDec.gt(ZERO) ? 'RN-50' : 'RN-56',
              decisionSourceCode: 'REPLAY_SOURCE',
              decisionRainfallMm: evalRes.observedRainfallMm,
              confirmationSourceCode: failures.conflict ? 'ERA5_LAND' : null,
              confirmationRainfallMm,
              ...(nbRisk
                ? {
                    neighbourStationId: nbRisk.neighbourStationId,
                    neighbourRainfallMm: nbRisk.neighbourRainfallMm,
                    neighbourPayoutPct: nbRisk.neighbourPayoutPct,
                    basisRiskQuadrant: nbRisk.basisRiskQuadrant,
                  }
                : {}),
              payoutPct: evalRes.payoutPct,
              indemnityKz: Number.parseInt(
                indemnityDec.toDecimalPlaces(0, Decimal.ROUND_DOWN).toFixed(0),
                10,
              ),
              alreadyPaidAdvanceKz,
              netPayableKz: Number.parseInt(
                new Decimal(evalRes.netPayableKz)
                  .toDecimalPlaces(0, Decimal.ROUND_DOWN)
                  .toFixed(0),
                10,
              ),
              severityLabel: evalRes.severityLabel as SeverityLabel,
              explanationJson: explanation as unknown as Prisma.InputJsonValue,
              receiptJson: receipt as unknown as Prisma.InputJsonValue,
              receiptHash: receipt.receiptHash,
              evaluatedAt: now,
            },
          });

          await this.auditService.record(tx, {
            actorId: actor.id ?? null,
            actorRole: actor.role,
            action: 'REPLAY_FINAL_SETTLED',
            entityType: 'Claim',
            entityId: c.id,
            ruleCode: c.ruleCode,
            payloadJson: {
              policyId: policy.id,
              season: policy.season,
              observedRainfallMm: evalRes.observedRainfallMm,
              indemnityKz: c.indemnityKz,
              alreadyPaidAdvanceKz,
              netPayableKz: c.netPayableKz,
            },
          });

          return c;
        },
        { maxWait: 15000, timeout: 30000 },
      );
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === 'P2002') {
        const dup = await this.prisma.claim.findUniqueOrThrow({
          where: {
            policyId_windowId_settlementPhase_dekadKey: {
              policyId: policy.id,
              windowId: windowCfg.windowId,
              settlementPhase: SettlementPhase.FINAL_SETTLEMENT,
              dekadKey: 'FULL',
            },
          },
        });
        await this.auditService.record(this.prisma, {
          actorId: actor.id ?? null,
          actorRole: actor.role,
          action: 'CLAIM_DUPLICATE_REJECTED',
          entityType: 'Claim',
          entityId: dup.id,
          ruleCode: 'RN-51',
          payloadJson: {
            message: 'Sinistro duplicado rejeitado por concorrência (RN-51).',
            policyId: policy.id,
            windowId: windowCfg.windowId,
            settlementPhase: SettlementPhase.FINAL_SETTLEMENT,
            dekadKey: 'FULL',
          },
        });
        return serializeClaim(dup);
      }
      throw err;
    }

    if (failures.conflict) {
      await this.openExceptionOnce(
        policy.id,
        ExceptionReason.CONFLITO_FONTES,
        {
          policyId: policy.id,
          claimId: created.id,
          decisionSourceCode: 'REPLAY_SOURCE',
          decisionRainfallMm: evalRes.observedRainfallMm,
          confirmationSourceCode: 'ERA5_LAND',
          confirmationRainfallMm,
          triggerT: windowCfg.triggerT,
          syntheticConflict: true,
          simulated: true,
          ruleCode: 'RN-36',
        },
        actor,
        'RN-36',
        created.id,
      );
      return serializeClaim(created);
    }
    if (nbRisk) {
      await this.openBasisRiskException(policy, created, windowCfg.windowId, evalRes.observedRainfallMm, nbRisk, actor);
    }

    if (created.netPayableKz > 0) {
      await this.paymentsService.createAndDispatchForClaim(
        {
          id: created.id,
          policyId: policy.id,
          netPayableKz: created.netPayableKz,
          userId: policy.userId,
          phoneNumber: policy.user.phone,
          policyNumber: policy.policyNumber,
        },
        actor,
      );
    }

    const refreshed = await this.prisma.claim.findUnique({
      where: { id: created.id },
    });
    return serializeClaim(refreshed ?? created);
  }

  verifyReceipt(payload: Record<string, unknown>): ReceiptVerificationResult {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new RuleException(
        'INVALID_RECEIPT_PAYLOAD',
        'Payload do recibo de verificação inválido ou vazio (RN-96).',
        'RN-96',
        HttpStatus.BAD_REQUEST,
      );
    }

    const requiredKeys = [
      'policyNumber',
      'capitalKz',
      'windowConfig',
      'indemnityKz',
      'receiptHash',
    ];
    for (const key of requiredKeys) {
      if (
        payload[key] === undefined ||
        payload[key] === null ||
        (typeof payload[key] === 'string' && payload[key].trim().length === 0)
      ) {
        throw new RuleException(
          'INVALID_RECEIPT_PAYLOAD',
          `Campo obrigatório em falta no recibo de verificação: ${key} (RN-96).`,
          'RN-96',
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    if (
      typeof payload.windowConfig !== 'object' ||
      Array.isArray(payload.windowConfig)
    ) {
      throw new RuleException(
        'INVALID_RECEIPT_PAYLOAD',
        'windowConfig inválido no recibo de verificação (RN-96).',
        'RN-96',
        HttpStatus.BAD_REQUEST,
      );
    }

    return verifyVerificationReceipt(payload as unknown as VerificationReceipt);
  }

  // As tarefas agendadas (recolha, qualidade, decisão diária, pagamentos, avisos) estão em
  // src/modules/jobs/jobs.service.ts e aparecem em GET /admin/jobs.
}
