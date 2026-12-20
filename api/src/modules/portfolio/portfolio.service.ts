import { seriesFilledBySatellite } from '../farms/historical-payouts';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CampaignMode,
  ExceptionReason,
  ExceptionStatus,
  PaymentOrderStatus,
  PolicyStatus,
  Prisma,
  ProductVersionStatus,
} from '@prisma/client';
import {
  calculatePremium,
  evaluateWindow,
  ProductSchemaConfig,
} from '@shared/engine';
import Decimal from 'decimal.js';
import { RuleException } from '../../common/filters/rule-exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { deduplicatePrecipByDateAndPriority } from '../evaluation/evaluation.service';
import {
  AngolaClimateDataService,
  classifyNdviTier,
  normalizeToken,
} from '../farms/angola-climate-data.service';
import { ObservationsService } from '../observations/observations.service';
import { SourcesService } from '../sources/sources.service';
import {
  AdminPoliciesQueryDto,
  DashboardQueryDto,
  IndicatorsQueryDto,
  QuadrantsQueryDto,
  SecondOpinionFlagsQueryDto,
  StressQueryDto,
} from './dto/portfolio.dto';

const ZERO = new Decimal(0);
const HUNDRED = new Decimal(100);

const PROVINCE_STRESS_TARGETS: Array<{
  norm: string;
  province: string;
  pixelId: string;
  zones: string[];
}> = [
    { norm: 'cabinda', province: 'Cabinda', pixelId: 'AO-CAB-01', zones: ['R1'] },
    { norm: 'zaire', province: 'Zaire', pixelId: 'AO-ZAI-01', zones: ['R1'] },
    { norm: 'uige', province: 'Uíge', pixelId: 'AO-UIG-01', zones: ['R1'] },
    { norm: 'bengo', province: 'Bengo', pixelId: 'AO-BGO-01', zones: ['R1'] },
    { norm: 'luanda', province: 'Luanda', pixelId: 'AO-LUA-01', zones: ['R1'] },
    { norm: 'cuanza norte', province: 'Cuanza Norte', pixelId: 'AO-CNO-01', zones: ['R1'] },
    { norm: 'malanje', province: 'Malanje', pixelId: 'AO-MAL-01', zones: ['R2'] },
    { norm: 'lunda norte', province: 'Lunda Norte', pixelId: 'AO-LNO-01', zones: ['R2'] },
    { norm: 'lunda sul', province: 'Lunda Sul', pixelId: 'AO-LSU-01', zones: ['R2'] },
    { norm: 'cuanza sul', province: 'Cuanza Sul', pixelId: 'AO-CSU-01', zones: ['R3'] },
    { norm: 'benguela', province: 'Benguela', pixelId: 'AO-BGU-01', zones: ['R3'] },
    { norm: 'huambo', province: 'Huambo', pixelId: 'AO-HUA-01', zones: ['R3'] },
    { norm: 'bie', province: 'Bié', pixelId: 'AO-BIE-01', zones: ['R4'] },
    { norm: 'moxico', province: 'Moxico', pixelId: 'AO-MOX-01', zones: ['R4'] },
    { norm: 'namibe', province: 'Namibe', pixelId: 'AO-NAM-01', zones: ['R5'] },
    { norm: 'cunene', province: 'Cunene', pixelId: 'AO-CUN-01', zones: ['R6'] },
    { norm: 'huila', province: 'Huíla', pixelId: 'AO-HUI-01', zones: ['R6'] },
    { norm: 'cuando cubango', province: 'Cuando Cubango', pixelId: 'AO-CCU-01', zones: ['R7'] },
    { norm: 'icolo e bengo', province: 'Icolo e Bengo', pixelId: 'AO-ICB-01', zones: ['R1'] },
  ];

const ZONE_DEFAULT_TARGETS: Record<string, { pixelId: string; province: string }> = {
  R1: { pixelId: 'AO-LUA-01', province: 'Luanda' },
  R2: { pixelId: 'AO-MAL-01', province: 'Malanje' },
  R3: { pixelId: 'AO-BGU-01', province: 'Benguela' },
  R4: { pixelId: 'AO-BIE-01', province: 'Bié' },
  R5: { pixelId: 'AO-NAM-01', province: 'Namibe' },
  R6: { pixelId: 'AO-HUI-01', province: 'Huíla' },
  R7: { pixelId: 'AO-CCU-01', province: 'Cuando Cubango' },
};

