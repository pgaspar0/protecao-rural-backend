import { ProductWindowConfig, SeverityLabel } from './types';
export interface RainOutlookInput {
    windowCfg: ProductWindowConfig;
    windowFromDate: string;
    windowToDate: string;
    asOfDate: string;
    observedThroughDate: string | null;
    accumulatedMm: string;
    monthlyExpectedMm: Record<string, string>;
    capitalKz: string;
}
export interface RainOutlookMonth {
    month: string;
    daysRemaining: number;
    daysInMonth: number;
    modelMonthMm: string;
    expectedMm: string;
}
export interface RainOutlookResult {
    observedMm: string;
    expectedRemainingMm: string;
    projectedMm: string;
    normalMm: string;
    biasFactor: string;
    projectedIndexPct: string;
    projectedPayoutPct: string;
    projectedSeverity: SeverityLabel;
    projectedKz: string;
    rainStillNeededMm: string;
    status: 'ANTES_DA_JANELA' | 'EM_CURSO' | 'JANELA_TERMINADA';
    months: RainOutlookMonth[];
}
export declare function projectRainOutlook(input: RainOutlookInput): RainOutlookResult;
