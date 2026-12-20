import {
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Farm, FarmKycStatus, LandRelation, Prisma, ProductVersionStatus } from '@prisma/client';
import { ProductSchemaConfig } from '@shared/engine';
import Decimal from 'decimal.js';
import { AuditService } from '../../common/audit/audit.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { ClockService } from '../../common/clock/clock.service';
import { RuleException } from '../../common/filters/rule-exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  AngolaClimateDataService,
  normalizeToken,
} from './angola-climate-data.service';
import { CreateFarmDto, FarmKycDecisionDto, FarmOwnershipDto } from './dto/create-farm.dto';

const MIN_FARM_AREA_HA = new Decimal('0.25');
const MAX_FARM_AREA_HA = new Decimal('5.00');
const DIVERGENCE_WARNING_THRESHOLD_PCT = new Decimal('50.00');

/** Distância a partir da qual uma lavra de outro titular não levanta dúvida (RN-97). */
const KYC_NEIGHBOUR_M = 100;
type LatLon = { lat: number; lon: number };

const RELATION_LABEL: Record<LandRelation, string> = {
  DONO: 'dono',
  ARRENDATARIO: 'arrendatário',
  AUTORIZADO: 'autorizado pelo dono',
};

/** Número do documento comparável: maiúsculas, sem espaços, pontos, hífens nem barras. */
export function normalizeLandDocNumber(raw: string): string {
  return raw.toUpperCase().replace(/[\s.\-/]/g, '');
}

/** Nome comparável: sem acentos, minúsculas, um espaço entre palavras. */
export function normalizePersonName(raw: string): string {
  return raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function distanceM(a: LatLon, b: LatLon): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function pointInPolygon(p: LatLon, poly: LatLon[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.lat > p.lat !== b.lat > p.lat && p.lon < ((b.lon - a.lon) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lon) {
      inside = !inside;
    }
  }
  return inside;
}

function segmentsCross(p1: LatLon, p2: LatLon, q1: LatLon, q2: LatLon): boolean {
  const o = (a: LatLon, b: LatLon, c: LatLon) => Math.sign((b.lon - a.lon) * (c.lat - a.lat) - (b.lat - a.lat) * (c.lon - a.lon));
  return o(p1, p2, q1) !== o(p1, p2, q2) && o(q1, q2, p1) !== o(q1, q2, p2);
}

/** Dois contornos sobrepõem-se se as arestas se cruzam ou se um contém um canto do outro. */
export function outlinesOverlap(a: LatLon[], b: LatLon[]): boolean {
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      if (segmentsCross(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return true;
    }
  }
  return pointInPolygon(a[0], b) || pointInPolygon(b[0], a);
}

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
  landRelation: string | null;
  landDocType: string | null;
  landDocNumber: string | null;
  landHolderName: string | null;
  landHolderDocument: string | null;
  landPhotoAttached: boolean;
  kycStatus: FarmKycStatus;
  kycReason: string | null;
  kycCheckedAt: string | null;
  /** O KYC da propriedade é uma simulação para o desafio: não consulta registos reais. */
  kycSimulated: true;
  warnings: string[];
  createdAt: string;
}