const CUANZA_SUL_PILOT_PIXEL = 'AO-CSU-CELA-EEAC';
/** Estação de referência dos produtos IB-* (Icolo e Bengo, cheias): Quiminha, junto a Catete. */
const ICOLO_BENGO_REFERENCE_PIXEL = 'AO-ICB-QUIMINHA';

function resolveStressTargetPixel(
  _productCode: string,
  config?: ProductSchemaConfig,
  pilotPixelId?: string,
): { pixelId: string; province: string } {
  // Produtos com limites em % da normal: estação de referência da província do produto.
  if (config?.windows?.some((w) => Boolean(w.pctOfNormal))) {
    if (normalizeToken(config.inametParams?.regionName ?? '').includes('icolo e bengo')) {
      return { pixelId: ICOLO_BENGO_REFERENCE_PIXEL, province: 'Icolo e Bengo' };
    }
    return { pixelId: pilotPixelId ?? CUANZA_SUL_PILOT_PIXEL, province: 'Cuanza Sul' };
  }

  const rawRegion = config?.inametParams?.regionName ?? '';
  const zoneCode = (config?.inametParams?.climateZoneCode ?? '').trim().toUpperCase();
  let normRegion = normalizeToken(rawRegion);
  normRegion = normRegion
    .split('kwanza norte')
    .join('cuanza norte')
    .split('kwanza sul')
    .join('cuanza sul')
    .split('kuando kubango')
    .join('cuando cubango');

  const matches = PROVINCE_STRESS_TARGETS.filter((p) =>
    normRegion.includes(p.norm),
  );
  if (matches.length > 0) {
    const zoneMatched = zoneCode
      ? matches.find((m) => m.zones.includes(zoneCode))
      : undefined;
    const chosen = zoneMatched ?? matches[0];
    return { pixelId: chosen.pixelId, province: chosen.province };
  }

  if (zoneCode && Object.prototype.hasOwnProperty.call(ZONE_DEFAULT_TARGETS, zoneCode)) {
    return ZONE_DEFAULT_TARGETS[zoneCode];
  }

  return { pixelId: CUANZA_SUL_PILOT_PIXEL, province: 'Cuanza Sul' };
}

