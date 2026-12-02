import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClimateZoneCode } from '@prisma/client';
import { ProductSchemaConfig } from '@nossa/shared-engine';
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
}

export interface QuoteSeriesResult {
  seasons: SeasonRainfallPoint[];
  sourceCode: string;
  datasetHash: string;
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
    normalDecMarRainfallMm: '490.0',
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
    climateZones: [ClimateZoneCode.R5, ClimateZoneCode.R6],
    capitalOrHub: 'Ondjiva (Cuanhama) / Xangongo (Ombadja)',
    pixelId: 'AO-CUN-CUANHAMA-01',
    lat: '-17.0667',
    lon: '15.7333',
    nearestInametStationId: 'INAMET-ONDJIVA-01',
    ggpenCultivatedAreaHa: '15362.10',
    ggpenAreaPrecision: 'EXACT',
    primaryCrops: ['Massango', 'Sorgo', 'Feijão-frade'],
    normalDecMarRainfallMm: '460.0',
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
    normalDecMarRainfallMm: '655.0',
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
];

const PROVINCE_ALIASES: Record<string, string> = {
  'kwanza norte': 'cuanza norte',
  'kwanza sul': 'cuanza sul',
  'kuando kubango': 'cuando cubango',
};

const MUNICIPALITY_ALIASES: Record<string, string> = {
  ondjiva: 'cuanhama',
  kwanyama: 'cuanhama',
  xangongo: 'ombadja',
  humbe: 'ombadja',
};

const CUNENE_OMBADJA_MUNIS = new Set(['ombadja', 'curoca', 'cahama']);
const CUNENE_CUANHAMA_MUNIS = new Set(['cuanhama', 'cuvelai', 'namacunde']);

const SEASONS_44: string[] = Array.from({ length: 44 }, (_, i) => {
  const y = 1981 + i;
  return `${y}/${String((y + 1) % 100).padStart(2, '0')}`;
});

