export class EngineRuleError extends Error {
  public readonly code: string;
  public readonly rule: string;

  constructor(code: string, message: string, rule: string) {
    super(message);
    this.name = 'EngineRuleError';
    this.code = code;
    this.rule = rule;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export type RiskDirection = 'SECA' | 'EXCESSO' | 'AMBOS';
export type CurveMode = 'LINEAR' | 'ESCALOES';
export type SeverityLabel = 'SEM_EVENTO' | 'LEVE' | 'MODERADA' | 'SEVERA' | 'MAXIMA';
export type SettlementModel =
  | 'PARAMETRIC_AUTOMATIC'
  | 'HYBRID_REMOTE_SENSING'
  | 'TRADITIONAL_INDEMNITY';
export type SettlementPhase = 'ADVANCE' | 'FINAL_SETTLEMENT' | 'MANUAL_CLAIM';

export interface CurveBreakpoint {
  rainfallMm: string;
  payoutPct: string;
  severity: SeverityLabel;
  directionSide?: 'SECA' | 'EXCESSO';
}

/**
 * Anexo A.5: escalão da tabela em % da chuva normal.
 * Seca: paga quando I < limitPct. Excesso: paga quando I > limitPct. O limite exacto fica no escalão
 * que paga menos (R28).
 */
export interface IndexTier {
  limitPct: string;
  payoutPct: string;
  severity: SeverityLabel;
}

/** MM: limites em mm (triggerT/exitE, como no Produto A). PERCENT_OF_NORMAL: tabela A.5 sobre I = 100 × R ÷ N. */
export type IndexBasis = 'MM' | 'PERCENT_OF_NORMAL';

export interface EarlyPayoutConfig {
  enabled: boolean;
  percentileKey: 'P95_RESTANTE' | 'MAX_HISTORICO_RESTANTE';
  minElapsedDekads: number;
}

export interface ProductWindowConfig {
  windowId: string;
  label: string;
  startMonthDay: string;
  endMonthDay: string;
  weightPct: string;
  direction: RiskDirection;
  triggerT: string;
  exitE: string;
  excessTriggerT?: string;
  excessExitE?: string;
  curveMode: CurveMode;
  breakpoints: CurveBreakpoint[];
  settlementModel?: SettlementModel;
  deductiblePct?: string;
  earlyPayout?: EarlyPayoutConfig;
  /**
   * Anexo A.5 (R26–R28): limites em % da normal histórica da janela.
   * O produto guarda só a tabela em %; `triggerT`, `exitE` e `breakpoints` ficam com
   * `PCT_OF_NORMAL_PLACEHOLDER` até `resolveWindowForNormal` os converter em mm com a
   * normal da localização de referência. Uma janela por resolver falha no motor (CONFIG_INVALIDA).
   */
  pctOfNormal?: PctOfNormalTable;
  /** Normal (média histórica) da janela na localização de referência, em mm. Só depois de resolver. */
  normalMm?: string;
  /**
   * ESCALOES com limites estritos, como no Anexo A.5: seca quando I < limite,
   * excesso quando I > limite. Sem esta opção o limite conta como atingido (≤ / ≥).
   */
  strictBoundaries?: boolean;
  /** Por omissão MM. Com PERCENT_OF_NORMAL são obrigatórios normalMm e indexTiers (Anexo A.5). */
  indexBasis?: IndexBasis;
  /** Escalões A.5 do lado da direcção da janela (SECA ou EXCESSO). */
  indexTiers?: IndexTier[];
  /** R35/R42: tolerância entre fontes em p.p. de I. Por omissão 10. */
  sourceConflictPp?: string;
  /** Normal da fonte de confirmação (ERA5-Land) neste ponto; por omissão usa normalMm. */
  confirmationNormalMm?: string;
}

/** Marcador dos campos em mm de uma janela em % da normal ainda por resolver. */
export const PCT_OF_NORMAL_PLACEHOLDER = 'POR_LOCALIZACAO';

/** Um escalão da tabela A.5 (o mesmo tipo de `IndexTier`). Seca: paga se I < limitPct. Excesso: paga se I > limitPct. */
export type PctOfNormalTier = IndexTier;

export interface PctOfNormalTable {
  tiers: readonly PctOfNormalTier[];
}

export interface ProductSchemaConfig {
  productCode: string;
  version: number;
  inametParams: {
    regionName: string;
    climateZoneCode: 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7';
    crop: string;
    agriculturalCalendar: string;
    cycleDurationDays: number;
    phenologicalPhases: string[];
    climateRisk: string;
    relevantIndex: string;
    mostSensitivePhase: string;
  };
  settlementModel: SettlementModel;
  deductiblePct?: string;
  subscriptionStartMonthDay: string;
  subscriptionEndMonthDay: string;
  minCapitalKz: string;
  maxCapitalKz: string;
  loadingPct: string;
  ensoLoadingPct?: string;
  minRatePct: string;
  maxRatePct: string;
  defaultSubsidyPct: string;
  /**
   * Anexo A.3 (R14–R20): parâmetros do prémio em 4 camadas, configuráveis pelo gestor.
   * Sem este bloco o motor usa o modelo antigo (PE × (1 + carregamento)), para que as
   * versões de produto já publicadas e as apólices já emitidas continuem a dar o mesmo valor.
   */
  pricingParams?: PricingParamsConfig;
  windows: ProductWindowConfig[];
  earlyPayout: EarlyPayoutConfig;
}

/** Anexo A.3 (R14–R20). Percentagens em pontos (ex.: "10" = 10%), λ como factor (ex.: "0.30"). */
export interface PricingParamsConfig {
  /** R20: versão dos parâmetros, gravada em cada cálculo. */
  version: string;
  /** R15: λ base (série ≥ minYearsForBaseLambda e sem preenchimento por satélite). */
  lambda: string;
  /** R15: λ agravado (série curta ou com preenchimento por satélite). */
  lambdaUncertain: string;
  /** R15: anos mínimos para usar o λ base (Anexo: 30). */
  minYearsForBaseLambda: number;
  /** R7: anos mínimos da série histórica (Anexo: 20). */
  minSeriesYears: number;
  /** R16: encargos sobre o prémio comercial. */
  managementPct: string;
  distributionPct: string;
  marginPct: string;
  /** R17: impostos e taxas sobre o prémio comercial. */
  taxesPct: string;
  /** R19: prémio mínimo por apólice (Kz, aplica-se ao prémio total). */
  minPremiumKz: string;
  /** R18: acima desta taxa comercial (PC ÷ capital) o produto não se vende. */
  maxCommercialRatePct: string;
}

export interface CalculatePremiumOptions {
  /** R15/R11: a série histórica foi completada ou substituída por satélite → λ agravado. */
  seriesFilledBySatellite?: boolean;
}

export type PricingModel = 'ANEXO_A_4_CAMADAS' | 'CARREGAMENTO_SIMPLES';

/** Decomposição do prémio (Anexo A.3), visível no simulador e gravada na cotação. */
export interface PremiumBreakdown {
  pricingModel: 'ANEXO_A_4_CAMADAS';
  pricingParamsVersion: string;
  seriesYears: number;
  seriesFilledBySatellite: boolean;
  expectedLossPct: string;
  sigmaPct: string;
  lambda: string;
  expensesPct: string;
  taxesPct: string;
  purePremiumKz: string;
  riskPremiumKz: string;
  commercialPremiumKz: string;
  taxesKz: string;
  totalPremiumKz: string;
  minPremiumApplied: boolean;
  commercialRatePct: string;
  maxCommercialRatePct: string;
  sellable: boolean;
  blockedReason?: string;
}

export interface DailyObsInput {
  valueMm: string;
  valid?: boolean;
  observedDate?: string;
  qualityFlag?: 'VALID' | 'INVALID' | 'SIMULATED';
  isDaily?: boolean;
}

export interface EvaluateWindowOptions {
  settlementModel?: SettlementModel;
  deductiblePct?: string;
  evaluatedLossKz?: string;
  enforceDailyMaxCap?: boolean;
}

export interface WindowEvaluationResult {
  windowId: string;
  triggered: boolean;
  validDays: number;
  totalDays: number;
  excludedInvalidDays: number;
  coveragePct: string;
  observedRainfallMm: string;
  payoutPct: string;
  severityLabel: SeverityLabel;
  indemnityKz: string;
  alreadyPaidKz: string;
  netPayableKz: string;
  ruleCodesApplied: string[];
  /** Só nas janelas PERCENT_OF_NORMAL: I em % da normal, 1 casa decimal. */
  indexPct?: string;
}

export interface AdvanceEvaluationResult {
  windowId: string;
  dekadKey: string;
  triggered: boolean;
  accumulatedMm: string;
  p95RemainingMm: string;
  maxPossibleMm: string;
  guaranteedPct: string;
  severityLabel: SeverityLabel;
  grossGuaranteedKz: string;
  alreadyPaidKz: string;
  advancePayableKz: string;
  ruleCode: string;
}

export interface SeverityTableRow {
  windowId: string;
  directionSide: 'SECA' | 'EXCESSO';
  severity: SeverityLabel;
  rainfallMm: string;
  payoutPct: string;
  indemnityKz: string;
}

export interface QuotePricingResult {
  capitalKz: string;
  pureRatePct: string;
  commercialRatePct: string;
  finalRatePct: string;
  totalPremiumKz: string;
  subsidyPct: string;
  sponsorShareKz: string;
  farmerShareKz: string;
  historicalTriggerCount: number;
  historicalTotalYears: number;
  worstYearPayoutPct: string;
  worstYearLossKz: string;
  expectedLossRatioPct: string;
  lossRatioWithoutSubsidyPct: string;
  lossRatioWithSubsidyPct: string;
  severityTable: SeverityTableRow[];
  pricingModel: PricingModel;
  /** R18: false quando a taxa comercial passa o máximo (só no modelo do Anexo; no antigo é sempre true). */
  sellable: boolean;
  /** Presente só no modelo do Anexo A.3. */
  breakdown?: PremiumBreakdown;
}

export type ExplanationMode = 'QUOTE' | 'MONITORING' | 'ADVANCE' | 'FINAL_SETTLEMENT';

export interface ExplanationInput {
  mode?: ExplanationMode;
  crop: string;
  regionName?: string;
  direction: RiskDirection;
  observedMm?: string;
  accumulatedMm?: string;
  p95RemainingMm?: string;
  maxPossibleMm?: string;
  triggerMm: string;
  exitMm: string;
  excessTriggerMm?: string;
  excessExitMm?: string;
  indemnityKz: string;
  netPayableKz?: string;
  alreadyPaidKz?: string;
  capitalKz: string;
  payoutPct?: string;
  severityLabel?: SeverityLabel;
  historicalTriggerCount?: number;
  historicalTotalYears?: number;
  totalPremiumKz?: string;
  farmerShareKz?: string;
  sponsorShareKz?: string;
  ruleCodes: string[];
  sourceCode: string;
  datasetHash: string;
  formula?: string;
  customSummaryOverride?: string;
}

export interface TwoLayerExplanation {
  summary: string;
  calculation: {
    mode: ExplanationMode;
    formula: string;
    rules: string[];
    observedMm?: string;
    accumulatedMm?: string;
    p95RemainingMm?: string;
    maxPossibleMm?: string;
    triggerMm: string;
    exitMm: string;
    excessTriggerMm?: string;
    excessExitMm?: string;
    capitalKz: string;
    payoutPct?: string;
    indemnityKz: string;
    alreadyPaidKz?: string;
    netPayableKz?: string;
    severityLabel?: SeverityLabel;
    sourceCode: string;
    datasetHash: string;
  };
}

export interface ReceiptObservationsSummary {
  sourceCode: string;
  datasetVersion: string;
  rawFileSha256: string;
  validDays: number;
  totalDays: number;
  observedRainfallMm: string;
}

export interface ReceiptPayloadInput {
  receiptVersion?: string;
  policyNumber: string;
  productCode: string;
  productVersion: number;
  capitalKz: string;
  windowConfig: ProductWindowConfig;
  settlementPhase: SettlementPhase;
  alreadyPaidKz: string;
  observations: DailyObsInput[];
  expectedDays?: number;
  dekadKey?: string;
  accumulatedMm?: string;
  p95RemainingMm?: string;
  evaluatedLossKz?: string;
  settlementModel?: SettlementModel;
  deductiblePct?: string;
  sourceCode: string;
  datasetVersion: string;
  rawFileSha256: string;
  ruleCodesApplied: string[];
}

export interface VerificationReceipt {
  receiptVersion: string;
  policyNumber: string;
  productCode: string;
  productVersion: number;
  capitalKz: string;
  windowConfig: ProductWindowConfig;
  settlementPhase: SettlementPhase;
  alreadyPaidKz: string;
  observations: DailyObsInput[];
  expectedDays?: number;
  dekadKey?: string;
  accumulatedMm?: string;
  p95RemainingMm?: string;
  evaluatedLossKz?: string;
  settlementModel?: SettlementModel;
  deductiblePct?: string;
  observationsSummary: ReceiptObservationsSummary;
  ruleCodesApplied: string[];
  indemnityPct: string;
  indemnityKz: string;
  netPayableKz: string;
  receiptHash: string;
}

/**
 * Result of independent verification (RN-96).
 * `discrepancyKz` is the absolute difference in integer Kwanzas (`|recomputed - claimed|`).
 */
export interface ReceiptVerificationResult {
  hashValid: boolean;
  mathValid: boolean;
  recomputedIndemnityKz: string;
  discrepancyKz: string;
}
