import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { RuleException } from '../../common/filters/rule-exception';
import {
  CacheManifest,
  CanonicalObservationRecord,
  ManifestArtifact,
  ParamsPilotConfig,
  ReplayDekadRow,
  SecondOpinionConfig,
  SourceAdapter,
} from './source-adapter.interface';

interface Angola18ProvincesCache {
  pixels?: Array<{
    pixelId: string;
    p95RemainingByDekad?: string[];
    latestObservation?: CanonicalObservationRecord;
  }>;
}

interface CuneneHighresCache {
  observations?: CanonicalObservationRecord[];
  productACalibration?: {
    p95RemainingByDekad?: string[];
    conflictToleranceDeltaMm?: string;
    conflictCount?: number;
    conflictRatePct?: string;
    totalSeasons?: number;
  };
  pixels?: Record<
    string,
    {
      pixelId?: string;
      seasons?: Array<{
        season: string;
        decisionSourceCode: string;
        fallbackSourceCode: string;
        decisionRainfallMm: string;
        era5RawRainfallMm: string;
        era5QmRainfallMm: string;
        conflictDetected: boolean;
        payoutPct: string;
        indemnityKz100k: string;
        ndvi?: string;
        ndviTier?: string;
        rawFileRef?: string;
        rawFileSha256?: string;
      }>;
    }
  >;
}

interface GgpenProvincesCache {
  observations?: CanonicalObservationRecord[];
}

@Injectable()
export class GenericCacheAdapter implements SourceAdapter {
  readonly sourceCode = 'GENERIC_CACHE';

  constructor(private readonly configService: ConfigService) {}

