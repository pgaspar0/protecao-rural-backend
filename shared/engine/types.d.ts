export declare class EngineRuleError extends Error {
    readonly code: string;
    readonly rule: string;
    constructor(code: string, message: string, rule: string);
}
export type RiskDirection = 'SECA' | 'EXCESSO' | 'AMBOS';
export type CurveMode = 'LINEAR' | 'ESCALOES';
export type SeverityLabel = 'SEM_EVENTO' | 'LEVE' | 'MODERADA' | 'SEVERA' | 'MAXIMA';
export type SettlementModel = 'PARAMETRIC_AUTOMATIC' | 'HYBRID_REMOTE_SENSING' | 'TRADITIONAL_INDEMNITY';
export type SettlementPhase = 'ADVANCE' | 'FINAL_SETTLEMENT' | 'MANUAL_CLAIM';
export interface CurveBreakpoint {
    rainfallMm: string;
    payoutPct: string;
    severity: SeverityLabel;
    directionSide?: 'SECA' | 'EXCESSO';
}
export interface IndexTier {
    limitPct: string;
    payoutPct: string;
    severity: SeverityLabel;
}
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
    pctOfNormal?: PctOfNormalTable;
    normalMm?: string;
    strictBoundaries?: boolean;
    indexBasis?: IndexBasis;
    indexTiers?: IndexTier[];
    sourceConflictPp?: string;
    confirmationNormalMm?: string;
}
export declare const PCT_OF_NORMAL_PLACEHOLDER = "POR_LOCALIZACAO";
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
    pricingParams?: PricingParamsConfig;
    windows: ProductWindowConfig[];
    earlyPayout: EarlyPayoutConfig;
}
export interface PricingParamsConfig {
    version: string;
    lambda: string;
    lambdaUncertain: string;
    minYearsForBaseLambda: number;
    minSeriesYears: number;
    managementPct: string;
    distributionPct: string;
    marginPct: string;
    taxesPct: string;
    minPremiumKz: string;
    maxCommercialRatePct: string;
}
export interface CalculatePremiumOptions {
    seriesFilledBySatellite?: boolean;
}
export type PricingModel = 'ANEXO_A_4_CAMADAS' | 'CARREGAMENTO_SIMPLES';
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
    sellable: boolean;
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
export interface ReceiptVerificationResult {
    hashValid: boolean;
    mathValid: boolean;
    recomputedIndemnityKz: string;
    discrepancyKz: string;
}
