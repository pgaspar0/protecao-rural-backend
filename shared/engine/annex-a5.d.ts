import { IndexTier, SeverityLabel } from './types';
export declare const ANNEX_A5_DROUGHT_TIERS: readonly IndexTier[];
export declare const ANNEX_A5_EXCESS_TIERS: readonly IndexTier[];
export declare const ANNEX_SOURCE_CONFLICT_PP = "10";
export interface IndexTierOutcome {
    indexPct: string;
    payoutPct: string;
    severityLabel: SeverityLabel;
    tierLimitPct: string | null;
}
export interface IndexConflictResult {
    conflict: boolean;
    requiresOperator: boolean;
    decisionIndexPct: string;
    confirmationIndexPct: string;
    differencePp: string;
    thresholdPp: string;
    decisionPayoutPct?: string;
    confirmationPayoutPct?: string;
}
export interface IndexConflictOptions {
    confirmationNormalMm?: string;
    direction?: 'SECA' | 'EXCESSO';
    tiers?: readonly IndexTier[];
}
export declare function computeIndexPct(rainfallMm: string, normalMm: string): string;
export declare function evaluateIndexTier(indexPct: string, direction: 'SECA' | 'EXCESSO', tiers: readonly IndexTier[]): IndexTierOutcome;
export declare function tierLimitsInMm(normalMm: string, tiers: readonly IndexTier[]): {
    limitPct: string;
    limitMm: string;
    payoutPct: string;
}[];
export declare function detectIndexConflictPp(decisionRainfallMm: string, confirmationRainfallMm: string, normalMm: string, thresholdPp?: string, options?: IndexConflictOptions): IndexConflictResult;
