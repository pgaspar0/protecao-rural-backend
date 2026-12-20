import {
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Farm, ProductVersionStatus } from '@prisma/client';
import { ProductSchemaConfig } from '@shared/engine';
import Decimal from 'decimal.js';
import { AuditService } from '../../common/audit/audit.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { RuleException } from '../../common/filters/rule-exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  AngolaClimateDataService,
  normalizeToken,
} from './angola-climate-data.service';
import { CreateFarmDto } from './dto/create-farm.dto';

const MIN_FARM_AREA_HA = new Decimal('0.25');
const MAX_FARM_AREA_HA = new Decimal('5.00');
const DIVERGENCE_WARNING_THRESHOLD_PCT = new Decimal('50.00');

export interface FarmResponsePayload {
  id: string;
  ownerId: string;
  name: string;
  province: string;
  municipality: string;
  climateZone: string;
  lat: number;
  lon: number;
  outline: { lat: number; lon: number }[] | null;
  pixelId: string;
  nearestInametStationId: string;
  declaredAreaHa: string;
  declaredCrop: string;
  ggpenEstimatedAreaHa: string | null;
  ggpenCropType: string | null;
  ggpenLandUseClass: string | null;
  ggpenNdviBaseline: string | null;
  ggpenNdviTier: string | null;
  slopePct: string | null;
  elevationM: string | null;
  drainageClass: string | null;
  warnings: string[];
  createdAt: string;
}

