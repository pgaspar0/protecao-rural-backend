import { HttpStatus, Injectable } from '@nestjs/common';
import {
  Observation,
  ObservationVariable,
  Prisma,
  QualityFlag,
} from '@prisma/client';
import { createHash } from 'crypto';
import Decimal from 'decimal.js';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { RuleException } from '../../common/filters/rule-exception';
import { PrismaService, PrismaTx } from '../../common/prisma/prisma.service';
import { SourcesService } from '../sources/sources.service';
import {
  CombinedObservationsQueryDto,
  IngestObservationsDto,
  ObservationItemDto,
  QueryObservationsDto,
} from './dto/observations.dto';

export interface ObservationActor {
  id?: string | null;
  role: string;
}

export interface SerializedObservation {
  id: string;
  sourceCode: string;
  datasetVersion: string;
  pixelId: string;
  stationId: string | null;
  observedDate: string;
  variable: ObservationVariable;
  valueDecimal: string;
  unit: string;
  qualityFlag: QualityFlag;
  rawFileRef: string | null;
  rawFileSha256: string;
  ingestedAt: string;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  const days = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return days[month - 1] ?? 0;
}

export function parseStrictIsoDateToUtcIso(raw: string): string {
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    throw new RuleException(
      'INVALID_OBSERVED_DATE',
      `Data de observação inválida (esperado YYYY-MM-DD): "${raw}".`,
      'RN-31',
      HttpStatus.BAD_REQUEST,
    );
  }
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month)
  ) {
    throw new RuleException(
      'INVALID_OBSERVED_DATE',
      `Data de observação inválida no calendário: "${raw}".`,
      'RN-31',
      HttpStatus.BAD_REQUEST,
    );
  }

  return `${match[1]}-${match[2]}-${match[3]}T00:00:00.000Z`;
}

function defaultUnitForVariable(variable: ObservationVariable): string {
  switch (variable) {
    case ObservationVariable.PRECIP_MM:
      return 'mm';
    case ObservationVariable.NDVI:
      return 'index';
    case ObservationVariable.SOIL_MOISTURE:
      return 'z-score';
    case ObservationVariable.SPI_3:
      return 'z-score';
    case ObservationVariable.TMAX_C:
      return 'C';
    default:
      return 'mm';
  }
}

function formatObservedDate(val: Date | string): string {
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  return String(val).slice(0, 10);
}