@Injectable()
export class PortfolioService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sourcesService: SourcesService,
    private readonly observationsService: ObservationsService,
    private readonly climateData: AngolaClimateDataService,
  ) { }

  async getDashboard(query: DashboardQueryDto = {}) {
    const campaignMode = query.campaignMode ?? CampaignMode.PRODUCTION;

    const [policies, claims, paymentOrders, openExceptionsCount] =
      await Promise.all([
        this.prisma.policy.findMany({
          where: { campaignMode },
          select: {
            id: true,
            status: true,
            capitalKz: true,
            farmerShareKz: true,
            sponsorShareKz: true,
          },
        }),
        this.prisma.claim.findMany({
          where: { campaignMode },
          select: {
            id: true,
            status: true,
            indemnityKz: true,
            netPayableKz: true,
          },
        }),
        this.prisma.paymentOrder.findMany({
          where: { policy: { campaignMode } },
          select: {
            status: true,
            amountKz: true,
          },
        }),
        this.prisma.exceptionCase.count({
          where: {
            policy: { campaignMode },
            status: {
              in: [ExceptionStatus.ABERTA, ExceptionStatus.AGUARDANDO_DADOS],
            },
          },
        }),
      ]);

    const activePolicies = policies.filter(
      (p) => p.status === PolicyStatus.ACTIVA,
    );

    let exposedCapital = ZERO;
    let totalPremiums = ZERO;
    let farmerPremiums = ZERO;
    let sponsorReceivables = ZERO;

    for (const p of activePolicies) {
      exposedCapital = exposedCapital.plus(p.capitalKz);
      const farmer = new Decimal(p.farmerShareKz);
      const sponsor = new Decimal(p.sponsorShareKz);
      farmerPremiums = farmerPremiums.plus(farmer);
      sponsorReceivables = sponsorReceivables.plus(sponsor);
      totalPremiums = totalPremiums.plus(farmer).plus(sponsor);
    }

    let totalIndemnity = ZERO;
    let approvedClaimsCount = 0;
    for (const c of claims) {
      if (c.status === 'APROVADO' || c.status === 'PAGO') {
        approvedClaimsCount += 1;
        totalIndemnity = totalIndemnity.plus(c.netPayableKz);
      }
    }

    const paymentsByStatus: Record<PaymentOrderStatus, number> = {
      PENDENTE: 0,
      ENVIADO: 0,
      CONFIRMADO: 0,
      FALHADO: 0,
    };
    for (const po of paymentOrders) {
      paymentsByStatus[po.status] = (paymentsByStatus[po.status] ?? 0) + 1;
    }

    return {
      campaignMode,
      label: campaignMode === CampaignMode.REPLAY ? 'SIMULADO' : 'REAL',
      activePoliciesCount: activePolicies.length,
      totalPoliciesCount: policies.length,
      exposedCapitalKz: exposedCapital.toFixed(0),
      totalPremiumsKz: totalPremiums.toFixed(0),
      farmerPremiumsKz: farmerPremiums.toFixed(0),
      sponsorReceivablesKz: sponsorReceivables.toFixed(0),
      claimsCount: claims.length,
      approvedClaimsCount,
      totalIndemnityKz: totalIndemnity.toFixed(0),
      openExceptionsCount,
      paymentsByStatus,
    };
  }

  /** Filtros da carteira (G4), partilhados pela lista e pelo resumo. */
  private adminPoliciesWhere(query: AdminPoliciesQueryDto, withStatus = true): Prisma.PolicyWhereInput {
    const where: Prisma.PolicyWhereInput = { campaignMode: query.campaignMode ?? CampaignMode.PRODUCTION };
    if (withStatus && query.status) {
      where.status = query.status;
    }
    if (query.season) {
      where.season = query.season.trim();
    }
    const farm: Prisma.FarmWhereInput = {};
    if (query.municipio && query.municipio.trim().length > 0) {
      farm.municipality = { contains: query.municipio.trim(), mode: 'insensitive' };
    }
    if (query.province && query.province.trim().length > 0) {
      farm.province = { equals: query.province.trim(), mode: 'insensitive' };
    }
    if (Object.keys(farm).length > 0) where.farm = farm;
    if (query.product && query.product.trim().length > 0) {
      where.productVersion = { product: { code: query.product.trim().toUpperCase() } };
    }
    const q = query.q?.trim();
    if (q) {
      where.OR = [
        { policyNumber: { contains: q, mode: 'insensitive' } },
        { user: { name: { contains: q, mode: 'insensitive' } } },
        { user: { phone: { contains: q.replace(/\s+/g, '') } } },
      ];
    }
    return where;
  }

  /**
   * Resumo da carteira para o topo do G4: quantas apólices por estado, produto e província, e o capital,
   * com os mesmos filtros da lista (o estado não filtra, para as contagens servirem de separadores).
   */
  async getAdminPoliciesSummary(query: AdminPoliciesQueryDto = {}) {
    const where = this.adminPoliciesWhere(query, false);
    const [byStatus, byVersion, total, farms] = await Promise.all([
      this.prisma.policy.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.policy.groupBy({ by: ['productVersionId'], where, _count: { _all: true } }),
      this.prisma.policy.aggregate({ where, _count: { _all: true }, _sum: { capitalKz: true } }),
      this.prisma.policy.findMany({ where, select: { farm: { select: { province: true } } } }),
    ]);
    const versions = await this.prisma.productVersion.findMany({
      where: { id: { in: byVersion.map((v) => v.productVersionId) } },
      select: { id: true, product: { select: { code: true, name: true } } },
    });
    const byProduct = new Map<string, { code: string; name: string; count: number }>();
    for (const v of byVersion) {
      const product = versions.find((x) => x.id === v.productVersionId)?.product;
      if (!product) continue;
      const row = byProduct.get(product.code) ?? { code: product.code, name: product.name, count: 0 };
      row.count += v._count._all;
      byProduct.set(product.code, row);
    }
    const byProvince = new Map<string, number>();
    for (const f of farms) byProvince.set(f.farm.province, (byProvince.get(f.farm.province) ?? 0) + 1);
    return {
      total: total._count._all,
      totalCapitalKz: total._sum.capitalKz ?? 0,
      byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])),
      byProduct: [...byProduct.values()].sort((a, b) => b.count - a.count),
      byProvince: [...byProvince.entries()]
        .map(([province, count]) => ({ province, count }))
        .sort((a, b) => b.count - a.count),
    };
  }

  async listAdminPolicies(query: AdminPoliciesQueryDto = {}) {
    const where = this.adminPoliciesWhere(query);

    const rows = await this.prisma.policy.findMany({
      where,
      include: {
        user: {
          select: {
            id: true,
            name: true,
            phone: true,
            cooperativeName: true,
          },
        },
        farm: {
          select: {
            id: true,
            name: true,
            province: true,
            municipality: true,
            climateZone: true,
            pixelId: true,
            declaredCrop: true,
            kycStatus: true,
          },
        },
        productVersion: {
          select: {
            id: true,
            version: true,
            settlementModel: true,
            product: {
              select: { id: true, code: true, name: true },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((p) => ({
      id: p.id,
      policyNumber: p.policyNumber,
      status: p.status,
      campaignMode: p.campaignMode,
      label: p.campaignMode === CampaignMode.REPLAY ? 'SIMULADO' : 'REAL',
      season: p.season,
      capitalKz: p.capitalKz,
      farmerShareKz: p.farmerShareKz,
      sponsorShareKz: p.sponsorShareKz,
      sponsorReceivableStatus: p.sponsorReceivableStatus,
      user: p.user,
      farm: p.farm,
      product: p.productVersion.product,
      productVersionId: p.productVersionId,
      settlementModel: p.productVersion.settlementModel,
      issuedAt: p.issuedAt ? p.issuedAt.toISOString() : null,
      createdAt: p.createdAt.toISOString(),
    }));
  }

  async getAdminPolicyById(id: string) {
    const policy = await this.prisma.policy.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            phone: true,
            documentId: true,
            cooperativeName: true,
          },
        },
        farm: true,
        productVersion: {
          include: { product: true },
        },
        claims: true,
        paymentOrders: true,
        exceptionCases: true,
      },
    });

    if (!policy) {
      throw new RuleException(
        'POLICY_NOT_FOUND',
        'Apólice não encontrada.',
        'RN-22',
        HttpStatus.NOT_FOUND,
      );
    }

    return {
      id: policy.id,
      policyNumber: policy.policyNumber,
      status: policy.status,
      campaignMode: policy.campaignMode,
      label: policy.campaignMode === CampaignMode.REPLAY ? 'SIMULADO' : 'REAL',
      season: policy.season,
      capitalKz: policy.capitalKz,
      farmerShareKz: policy.farmerShareKz,
      sponsorShareKz: policy.sponsorShareKz,
      sponsorReceivableStatus: policy.sponsorReceivableStatus,
      user: policy.user,
      farm: {
        ...policy.farm,
        declaredAreaHa: policy.farm.declaredAreaHa.toString(),
        ggpenEstimatedAreaHa: policy.farm.ggpenEstimatedAreaHa?.toString() ?? null,
        ggpenNdviBaseline: policy.farm.ggpenNdviBaseline?.toString() ?? null,
        slopePct: policy.farm.slopePct?.toString() ?? null,
        elevationM: policy.farm.elevationM?.toString() ?? null,
      },
      product: {
        id: policy.productVersion.product.id,
        code: policy.productVersion.product.code,
        name: policy.productVersion.product.name,
        version: policy.productVersion.version,
        settlementModel: policy.productVersion.settlementModel,
      },
      claimsCount: policy.claims.length,
      paymentOrdersCount: policy.paymentOrders.length,
      exceptionCasesCount: policy.exceptionCases.length,
      issuedAt: policy.issuedAt ? policy.issuedAt.toISOString() : null,
      createdAt: policy.createdAt.toISOString(),
    };
  }

  async getStress(query: StressQueryDto = {}) {
    const scenario = query.scenario?.trim() || 'worst_year';

    // Strictly isolate to PRODUCTION policies only (RN-92)
    const wherePolicy: Prisma.PolicyWhereInput = {
      campaignMode: CampaignMode.PRODUCTION,
      status: PolicyStatus.ACTIVA,
    };
    if (query.product_id) {
      wherePolicy.productVersion = {
        productId: query.product_id.trim(),
      };
    }

    const activePolicies = await this.prisma.policy.findMany({
      where: wherePolicy,
      select: {
        capitalKz: true,
        farmerShareKz: true,
        sponsorShareKz: true,
      },
    });

    // Resolve target product config (default to pilot product)
    const productVersion = query.product_id
      ? await this.prisma.productVersion.findFirst({
        where: {
          productId: query.product_id.trim(),
          status: ProductVersionStatus.PUBLISHED,
        },
        include: { product: true },
        orderBy: { version: 'desc' },
      })
      : await this.prisma.productVersion.findFirst({
        where: {
          status: ProductVersionStatus.PUBLISHED,
          product: { isPilot: true },
        },
        include: { product: true },
        orderBy: { version: 'desc' },
      });

    if (query.product_id && !productVersion) {
      throw new RuleException(
        'PRODUCT_NOT_FOUND',
        'Produto não encontrado.',
        'RN-20',
        HttpStatus.NOT_FOUND,
      );
    }

    const rawConfig = productVersion?.configJson as unknown as
      | ProductSchemaConfig
      | undefined;
    const productCode = productVersion?.product?.code ?? 'CS-MILHO';
    const pilotPixel = this.sourcesService.readParamsPilot().productA?.pixelId;
    const target = resolveStressTargetPixel(productCode, rawConfig, pilotPixel);
    // Anexo A.5: limites em mm da estação de referência do cenário.
    const config = rawConfig
      ? this.climateData.resolveProductConfig(rawConfig, target.pixelId)
      : undefined;

    const series = this.climateData.getSeasonSeriesForQuote(
      target.pixelId,
      target.province,
      productCode,
      config,
    );

    let worstSeason = '2020/21';
    let worstPayoutPct = ZERO;
    const historicalPayoutPcts: string[] = [];

    if (config && config.windows.length > 0) {
      const win = config.windows[0];
      for (const s of series.seasons) {
        const res = evaluateWindow(
          win,
          [{ valueMm: s.rainfallByWindowId?.[win.windowId] ?? s.rainfallMm, valid: true }],
          '100000',
          '0',
          undefined,
          {
            settlementModel: config.settlementModel,
            deductiblePct: win.deductiblePct ?? config.deductiblePct,
          },
        );
        historicalPayoutPcts.push(res.payoutPct);
        const pct = new Decimal(res.payoutPct);
        if (pct.gt(worstPayoutPct)) {
          worstPayoutPct = pct;
          worstSeason = s.season;
        }
      }
    } else {
      worstPayoutPct = HUNDRED;
      worstSeason = '2020/21';
    }

    let exposedCapital = ZERO;
    let totalPremiums = ZERO;
    let farmerPremiums = ZERO;

    if (activePolicies.length > 0) {
      for (const p of activePolicies) {
        exposedCapital = exposedCapital.plus(p.capitalKz);
        const farmer = new Decimal(p.farmerShareKz);
        const sponsor = new Decimal(p.sponsorShareKz);
        farmerPremiums = farmerPremiums.plus(farmer);
        totalPremiums = totalPremiums.plus(farmer).plus(sponsor);
      }
    } else {
      // Deterministic baseline portfolio stress when no PRODUCTION policies active yet
      const pilot = this.sourcesService.readParamsPilot();
      const defaultSubsidy =
        config?.defaultSubsidyPct ?? pilot.productA?.defaultSubsidyPct ?? '60.0';

      if (
        config &&
        historicalPayoutPcts.length > 0 &&
        config.loadingPct !== undefined &&
        config.minRatePct !== undefined &&
        config.maxRatePct !== undefined
      ) {
        const minCap = new Decimal(config.minCapitalKz ?? '50000');
        const maxCap = new Decimal(config.maxCapitalKz ?? '100000');
        exposedCapital = Decimal.min(
          maxCap,
          Decimal.max(minCap, new Decimal('100000')),
        ).toDecimalPlaces(0, Decimal.ROUND_DOWN);

        const pricing = calculatePremium(
          {
            ...config,
            minCapitalKz: config.minCapitalKz ?? '50000',
            maxCapitalKz: config.maxCapitalKz ?? '100000',
            defaultSubsidyPct: defaultSubsidy,
          },
          historicalPayoutPcts,
          exposedCapital.toFixed(0),
          defaultSubsidy,
          { seriesFilledBySatellite: seriesFilledBySatellite(series) },
        );
        totalPremiums = new Decimal(pricing.totalPremiumKz);
        farmerPremiums = new Decimal(pricing.farmerShareKz);
      } else {
        exposedCapital = new Decimal('100000');
        const rate = new Decimal(pilot.productA?.commercialRatePct ?? '12.9');
        const sub = new Decimal(defaultSubsidy);
        totalPremiums = exposedCapital
          .mul(rate)
          .div(HUNDRED)
          .toDecimalPlaces(0, Decimal.ROUND_DOWN);
        const sponsor = totalPremiums
          .mul(sub)
          .div(HUNDRED)
          .toDecimalPlaces(0, Decimal.ROUND_DOWN);
        farmerPremiums = totalPremiums.minus(sponsor);
      }
    }

    const worstYearLoss = exposedCapital
      .mul(worstPayoutPct)
      .div(HUNDRED)
      .toDecimalPlaces(0, Decimal.ROUND_DOWN);

    const lossRatioWithoutSubsidy = totalPremiums.gt(ZERO)
      ? worstYearLoss
        .div(totalPremiums)
        .mul(HUNDRED)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN)
        .toFixed(2)
      : '0.00';

    const lossRatioWithSubsidy = farmerPremiums.gt(ZERO)
      ? worstYearLoss
        .div(farmerPremiums)
        .mul(HUNDRED)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN)
        .toFixed(2)
      : '0.00';

    const retentionCap = totalPremiums.mul(new Decimal('2.5'));
    const reinsuranceCeded = Decimal.max(ZERO, worstYearLoss.minus(retentionCap))
      .toDecimalPlaces(0, Decimal.ROUND_DOWN)
      .toFixed(0);

    return {
      campaignMode: CampaignMode.PRODUCTION,
      scenario,
      productId: productVersion?.productId ?? query.product_id ?? null,
      productCode,
      activePoliciesCount: activePolicies.length,
      worstSeason,
      worstYearPayoutPct: worstPayoutPct.toFixed(2),
      worstYearLossKz: worstYearLoss.toFixed(0),
      exposedCapitalKz: exposedCapital.toFixed(0),
      totalPremiumsKz: totalPremiums.toFixed(0),
      farmerPremiumsKz: farmerPremiums.toFixed(0),
      lossRatioWithoutSubsidy,
      lossRatioWithSubsidy,
      reinsuranceCededKz: reinsuranceCeded,
      ruleCode: 'RN-92',
    };
  }

  /**
   * Quadrantes do risco de base (RN-88): a estação de referência (a que decide o pagamento) contra a estação
   * vizinha, usada como aproximação da chuva na lavra. Calculado das caches INAMET (SHA-256 no manifesto), com
   * os limites do contrato de cada estação. Limitação: chuva noutro ponto não é perda medida na lavra.
   */
  async getQuadrants(query: QuadrantsQueryDto = {}) {
    let productCode: string | null = null;
    const productRef = query.product_id?.trim();
    if (productRef) {
      const product = await this.prisma.product.findFirst({
        where: { OR: [{ id: productRef }, { code: productRef }] },
        select: { code: true },
      });
      productCode = product?.code ?? productRef;
    }
    const season = query.season?.trim() || null;

    const allPairs = this.climateData.getBasisRiskPairs();
    const pairs = productCode ? allPairs.filter((p) => p.productCodes.includes(productCode as string)) : allPairs;
    const primary =
      pairs.find((p) => p.productCodes.includes(productCode ?? 'CS-MILHO')) ?? pairs[0] ?? null;

    const method = {
      code: 'ESTACAO_VIZINHA',
      label: 'Estação vizinha como aproximação da chuva na lavra',
      limitation:
        'Chuva medida noutra estação não é perda medida na lavra: é um indicador do risco de base, não uma prova.',
      quadrantLegend: {
        Q1: 'Referência paga e a vizinha pagaria (acerto)',
        Q2: 'Referência não paga e a vizinha pagaria (possível perda sem pagamento; vai ao Operador)',
        Q3: 'Referência paga e a vizinha não pagaria (assinalado; o contrato paga)',
        Q4: 'Nenhuma paga (acerto)',
      },
    };

    const pairView = (p: (typeof allPairs)[number]) => {
      const rows = season ? p.summary.seasons.filter((r) => r.season === season) : p.summary.seasons;
      const quadrants = { Q1: 0, Q2: 0, Q3: 0, Q4: 0 };
      const seasonsByQuadrant: Record<'Q1' | 'Q2' | 'Q3' | 'Q4', string[]> = { Q1: [], Q2: [], Q3: [], Q4: [] };
      for (const r of rows) {
        quadrants[r.quadrant] += 1;
        seasonsByQuadrant[r.quadrant].push(r.season);
      }
      return {
        province: p.province,
        windowId: p.windowId,
        productCodes: p.productCodes,
        direction: p.direction,
        reference: p.reference,
        neighbour: p.neighbour,
        totalSeasons: rows.length,
        quadrants,
        seasonsByQuadrant,
        missedLossRatePct: season ? null : p.summary.missedLossRatePct,
        unsupportedPaymentRatePct: season ? null : p.summary.unsupportedPaymentRatePct,
        agreementPct: season ? null : p.summary.agreementPct,
        excludedSeasons: season ? [] : p.summary.excludedSeasons,
        seasons: rows,
      };
    };

    const head = primary ? pairView(primary) : null;
    const q = head?.quadrants ?? { Q1: 0, Q2: 0, Q3: 0, Q4: 0 };
    const total = head?.totalSeasons ?? 0;
    const disagree = q.Q2 + q.Q3;

    return {
      productId: query.product_id ?? null,
      productCode,
      season: season ?? 'ALL',
      status: !primary ? 'PENDENTE' : total === 0 ? 'SEM_DADOS' : 'CALCULADO',
      note: !primary
        ? 'Sem estação vizinha a menos de 40 km para este produto: o risco de base não se pode medir assim.'
        : undefined,
      method,
      reference: head?.reference ?? null,
      neighbour: head?.neighbour ?? null,
      windowId: head?.windowId ?? null,
      totalSeasons: total,
      truePositive: q.Q1,
      falseNegative: q.Q2,
      falsePositive: q.Q3,
      trueNegative: q.Q4,
      quadrants: q,
      seasonsByQuadrant: head?.seasonsByQuadrant ?? { Q1: [], Q2: [], Q3: [], Q4: [] },
      missedLossRatePct: head?.missedLossRatePct ?? null,
      unsupportedPaymentRatePct: head?.unsupportedPaymentRatePct ?? null,
      // Épocas em que referência e vizinha discordam (Q2 + Q3) ÷ total.
      conflictRatePct:
        total === 0
          ? null
          : new Decimal(disagree).mul(100).div(total).toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1),
      pairs: pairs.map(pairView),
      ruleCode: 'RN-88',
    };
  }

  async getIndicators(query: IndicatorsQueryDto = {}) {
    const soConfig = this.sourcesService.readSecondOpinionConfig();
    if (!query.policy_id) {
      return {
        policyId: null,
        season: query.season ?? null,
        evidenceOnly: true,
        neverAltersPayout: true,
        modelVersion: soConfig.modelVersion,
        decisionRule: soConfig.decisionRule,
        ndviTiers: soConfig.ndviTiers,
        indicators: soConfig.indicators,
        ruleCode: 'RN-85',
      };
    }

    const policy = await this.prisma.policy.findUnique({
      where: { id: query.policy_id },
      include: { farm: true },
    });
    if (!policy) {
      throw new RuleException(
        'POLICY_NOT_FOUND',
        'Apólice não encontrada.',
        'RN-85',
        HttpStatus.NOT_FOUND,
      );
    }

    const season = query.season?.trim() || policy.season;
    const match = /^(\d{4})\/(\d{2})$/.exec(season);
    const startYear = match ? Number.parseInt(match[1], 10) : 2026;
    const fromDate = `${startYear}-12-01`;
    const toDate = `${startYear + 1}-03-31`;

    const snapshot = await this.observationsService.getEvidenceSnapshot(
      policy.farm.pixelId,
      fromDate,
      toDate,
    );

    const validPrecip = deduplicatePrecipByDateAndPriority(
      snapshot.precipObservations,
    );

    let maxDry = 0;
    let streak = 0;
    for (const row of validPrecip) {
      if (new Decimal(row.valueDecimal).lt(1)) {
        streak += 1;
        if (streak > maxDry) maxDry = streak;
      } else {
        streak = 0;
      }
    }

    let p30Sum = ZERO;
    for (const row of validPrecip.slice(-30)) {
      p30Sum = p30Sum.plus(new Decimal(row.valueDecimal));
    }

    const ndviVal =
      snapshot.ndvi ??
      (policy.farm.ggpenNdviBaseline
        ? policy.farm.ggpenNdviBaseline.toString()
        : null);

    return {
      policyId: policy.id,
      pixelId: policy.farm.pixelId,
      season,
      evidenceOnly: true,
      neverAltersPayout: true,
      modelVersion: soConfig.modelVersion,
      ndvi: ndviVal,
      ndviTier: ndviVal ? classifyNdviTier(ndviVal) : policy.farm.ggpenNdviTier,
      spi3: snapshot.spi3,
      soilMoistureAnomaly: snapshot.soilMoistureAnomaly,
      tmaxC: snapshot.tmaxC,
      cdd: maxDry,
      p30Mm:
        validPrecip.length > 0
          ? p30Sum.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1)
          : null,
      slopePct: policy.farm.slopePct?.toString() ?? null,
      indicators: soConfig.indicators,
      ruleCode: 'RN-85',
    };
  }

  async getSecondOpinionFlags(query: SecondOpinionFlagsQueryDto = {}) {
    const where: Prisma.ExceptionCaseWhereInput = {
      reason: ExceptionReason.SEGUNDA_OPINIAO,
      policy: {
        campaignMode: CampaignMode.PRODUCTION,
      },
    };
    if (query.claim_id) {
      where.claimId = query.claim_id;
    }

    const cases = await this.prisma.exceptionCase.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });

    return cases.map((exc) => {
      const ev = (exc.evidenceJson ?? {}) as Record<string, unknown>;
      const triggeredIndicators = Array.isArray(ev.triggeredIndicators)
        ? ev.triggeredIndicators
        : [];
      return {
        id: exc.id,
        exceptionCaseId: exc.id,
        policyId: exc.policyId,
        claimId: exc.claimId,
        status: exc.status,
        modelVersion: ev.modelVersion ?? 'second-opinion-v1.0',
        stressCount: Number(ev.stressCount ?? triggeredIndicators.length ?? 0),
        thresholdK: Number(ev.thresholdK ?? 3),
        totalIndicators: Number(ev.totalIndicators ?? 6),
        triggeredIndicators,
        indicators: Array.isArray(ev.indicators) ? ev.indicators : [],
        uncertaintyPct: ev.uncertaintyPct ?? '0.00',
        neverAltersPayout: true,
        ruleCode: 'RN-85',
        createdAt: exc.createdAt.toISOString(),
      };
    });
  }
}
