import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClimateZoneCode } from '@prisma/client';
import {
  ANNEX_A5_DROUGHT_TIERS,
  ANNEX_A5_EXCESS_TIERS,
  BasisRiskSummary,
  EngineRuleError,
  ProductSchemaConfig,
  StationTierLimits,
  classifyBasisRisk,
  isUnresolvedPctWindow,
  payoutPctAtLimits,
  resolveConfigForNormals,
} from '@shared/engine';
import { createHash } from 'crypto';
import Decimal from 'decimal.js';
import * as fs from 'fs';
import * as path from 'path';
import { RuleException } from '../../common/filters/rule-exception';

export interface ProvinceMetadata {
  code: string;
  name: string;
  defaultZoneCode: ClimateZoneCode;
  climateZones: ClimateZoneCode[];
  capitalOrHub: string;
  pixelId: string;
  lat: string;
  lon: string;
  nearestInametStationId: string;
  ggpenCultivatedAreaHa: string;
  ggpenAreaPrecision: string;
  primaryCrops: string[];
  normalDecMarRainfallMm: string;
  slopePct: string;
  elevationM: string;
  drainageClass: string;
  baselineNdvi: string;
}

export interface ResolvedFarmLocation {
  province: string;
  municipality: string;
  climateZone: ClimateZoneCode;
  pixelId: string;
  nearestInametStationId: string;
  ggpenEstimatedAreaHa: string;
  ggpenCropType: string;
  ggpenLandUseClass: string;
  ggpenNdviBaseline: string;
  ggpenNdviTier: string;
  slopePct: string;
  elevationM: string;
  drainageClass: string;
  primaryCrops: string[];
  normalDecMarRainfallMm: string;
}

export interface SeasonRainfallPoint {
  season: string;
  rainfallMm: string;
  /** Chuva de cada janela do produto, quando as janelas têm datas diferentes (Cuanza Sul). */
  rainfallByWindowId?: Record<string, string>;
}

export interface QuoteSeriesResult {
  seasons: SeasonRainfallPoint[];
  sourceCode: string;
  datasetHash: string;
  /** Anexo A.3: série de estação virtual (satélite) → λ agravado. Se ausente, decide pelo sourceCode. */
  seriesFilledBySatellite?: boolean;
  /** Estação INAMET de referência (Cuanza Sul). */
  referenceStation?: string;
}

/** Estação de referência do Cuanza Sul (cache INAMET), com as janelas de cada produto. */
export interface ReferenceStation {
  pixelId: string;
  stationName: string;
  municipality: string;
  lat: string;
  lon: string;
  sourceType: string;
  seriesFilledBySatellite: boolean;
  distanceKm: string;
}

export type CropSuitability = 'MUITO_BOA' | 'BOA' | 'SATISFATORIA' | 'NAO_SATISFATORIA' | 'SEM_MAPA';

interface CuanzaSulWindow {
  productCode: string;
  crop: string;
  startMonthDay: string;
  endMonthDay: string;
  normalMm: string;
  validSeasons: number;
  /** Só nas janelas de cheias; sem campo é seca. */
  direction?: 'SECA' | 'EXCESSO';
  /** Limites do contrato em mm, por % da normal (ex.: {"75": "552.75"}). */
  limitsMm?: Record<string, string>;
  p95RemainingByDekad: string[];
  seasons: Array<{ season: string; rainfallMm: string | null; valid: boolean }>;
}

interface CuanzaSulPixel {
  pixelId: string;
  stationName: string;
  sourceType: string;
  seriesFilledBySatellite: boolean;
  municipality: string;
  lat: string;
  lon: string;
  altitudeM: string;
  suitability: Record<string, CropSuitability>;
  windows: Record<string, CuanzaSulWindow>;
}

export interface CuanzaSulCache {
  referenceRadiusKm: number;
  pixels: Record<string, CuanzaSulPixel>;
  suitabilityGrid: {
    lonMin: string;
    latMax: string;
    stepDeg: string;
    cols: number;
    rows: number;
    codes: Record<string, CropSuitability>;
    crops: Record<string, string[]>;
  };
}

export const CUANZA_SUL_CACHE_FILE = 'cuanza_sul_inamet_1991_2025.json';
export const ICOLO_BENGO_CACHE_FILE = 'icolo_bengo_inamet_1991_2025.json';
/** Caches de estações INAMET (mesmo formato), por província normalizada. */
export const STATION_CACHE_FILES: Record<string, string> = {
  'cuanza sul': CUANZA_SUL_CACHE_FILE,
  'icolo e bengo': ICOLO_BENGO_CACHE_FILE,
};
const STATION_SOURCE_CODE = 'FONTE_COMBINADA_NACIONAL';
/** Estação vizinha para o risco de base (RN-88): a outra estação mais próxima da mesma região, até 40 km. */
export const NEIGHBOUR_MAX_KM = 40;

export interface NeighbourStation {
  pixelId: string;
  stationName: string;
  distanceKm: string;
}

export interface BasisRiskPair {
  province: string;
  windowId: string;
  productCodes: string[];
  direction: 'SECA' | 'EXCESSO';
  reference: NeighbourStation & { normalMm: string };
  neighbour: NeighbourStation & { normalMm: string };
  summary: BasisRiskSummary;
}

interface ManifestArtifact {
  sourceCode: string;
  datasetVersion: string;
  file: string;
  rawFileName: string;
  rawFileSha256: string;
  license: string;
  recordCount: number;
}

interface CacheManifest {
  manifestVersion: string;
  generatedAtUtc: string;
  artifacts: ManifestArtifact[];
}

export function normalizeToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function classifyNdviTier(ndviStr: string): string {
  const ndvi = new Decimal(ndviStr);
  if (ndvi.gte(new Decimal('0.66'))) {
    return 'MUITO_SAUDAVEL';
  }
  if (ndvi.gt(new Decimal('0.33'))) {
    return 'MODERADAMENTE_SAUDAVEL';
  }
  if (ndvi.gt(new Decimal('0.00'))) {
    return 'ALGUM_TIPO_DE_DEFICIENCIA';
  }
  return 'SEM_ACTIVIDADE_NAO_VEGETAL';
}

