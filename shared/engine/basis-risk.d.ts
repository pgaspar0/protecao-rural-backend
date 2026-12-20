export type BasisRiskQuadrant = 'Q1' | 'Q2' | 'Q3' | 'Q4';
export interface StationTierLimits {
    direction: 'SECA' | 'EXCESSO';
    tiers: {
        limitMm: string;
        payoutPct: string;
    }[];
}
export interface BasisRiskSeasonInput {
    season: string;
    referenceRainfallMm: string | null;
    neighbourRainfallMm: string | null;
}
export interface BasisRiskSeasonResult {
    season: string;
    referenceRainfallMm: string;
    neighbourRainfallMm: string;
    referencePayoutPct: string;
    neighbourPayoutPct: string;
    quadrant: BasisRiskQuadrant;
}
export interface BasisRiskSummary {
    totalSeasons: number;
    excludedSeasons: string[];
    quadrants: Record<BasisRiskQuadrant, number>;
    seasonsByQuadrant: Record<BasisRiskQuadrant, string[]>;
    missedLossRatePct: string | null;
    unsupportedPaymentRatePct: string | null;
    agreementPct: string | null;
    seasons: BasisRiskSeasonResult[];
}
export declare function payoutPctAtLimits(rainfallMm: string, limits: StationTierLimits): string;
export declare function basisRiskQuadrant(referencePayoutPct: string, neighbourPayoutPct: string): BasisRiskQuadrant;
export declare function classifyBasisRisk(seasons: BasisRiskSeasonInput[], referenceLimits: StationTierLimits, neighbourLimits: StationTierLimits): BasisRiskSummary;