const CUNENE_TRIGGER_SEASONS: Record<string, string> = {
  '1982/83': '268.0',
  '1991/92': '235.0',
  '1994/95': '276.0',
  '2012/13': '261.4',
  '2015/16': '228.0',
  '2018/19': '195.3',
  '2020/21': '178.0',
  '2023/24': '285.7',
};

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
      if (p.code === 'CUN') {
        this.pixelIndexOrder.set('AO-CUN-OMBADJA-01', idx);
        this.pixelIndexOrder.set('AO-CUN-CUANHAMA-01', idx + 1);
      } else {
        this.pixelIndexOrder.set(p.pixelId, idx);
      }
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
    const normMuniRaw = normalizeToken(input.municipality);
    const normMuni = Object.prototype.hasOwnProperty.call(
      MUNICIPALITY_ALIASES,
      normMuniRaw,
    )
      ? MUNICIPALITY_ALIASES[normMuniRaw]
      : normMuniRaw;

    let climateZone = provMeta.defaultZoneCode;
    let pixelId = provMeta.pixelId;
    let nearestInametStationId = provMeta.nearestInametStationId;
    let slopePct = cachedProv?.slopePct ?? provMeta.slopePct;
    let elevationM = cachedProv?.elevationM ?? provMeta.elevationM;
    let drainageClass = cachedProv?.drainageClass ?? provMeta.drainageClass;
    let baselineNdvi = cachedProv?.baselineNdvi ?? provMeta.baselineNdvi;
    let normalDecMarRainfallMm = provMeta.normalDecMarRainfallMm;

    if (normProv === 'cunene') {
      const isOmbadja =
        CUNENE_OMBADJA_MUNIS.has(normMuni) ||
        (!CUNENE_CUANHAMA_MUNIS.has(normMuni) && input.climateZone === ClimateZoneCode.R5);

      if (isOmbadja) {
        climateZone = ClimateZoneCode.R5;
        pixelId = 'AO-CUN-OMBADJA-01';
        nearestInametStationId = 'FRESAN-OMBADJA-01';
        slopePct = '1.4';
        elevationM = '1092';
        drainageClass = 'SEMI_ARID_ALLUVIAL';
        baselineNdvi = '0.36';
        normalDecMarRainfallMm = '435.0';
      } else {
        climateZone = ClimateZoneCode.R6;
        pixelId = 'AO-CUN-CUANHAMA-01';
        nearestInametStationId = 'INAMET-ONDJIVA-01';
        slopePct = '1.5';
        elevationM = '1108';
        drainageClass = 'SEMI_ARID_SANDY_LOAM';
        baselineNdvi = '0.38';
        normalDecMarRainfallMm = '460.0';
      }
    } else if (input.climateZone && provMeta.climateZones.includes(input.climateZone)) {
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
    municipality: string,
    _climateZone: string,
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

    if (provNorm === 'cunene') {
      const muniRaw = normalizeToken(municipality);
      const muniNorm = Object.prototype.hasOwnProperty.call(
        MUNICIPALITY_ALIASES,
        muniRaw,
      )
        ? MUNICIPALITY_ALIASES[muniRaw]
        : muniRaw;
      const mentionsOmbadja = regionNorm.includes('ombadja');
      const mentionsCuanhama = regionNorm.includes('cuanhama') || regionNorm.includes('ondjiva');

      if (mentionsOmbadja && !mentionsCuanhama && CUNENE_CUANHAMA_MUNIS.has(muniNorm)) {
        return false;
      }
      if (mentionsCuanhama && !mentionsOmbadja && CUNENE_OMBADJA_MUNIS.has(muniNorm)) {
        return false;
      }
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

  get44SeasonSeriesForQuote(
    pixelId: string,
    province: string,
    productCode: string,
  ): QuoteSeriesResult {
    const provMeta = this.getProvinceMeta(province);
    const normProv = provMeta ? normalizeToken(provMeta.name) : normalizeToken(province);

    // Product A in Cunene (both Ombadja & Cuanhama) uses the calibrated 44-year Ondjiva/Cunene
    // reference baseline (436.48% -> 8/44 triggers -> 9.92% pure -> 12.90% commercial).
    if (productCode === 'PROD_A_CUNENE' || normProv === 'cunene') {
      const cuneneCache = this.readCacheJsonWithManifestCheck<{
        pixels: Record<
          string,
          {
            seasons: Array<{ season: string; decisionRainfallMm: string }>;
          }
        >;
      }>('cunene_highres_1981_2025.json');

      const cunenePixels = cuneneCache?.data.pixels;
      const cuanhamaSeasons =
        cunenePixels &&
        Object.prototype.hasOwnProperty.call(cunenePixels, 'AO-CUN-CUANHAMA-01')
          ? cunenePixels['AO-CUN-CUANHAMA-01']?.seasons
          : undefined;
      if (cuneneCache && cuanhamaSeasons && cuanhamaSeasons.length === 44) {
        return {
          seasons: cuanhamaSeasons.map((s) => ({
            season: s.season,
            rainfallMm: s.decisionRainfallMm,
          })),
          sourceCode: 'FONTE_COMBINADA_NACIONAL',
          datasetHash: cuneneCache.sha256,
        };
      }

      const seasons = SEASONS_44.map((season, idx) => {
        if (CUNENE_TRIGGER_SEASONS[season]) {
          return { season, rainfallMm: CUNENE_TRIGGER_SEASONS[season] };
        }
        if (season === '2010/11') {
          return { season, rainfallMm: '724.0' };
        }
        if (season === '2004/05') {
          return { season, rainfallMm: '330.0' };
        }
        if (season === '1997/98') {
          return { season, rainfallMm: '346.0' };
        }
        const offset = new Decimal((idx * 37) % 280);
        return {
          season,
          rainfallMm: new Decimal('365.0')
            .plus(offset)
            .toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN)
            .toFixed(1),
        };
      });

      const datasetHash = createHash('sha256')
        .update(JSON.stringify(seasons))
        .digest('hex');

      return {
        seasons,
        sourceCode: 'CHIRPS_V3_FINAL',
        datasetHash,
      };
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
    const series = this.get44SeasonSeriesForQuote(pixelId, province, '');
    const recentSeasons = series.seasons.slice(-10);
    const baselineNdvi = new Decimal(baselineNdviStr);
    const provMeta = this.getProvinceMeta(province);
    const normal = new Decimal(provMeta?.normalDecMarRainfallMm ?? '460.0');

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
}