const PROVINCES_18: ProvinceMetadata[] = [
  {
    code: 'CAB',
    name: 'Cabinda',
    defaultZoneCode: ClimateZoneCode.R1,
    climateZones: [ClimateZoneCode.R1],
    capitalOrHub: 'Cabinda',
    pixelId: 'AO-CAB-01',
    lat: '-5.5500',
    lon: '12.2000',
    nearestInametStationId: 'INAMET-CAB-01',
    ggpenCultivatedAreaHa: '3200.00',
    ggpenAreaPrecision: 'CALIBRATED_ESTIMATE',
    primaryCrops: ['Mandioca', 'Banana', 'Feijão'],
    normalDecMarRainfallMm: '640.0',
    slopePct: '3.1',
    elevationM: '42',
    drainageClass: 'MODERATE',
    baselineNdvi: '0.64',
  },
  {
    code: 'ZAI',
    name: 'Zaire',
    defaultZoneCode: ClimateZoneCode.R1,
    climateZones: [ClimateZoneCode.R1],
    capitalOrHub: 'Mbanza Kongo',
    pixelId: 'AO-ZAI-01',
    lat: '-6.2670',
    lon: '14.2400',
    nearestInametStationId: 'INAMET-ZAI-01',
    ggpenCultivatedAreaHa: '9126.54',
    ggpenAreaPrecision: 'EXACT',
    primaryCrops: ['Mandioca', 'Feijão', 'Milho'],
    normalDecMarRainfallMm: '690.0',
    slopePct: '2.8',
    elevationM: '510',
    drainageClass: 'MODERATE',
    baselineNdvi: '0.61',
  },
  {
    code: 'UIG',
    name: 'Uíge',
    defaultZoneCode: ClimateZoneCode.R1,
    climateZones: [ClimateZoneCode.R1],
    capitalOrHub: 'Uíge',
    pixelId: 'AO-UIG-01',
    lat: '-7.6087',
    lon: '15.0613',
    nearestInametStationId: 'INAMET-UIG-01',
    ggpenCultivatedAreaHa: '10287.32',
    ggpenAreaPrecision: 'EXACT',
    primaryCrops: ['Café', 'Mandioca', 'Feijão'],
    normalDecMarRainfallMm: '780.0',
    slopePct: '4.2',
    elevationM: '825',
    drainageClass: 'WELL_DRAINED',
    baselineNdvi: '0.65',
  },
  {
    code: 'BGO',
    name: 'Bengo',
    defaultZoneCode: ClimateZoneCode.R1,
    climateZones: [ClimateZoneCode.R1],
    capitalOrHub: 'Caxito',
    pixelId: 'AO-BGO-01',
    lat: '-8.5785',
    lon: '13.6643',
    nearestInametStationId: 'INAMET-BGO-01',
    ggpenCultivatedAreaHa: '16400.00',
    ggpenAreaPrecision: 'APPROXIMATE_SLIDE_16',
    primaryCrops: ['Banana', 'Mandioca', 'Milho'],
    normalDecMarRainfallMm: '495.0',
    slopePct: '1.9',
    elevationM: '85',
    drainageClass: 'POOR_FLOODPLAIN',
    baselineNdvi: '0.52',
  },
  {
    code: 'LUA',
    name: 'Luanda',
    defaultZoneCode: ClimateZoneCode.R1,
    climateZones: [ClimateZoneCode.R1],
    capitalOrHub: 'Luanda / Viana',
    pixelId: 'AO-LUA-01',
    lat: '-8.9200',
    lon: '13.3700',
    nearestInametStationId: 'INAMET-LUA-01',
    ggpenCultivatedAreaHa: '21619.61',
    ggpenAreaPrecision: 'EXACT',
    primaryCrops: ['Hortícolas', 'Milho', 'Mandioca'],
    normalDecMarRainfallMm: '360.0',
    slopePct: '1.4',
    elevationM: '68',
    drainageClass: 'MODERATE',
    baselineNdvi: '0.44',
  },
  {
    code: 'CNO',
    name: 'Cuanza Norte',
    defaultZoneCode: ClimateZoneCode.R1,
    climateZones: [ClimateZoneCode.R1],
    capitalOrHub: 'Ndalatando',
    pixelId: 'AO-CNO-01',
    lat: '-9.2978',
    lon: '14.9116',
    nearestInametStationId: 'INAMET-CNO-01',
    ggpenCultivatedAreaHa: '15400.00',
    ggpenAreaPrecision: 'APPROXIMATE_SLIDE_16',
    primaryCrops: ['Café', 'Mandioca', 'Milho'],
    normalDecMarRainfallMm: '710.0',
    slopePct: '4.6',
    elevationM: '770',
    drainageClass: 'WELL_DRAINED',
    baselineNdvi: '0.60',
  },
  {
    code: 'MAL',
    name: 'Malanje',
    defaultZoneCode: ClimateZoneCode.R2,
    climateZones: [ClimateZoneCode.R2],
    capitalOrHub: 'Malanje',
    pixelId: 'AO-MAL-01',
    lat: '-9.5402',
    lon: '16.3410',
    nearestInametStationId: 'INAMET-MAL-01',
    ggpenCultivatedAreaHa: '57857.02',
    ggpenAreaPrecision: 'EXACT',
    primaryCrops: ['Milho', 'Mandioca', 'Feijão'],
    normalDecMarRainfallMm: '760.0',
    slopePct: '2.5',
    elevationM: '1140',
    drainageClass: 'WELL_DRAINED',
    baselineNdvi: '0.59',
  },
  {
    code: 'LNO',
    name: 'Lunda Norte',
    defaultZoneCode: ClimateZoneCode.R2,
    climateZones: [ClimateZoneCode.R2],
    capitalOrHub: 'Dundo',
    pixelId: 'AO-LNO-01',
    lat: '-7.3800',
    lon: '20.8300',
    nearestInametStationId: 'INAMET-LNO-01',
    ggpenCultivatedAreaHa: '12899.98',
    ggpenAreaPrecision: 'EXACT',
    primaryCrops: ['Mandioca', 'Milho', 'Arroz'],
    normalDecMarRainfallMm: '820.0',
    slopePct: '2.1',
    elevationM: '730',
    drainageClass: 'MODERATE',
    baselineNdvi: '0.63',
  },
  {
    code: 'LSU',
    name: 'Lunda Sul',
    defaultZoneCode: ClimateZoneCode.R2,
    climateZones: [ClimateZoneCode.R2],
    capitalOrHub: 'Saurimo',
    pixelId: 'AO-LSU-01',
    lat: '-9.6608',
    lon: '20.3916',
    nearestInametStationId: 'INAMET-LSU-01',
    ggpenCultivatedAreaHa: '4199.04',
    ggpenAreaPrecision: 'EXACT',
    primaryCrops: ['Mandioca', 'Milho', 'Amendoim'],
    normalDecMarRainfallMm: '805.0',
    slopePct: '2.3',
    elevationM: '1080',
    drainageClass: 'WELL_DRAINED',
    baselineNdvi: '0.60',
  },
  {
    code: 'CSU',
    name: 'Cuanza Sul',
    defaultZoneCode: ClimateZoneCode.R3,
    climateZones: [ClimateZoneCode.R3],
    capitalOrHub: 'Sumbe / Cela',
    pixelId: 'AO-CSU-01',
    lat: '-11.2061',
    lon: '14.3600',
    nearestInametStationId: 'INAMET-CSU-01',
    ggpenCultivatedAreaHa: '82300.00',
    ggpenAreaPrecision: 'APPROXIMATE_SLIDE_16',
    primaryCrops: ['Milho', 'Feijão', 'Café'],
    normalDecMarRainfallMm: '610.0',
    slopePct: '3.8',
    elevationM: '1180',
    drainageClass: 'WELL_DRAINED',
    baselineNdvi: '0.57',
  },
  {
    code: 'BGU',
    name: 'Benguela',
    defaultZoneCode: ClimateZoneCode.R3,
    climateZones: [ClimateZoneCode.R3],
    capitalOrHub: 'Benguela / Catumbela',
    pixelId: 'AO-BGU-01',
    lat: '-12.5763',
    lon: '13.4055',
    nearestInametStationId: 'INAMET-BGU-01',
    ggpenCultivatedAreaHa: '140076.17',
    ggpenAreaPrecision: 'EXACT',
    primaryCrops: ['Feijão', 'Milho', 'Hortícolas'],
    normalDecMarRainfallMm: '166.3',
    slopePct: '2.4',
    elevationM: '35',
    drainageClass: 'POOR_COASTAL_BASIN',
    baselineNdvi: '0.51',
  },
  {
    code: 'HUA',
    name: 'Huambo',
    defaultZoneCode: ClimateZoneCode.R3,
    climateZones: [ClimateZoneCode.R3],
    capitalOrHub: 'Huambo',
    pixelId: 'AO-HUA-01',
    lat: '-12.7761',
    lon: '15.7392',
    nearestInametStationId: 'INAMET-HUA-01',
    ggpenCultivatedAreaHa: '204782.18',
    ggpenAreaPrecision: 'EXACT',
    primaryCrops: ['Milho', 'Feijão', 'Batata'],
    normalDecMarRainfallMm: '785.0',
    slopePct: '4.5',
    elevationM: '1700',
    drainageClass: 'WELL_DRAINED',
    baselineNdvi: '0.62',
  },
  {
    code: 'BIE',
    name: 'Bié',
    defaultZoneCode: ClimateZoneCode.R4,
    climateZones: [ClimateZoneCode.R4],
    capitalOrHub: 'Kuito',
    pixelId: 'AO-BIE-01',
    lat: '-12.3833',
    lon: '16.9333',
    nearestInametStationId: 'INAMET-BIE-01',
    ggpenCultivatedAreaHa: '65635.21',
    ggpenAreaPrecision: 'EXACT',
    primaryCrops: ['Milho', 'Feijão', 'Mandioca'],
    normalDecMarRainfallMm: '790.0',
    slopePct: '3.2',
    elevationM: '1695',
    drainageClass: 'WELL_DRAINED',
    baselineNdvi: '0.60',
  },
  {
    code: 'MOX',
    name: 'Moxico',
    defaultZoneCode: ClimateZoneCode.R4,
    climateZones: [ClimateZoneCode.R4],
    capitalOrHub: 'Luena',
    pixelId: 'AO-MOX-01',
    lat: '-11.7833',
    lon: '19.9167',
    nearestInametStationId: 'INAMET-MOX-01',
    ggpenCultivatedAreaHa: '93555.50',
    ggpenAreaPrecision: 'EXACT',
    primaryCrops: ['Mandioca', 'Milho', 'Arroz'],
    normalDecMarRainfallMm: '765.0',
    slopePct: '1.8',
    elevationM: '1320',
    drainageClass: 'MODERATE',
    baselineNdvi: '0.58',
  },
  {
    code: 'NAM',
    name: 'Namibe',
    defaultZoneCode: ClimateZoneCode.R5,
    climateZones: [ClimateZoneCode.R5],
    capitalOrHub: 'Moçâmedes',
    pixelId: 'AO-NAM-01',
    lat: '-15.1961',
    lon: '12.1522',
    nearestInametStationId: 'INAMET-NAM-01',
    ggpenCultivatedAreaHa: '6793.24',
    ggpenAreaPrecision: 'EXACT',
    primaryCrops: ['Milho', 'Massango', 'Hortícolas'],
    normalDecMarRainfallMm: '140.0',
    slopePct: '2.9',
    elevationM: '45',
    drainageClass: 'ARID_SANDY',
    baselineNdvi: '0.29',
  },
  {
    code: 'CUN',
    name: 'Cunene',
    defaultZoneCode: ClimateZoneCode.R6,
    climateZones: [ClimateZoneCode.R6],
    capitalOrHub: 'Ondjiva',
    pixelId: 'AO-CUN-01',
    lat: '-17.0667',
    lon: '15.7333',
    nearestInametStationId: 'INAMET-CUN-01',
    ggpenCultivatedAreaHa: '15362.10',
    ggpenAreaPrecision: 'EXACT',
    primaryCrops: ['Massango', 'Sorgo', 'Feijão-frade'],
    normalDecMarRainfallMm: '440.2',
    slopePct: '1.5',
    elevationM: '1108',
    drainageClass: 'SEMI_ARID_SANDY_LOAM',
    baselineNdvi: '0.38',
  },
  {
    code: 'HUI',
    name: 'Huíla',
    defaultZoneCode: ClimateZoneCode.R6,
    climateZones: [ClimateZoneCode.R6],
    capitalOrHub: 'Matala / Lubango',
    pixelId: 'AO-HUI-01',
    lat: '-14.7400',
    lon: '15.0300',
    nearestInametStationId: 'INAMET-HUI-01',
    ggpenCultivatedAreaHa: '630857.41',
    ggpenAreaPrecision: 'EXACT',
    primaryCrops: ['Milho', 'Massango', 'Feijão'],
    normalDecMarRainfallMm: '633.1',
    slopePct: '3.4',
    elevationM: '1310',
    drainageClass: 'WELL_DRAINED',
    baselineNdvi: '0.55',
  },
  {
    code: 'CCU',
    name: 'Cuando Cubango',
    defaultZoneCode: ClimateZoneCode.R7,
    climateZones: [ClimateZoneCode.R7],
    capitalOrHub: 'Menongue',
    pixelId: 'AO-CCU-01',
    lat: '-14.6585',
    lon: '17.6910',
    nearestInametStationId: 'INAMET-CCU-01',
    ggpenCultivatedAreaHa: '56123.42',
    ggpenAreaPrecision: 'EXACT',
    primaryCrops: ['Massango', 'Milho', 'Mandioca'],
    normalDecMarRainfallMm: '645.0',
    slopePct: '1.7',
    elevationM: '1348',
    drainageClass: 'SANDY_KALAHARI',
    baselineNdvi: '0.50',
  },
  {
    // Província criada na divisão de 2024 (antes parte de Luanda). Estações INAMET: Quiminha e Zango.
    code: 'ICB',
    name: 'Icolo e Bengo',
    defaultZoneCode: ClimateZoneCode.R1,
    climateZones: [ClimateZoneCode.R1],
    capitalOrHub: 'Catete',
    pixelId: 'AO-ICB-01',
    lat: '-9.1094',
    lon: '13.7065',
    nearestInametStationId: 'INAMET-QUIMINHA',
    ggpenCultivatedAreaHa: '12500.00',
    ggpenAreaPrecision: 'APPROXIMATE_SLIDE_16',
    primaryCrops: ['Mandioca', 'Banana', 'Citrinos'],
    normalDecMarRainfallMm: '289.7',
    slopePct: '1.5',
    elevationM: '36',
    drainageClass: 'POOR_FLOODPLAIN',
    baselineNdvi: '0.50',
  },
];