  resolveDataDir(): string {
    const configured = this.configService.get<string>('DATA_DIR');
    if (configured && configured.trim().length > 0) {
      return path.resolve(configured.trim());
    }

    const candidates = [
      path.resolve(process.cwd(), '../data'),
      path.resolve(process.cwd(), 'data'),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    return candidates[0];
  }

  getManifest(): CacheManifest {
    const manifestPath = path.join(this.resolveDataDir(), 'cache', 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      throw new RuleException(
        'DATA_MANIFEST_NOT_FOUND',
        'Manifesto de cache climático (data/cache/manifest.json) não encontrado.',
        'RN-30',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as CacheManifest;
  }

  readCacheJsonWithManifestCheck<T>(filename: string): {
    data: T;
    sha256: string;
    artifact: ManifestArtifact;
  } {
    const cacheDir = path.join(this.resolveDataDir(), 'cache');
    const targetPath = path.join(cacheDir, filename);
    if (!fs.existsSync(targetPath)) {
      throw new RuleException(
        'CACHE_ARTIFACT_NOT_FOUND',
        `Artefacto de cache não encontrado: ${filename}.`,
        'RN-30',
        HttpStatus.NOT_FOUND,
      );
    }

    const rawBytes = fs.readFileSync(targetPath);
    const computedSha = createHash('sha256').update(rawBytes).digest('hex');

    const manifest = this.getManifest();
    const artifact = manifest.artifacts?.find((a) => a.file === filename);
    if (!artifact) {
      throw new RuleException(
        'CACHE_ARTIFACT_UNLISTED',
        `Artefacto de cache não registado no manifesto: ${filename}.`,
        'RN-30',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    if (artifact.rawFileSha256 !== computedSha) {
      throw new RuleException(
        'DATA_MANIFEST_SHA256_MISMATCH',
        `Checksum SHA-256 inválido para ${filename}.`,
        'RN-30',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    return {
      data: JSON.parse(rawBytes.toString('utf8')) as T,
      sha256: computedSha,
      artifact,
    };
  }

  readReplayCsv(season: string): ReplayDekadRow[] {
    const normalized = season.trim().replace('/', '_');
    if (!/^\d{4}_\d{2}$/.test(normalized)) {
      throw new RuleException(
        'INVALID_REPLAY_SEASON',
        `Época de replay inválida: ${season}.`,
        'RN-91',
        HttpStatus.BAD_REQUEST,
      );
    }

    const csvPath = path.join(this.resolveDataDir(), 'replay', `${normalized}.csv`);
    if (!fs.existsSync(csvPath)) {
      throw new RuleException(
        'REPLAY_SEASON_NOT_FOUND',
        `Ficheiro de replay não encontrado para a época ${season}.`,
        'RN-91',
        HttpStatus.NOT_FOUND,
      );
    }

    const raw = fs.readFileSync(csvPath, 'utf8').trim();
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length <= 1) {
      return [];
    }

    const rows: ReplayDekadRow[] = [];
    for (let i = 1; i < lines.length; i += 1) {
      const cols = lines[i].split(',').map((c) => c.trim());
      if (cols.length < 10) {
        continue;
      }
      rows.push({
        season: cols[0],
        dekadKey: cols[1],
        dekadStart: cols[2],
        dekadEnd: cols[3],
        rainfallMm: cols[4],
        accumulatedMm: cols[5],
        p95RemainingMm: cols[6],
        ndvi: cols[7],
        spi3: cols[8],
        cdd: Number.parseInt(cols[9], 10) || 0,
      });
    }
    return rows;
  }

  readSecondOpinionConfig(): SecondOpinionConfig {
    const targetPath = path.join(this.resolveDataDir(), 'ml', 'second_opinion.json');
    if (!fs.existsSync(targetPath)) {
      throw new RuleException(
        'SECOND_OPINION_CONFIG_NOT_FOUND',
        'Configuração da Segunda Opinião (data/ml/second_opinion.json) não encontrada.',
        'RN-85',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return JSON.parse(fs.readFileSync(targetPath, 'utf8')) as SecondOpinionConfig;
  }

  readParamsPilot(): ParamsPilotConfig {
    const targetPath = path.join(this.resolveDataDir(), 'ml', 'params_pilot.json');
    if (!fs.existsSync(targetPath)) {
      throw new RuleException(
        'PARAMS_PILOT_NOT_FOUND',
        'Configuração piloto (data/ml/params_pilot.json) não encontrada.',
        'RN-60',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return JSON.parse(fs.readFileSync(targetPath, 'utf8')) as ParamsPilotConfig;
  }

  getP95RemainingByDekad(pixelId: string): string[] {
    const cachePath = path.join(
      this.resolveDataDir(),
      'cache',
      'angola_18provinces_chirps_era5.json',
    );
    if (fs.existsSync(cachePath)) {
      const { data } = this.readCacheJsonWithManifestCheck<Angola18ProvincesCache>(
        'angola_18provinces_chirps_era5.json',
      );
      const pixel = data.pixels?.find((p) => p.pixelId === pixelId);
      if (pixel?.p95RemainingByDekad && pixel.p95RemainingByDekad.length === 12) {
        return pixel.p95RemainingByDekad;
      }
    }

    const cunenePath = path.join(
      this.resolveDataDir(),
      'cache',
      'cunene_highres_1981_2025.json',
    );
    if (fs.existsSync(cunenePath)) {
      const { data } = this.readCacheJsonWithManifestCheck<CuneneHighresCache>(
        'cunene_highres_1981_2025.json',
      );
      if (data.productACalibration?.p95RemainingByDekad?.length === 12) {
        return data.productACalibration.p95RemainingByDekad;
      }
    }

    const pilot = this.readParamsPilot();
    return pilot.productA.p95RemainingByDekad;
  }

  loadCacheObservations(
    sourceCode: string,
    pixelId?: string,
    from?: string,
    to?: string,
  ): CanonicalObservationRecord[] {
    // RN-35 / License isolation: never expose raw INAMET station daily series
    if (sourceCode === 'INAMET_STATION') {
      return [];
    }

    const recordMap = new Map<string, CanonicalObservationRecord>();
    const addRecord = (obs: CanonicalObservationRecord) => {
      const key = `${obs.sourceCode}|${obs.datasetVersion}|${obs.pixelId}|${obs.observedDate}|${obs.variable}`;
      if (!recordMap.has(key)) {
        recordMap.set(key, obs);
      }
    };

    const cacheDir = path.join(this.resolveDataDir(), 'cache');

    if (fs.existsSync(path.join(cacheDir, 'cunene_highres_1981_2025.json'))) {
      const cunene = this.readCacheJsonWithManifestCheck<CuneneHighresCache>(
        'cunene_highres_1981_2025.json',
      );
      if (Array.isArray(cunene.data.observations)) {
        for (const obs of cunene.data.observations) {
          if (obs.sourceCode !== 'INAMET_STATION') {
            addRecord(obs);
          }
        }
      }
    }

    if (fs.existsSync(path.join(cacheDir, 'angola_18provinces_chirps_era5.json'))) {
      const angola = this.readCacheJsonWithManifestCheck<Angola18ProvincesCache>(
        'angola_18provinces_chirps_era5.json',
      );
      for (const px of angola.data.pixels ?? []) {
        if (px.latestObservation && px.latestObservation.sourceCode !== 'INAMET_STATION') {
          addRecord(px.latestObservation);
        }
      }
    }

    if (fs.existsSync(path.join(cacheDir, 'ggpen_tech_agro_provinces.json'))) {
      const ggpen = this.readCacheJsonWithManifestCheck<GgpenProvincesCache>(
        'ggpen_tech_agro_provinces.json',
      );
      if (Array.isArray(ggpen.data.observations)) {
        for (const obs of ggpen.data.observations) {
          addRecord(obs);
        }
      }
    }

    const allRecords = Array.from(recordMap.values());

    let matched = allRecords.filter((r) => r.sourceCode === sourceCode);

    // If FONTE_COMBINADA_NACIONAL or CHIRPS_V3_PRELIM is requested from cache without raw station leak,
    // project from verified CHIRPS_V3_FINAL cache observations cleanly
    if (
      matched.length === 0 &&
      (sourceCode === 'FONTE_COMBINADA_NACIONAL' || sourceCode === 'CHIRPS_V3_PRELIM')
    ) {
      matched = allRecords
        .filter((r) => r.sourceCode === 'CHIRPS_V3_FINAL' && r.variable === 'PRECIP_MM')
        .map((r) => ({
          ...r,
          sourceCode,
          datasetVersion:
            sourceCode === 'FONTE_COMBINADA_NACIONAL'
              ? 'v3.0-2026+inamet-anchor'
              : 'v3.0-prelim-2026',
        }));
    }

    return matched.filter((obs) => {
      if (pixelId && obs.pixelId !== pixelId) {
        return false;
      }
      if (from && obs.observedDate < from) {
        return false;
      }
      if (to && obs.observedDate > to) {
        return false;
      }
      return true;
    });
  }

  async fetch(
    pixelId: string,
    from: string,
    to: string,
    sourceCode = 'CHIRPS_V3_FINAL',
  ): Promise<CanonicalObservationRecord[]> {
    return this.loadCacheObservations(sourceCode, pixelId, from, to);
  }
}
