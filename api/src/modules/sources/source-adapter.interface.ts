export interface CanonicalObservationRecord {
  sourceCode: string;
  datasetVersion: string;
  pixelId: string;
  stationId?: string | null;
  observedDate: string;
  variable: 'PRECIP_MM' | 'NDVI' | 'SOIL_MOISTURE' | 'TMAX_C' | 'SPI_3';
  valueDecimal: string;
  unit: string;
  qualityFlag: 'VALID' | 'INVALID' | 'SIMULATED';
  rawFileRef?: string | null;
  rawFileSha256: string;
}

export interface SourceAdapter {
  readonly sourceCode: string;
  fetch(
    pixelId: string,
    from: string,
    to: string,
    sourceCode?: string,
  ): Promise<CanonicalObservationRecord[]>;
}

export interface ManifestArtifact {
  sourceCode: string;
  datasetVersion: string;
  file: string;
  rawFileName: string;
  rawFileSha256: string;
  license: string;
  recordCount: number;
}

export interface CacheManifest {
  manifestVersion: string;
  generatedAtUtc: string;
  artifacts: ManifestArtifact[];
}

export interface ReplayDekadRow {
  season: string;
  dekadKey: string;
  dekadStart: string;
  dekadEnd: string;
  rainfallMm: string;
  accumulatedMm: string;
  p95RemainingMm: string;
  ndvi: string;
  spi3: string;
  cdd: number;
}

export interface SecondOpinionIndicatorRule {
  id: string;
  name: string;
  operator: '<=' | '>=' | '<' | '>';
  source: string;
  threshold: string;
  unit: string;
}

export interface SecondOpinionConfig {
  modelVersion: string;
  ruleCode: string;
  exceptionReason: string;
  neverAltersPayout: boolean;
  decisionRule: {
    description: string;
    kThreshold: number;
    totalIndicators: number;
    operator: string;
  };
  indicators: SecondOpinionIndicatorRule[];
  ndviTiers: Array<{
    code: string;
    labelPt: string;
    rangeLabel: string;
  }>;
  stressTrigger: {
    metric: string;
    operator: string;
    threshold: string;
  };
  leaveOneSeasonOutValidation?: Record<string, unknown>;
}

export interface ParamsPilotConfig {
  schemaVersion: string;
  generatedAtUtc: string;
  productA: {
    productCode: string;
    province: string;
    climateZones: string[];
    crop: string;
    curveMode: string;
    direction: string;
    triggerTMm: string;
    exitEMm: string;
    pureRatePct: string;
    commercialRatePct: string;
    loadingPct: string;
    defaultSubsidyPct: string;
    conflictToleranceDeltaMm: string;
    conflictRatePct: string;
    uncertaintyBandMinMm: string;
    uncertaintyBandMaxMm: string;
    p95RemainingByDekad: string[];
    quadrants: {
      Q1: number;
      Q2: number;
      Q3: number;
      Q4: number;
    };
    totalSeasons: number;
    triggerCount: number;
    window: {
      startMonthDay: string;
      endMonthDay: string;
    };
  };
  productB: Record<string, unknown>;
}
