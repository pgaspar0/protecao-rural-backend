import { Controller, Get, HttpStatus, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/auth/roles.decorator';
import { RuleException } from '../../common/filters/rule-exception';
import { GenericCacheAdapter } from './generic-cache.adapter';

const SUMMARIES_FILE = 'inamet_station_summaries_1991_2025.json';
const PROVINCES = ['cuanza-sul', 'icolo-e-bengo'] as const;
type ProvinceKey = (typeof PROVINCES)[number];

interface StationSummary {
  pixelId: string;
  stationName: string;
  province: string;
  municipality: string;
  sourceType: string;
  lat: string;
  lon: string;
  altitudeM: string;
  firstYear: number;
  lastYear: number;
  annual: { year: number; mm: string | null; missingDays: number; valid: boolean }[];
  monthlyMean: { month: number; mm: string | null; years: number }[];
}

interface SummariesCache {
  datasetVersion: string;
  license: string;
  rules: Record<string, string>;
  provinces: Record<ProvinceKey, { province: string; excluded: { file: string; reason: string }[]; stations: StationSummary[] }>;
}

/**
 * Chuva por estação INAMET para o painel do Gestor: total anual e média mensal (só agregados, licença INAMET).
 * Lê data/cache com verificação SHA-256 no manifesto (RN-30); as séries diárias nunca saem da API.
 */
@ApiTags('sources')
@ApiBearerAuth()
@Controller('admin/stations')
@Roles('MANAGER')
export class StationPrecipitationController {
  constructor(private readonly cacheAdapter: GenericCacheAdapter) {}

  @Get('precipitation')
  @ApiOperation({
    summary: 'Chuva por estação INAMET: total anual e média mensal (mm), só para o Gestor (licença INAMET)',
  })
  @ApiQuery({ name: 'province', required: false, enum: PROVINCES })
  getPrecipitation(@Query('province') province?: string) {
    const wanted = province?.trim().toLowerCase();
    if (wanted && !(PROVINCES as readonly string[]).includes(wanted)) {
      throw new RuleException(
        'PROVINCE_NOT_COVERED',
        `Província sem estações no piloto: ${province}. Use ${PROVINCES.join(' ou ')}.`,
        'RN-02',
        HttpStatus.BAD_REQUEST,
      );
    }
    const { data, sha256, artifact } = this.cacheAdapter.readCacheJsonWithManifestCheck<SummariesCache>(SUMMARIES_FILE);
    const keys = wanted ? [wanted as ProvinceKey] : [...PROVINCES];
    return {
      datasetVersion: data.datasetVersion,
      sourceCode: artifact.sourceCode,
      cacheSha256: sha256,
      license: data.license,
      rules: data.rules,
      provinces: keys.map((key) => {
        const p = data.provinces[key];
        return {
          key,
          province: p.province,
          excluded: p.excluded,
          stations: p.stations.map((s) => ({
            pixelId: s.pixelId,
            name: s.stationName,
            municipality: s.municipality,
            sourceType: s.sourceType,
            lat: Number(s.lat),
            lon: Number(s.lon),
            altitudeM: Number(s.altitudeM),
            firstYear: s.firstYear,
            lastYear: s.lastYear,
            annual: s.annual.map((a) => ({ year: a.year, mm: a.mm, valid: a.valid, missingDays: a.missingDays })),
            monthlyMean: s.monthlyMean.map((m) => ({ month: m.month, mm: m.mm, years: m.years })),
          })),
        };
      }),
    };
  }
}
