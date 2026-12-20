export * from './types';
export {
  parseStrictDecimal,
  evaluateCurveAtRainfall,
  evaluateTraditionalIndemnity,
  evaluateWindow,
  evaluateEarlyAdvance,
  evaluatePercentOfNormalWindow,
} from './curve';
export {
  ANNEX_A5_DROUGHT_TIERS,
  ANNEX_A5_EXCESS_TIERS,
  ANNEX_SOURCE_CONFLICT_PP,
  computeIndexPct,
  detectIndexConflictPp,
  evaluateIndexTier,
  tierLimitsInMm,
} from './annex-a5';
export type { IndexConflictOptions, IndexConflictResult, IndexTierOutcome } from './annex-a5';
export { calculatePremium, isSatelliteSeries } from './pricing';
export {
  indexPctOfNormal,
  isUnresolvedPctWindow,
  resolveConfigForNormals,
  resolveWindowForNormal,
} from './normal';
export {
  FORBIDDEN_CLIENT_TERMS,
  assertPlainLanguage,
  buildExplanation,
} from './explanation';
export {
  canonicalJson,
  createVerificationReceipt,
  verifyVerificationReceipt,
} from './receipt';
export { projectRainOutlook } from './outlook';
export type { RainOutlookInput, RainOutlookMonth, RainOutlookResult } from './outlook';
export { basisRiskQuadrant, classifyBasisRisk, payoutPctAtLimits } from './basis-risk';
export type {
  BasisRiskQuadrant,
  BasisRiskSeasonInput,
  BasisRiskSeasonResult,
  BasisRiskSummary,
  StationTierLimits,
} from './basis-risk';