@Injectable()
export class FarmsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly climateData: AngolaClimateDataService,
  ) { }

  private serializeFarm(farm: Farm, warnings: string[] = []): FarmResponsePayload {
    return {
      id: farm.id,
      ownerId: farm.ownerId,
      name: farm.name,
      province: farm.province,
      municipality: farm.municipality,
      climateZone: farm.climateZone,
      lat: farm.lat,
      lon: farm.lon,
      outline: Array.isArray(farm.outline) ? (farm.outline as { lat: number; lon: number }[]) : null,
      pixelId: farm.pixelId,
      nearestInametStationId: farm.nearestInametStationId,
      declaredAreaHa: farm.declaredAreaHa.toString(),
      declaredCrop: farm.declaredCrop,
      ggpenEstimatedAreaHa: farm.ggpenEstimatedAreaHa
        ? farm.ggpenEstimatedAreaHa.toString()
        : null,
      ggpenCropType: farm.ggpenCropType,
      ggpenLandUseClass: farm.ggpenLandUseClass,
      ggpenNdviBaseline: farm.ggpenNdviBaseline
        ? farm.ggpenNdviBaseline.toString()
        : null,
      ggpenNdviTier: farm.ggpenNdviTier,
      slopePct: farm.slopePct ? farm.slopePct.toString() : null,
      elevationM: farm.elevationM ? farm.elevationM.toString() : null,
      drainageClass: farm.drainageClass,
      warnings,
      createdAt: farm.createdAt.toISOString(),
    };
  }

  private computeWarnings(
    declaredAreaHa: Decimal,
    ggpenEstimatedAreaHa: string | null,
    declaredCrop: string,
    ggpenCropType: string | null,
  ): { areaDivergencePct: string; warnings: string[] } {
    const warnings: string[] = [];
    let areaDivergencePct = '0.00';

    if (ggpenEstimatedAreaHa) {
      const ggpenArea = new Decimal(ggpenEstimatedAreaHa);
      if (ggpenArea.gt(0)) {
        const diffPct = declaredAreaHa
          .minus(ggpenArea)
          .abs()
          .div(ggpenArea)
          .mul(100)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN);
        areaDivergencePct = diffPct.toFixed(2);
        if (diffPct.gt(DIVERGENCE_WARNING_THRESHOLD_PCT)) {
          warnings.push(
            `Diferença entre área declarada (${declaredAreaHa.toFixed(2)} ha) e área de referência GGPEN (${ggpenArea.toFixed(2)} ha) assinalada para revisão (${areaDivergencePct}%).`,
          );
        }
      }
    }

    if (ggpenCropType) {
      const declNorm = normalizeToken(declaredCrop);
      const primaryTokens = ggpenCropType
        .split('/')
        .map((c) => normalizeToken(c))
        .filter(Boolean);
      if (primaryTokens.length > 0 && !primaryTokens.includes(declNorm)) {
        warnings.push(
          `Cultura declarada ("${declaredCrop}") diverge das culturas principais GGPEN (${ggpenCropType}).`,
        );
      }
    }

    return { areaDivergencePct, warnings };
  }

  async create(
    currentUser: AuthenticatedUser,
    dto: CreateFarmDto,
  ): Promise<FarmResponsePayload> {
    const user = await this.prisma.user.findUnique({
      where: { id: currentUser.id },
      select: { id: true, isActive: true, role: true },
    });
    if (!user || !user.isActive) {
      throw new RuleException(
        'USER_INACTIVE',
        'Conta de cliente inactiva ou inexistente.',
        'RN-01',
        HttpStatus.FORBIDDEN,
      );
    }

    // RN-06: Declared area in [0.25, 5.00] ha using Decimal
    const declaredArea = new Decimal(String(dto.declaredAreaHa));
    const outline = this.checkOutline(dto);
    if (declaredArea.lt(MIN_FARM_AREA_HA) || declaredArea.gt(MAX_FARM_AREA_HA)) {
      throw new RuleException(
        'INVALID_FARM_AREA',
        `A área declarada (${declaredArea.toFixed(2)} ha) deve estar entre 0,25 ha e 5,00 ha.`,
        'RN-06',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    // RN-02: Validate Angolan bounding box, province, and climate zone / pixel
    const resolved = this.climateData.resolveFarmLocation({
      province: dto.province,
      municipality: dto.municipality,
      lat: dto.lat,
      lon: dto.lon,
      climateZone: dto.climateZone,
    });

    // RN-02: Non-vegetal area check (GGPEN NDVI < 0)
    if (new Decimal(resolved.ggpenNdviBaseline).lt(0)) {
      throw new RuleException(
        'NON_VEGETAL_AREA',
        'Área sem actividade vegetal detectada pelo GGPEN Tech-Agro.',
        'RN-02',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    // RN-02: Verify at least one PUBLISHED active product covers this location
    const publishedVersions = await this.prisma.productVersion.findMany({
      where: {
        status: ProductVersionStatus.PUBLISHED,
        product: { active: true },
      },
      select: { configJson: true },
    });

    const isRegionCovered = publishedVersions.some((pv) =>
      this.climateData.doesProductCoverLocation(
        pv.configJson as unknown as ProductSchemaConfig,
        resolved.province,
        resolved.municipality,
        resolved.climateZone,
        resolved.pixelId,
      ),
    );

    if (!isRegionCovered) {
      throw new RuleException(
        'REGION_NOT_COVERED',
        'Região ainda não coberta por nenhum produto publicado.',
        'RN-02',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const { warnings } = this.computeWarnings(
      declaredArea,
      resolved.ggpenEstimatedAreaHa,
      dto.declaredCrop,
      resolved.ggpenCropType,
    );

    // Mapas oficiais de aptidão (Cuanza Sul): aviso, nunca bloqueio.
    const suitability = this.climateData.getCropSuitability(dto.lat, dto.lon, dto.declaredCrop);
    if (suitability === 'NAO_SATISFATORIA') {
      warnings.push(
        `CROP_SUITABILITY_NAO_SATISFATORIA: o mapa de aptidão classifica este local como não satisfatório para ${dto.declaredCrop.trim()}.`,
      );
    }

    const farm = await this.prisma.$transaction(async (tx) => {
      const created = await tx.farm.create({
        data: {
          ownerId: user.id,
          name: dto.name.trim(),
          province: resolved.province,
          municipality: resolved.municipality,
          climateZone: resolved.climateZone,
          lat: dto.lat,
          lon: dto.lon,
          ...(outline ? { outline } : {}),
          pixelId: resolved.pixelId,
          nearestInametStationId: resolved.nearestInametStationId,
          declaredAreaHa: declaredArea.toFixed(2),
          declaredCrop: dto.declaredCrop.trim(),
          ggpenEstimatedAreaHa: resolved.ggpenEstimatedAreaHa,
          ggpenCropType: resolved.ggpenCropType,
          ggpenLandUseClass: resolved.ggpenLandUseClass,
          ggpenNdviBaseline: resolved.ggpenNdviBaseline,
          ggpenNdviTier: resolved.ggpenNdviTier,
          slopePct: resolved.slopePct,
          elevationM: resolved.elevationM,
          drainageClass: resolved.drainageClass,
        },
      });

      await this.auditService.record(tx, {
        actorId: user.id,
        actorRole: currentUser.role,
        action: 'FARM_CREATED',
        entityType: 'Farm',
        entityId: created.id,
        ruleCode: 'RN-02',
        payloadJson: {
          province: created.province,
          municipality: created.municipality,
          climateZone: created.climateZone,
          pixelId: created.pixelId,
          declaredAreaHa: created.declaredAreaHa.toString(),
          declaredCrop: created.declaredCrop,
          outlineCorners: outline?.length ?? 0,
          warnings,
        },
      });

      return created;
    });

    return this.serializeFarm(farm, warnings);
  }

  /**
   * Contorno da lavra (opcional): cantos arredondados a 6 casas (~0,1 m). O ponto enviado tem de ficar dentro do
   * contorno ou a menos de 1 km dele, para o ponto e a área não contarem histórias diferentes.
   */
  private checkOutline(dto: CreateFarmDto): { lat: number; lon: number }[] | null {
    if (!dto.outline?.length) return null;
    const pts = dto.outline.map((p) => ({ lat: Math.round(p.lat * 1e6) / 1e6, lon: Math.round(p.lon * 1e6) / 1e6 }));
    const lats = pts.map((p) => p.lat);
    const lons = pts.map((p) => p.lon);
    const pad = 0.009; // ~1 km
    const inBox =
      dto.lat >= Math.min(...lats) - pad &&
      dto.lat <= Math.max(...lats) + pad &&
      dto.lon >= Math.min(...lons) - pad &&
      dto.lon <= Math.max(...lons) + pad;
    if (!inBox) {
      throw new RuleException(
        'CONTORNO_INVALIDO',
        'O ponto da lavra tem de ficar dentro da área desenhada.',
        'RN-02',
      );
    }
    return pts;
  }

  async findAllForUser(userId: string): Promise<FarmResponsePayload[]> {
    const farms = await this.prisma.farm.findMany({
      where: { ownerId: userId },
      orderBy: { createdAt: 'desc' },
    });
    return farms.map((farm) => {
      const { warnings } = this.computeWarnings(
        new Decimal(farm.declaredAreaHa.toString()),
        farm.ggpenEstimatedAreaHa ? farm.ggpenEstimatedAreaHa.toString() : null,
        farm.declaredCrop,
        farm.ggpenCropType,
      );
      return this.serializeFarm(farm, warnings);
    });
  }

  async findOneForUser(
    farmId: string,
    currentUser: AuthenticatedUser,
  ): Promise<FarmResponsePayload> {
    const farm = await this.prisma.farm.findUnique({
      where: { id: farmId },
    });
    if (!farm) {
      throw new NotFoundException({
        code: 'FARM_NOT_FOUND',
        message: 'Lavra não encontrada.',
        rule: 'RN-02',
      });
    }
    if (currentUser.role === 'CLIENT' && farm.ownerId !== currentUser.id) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_FARM_ACCESS',
        message: 'Sem permissão para aceder a esta lavra.',
        rule: 'RN-AUTH',
      });
    }
    const { warnings } = this.computeWarnings(
      new Decimal(farm.declaredAreaHa.toString()),
      farm.ggpenEstimatedAreaHa ? farm.ggpenEstimatedAreaHa.toString() : null,
      farm.declaredCrop,
      farm.ggpenCropType,
    );
    return this.serializeFarm(farm, warnings);
  }

  async getLandUse(farmId: string): Promise<Record<string, unknown>> {
    const farm = await this.prisma.farm.findUnique({
      where: { id: farmId },
    });
    if (!farm) {
      throw new NotFoundException({
        code: 'FARM_NOT_FOUND',
        message: 'Lavra não encontrada.',
        rule: 'RN-02',
      });
    }

    const declaredArea = new Decimal(farm.declaredAreaHa.toString());
    const ggpenAreaStr = farm.ggpenEstimatedAreaHa
      ? farm.ggpenEstimatedAreaHa.toString()
      : null;

    const { areaDivergencePct, warnings } = this.computeWarnings(
      declaredArea,
      ggpenAreaStr,
      farm.declaredCrop,
      farm.ggpenCropType,
    );

    const ndviVal = farm.ggpenNdviBaseline
      ? new Decimal(farm.ggpenNdviBaseline.toString())
      : new Decimal('0.35');
    const eligible =
      declaredArea.gte(MIN_FARM_AREA_HA) &&
      declaredArea.lte(MAX_FARM_AREA_HA) &&
      ndviVal.gte(0);

    return {
      farmId: farm.id,
      declaredAreaHa: declaredArea.toFixed(2),
      ggpenEstimatedAreaHa: ggpenAreaStr,
      ggpenCropType: farm.ggpenCropType,
      ggpenLandUseClass: farm.ggpenLandUseClass,
      ggpenNdviBaseline: farm.ggpenNdviBaseline
        ? farm.ggpenNdviBaseline.toString()
        : null,
      ggpenNdviTier: farm.ggpenNdviTier,
      areaDivergencePct,
      eligible,
      warnings,
    };
  }

  async getFarmProfile(farmId: string): Promise<Record<string, unknown>> {
    const farm = await this.prisma.farm.findUnique({
      where: { id: farmId },
    });
    if (!farm) {
      throw new NotFoundException({
        code: 'FARM_NOT_FOUND',
        message: 'Lavra não encontrada.',
        rule: 'RN-94',
      });
    }

    const ndviBaseline = farm.ggpenNdviBaseline
      ? farm.ggpenNdviBaseline.toString()
      : '0.38';
    const history = this.climateData.getFarmRiskHistory(
      farm.pixelId,
      farm.province,
      ndviBaseline,
    );

    return {
      farmId: farm.id,
      province: farm.province,
      municipality: farm.municipality,
      climateZone: farm.climateZone,
      pixelId: farm.pixelId,
      nearestInametStationId: farm.nearestInametStationId,
      slopePct: farm.slopePct ? farm.slopePct.toString() : null,
      elevationM: farm.elevationM ? farm.elevationM.toString() : null,
      drainageClass: farm.drainageClass,
      ggpenNdviBaseline: ndviBaseline,
      ggpenNdviTier: farm.ggpenNdviTier,
      vegetationHistory: history.vegetationHistory,
      rainfallHistory: history.rainfallHistory,
    };
  }
}
