import { CalculatePremiumOptions, ProductSchemaConfig, QuotePricingResult } from './types';
export declare function calculatePremium(config: ProductSchemaConfig, historicalPayoutPcts: string[], capitalKz: string, subsidyPct?: string, options?: CalculatePremiumOptions): QuotePricingResult;
export declare function isSatelliteSeries(sourceCode: string | null | undefined): boolean;