@Injectable()
export class ObservationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clockService: ClockService,
    private readonly auditService: AuditService,
    private readonly sourcesService: SourcesService,
  ) {}

  serializeObservation(row: Observation): SerializedObservation {
    return {
      id: row.id,
      sourceCode: row.sourceCode,
      datasetVersion: row.datasetVersion,
      pixelId: row.pixelId,
      stationId: row.stationId,
      observedDate: formatObservedDate(row.observedDate),
      variable: row.variable,
      valueDecimal:
        typeof row.valueDecimal === 'string'
          ? row.valueDecimal
          : row.valueDecimal.toString(),
      unit: row.unit,
      qualityFlag: row.qualityFlag,
      rawFileRef: row.rawFileRef,
      rawFileSha256: row.rawFileSha256,
      ingestedAt:
        row.ingestedAt instanceof Date
          ? row.ingestedAt.toISOString()
          : String(row.ingestedAt),
    };
  }

  async ingestObservations(
    actor: ObservationActor | null,
    dto: IngestObservationsDto,
    tx?: PrismaTx,
  ) {
    const sourceCode = dto.sourceCode.trim();
    const dataSource = await this.prisma.dataSource.findUnique({
      where: { code: sourceCode },
    });
    if (!dataSource) {
      throw new RuleException(
        'SOURCE_NOT_FOUND',
        `Fonte de dados desconhecida: ${sourceCode}.`,
        'RN-31',
        HttpStatus.NOT_FOUND,
      );
    }

    const clockMeta = await this.clockService.getClockMetadata();
    const now = await this.clockService.now();

    let items: ObservationItemDto[];
    let cacheDatasetVersion: string | undefined;

    if (dto.observations !== undefined) {
      items = dto.observations;
    } else {
      const cacheRecords = this.sourcesService.loadCacheObservations(
        sourceCode,
        dto.pixelId,
      );
      cacheDatasetVersion = cacheRecords[0]?.datasetVersion;
      items = cacheRecords.map((r) => ({
        pixelId: r.pixelId,
        stationId: r.stationId ?? undefined,
        observedDate: r.observedDate,
        variable: r.variable as ObservationVariable,
        valueDecimal: r.valueDecimal,
        unit: r.unit,
        rawFileRef: r.rawFileRef ?? undefined,
        rawFileSha256: r.rawFileSha256,
      }));
    }

    const resolvedDatasetVersion =
      dto.datasetVersion?.trim() || cacheDatasetVersion || 'v3.0-2026';

    const batchDigest = createHash('sha256')
      .update(
        JSON.stringify({
          sourceCode,
          datasetVersion: resolvedDatasetVersion,
          count: items.length,
          firstSha: items[0]?.rawFileSha256 ?? null,
        }),
      )
      .digest('hex');

    const isSimulatedMode =
      dto.isSimulated === true ||
      sourceCode === 'REPLAY_SOURCE' ||
      clockMeta.replayActive === true;

    let validCount = 0;
    let invalidCount = 0;

    const prepared: Array<{
      pixelId: string;
      stationId: string | null;
      observedDateIso: string;
      variable: ObservationVariable;
      valueStr: string;
      unit: string;
      qualityFlag: QualityFlag;
      rawFileRef: string | null;
      rawFileSha256: string;
    }> = [];

    for (const item of items) {
      const pixelId = (item.pixelId || dto.pixelId || '').trim();
      if (!pixelId) {
        throw new RuleException(
          'MISSING_PIXEL_ID',
          'Identificador de píxel obrigatório na observação.',
          'RN-31',
          HttpStatus.BAD_REQUEST,
        );
      }

      const observedDateIso = parseStrictIsoDateToUtcIso(item.observedDate);

      let decVal: Decimal;
      try {
        decVal = new Decimal(String(item.valueDecimal));
      } catch {
        throw new RuleException(
          'INVALID_OBSERVATION_VALUE',
          `Valor decimal inválido na observação (${String(item.valueDecimal)}).`,
          'RN-32',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (!decVal.isFinite()) {
        throw new RuleException(
          'INVALID_OBSERVATION_VALUE',
          `Valor numérico não finito na observação (${String(item.valueDecimal)}).`,
          'RN-32',
          HttpStatus.BAD_REQUEST,
        );
      }

      let itemSha: string;
      if (item.rawFileSha256 !== undefined) {
        const trimmedSha = String(item.rawFileSha256).trim();
        if (!/^[a-f0-9]{64}$/i.test(trimmedSha)) {
          throw new RuleException(
            'INVALID_RAW_FILE_SHA256',
            `Hash SHA-256 inválido para o ficheiro bruto: "${trimmedSha}".`,
            'RN-31',
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }
        itemSha = trimmedSha.toLowerCase();
      } else {
        itemSha = createHash('sha256')
          .update(
            `${sourceCode}:${resolvedDatasetVersion}:${pixelId}:${item.observedDate}:${item.variable}:${decVal.toFixed(4)}`,
          )
          .digest('hex');
      }

      let qualityFlag: QualityFlag;
      if (
        item.variable === ObservationVariable.PRECIP_MM &&
        (decVal.lt(0) || decVal.gt(300))
      ) {
        qualityFlag = QualityFlag.INVALID;
        invalidCount += 1;
      } else {
        qualityFlag = isSimulatedMode ? QualityFlag.SIMULATED : QualityFlag.VALID;
        validCount += 1;
      }

      prepared.push({
        pixelId,
        stationId: item.stationId?.trim() || null,
        observedDateIso,
        variable: item.variable,
        valueStr: decVal.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN).toFixed(4),
        unit: item.unit?.trim() || defaultUnitForVariable(item.variable),
        qualityFlag,
        rawFileRef: item.rawFileRef?.trim() || null,
        rawFileSha256: itemSha,
      });
    }

    const batchSha256 = prepared[0]?.rawFileSha256 ?? batchDigest;

    const persist = async (db: PrismaTx) => {
      for (const row of prepared) {
        await db.observation.upsert({
          where: {
            sourceCode_datasetVersion_pixelId_observedDate_variable: {
              sourceCode,
              datasetVersion: resolvedDatasetVersion,
              pixelId: row.pixelId,
              observedDate: row.observedDateIso,
              variable: row.variable,
            },
          },
          update: {
            stationId: row.stationId,
            valueDecimal: row.valueStr,
            unit: row.unit,
            qualityFlag: row.qualityFlag,
            rawFileRef: row.rawFileRef,
            rawFileSha256: row.rawFileSha256,
            ingestedAt: now,
          },
          create: {
            sourceCode,
            datasetVersion: resolvedDatasetVersion,
            pixelId: row.pixelId,
            stationId: row.stationId,
            observedDate: row.observedDateIso,
            variable: row.variable,
            valueDecimal: row.valueStr,
            unit: row.unit,
            qualityFlag: row.qualityFlag,
            rawFileRef: row.rawFileRef,
            rawFileSha256: row.rawFileSha256,
            ingestedAt: now,
          },
        });
      }

      await db.dataSource.update({
        where: { code: sourceCode },
        data: { lastIngestedAt: now },
      });

      await this.auditService.record(db, {
        actorId: actor?.id ?? null,
        actorRole: actor?.role ?? 'SYSTEM',
        action: 'OBSERVATIONS_INGESTED',
        entityType: 'Observation',
        entityId: sourceCode,
        ruleCode: 'RN-31',
        payloadJson: {
          sourceCode,
          datasetVersion: resolvedDatasetVersion,
          ingestedCount: prepared.length,
          validCount,
          invalidCount,
          rawFileSha256: batchSha256,
          isSimulated: isSimulatedMode || clockMeta.isSimulated,
        },
      });
    };

    if (tx) {
      await persist(tx);
    } else {
      await this.prisma.$transaction((trx) => persist(trx), {
        maxWait: 15000,
        timeout: 60000,
      });
    }

    return {
      sourceCode,
      datasetVersion: resolvedDatasetVersion,
      rawFileSha256: batchSha256,
      ingestedCount: prepared.length,
      validCount,
      invalidCount,
      isSimulated: isSimulatedMode || clockMeta.isSimulated,
    };
  }

  async findAll(query: QueryObservationsDto = {}): Promise<SerializedObservation[]> {
    const where: Prisma.ObservationWhereInput = {};
    if (query.source) {
      where.sourceCode = query.source.trim();
    }
    if (query.pixel) {
      where.pixelId = query.pixel.trim();
    }
    if (query.variable) {
      where.variable = query.variable;
    }
    if (query.qualityFlag) {
      where.qualityFlag = query.qualityFlag;
    }
    if (query.from || query.to) {
      const dateFilter: Prisma.DateTimeFilter = {};
      if (query.from) {
        dateFilter.gte = parseStrictIsoDateToUtcIso(query.from);
      }
      if (query.to) {
        dateFilter.lte = parseStrictIsoDateToUtcIso(query.to);
      }
      where.observedDate = dateFilter;
    }

    const rows = await this.prisma.observation.findMany({
      where,
      orderBy: [
        { observedDate: 'asc' },
        { sourceCode: 'asc' },
        { ingestedAt: 'asc' },
        { datasetVersion: 'asc' },
      ],
    });

    return rows.map((r) => this.serializeObservation(r));
  }

  async getCombinedSeries(query: CombinedObservationsQueryDto = {}) {
    const combinedDb = await this.findAll({
      source: 'FONTE_COMBINADA_NACIONAL',
      pixel: query.pixel,
      from: query.from,
      to: query.to,
      variable: ObservationVariable.PRECIP_MM,
    });
    if (combinedDb.length > 0) {
      return combinedDb;
    }

    const chirpsDb = await this.findAll({
      source: 'CHIRPS_V3_FINAL',
      pixel: query.pixel,
      from: query.from,
      to: query.to,
      variable: ObservationVariable.PRECIP_MM,
    });
    if (chirpsDb.length > 0) {
      return chirpsDb.map((row) => ({
        ...row,
        sourceCode: 'FONTE_COMBINADA_NACIONAL',
      }));
    }

    return this.sourcesService
      .loadCacheObservations(
        'FONTE_COMBINADA_NACIONAL',
        query.pixel,
        query.from,
        query.to,
      )
      .filter((r) => r.variable === 'PRECIP_MM');
  }

  async getWindowObservations(
    pixelId: string,
    sourceCode: string,
    fromDate: string,
    toDate: string,
  ): Promise<SerializedObservation[]> {
    const rows = await this.findAll({
      pixel: pixelId,
      source: sourceCode,
      from: fromDate,
      to: toDate,
      variable: ObservationVariable.PRECIP_MM,
    });

    const byDate = new Map<string, SerializedObservation>();
    for (const row of rows) {
      const existing = byDate.get(row.observedDate);
      const isNewer =
        !existing ||
        row.ingestedAt > existing.ingestedAt ||
        (row.ingestedAt === existing.ingestedAt &&
          row.datasetVersion.localeCompare(existing.datasetVersion, undefined, {
            numeric: true,
          }) >= 0);
      if (isNewer) {
        byDate.set(row.observedDate, row);
      }
    }

    return Array.from(byDate.values()).sort((a, b) =>
      a.observedDate.localeCompare(b.observedDate),
    );
  }

  async getEvidenceSnapshot(
    pixelId: string,
    fromDate: string,
    toDate: string,
  ): Promise<{
    pixelId: string;
    ndvi: string | null;
    spi3: string | null;
    soilMoistureAnomaly: string | null;
    tmaxC: string | null;
    precipObservations: SerializedObservation[];
  }> {
    const rows = await this.findAll({
      pixel: pixelId,
      from: fromDate,
      to: toDate,
    });

    const latestByVar = new Map<ObservationVariable, SerializedObservation>();
    const precipObservations: SerializedObservation[] = [];

    for (const row of rows) {
      if (row.qualityFlag === QualityFlag.INVALID) {
        continue;
      }
      if (row.variable === ObservationVariable.PRECIP_MM) {
        precipObservations.push(row);
      } else {
        latestByVar.set(row.variable, row);
      }
    }

    return {
      pixelId,
      ndvi: latestByVar.get(ObservationVariable.NDVI)?.valueDecimal ?? null,
      spi3: latestByVar.get(ObservationVariable.SPI_3)?.valueDecimal ?? null,
      soilMoistureAnomaly:
        latestByVar.get(ObservationVariable.SOIL_MOISTURE)?.valueDecimal ?? null,
      tmaxC: latestByVar.get(ObservationVariable.TMAX_C)?.valueDecimal ?? null,
      precipObservations,
    };
  }

  async deleteSimulatedObservations(): Promise<number> {
    const res = await this.prisma.observation.deleteMany({
      where: {
        OR: [
          { sourceCode: 'REPLAY_SOURCE' },
          { qualityFlag: QualityFlag.SIMULATED },
        ],
      },
    });
    return res.count;
  }
}
