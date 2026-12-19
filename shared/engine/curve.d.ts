import Decimal from 'decimal.js';
import { AdvanceEvaluationResult, DailyObsInput, EvaluateWindowOptions, ProductWindowConfig, SeverityLabel, WindowEvaluationResult } from './types';
interface CurveSideOutcome {
    payoutPct: Decimal;
    severityLabel: SeverityLabel;
}
export declare function parseStrictDecimal(value: string, fieldName: string, rule?: string, code?: string): Decimal;
export declare function evaluatePercentOfNormalWindow(windowCfg: ProductWindowConfig, r: Decimal): CurveSideOutcome & {
    indexPct: string;
};
export declare function evaluateCurveAtRainfall(windowCfg: ProductWindowConfig, r: Decimal): CurveSideOutcome;
export declare function evaluateTraditionalIndemnity(capitalKz: string, evaluatedLossKz: string, deductiblePct: string, weightPct?: string): string;
export declare function evaluateWindow(windowCfg: ProductWindowConfig, observations: DailyObsInput[], capitalKz: string, alreadyPaidKz?: string, expectedDays?: number, options?: EvaluateWindowOptions): WindowEvaluationResult;
export declare function evaluateEarlyAdvance(windowCfg: ProductWindowConfig, accumulatedMm: string, p95RemainingMm: string, capitalKz: string, alreadyPaidKz: string, dekadKey: string): AdvanceEvaluationResult;
export {};
