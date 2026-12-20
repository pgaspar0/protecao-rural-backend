import { HttpStatus, Injectable } from '@nestjs/common';
import { DataSource } from '@prisma/client';
import Decimal from 'decimal.js';
import { ClockService } from '../../common/clock/clock.service';
import { RuleException } from '../../common/filters/rule-exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { GenericCacheAdapter } from './generic-cache.adapter';
import {
  CacheManifest,
  CanonicalObservationRecord,
  ParamsPilotConfig,
  ReplayDekadRow,
  SecondOpinionConfig,
} from './source-adapter.interface';

export interface SourceComparisonQuery {
  pixel?: string;
  season?: string;
  from?: string;
  to?: string;
}

export interface ConflictDetectionInput {
  decisionMm: string | number;
  confirmationQmMm: string | number;
  triggerT: string | number;
  deltaMm?: string | number;
  direction?: 'SECA' | 'EXCESSO' | 'AMBOS';
}

export interface ConflictDetectionResult {
  conflict: boolean;
  diffMm: string;
  deltaMm: string;
  crossesTrigger: boolean;
  reason: string;
}

interface HighresComparisonCache {
  productACalibration?: {
    conflictToleranceDeltaMm?: string;
    conflictCount?: number;
    conflictRatePct?: string;
    totalSeasons?: number;
  };
  pixels?: Record<
    string,
    {
      seasons?: Array<{
        season: string;
        decisionSourceCode?: string;
        decisionRainfallMm: string;
        era5RawRainfallMm?: string;
        era5QmRainfallMm: string;
        conflictDetected?: boolean;
      }>;
    }
  >;
}

interface AngolaComparisonCache {
  pixels?: Array<{
    pixelId: string;
    seasons?: Array<{
      season: string;
      chirpsV3FinalMm: string;
      era5LandQmMm: string;
    }>;
  }>;
}

interface NormalizedComparisonSeason {
  season: string;
  decisionRainfallMm: string;
  era5QmRainfallMm: string;
  conflictDetected: boolean;
}

function seasonWindowBounds(season: string): { start: string; end: string } | null {
  const match = /^(\d{4})\/(\d{2})$/.exec(season.trim());
  if (!match) {
    return null;
  }
  const startYear = Number.parseInt(match[1], 10);
  const endYear = startYear + 1;
  return {
    start: `${startYear}-12-01`,
    end: `${endYear}-03-31`,
  };
}

const DECISION_FALLBACK_ORDER = [
  'FONTE_COMBINADA_NACIONAL',
  'CHIRPS_V3_FINAL',
  'CHIRPS_V3_PRELIM',
] as const;