@Injectable()
export class FarmsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly climateData: AngolaClimateDataService,
    private readonly clockService: ClockService,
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
      landRelation: farm.landRelation,
      landDocType: farm.landDocType,
      landDocNumber: farm.landDocNumber,
      landHolderName: farm.landHolderName,
      landHolderDocument: farm.landHolderDocument,
      landPhotoAttached: farm.landPhotoAttached,
      kycStatus: farm.kycStatus,
      kycReason: farm.kycReason,
      kycCheckedAt: farm.kycCheckedAt ? farm.kycCheckedAt.toISOString() : null,
      kycSimulated: true,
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
      select: { id: true, isActive: true, role: true, name: true },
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

    const kyc = await this.checkOwnership(user.id, user.name ?? '', dto.ownership, resolved.pixelId, dto, outline);
    const kycCheckedAt = await this.clockService.now();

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
          ...kyc.data,
          kycStatus: kyc.status,
          kycReason: kyc.reason,
          kycCheckedAt,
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
          kyc: {
            status: kyc.status,
            reason: kyc.reason,
            relation: dto.ownership?.relation ?? null,
            docType: dto.ownership?.docType ?? null,
            // Só os últimos 4 caracteres do documento ficam na auditoria.
            docNumberLast4: kyc.data.landDocNumber ? kyc.data.landDocNumber.slice(-4) : null,
            photoAttached: dto.ownership?.photoAttached ?? false,
            simulated: true,
            ruleCode: 'RN-97',
          },
        },
      });

      return created;
    });

    return this.serializeFarm(farm, warnings);
  }

  /**
   * KYC simulado da propriedade (RN-97). Bloqueia o que é claramente de outra pessoa (o mesmo documento da terra,
   * ou um contorno que se sobrepõe ao de outro titular); o resto fica VERIFICADA ou EM_ANALISE para o Operador.
   */
  private async checkOwnership(
    userId: string,
    accountName: string,
    ownership: FarmOwnershipDto | undefined,
    pixelId: string,
    point: LatLon,
    outline: LatLon[] | null,
  ): Promise<{ status: FarmKycStatus; reason: string; data: Partial<Prisma.FarmUncheckedCreateInput> & { landDocNumber?: string } }> {
    const docNumber = ownership ? normalizeLandDocNumber(ownership.docNumber) : null;
    if (ownership && docNumber) {
      const sameDoc = await this.prisma.farm.findFirst({
        where: { landDocType: ownership.docType, landDocNumber: docNumber, ownerId: { not: userId } },
        select: { id: true },
      });
      if (sameDoc) {
        throw new RuleException(
          'DOCUMENTO_DA_TERRA_EM_USO',
          'Este documento da terra já está registado por outra pessoa. Se a terra é sua, fale com a NOSSA.',
          'RN-97',
          HttpStatus.CONFLICT,
        );
      }
    }

    const neighbours = await this.prisma.farm.findMany({
      where: { pixelId, ownerId: { not: userId }, kycStatus: { not: FarmKycStatus.RECUSADA } },
      select: { id: true, lat: true, lon: true, outline: true },
    });
    if (outline) {
      const overlaps = neighbours.some(
        (f) => Array.isArray(f.outline) && (f.outline as LatLon[]).length >= 3 && outlinesOverlap(outline, f.outline as LatLon[]),
      );
      if (overlaps) {
        throw new RuleException(
          'LAVRA_DE_OUTRO_TITULAR',
          'A área desenhada sobrepõe-se à lavra de outra pessoa. Corrija o contorno ou fale com a NOSSA.',
          'RN-97',
          HttpStatus.CONFLICT,
        );
      }
    }

    const reasons: string[] = [];
    if (!ownership) {
      reasons.push('Sem documento da terra declarado.');
    } else {
      if (ownership.relation !== LandRelation.DONO) {
        reasons.push(`Registada por ${RELATION_LABEL[ownership.relation]}: falta confirmar a autorização do titular.`);
      } else if (normalizePersonName(ownership.holderName) !== normalizePersonName(accountName)) {
        reasons.push('O nome no documento da terra não é o nome da conta.');
      }
      if (!ownership.photoAttached) reasons.push('Sem fotografia do documento.');
    }
    const close = neighbours.filter((f) => distanceM(point, f) < KYC_NEIGHBOUR_M).length;
    if (close > 0) {
      reasons.push(`Há ${close === 1 ? 'uma lavra' : `${close} lavras`} de outra pessoa a menos de ${KYC_NEIGHBOUR_M} m.`);
    }

    const data = ownership
      ? {
          landRelation: ownership.relation,
          landDocType: ownership.docType,
          landDocNumber: docNumber ?? undefined,
          landHolderName: ownership.holderName.trim(),
          landHolderDocument: ownership.relation === LandRelation.DONO ? null : ownership.holderDocument?.trim() ?? null,
          landPhotoAttached: ownership.photoAttached,
        }
      : {};
    return reasons.length === 0
      ? { status: FarmKycStatus.VERIFICADA, reason: 'Documento do dono, com o nome da conta (verificação simulada).', data }
      : { status: FarmKycStatus.EM_ANALISE, reason: reasons.join(' '), data };
  }

  /** Lavras para o Operador ver o KYC (RN-97), por omissão as que estão em análise. */
  async listForKyc(status?: string) {
    const kycStatus = Object.values(FarmKycStatus).includes(status as FarmKycStatus)
      ? (status as FarmKycStatus)
      : FarmKycStatus.EM_ANALISE;
    const farms = await this.prisma.farm.findMany({
      where: { kycStatus },
      include: { owner: { select: { id: true, name: true, phone: true, documentId: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return farms.map((f) => ({ ...this.serializeFarm(f), owner: f.owner }));
  }

  /** O Operador confirma ou recusa o KYC de uma lavra, com justificação; fica na auditoria (RN-97, RN-82). */
  async decideKyc(farmId: string, dto: FarmKycDecisionDto, actor: AuthenticatedUser): Promise<FarmResponsePayload> {
    const farm = await this.prisma.farm.findUnique({ where: { id: farmId } });
    if (!farm) {
      throw new NotFoundException({ code: 'FARM_NOT_FOUND', message: 'Lavra não encontrada.', rule: 'RN-02' });
    }
    const now = await this.clockService.now();
    const justification = dto.justification.trim();
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.farm.update({
        where: { id: farmId },
        data: { kycStatus: dto.decision, kycReason: justification, kycCheckedAt: now },
      });
      await this.auditService.record(tx, {
        actorId: actor.id,
        actorRole: actor.role,
        action: 'FARM_KYC_DECIDED',
        entityType: 'Farm',
        entityId: farmId,
        ruleCode: 'RN-97',
        payloadJson: { from: farm.kycStatus, to: dto.decision, justification, simulated: true },
      });
      return row;
    });
    return this.serializeFarm(updated);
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