const PROVINCE_ALIASES: Record<string, string> = {
  'kwanza norte': 'cuanza norte',
  'kwanza sul': 'cuanza sul',
  'icolo bengo': 'icolo e bengo',
  'icolo i bengo': 'icolo e bengo',
  'kuando kubango': 'cuando cubango',
};

const SEASONS_44: string[] = Array.from({ length: 44 }, (_, i) => {
  const y = 1981 + i;
  return `${y}/${String((y + 1) % 100).padStart(2, '0')}`;
});

const BENGUELA_FLOOD_SEASONS: Record<string, string> = {
  '1985/86': '625.0',
  '1997/98': '658.0',
  '2000/01': '720.0',
  '2009/10': '682.0',
  '2015/16': '755.0',
  '2021/22': '815.0',
};

@Injectable()
export class AngolaClimateDataService {
  private readonly provinceByNorm = new Map<string, ProvinceMetadata>();
  private readonly pixelIndexOrder = new Map<string, number>();

  constructor(private readonly configService: ConfigService) {
    PROVINCES_18.forEach((p, idx) => {
      this.provinceByNorm.set(normalizeToken(p.name), p);
      this.pixelIndexOrder.set(p.pixelId, idx);
    });
  }

  private resolveCacheDir(): string {
    const configured = this.configService.get<string>('DATA_DIR');
    if (configured && configured.trim().length > 0) {
      return path.join(path.resolve(configured.trim()), 'cache');
    }

    const candidates = [
      path.resolve(process.cwd(), '../data'),
      path.resolve(process.cwd(), 'data'),
    ];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return path.join(candidate, 'cache');
      }
    }
    return path.join(candidates[0], 'cache');
  }

  private readCacheJsonWithManifestCheck<T>(filename: string): { data: T; sha256: string } | null {
    const cacheDir = this.resolveCacheDir();
    const targetPath = path.join(cacheDir, filename);
    if (!fs.existsSync(targetPath)) {
      return null;
    }

    const rawBytes = fs.readFileSync(targetPath);
    const computedSha = createHash('sha256').update(rawBytes).digest('hex');

    const manifestPath = path.join(cacheDir, 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as CacheManifest;
      const artifact = manifest.artifacts?.find((a) => a.file === filename);
      if (artifact && artifact.rawFileSha256 !== computedSha) {
        throw new RuleException(
          'DATA_MANIFEST_SHA256_MISMATCH',
          `Checksum SHA-256 inválido para ${filename}.`,
          'RN-30',
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }
    }

    return {
      data: JSON.parse(rawBytes.toString('utf8')) as T,
      sha256: computedSha,
    };
  }

  private getProvinceMeta(province: string): ProvinceMetadata | null {
    const norm = normalizeToken(province);
    const canonical = Object.prototype.hasOwnProperty.call(PROVINCE_ALIASES, norm)
      ? PROVINCE_ALIASES[norm]
      : norm;
    return this.provinceByNorm.get(canonical) ?? null;
  }

  resolveFarmLocation(input: {
    province: string;
    municipality: string;
    lat: number;
    lon: number;
    climateZone?: ClimateZoneCode;
  }): ResolvedFarmLocation {
    const { lat, lon } = input;
    if (
      typeof lat !== 'number' ||
      typeof lon !== 'number' ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -18.2 ||
      lat > -4.3 ||
      lon < 11.5 ||
      lon > 24.2
    ) {
      throw new RuleException(
        'REGION_NOT_COVERED',
        'Região ainda não coberta: coordenadas fora do território angolano.',
        'RN-02',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const provMeta = this.getProvinceMeta(input.province);
    if (!provMeta) {
      throw new RuleException(
        'REGION_NOT_COVERED',
        'Região ainda não coberta: província inválida.',
        'RN-02',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    // Load GGPEN cache if available on disk (strictly non-INAMET public/institutional cache)
    const ggpenCache = this.readCacheJsonWithManifestCheck<{
      provinces: Array<{
        province: string;
        cultivatedAreaHa: string;
        primaryCrops: string[];
        baselineNdvi: string;
        ndviTier: string;
        slopePct: string;
        elevationM: string;
        drainageClass: string;
      }>;
    }>('ggpen_tech_agro_provinces.json');

    const cachedProv = ggpenCache?.data.provinces.find(
      (p) => normalizeToken(p.province) === normalizeToken(provMeta.name),
    );

    const normProv = normalizeToken(provMeta.name);

    let climateZone = provMeta.defaultZoneCode;
    let pixelId = provMeta.pixelId;
    let nearestInametStationId = provMeta.nearestInametStationId;
    let slopePct = cachedProv?.slopePct ?? provMeta.slopePct;
    let elevationM = cachedProv?.elevationM ?? provMeta.elevationM;
    let drainageClass = cachedProv?.drainageClass ?? provMeta.drainageClass;
    let baselineNdvi = cachedProv?.baselineNdvi ?? provMeta.baselineNdvi;
    let normalDecMarRainfallMm = provMeta.normalDecMarRainfallMm;

    if (Object.prototype.hasOwnProperty.call(STATION_CACHE_FILES, normProv)) {
      // Anexo A.1/A.4: a lavra usa a estação INAMET mais próxima, até ao raio de referência.
      // Fora do raio fica no pixel provincial e os produtos da província não a cobrem.
      const station = this.findReferenceStation(lat, lon, normProv);
      if (station) {
        const px = this.stationPixel(station.pixelId);
        pixelId = station.pixelId;
        nearestInametStationId = `INAMET-${station.pixelId.replace(/^AO-[A-Z]+-/, '')}`;
        if (px?.altitudeM) {
          elevationM = px.altitudeM;
        }
        const mainWindow = px
          ? (ownValue(px.windows, 'MILHO_NOV_MAR') ?? Object.values(px.windows)[0])
          : undefined;
        if (mainWindow) {
          normalDecMarRainfallMm = mainWindow.normalMm;
        }
      }
    }
    if (input.climateZone && provMeta.climateZones.includes(input.climateZone)) {
      climateZone = input.climateZone;
    }

    const primaryCrops = cachedProv?.primaryCrops ?? provMeta.primaryCrops;
    const ndviTier = cachedProv?.ndviTier ?? classifyNdviTier(baselineNdvi);

    return {
      province: provMeta.name,
      municipality: input.municipality.trim(),
      climateZone,
      pixelId,
      nearestInametStationId,
      ggpenEstimatedAreaHa: cachedProv?.cultivatedAreaHa ?? provMeta.ggpenCultivatedAreaHa,
      ggpenCropType: primaryCrops.join(' / '),
      ggpenLandUseClass: 'AGRICULTURA_SEQUEIRO_FAMILIAR',
      ggpenNdviBaseline: baselineNdvi,
      ggpenNdviTier: ndviTier,
      slopePct,
      elevationM,
      drainageClass,
      primaryCrops,
      normalDecMarRainfallMm,
    };
  }

  doesProductCoverLocation(
    config: ProductSchemaConfig,
    province: string,
    _municipality: string,
    _climateZone: string,
    pixelId?: string,
  ): boolean {
    let regionNorm = normalizeToken(config.inametParams?.regionName ?? '');
    if (!regionNorm) {
      return false;
    }
    for (const [alias, canonical] of Object.entries(PROVINCE_ALIASES)) {
      regionNorm = regionNorm.split(alias).join(canonical);
    }
    if (regionNorm === 'angola' || regionNorm === 'nacional' || regionNorm === 'todas') {
      return true;
    }

    const provMeta = this.getProvinceMeta(province);
    const provNorm = provMeta ? normalizeToken(provMeta.name) : normalizeToken(province);

    if (!regionNorm.includes(provNorm)) {
      return false;
    }

    // Limites em % da normal: só cobre lavras com estação de referência e normal para todas as janelas.
    if (pixelId !== undefined && config.windows?.some((w) => Boolean(w.pctOfNormal))) {
      return this.getWindowNormals(pixelId, config) !== null;
    }

    return true;
  }

  doesCropMatch(declaredCrop: string, productCrop: string): boolean {
    const declNorm = normalizeToken(declaredCrop);
    const prodNorm = normalizeToken(productCrop);
    if (!declNorm || !prodNorm) {
      return false;
    }
    if (declNorm === prodNorm) {
      return true;
    }
    const tokens = prodNorm
      .split(/\s*(?:,|;|\/|\be\b)\s*/)
      .map((t) => t.trim())
      .filter(Boolean);
    return tokens.includes(declNorm);
  }

  getSeasonSeriesForQuote(
    pixelId: string,
    province: string,
    _productCode: string,
    config?: ProductSchemaConfig,
  ): QuoteSeriesResult {
    const provMeta = this.getProvinceMeta(province);

    // Produtos do Cuanza Sul: épocas válidas (A.7) da estação de referência, por janela.
    if (config?.windows?.some((w) => Boolean(w.pctOfNormal))) {
      return this.getStationSeries(pixelId, config);
    }
    const stationPixel = this.stationPixel(pixelId);
    if (stationPixel) {
      const firstWindowId = Object.keys(stationPixel.windows)[0];
      return this.getStationSeries(pixelId, {
        windows: [{ windowId: firstWindowId, pctOfNormal: { tiers: [] } }],
      } as unknown as ProductSchemaConfig);
    }

    // Huíla / Benguela high-resolution cache if present
    if (pixelId === 'AO-BGU-01' || pixelId === 'AO-HUI-01') {
      const hbCache = this.readCacheJsonWithManifestCheck<{
        pixels: Record<
          string,
          {
            seasons: Array<{ season: string; decisionRainfallMm: string }>;
          }
        >;
      }>('huila_benguela_highres_1981_2025.json');

      const hbPixels = hbCache?.data.pixels;
      const cachedSeasons =
        hbPixels && Object.prototype.hasOwnProperty.call(hbPixels, pixelId)
          ? hbPixels[pixelId]?.seasons
          : undefined;
      if (hbCache && cachedSeasons && cachedSeasons.length === 44) {
        return {
          seasons: cachedSeasons.map((s) => ({
            season: s.season,
            rainfallMm: s.decisionRainfallMm,
          })),
          sourceCode: 'CHIRPS_V3_FINAL',
          datasetHash: hbCache.sha256,
        };
      }
    }

    // Angola 18 provinces cache if present
    const angolaCache = this.readCacheJsonWithManifestCheck<{
      pixels: Array<{
        pixelId: string;
        seasons: Array<{ season: string; chirpsV3FinalMm: string }>;
      }>;
    }>('angola_18provinces_chirps_era5.json');

    const cachedPixel = angolaCache?.data.pixels?.find((p) => p.pixelId === pixelId);
    if (angolaCache && cachedPixel && cachedPixel.seasons.length === 44) {
      return {
        seasons: cachedPixel.seasons.map((s) => ({
          season: s.season,
          rainfallMm: s.chirpsV3FinalMm,
        })),
        sourceCode: 'CHIRPS_V3_FINAL',
        datasetHash: angolaCache.sha256,
      };
    }

    // Deterministic fallback matching data/pipeline/build_all.py
    let seasons: SeasonRainfallPoint[];
    if (pixelId === 'AO-BGU-01') {
      seasons = SEASONS_44.map((season, idx) => {
        if (BENGUELA_FLOOD_SEASONS[season]) {
          return { season, rainfallMm: BENGUELA_FLOOD_SEASONS[season] };
        }
        return {
          season,
          rainfallMm: new Decimal('395.0')
            .plus((idx * 29) % 180)
            .toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN)
            .toFixed(1),
        };
      });
    } else if (pixelId === 'AO-HUI-01') {
      seasons = SEASONS_44.map((season, idx) => {
        if (['1991/92', '2012/13', '2015/16', '2018/19', '2020/21'].includes(season)) {
          return {
            season,
            rainfallMm: new Decimal('390.0')
              .plus((idx * 11) % 45)
              .toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN)
              .toFixed(1),
          };
        }
        if (['2000/01', '2010/11', '2021/22'].includes(season)) {
          return {
            season,
            rainfallMm: season === '2000/01' ? '720.0' : '785.0',
          };
        }
        return {
          season,
          rainfallMm: new Decimal('540.0')
            .plus((idx * 23) % 145)
            .toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN)
            .toFixed(1),
        };
      });
    } else {
      const normal = new Decimal(provMeta?.normalDecMarRainfallMm ?? '500.0');
      const pxIdx = this.pixelIndexOrder.get(pixelId) ?? 0;
      seasons = SEASONS_44.map((season, sIdx) => {
        const factor = new Decimal(62 + ((sIdx * 17 + pxIdx * 13) % 76)).div(100);
        return {
          season,
          rainfallMm: normal
            .mul(factor)
            .toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN)
            .toFixed(1),
        };
      });
    }

    const datasetHash = createHash('sha256')
      .update(JSON.stringify({ pixelId, seasons }))
      .digest('hex');

    return {
      seasons,
      sourceCode: 'CHIRPS_V3_FINAL',
      datasetHash,
    };
  }

  getFarmRiskHistory(
    pixelId: string,
    province: string,
    baselineNdviStr: string,
  ): {
    vegetationHistory: Array<{ season: string; ndvi: string; ndviTier: string }>;
    rainfallHistory: SeasonRainfallPoint[];
  } {
    const series = this.getSeasonSeriesForQuote(pixelId, province, '');
    const recentSeasons = series.seasons.slice(-10);
    const baselineNdvi = new Decimal(baselineNdviStr);
    const provMeta = this.getProvinceMeta(province);
    const stationWindows = this.stationPixel(pixelId)?.windows;
    const stationNormal = stationWindows ? Object.values(stationWindows)[0]?.normalMm : undefined;
    const normal = new Decimal(stationNormal ?? provMeta?.normalDecMarRainfallMm ?? '460.0');

    const vegetationHistory = recentSeasons.map((item) => {
      const ratio = new Decimal(item.rainfallMm).div(normal);
      const adjusted = Decimal.max(
        new Decimal('0.15'),
        Decimal.min(new Decimal('0.80'), baselineNdvi.mul(ratio)),
      ).toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN);
      const ndviStr = adjusted.toFixed(2);
      return {
        season: item.season,
        ndvi: ndviStr,
        ndviTier: classifyNdviTier(ndviStr),
      };
    });

    return {
      vegetationHistory,
      rainfallHistory: recentSeasons,
    };
  }

  // ------------------------------------------------------------------ Cuanza Sul (estações INAMET)

  loadCuanzaSulCache(): { data: CuanzaSulCache; sha256: string } | null {
    return this.readCacheJsonWithManifestCheck<CuanzaSulCache>(CUANZA_SUL_CACHE_FILE);
  }

  /** Caches de estações INAMET disponíveis (Cuanza Sul, Icolo e Bengo), opcionalmente de uma província. */
  loadStationCaches(provinceNorm?: string): Array<{ data: CuanzaSulCache; sha256: string }> {
    const out: Array<{ data: CuanzaSulCache; sha256: string }> = [];
    for (const [prov, file] of Object.entries(STATION_CACHE_FILES)) {
      if (provinceNorm && prov !== provinceNorm) {
        continue;
      }
      const cache = this.readCacheJsonWithManifestCheck<CuanzaSulCache>(file);
      if (cache) {
        out.push(cache);
      }
    }
    return out;
  }

  /** Cache e estação de um pixelId (só chaves próprias: nunca 'constructor' & companhia). */
  private stationEntry(
    pixelId: string,
  ): { cache: { data: CuanzaSulCache; sha256: string }; px: CuanzaSulPixel } | undefined {
    for (const cache of this.loadStationCaches()) {
      const px = ownValue(cache.data.pixels, pixelId);
      if (px) {
        return { cache, px };
      }
    }
    return undefined;
  }

  private stationPixel(pixelId: string): CuanzaSulPixel | undefined {
    return this.stationEntry(pixelId)?.px;
  }

  /** Estação de referência mais próxima (Anexo A.1/A.4), dentro do raio da cache (20 km). */
  findReferenceStation(lat: number, lon: number, provinceNorm?: string): ReferenceStation | null {
    let best: ReferenceStation | null = null;
    let bestKm: Decimal | null = null;
    for (const cache of this.loadStationCaches(provinceNorm)) {
      const radius = new Decimal(cache.data.referenceRadiusKm ?? 20);
      for (const px of Object.values(cache.data.pixels)) {
        const km = haversineKm(lat, lon, Number(px.lat), Number(px.lon));
        if (km.gt(radius)) {
          continue;
        }
        if (bestKm === null || km.lt(bestKm)) {
          bestKm = km;
          best = {
            pixelId: px.pixelId,
            stationName: px.stationName,
            municipality: px.municipality,
            lat: px.lat,
            lon: px.lon,
            sourceType: px.sourceType,
            seriesFilledBySatellite: px.seriesFilledBySatellite,
            distanceKm: km.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1),
          };
        }
      }
    }
    return best;
  }

  // ------------------------------------------------------------------ risco de base (RN-88)

  /** Outra estação da mesma cache, a menos de NEIGHBOUR_MAX_KM, que serve de aproximação da chuva na lavra. */
  findNeighbourStation(pixelId: string): NeighbourStation | null {
    const entry = this.stationEntry(pixelId);
    if (!entry) {
      return null;
    }
    let best: NeighbourStation | null = null;
    let bestKm: Decimal | null = null;
    for (const px of Object.values(entry.cache.data.pixels)) {
      if (px.pixelId === pixelId) {
        continue;
      }
      const km = haversineKm(Number(entry.px.lat), Number(entry.px.lon), Number(px.lat), Number(px.lon));
      if (km.gt(NEIGHBOUR_MAX_KM)) {
        continue;
      }
      if (bestKm === null || km.lt(bestKm)) {
        bestKm = km;
        best = {
          pixelId: px.pixelId,
          stationName: px.stationName,
          distanceKm: km.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1),
        };
      }
    }
    return best;
  }

  /** Limites do contrato da estação (os mesmos que decidem), com a percentagem a pagar do Anexo A.5. */
  private stationTierLimits(window: CuanzaSulWindow): StationTierLimits | null {
    if (!window.limitsMm) {
      return null;
    }
    const direction = window.direction === 'EXCESSO' ? 'EXCESSO' : 'SECA';
    const table = direction === 'EXCESSO' ? ANNEX_A5_EXCESS_TIERS : ANNEX_A5_DROUGHT_TIERS;
    const tiers: StationTierLimits['tiers'] = [];
    for (const t of table) {
      const limitMm = ownValue(window.limitsMm, t.limitPct);
      if (!limitMm) {
        return null;
      }
      tiers.push({ limitMm, payoutPct: t.payoutPct });
    }
    return { direction, tiers };
  }

  /**
   * Resultado da estação vizinha: a chuva da janela na vizinha e o que o contrato da vizinha pagaria.
   * Réplica: a época vem da cache (`season`). Produção: a chuva medida na vizinha (`rainfallMm`).
   * `null` sem vizinha, sem a janela ou sem dados válidos.
   */
  getNeighbourOutcome(
    pixelId: string,
    windowId: string,
    input: { season?: string; rainfallMm?: string | null },
  ): (NeighbourStation & { rainfallMm: string; payoutPct: string }) | null {
    const nb = this.findNeighbourStation(pixelId);
    if (!nb) {
      return null;
    }
    const window = ownValue(this.stationPixel(nb.pixelId)?.windows ?? {}, windowId);
    const limits = window ? this.stationTierLimits(window) : null;
    if (!window || !limits) {
      return null;
    }
    let rainfallMm: string | null = input.rainfallMm ?? null;
    if (rainfallMm === null && input.season) {
      const s = window.seasons.find((x) => x.season === input.season);
      rainfallMm = s && s.valid ? s.rainfallMm : null;
    }
    if (rainfallMm === null) {
      return null;
    }
    return { ...nb, rainfallMm, payoutPct: payoutPctAtLimits(rainfallMm, limits) };
  }

  /** Quadrantes por par de estações (referência × vizinha), em todas as janelas que as duas têm. */
  getBasisRiskPairs(): BasisRiskPair[] {
    const pairs: BasisRiskPair[] = [];
    for (const cache of this.loadStationCaches()) {
      for (const px of Object.values(cache.data.pixels)) {
        const nb = this.findNeighbourStation(px.pixelId);
        const nbPx = nb ? ownValue(cache.data.pixels, nb.pixelId) : undefined;
        if (!nb || !nbPx) {
          continue;
        }
        for (const [windowId, w] of Object.entries(px.windows)) {
          const nw = ownValue(nbPx.windows, windowId);
          const refLimits = this.stationTierLimits(w);
          const nbLimits = nw ? this.stationTierLimits(nw) : null;
          if (!nw || !refLimits || !nbLimits) {
            continue;
          }
          const nbBySeason = new Map(nw.seasons.map((s) => [s.season, s]));
          const seasons = w.seasons.map((s) => {
            const o = nbBySeason.get(s.season);
            return {
              season: s.season,
              referenceRainfallMm: s.valid ? s.rainfallMm : null,
              neighbourRainfallMm: o && o.valid ? o.rainfallMm : null,
            };
          });
          const codes = (w as CuanzaSulWindow & { productCodes?: string[] }).productCodes ?? [w.productCode];
          pairs.push({
            province: (cache.data as CuanzaSulCache & { province?: string }).province ?? '',
            windowId,
            productCodes: codes.filter(Boolean),
            direction: refLimits.direction,
            reference: {
              pixelId: px.pixelId,
              stationName: px.stationName,
              distanceKm: '0.0',
              normalMm: w.normalMm,
            },
            neighbour: { ...nb, normalMm: nw.normalMm },
            summary: classifyBasisRisk(seasons, refLimits, nbLimits),
          });
        }
      }
    }
    return pairs;
  }

  /** Aptidão da cultura no ponto (mapas oficiais de aptidão, grelha de 0,05°). */
  getCropSuitability(lat: number, lon: number, crop: string): CropSuitability {
    for (const cache of this.loadStationCaches()) {
      const found = this.suitabilityInGrid(cache.data.suitabilityGrid, lat, lon, crop);
      if (found !== 'SEM_MAPA') {
        return found;
      }
    }
    return 'SEM_MAPA';
  }

  private suitabilityInGrid(
    grid: CuanzaSulCache['suitabilityGrid'] | undefined,
    lat: number,
    lon: number,
    crop: string,
  ): CropSuitability {
    if (!grid) {
      return 'SEM_MAPA';
    }
    const cropNorm = normalizeToken(crop);
    const key = Object.keys(grid.crops).find((k) => {
      const kn = normalizeToken(k);
      return kn === cropNorm || cropNorm.startsWith(kn) || kn.startsWith(cropNorm);
    });
    if (!key) {
      return 'SEM_MAPA';
    }
    const step = new Decimal(grid.stepDeg);
    const col = new Decimal(lon).minus(grid.lonMin).div(step).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toNumber();
    const row = new Decimal(grid.latMax).minus(lat).div(step).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toNumber();
    if (col < 0 || row < 0 || col >= grid.cols || row >= grid.rows) {
      return 'SEM_MAPA';
    }
    return grid.codes[grid.crops[key][row].charAt(col)] ?? 'SEM_MAPA';
  }

  /** Normais (mm) da estação para cada janela em % da normal; null se faltar alguma. */
  getWindowNormals(pixelId: string, config: ProductSchemaConfig): Record<string, string> | null {
    const px = this.stationPixel(pixelId);
    if (!px) {
      return null;
    }
    const normals: Record<string, string> = {};
    for (const w of config.windows ?? []) {
      if (!w.pctOfNormal) {
        continue;
      }
      const win = Object.prototype.hasOwnProperty.call(px.windows, w.windowId)
        ? px.windows[w.windowId]
        : undefined;
      if (!win) {
        return null;
      }
      normals[w.windowId] = win.normalMm;
    }
    return normals;
  }

  /**
   * Converte os limites em % da normal (Anexo A.5) em mm da estação de referência da lavra.
   * Um produto sem janelas em % da normal volta igual. Sem estação ou sem normal: REGION_NOT_COVERED.
   */
  resolveProductConfig(config: ProductSchemaConfig, pixelId: string): ProductSchemaConfig {
    if (!config.windows?.some((w) => Boolean(w.pctOfNormal))) {
      return config;
    }
    if (!config.windows.some((w) => isUnresolvedPctWindow(w))) {
      return config;
    }
    const normals = this.getWindowNormals(pixelId, config);
    if (!normals) {
      throw new RuleException(
        'REGION_NOT_COVERED',
        'A lavra não tem estação INAMET de referência a menos de 20 km com série para este produto.',
        'RN-02',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    try {
      return resolveConfigForNormals(config, normals);
    } catch (err) {
      if (err instanceof EngineRuleError) {
        throw new RuleException(err.code, err.message, err.rule, HttpStatus.UNPROCESSABLE_ENTITY);
      }
      throw err;
    }
  }

  /**
   * RN-23: um contrato (cotação/apólice) usa sempre as normais congeladas na cotação
   * (`pricingBreakdownJson.normalsByWindowId`); só sem elas recorre à estação da lavra.
   */
  resolveForContract(
    config: ProductSchemaConfig,
    contract: {
      farm?: { pixelId: string } | null;
      quote?: { pricingBreakdownJson?: unknown } | null;
      pricingBreakdownJson?: unknown;
    },
  ): ProductSchemaConfig {
    if (!config.windows?.some((w) => isUnresolvedPctWindow(w))) {
      return config;
    }
    const frozen = frozenNormalsOf(contract.pricingBreakdownJson ?? contract.quote?.pricingBreakdownJson);
    if (frozen) {
      try {
        return resolveConfigForNormals(config, frozen);
      } catch (err) {
        if (!(err instanceof EngineRuleError)) {
          throw err;
        }
      }
    }
    if (!contract.farm?.pixelId) {
      throw new RuleException(
        'NORMAL_INDISPONIVEL',
        'Contrato sem normais congeladas nem lavra para as obter.',
        'R26',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    return this.resolveProductConfig(config, contract.farm.pixelId);
  }

  /** P95 da chuva restante por década, da janela da estação (adiantamento opcional). */
  getStationP95RemainingByDekad(pixelId: string, windowId: string): string[] | null {
    const px = this.stationPixel(pixelId);
    const win = px && Object.prototype.hasOwnProperty.call(px.windows, windowId) ? px.windows[windowId] : undefined;
    return win ? [...win.p95RemainingByDekad] : null;
  }

  private getStationSeries(pixelId: string, config: ProductSchemaConfig): QuoteSeriesResult {
    const entry = this.stationEntry(pixelId);
    const cache = entry?.cache;
    const px = entry?.px;
    if (!cache || !px) {
      throw new RuleException(
        'REGION_NOT_COVERED',
        'A lavra não tem estação INAMET de referência a menos de 20 km.',
        'RN-02',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    const windowIds = (config.windows ?? []).filter((w) => w.pctOfNormal).map((w) => w.windowId);
    const perWindow = windowIds.map((id) => {
      const win = Object.prototype.hasOwnProperty.call(px.windows, id) ? px.windows[id] : undefined;
      if (!win) {
        throw new RuleException(
          'REGION_NOT_COVERED',
          `A estação ${px.stationName} não tem série para a janela ${id}.`,
          'RN-02',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      return new Map(
        win.seasons.filter((s) => s.valid && s.rainfallMm !== null).map((s) => [s.season, s.rainfallMm as string]),
      );
    });
    // A.7: só épocas válidas em todas as janelas do produto.
    const seasons: SeasonRainfallPoint[] = [...perWindow[0].keys()]
      .filter((season) => perWindow.every((m) => m.has(season)))
      .map((season) => {
        const rainfallByWindowId: Record<string, string> = {};
        windowIds.forEach((id, i) => {
          rainfallByWindowId[id] = perWindow[i].get(season) as string;
        });
        return { season, rainfallMm: rainfallByWindowId[windowIds[0]], rainfallByWindowId };
      });
    return {
      seasons,
      sourceCode: STATION_SOURCE_CODE,
      datasetHash: cache.sha256,
      seriesFilledBySatellite: px.seriesFilledBySatellite,
      referenceStation: px.stationName,
    };
  }
}

/** Distância em km entre dois pontos (fórmula de Haversine, raio médio da Terra 6371 km). */
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): Decimal {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return new Decimal(6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

/** Normais por janela guardadas na cotação (RN-23), se existirem. */
export function frozenNormalsOf(pricingBreakdownJson: unknown): Record<string, string> | null {
  if (!pricingBreakdownJson || typeof pricingBreakdownJson !== 'object') {
    return null;
  }
  const normals = (pricingBreakdownJson as { normalsByWindowId?: unknown }).normalsByWindowId;
  if (!normals || typeof normals !== 'object') {
    return null;
  }
  return normals as Record<string, string>;
}

/** Normais (mm) de uma configuração já resolvida, para congelar na cotação. */
export function normalsOfResolvedConfig(config: ProductSchemaConfig): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const w of config.windows ?? []) {
    if (w.pctOfNormal && w.normalMm) {
      out[w.windowId] = w.normalMm;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

function ownValue<T>(obj: Record<string, T> | undefined, key: string): T | undefined {
  return obj && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}