@Injectable()
export class SourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clockService: ClockService,
    private readonly cacheAdapter: GenericCacheAdapter,
  ) {}

  async getUnavailableSourceCodes(): Promise<Set<string>> {
    const state = await this.clockService.getState();
    const raw = state.injectedFailuresJson;
    const unavailable = new Set<string>();

    if (!raw || typeof raw !== 'object') {
      return unavailable;
    }

    const failures = raw as Record<string, unknown>;

    if (
      failures.type === 'FONTE_INDISPONIVEL' &&
      typeof failures.sourceCode === 'string' &&
      failures.sourceCode.trim().length > 0
    ) {
      unavailable.add(failures.sourceCode.trim());
    }

    if (Array.isArray(failures.unavailableSources)) {
      for (const code of failures.unavailableSources) {
        if (typeof code === 'string' && code.trim().length > 0) {
          unavailable.add(code.trim());
        }
      }
    }

    if (Array.isArray(failures.activeFailures)) {
      for (const item of failures.activeFailures) {
        if (
          item &&
          typeof item === 'object' &&
          (item as Record<string, unknown>).type === 'FONTE_INDISPONIVEL' &&
          typeof (item as Record<string, unknown>).sourceCode === 'string'
        ) {
          unavailable.add(String((item as Record<string, unknown>).sourceCode).trim());
        }
      }
    }

    if (failures.sources && typeof failures.sources === 'object') {
      for (const [code, val] of Object.entries(
        failures.sources as Record<string, unknown>,
      )) {
        if (
          val === false ||
          val === 'INDISPONIVEL' ||
          (typeof val === 'object' &&
            val !== null &&
            ((val as Record<string, unknown>).available === false ||
              (val as Record<string, unknown>).isActive === false ||
              (val as Record<string, unknown>).degraded === true ||
              (val as Record<string, unknown>).type === 'FONTE_INDISPONIVEL'))
        ) {
          unavailable.add(code);
        }
      }
    }

    const fi = failures.FONTE_INDISPONIVEL;
    if (typeof fi === 'string' && fi.trim().length > 0) {
      unavailable.add(fi.trim());
    } else if (Array.isArray(fi)) {
      for (const code of fi) {
        if (typeof code === 'string' && code.trim().length > 0) {
          unavailable.add(code.trim());
        }
      }
    } else if (fi && typeof fi === 'object') {
      const fiObj = fi as Record<string, unknown>;
      if (typeof fiObj.sourceCode === 'string' && fiObj.sourceCode.trim().length > 0) {
        unavailable.add(fiObj.sourceCode.trim());
      }
      if (Array.isArray(fiObj.sources)) {
        for (const code of fiObj.sources) {
          if (typeof code === 'string' && code.trim().length > 0) {
            unavailable.add(code.trim());
          }
        }
      }
    }

    return unavailable;
  }

  async isSourceAvailable(sourceCode: string): Promise<boolean> {
    const unavailable = await this.getUnavailableSourceCodes();
    if (unavailable.has(sourceCode)) {
      return false;
    }
    const ds = await this.prisma.dataSource.findUnique({
      where: { code: sourceCode },
      select: { isActive: true },
    });
    return ds ? ds.isActive : false;
  }

  getFallbackOrder(): string[] {
    return [...DECISION_FALLBACK_ORDER];
  }

  private enrichSource(
    src: DataSource,
    unavailableSet: Set<string>,
    manifest: CacheManifest | null,
  ) {
    const injectedDown = unavailableSet.has(src.code);
    const active = src.isActive && !injectedDown;
    const artifact =
      manifest?.artifacts?.find((a) => a.sourceCode === src.code) ?? null;

    return {
      id: src.id,
      code: src.code,
      name: src.name,
      priority: src.priority,
      role: src.role,
      waitDaysParam: src.waitDaysParam,
      licenseNote: src.licenseNote,
      isActive: active,
      available: active,
      degraded: !active,
      status: active ? 'ACTIVE' : 'INDISPONIVEL',
      failureCount: active ? 0 : 1,
      failures: active ? 0 : 1,
      lastIngestedAt: src.lastIngestedAt ? src.lastIngestedAt.toISOString() : null,
      manifestVerified: Boolean(manifest),
      datasetVersion: artifact?.datasetVersion ?? null,
      rawFileSha256: artifact?.rawFileSha256 ?? null,
      coverageProvinces: 18,
      climateZones: 7,
      rawSeriesExposed: src.code !== 'INAMET_STATION',
    };
  }

  async findAll() {
    const [sources, unavailableSet] = await Promise.all([
      this.prisma.dataSource.findMany({ orderBy: { priority: 'asc' } }),
      this.getUnavailableSourceCodes(),
    ]);

    let manifest: CacheManifest | null = null;
    try {
      manifest = this.cacheAdapter.getManifest();
    } catch {
      manifest = null;
    }

    return sources.map((src) => this.enrichSource(src, unavailableSet, manifest));
  }

  async getHierarchy() {
    const enriched = await this.findAll();
    return enriched.map((item, idx) => ({
      rank: idx + 1,
      ...item,
      ruleCode: 'RN-35',
      confirmationCompatible: item.role === 'CONFIRMATION',
      rawSeriesProtected: item.code === 'INAMET_STATION',
    }));
  }

  async getComparison(query: SourceComparisonQuery = {}) {
    const pixel = query.pixel?.trim() || 'AO-HUI-01';

    // Estações INAMET (Cuanza Sul, Icolo e Bengo): ainda sem fonte de confirmação (ERA5-Land) extraída.
    for (const file of ['cuanza_sul_inamet_1991_2025.json', 'icolo_bengo_inamet_1991_2025.json']) {
      let stations: { data: { pixels?: Record<string, { stationName: string }> }; sha256: string };
      try {
        stations = this.cacheAdapter.readCacheJsonWithManifestCheck<{
          pixels?: Record<string, { stationName: string }>;
        }>(file);
      } catch (err) {
        if (err instanceof RuleException && err.code === 'CACHE_ARTIFACT_NOT_FOUND') {
          continue;
        }
        throw err;
      }
      const stationPixels = stations.data.pixels ?? {};
      const station = Object.prototype.hasOwnProperty.call(stationPixels, pixel)
        ? stationPixels[pixel]
        : undefined;
      if (!station) {
        continue;
      }
      return {
        pixelId: pixel,
        status: 'PENDENTE',
        note: `Sem fonte de confirmação (ERA5-Land) para a estação ${station.stationName}: comparação por fazer.`,
        primarySourceCode: 'FONTE_COMBINADA_NACIONAL',
        confirmationSourceCode: 'ERA5_LAND',
        datasetSha256: stations.sha256,
        totalSeasons: 0,
        conflictCount: 0,
        conflictRatePct: null,
        conflicts: [],
        ruleCode: 'RN-36',
      };
    }

    // Tolerância genérica em mm (herdada) para os píxeis CHIRPS/ERA5 sem calibração própria.
    let toleranceDelta = new Decimal('75.0');
    let sha256 = '';
    let primarySourceCode = 'FONTE_COMBINADA_NACIONAL';
    let calibrationConflictCount: number | undefined;
    let seasons: NormalizedComparisonSeason[] | null = null;

    if (seasons === null) {
      try {
        const huilaCache =
          this.cacheAdapter.readCacheJsonWithManifestCheck<HighresComparisonCache>(
            'huila_benguela_highres_1981_2025.json',
          );
        const huilaPixels = huilaCache.data.pixels;
        const huilaPixel =
          huilaPixels && Object.prototype.hasOwnProperty.call(huilaPixels, pixel)
            ? huilaPixels[pixel]
            : undefined;
        if (huilaPixel) {
          sha256 = huilaCache.sha256;
          toleranceDelta = new Decimal(
            huilaCache.data.productACalibration?.conflictToleranceDeltaMm ?? toleranceDelta,
          );
          calibrationConflictCount = huilaCache.data.productACalibration?.conflictCount;
          primarySourceCode =
            huilaPixel.seasons?.[0]?.decisionSourceCode ?? 'CHIRPS_V3_FINAL';
          seasons = (huilaPixel.seasons ?? []).map((s) => {
            const dec = new Decimal(s.decisionRainfallMm);
            const qm = new Decimal(s.era5QmRainfallMm);
            return {
              season: s.season,
              decisionRainfallMm: s.decisionRainfallMm,
              era5QmRainfallMm: s.era5QmRainfallMm,
              conflictDetected:
                s.conflictDetected ?? dec.minus(qm).abs().gt(toleranceDelta),
            };
          });
        }
      } catch (err) {
        if (!(err instanceof RuleException && err.code === 'CACHE_ARTIFACT_NOT_FOUND')) {
          throw err;
        }
      }
    }

    if (seasons === null) {
      try {
        const angolaCache =
          this.cacheAdapter.readCacheJsonWithManifestCheck<AngolaComparisonCache>(
            'angola_18provinces_chirps_era5.json',
          );
        const angolaPixel = angolaCache.data.pixels?.find(
          (p) => p.pixelId === pixel,
        );
        if (angolaPixel) {
          sha256 = angolaCache.sha256;
          primarySourceCode = 'CHIRPS_V3_FINAL';
          seasons = (angolaPixel.seasons ?? []).map((s) => {
            const dec = new Decimal(s.chirpsV3FinalMm);
            const qm = new Decimal(s.era5LandQmMm);
            return {
              season: s.season,
              decisionRainfallMm: s.chirpsV3FinalMm,
              era5QmRainfallMm: s.era5LandQmMm,
              conflictDetected: dec.minus(qm).abs().gt(toleranceDelta),
            };
          });
        }
      } catch (err) {
        if (!(err instanceof RuleException && err.code === 'CACHE_ARTIFACT_NOT_FOUND')) {
          throw err;
        }
      }
    }

    if (seasons === null) {
      throw new RuleException(
        'PIXEL_NOT_FOUND',
        `Píxel não encontrado nas caches climáticas verificadas: ${pixel}.`,
        'RN-36',
        HttpStatus.NOT_FOUND,
      );
    }

    const seasonFilter = query.season?.trim();
    if (seasonFilter) {
      seasons = seasons.filter((s) => s.season === seasonFilter);
    }

    const fromFilter = query.from?.trim();
    const toFilter = query.to?.trim();
    if (fromFilter || toFilter) {
      seasons = seasons.filter((s) => {
        const bounds = seasonWindowBounds(s.season);
        if (!bounds) {
          return false;
        }
        if (fromFilter && bounds.end < fromFilter) {
          return false;
        }
        if (toFilter && bounds.start > toFilter) {
          return false;
        }
        return true;
      });
    }

    const total = seasons.length;
    let sumDiff = new Decimal(0);
    let sumPrimary = new Decimal(0);
    let sumConfirm = new Decimal(0);
    const conflicts: Array<{
      season: string;
      decisionRainfallMm: string;
      confirmationQmRainfallMm: string;
      diffMm: string;
    }> = [];

    for (const s of seasons) {
      const decVal = new Decimal(s.decisionRainfallMm);
      const qmVal = new Decimal(s.era5QmRainfallMm);
      const diff = decVal.minus(qmVal);
      sumPrimary = sumPrimary.plus(decVal);
      sumConfirm = sumConfirm.plus(qmVal);
      sumDiff = sumDiff.plus(diff);
      if (s.conflictDetected) {
        conflicts.push({
          season: s.season,
          decisionRainfallMm: decVal.toFixed(1),
          confirmationQmRainfallMm: qmVal.toFixed(1),
          diffMm: diff.abs().toFixed(1),
        });
      }
    }

    let correlation: string | null = null;
    if (total > 1) {
      const meanP = sumPrimary.div(total);
      const meanC = sumConfirm.div(total);
      let num = new Decimal(0);
      let denP = new Decimal(0);
      let denC = new Decimal(0);
      for (const s of seasons) {
        const dp = new Decimal(s.decisionRainfallMm).minus(meanP);
        const dc = new Decimal(s.era5QmRainfallMm).minus(meanC);
        num = num.plus(dp.mul(dc));
        denP = denP.plus(dp.mul(dp));
        denC = denC.plus(dc.mul(dc));
      }
      const denom = denP.mul(denC).sqrt();
      if (denom.gt(0)) {
        correlation = num.div(denom).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN).toString();
      }
    }

    const meanBiasMm =
      total > 0
        ? sumDiff.div(total).toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN).toString()
        : '0.00';

    const isFiltered = Boolean(seasonFilter || fromFilter || toFilter);
    const conflictCount =
      isFiltered || calibrationConflictCount === undefined || conflicts.length > 0
        ? conflicts.length
        : calibrationConflictCount;

    const conflictRatePct =
      total > 0
        ? new Decimal(conflictCount)
            .mul(100)
            .div(total)
            .toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN)
            .toString()
        : '0.00';

    return {
      pixelId: pixel,
      primarySourceCode,
      fallbackSourceCode: 'CHIRPS_V3_FINAL',
      confirmationSourceCode: 'ERA5_LAND',
      ruleCode: 'RN-36',
      seasonsCompared: total,
      correlation,
      meanBiasMm,
      toleranceDeltaMm: toleranceDelta.toString(),
      conflictCount,
      conflictRatePct,
      conflicts,
      cacheSha256: sha256,
    };
  }

  biasCorrectConfirmation(
    rawMm: string | number,
    biasRatio: string | number = '0.96',
    offsetMm: string | number = '0',
  ): string {
    return new Decimal(String(rawMm))
      .mul(String(biasRatio))
      .plus(String(offsetMm))
      .toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN)
      .toFixed(1);
  }

  detectSourceConflict(input: ConflictDetectionInput): ConflictDetectionResult {
    const decision = new Decimal(String(input.decisionMm));
    const confirmation = new Decimal(String(input.confirmationQmMm));
    const triggerT = new Decimal(String(input.triggerT));
    const delta = new Decimal(String(input.deltaMm ?? '25.0'));
    const diff = decision.minus(confirmation).abs();

    const direction = input.direction ?? 'SECA';
    let decisionTriggered = false;
    let confirmTriggered = false;

    if (direction === 'EXCESSO') {
      decisionTriggered = decision.gte(triggerT);
      confirmTriggered = confirmation.gte(triggerT);
    } else {
      decisionTriggered = decision.lte(triggerT);
      confirmTriggered = confirmation.lte(triggerT);
    }

    const crossesTrigger = decisionTriggered !== confirmTriggered;
    const exceedsDelta = diff.gt(delta);
    const conflict = crossesTrigger || exceedsDelta;

    let reason = 'ALIGNED';
    if (crossesTrigger && exceedsDelta) {
      reason = 'CROSSES_TRIGGER_AND_EXCEEDS_DELTA';
    } else if (crossesTrigger) {
      reason = 'CROSSES_TRIGGER';
    } else if (exceedsDelta) {
      reason = 'EXCEEDS_TOLERANCE_DELTA';
    }

    return {
      conflict,
      diffMm: diff.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1),
      deltaMm: delta.toFixed(1),
      crossesTrigger,
      reason,
    };
  }

  getManifest(): CacheManifest {
    return this.cacheAdapter.getManifest();
  }

  readCacheJsonWithManifestCheck<T>(filename: string) {
    return this.cacheAdapter.readCacheJsonWithManifestCheck<T>(filename);
  }

  readReplayCsv(season: string): ReplayDekadRow[] {
    return this.cacheAdapter.readReplayCsv(season);
  }

  readSecondOpinionConfig(): SecondOpinionConfig {
    return this.cacheAdapter.readSecondOpinionConfig();
  }

  readParamsPilot(): ParamsPilotConfig {
    return this.cacheAdapter.readParamsPilot();
  }

  getP95RemainingByDekad(pixelId: string, windowId?: string): string[] {
    return this.cacheAdapter.getP95RemainingByDekad(pixelId, windowId);
  }

  loadCacheObservations(
    sourceCode: string,
    pixelId?: string,
    from?: string,
    to?: string,
  ): CanonicalObservationRecord[] {
    return this.cacheAdapter.loadCacheObservations(sourceCode, pixelId, from, to);
  }

  fetch(
    pixelId: string,
    from: string,
    to: string,
    sourceCode?: string,
  ): Promise<CanonicalObservationRecord[]> {
    return this.cacheAdapter.fetch(pixelId, from, to, sourceCode);
  }
}
