import {
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ProductVersionStatus, SettlementModel } from '@prisma/client';
import {
  assertPlainLanguage,
  calculatePremium,
  evaluateCurveAtRainfall,
  PCT_OF_NORMAL_PLACEHOLDER,
  parseStrictDecimal,
  resolveWindowForNormal,
  ProductSchemaConfig,
} from '@shared/engine';
import Decimal from 'decimal.js';
import { AuditService } from '../../common/audit/audit.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { ClockService } from '../../common/clock/clock.service';
import { RuleException } from '../../common/filters/rule-exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  AngolaClimateDataService,
} from '../farms/angola-climate-data.service';
import { historicalPayoutPcts, seriesFilledBySatellite } from '../farms/historical-payouts';
import { subscriptionStatus } from '../quotes/quotes.service';
import {
  CreateProductDto,
  CreateProductVersionDto,
} from './dto/create-product.dto';

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly clockService: ClockService,
    private readonly climateData: AngolaClimateDataService,
  ) { }

  private assertValidMonthDay(value: unknown, fieldName: string): void {
    if (
      typeof value !== 'string' ||
      !/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)
    ) {
      throw new RuleException(
        'INVALID_SUBSCRIPTION_WINDOW',
        `Formato inválido para ${fieldName}: esperado MM-DD.`,
        'RN-04',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    const [mStr, dStr] = value.split('-');
    const month = Number(mStr);
    const day = Number(dStr);
    const maxDays = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (day > maxDays[month - 1]) {
      throw new RuleException(
        'INVALID_SUBSCRIPTION_WINDOW',
        `Data inválida para ${fieldName}: ${value}.`,
        'RN-04',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }

  validateVersionPayload(dto: CreateProductVersionDto): ProductSchemaConfig {
    assertPlainLanguage(dto.termsText);

    const cfg = dto.configJson as unknown as ProductSchemaConfig;
    if (!cfg || typeof cfg !== 'object') {
      throw new RuleException(
        'INVALID_PRODUCT_CONFIG',
        'Configuração do produto inválida.',
        'RN-86',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const inamet = cfg.inametParams;
    if (
      !inamet ||
      typeof inamet.regionName !== 'string' ||
      inamet.regionName.trim().length === 0 ||
      typeof inamet.crop !== 'string' ||
      inamet.crop.trim().length === 0 ||
      typeof inamet.climateZoneCode !== 'string'
    ) {
      throw new RuleException(
        'INVALID_INAMET_PARAMS',
        'Os 8 parâmetros oficiais do INAMET são obrigatórios na configuração do produto.',
        'RN-86',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    this.assertValidMonthDay(
      cfg.subscriptionStartMonthDay,
      'subscriptionStartMonthDay',
    );
    this.assertValidMonthDay(
      cfg.subscriptionEndMonthDay,
      'subscriptionEndMonthDay',
    );

    const minCap = parseStrictDecimal(cfg.minCapitalKz, 'minCapitalKz', 'RN-07', 'CONFIG_INVALIDA');
    const maxCap = parseStrictDecimal(cfg.maxCapitalKz, 'maxCapitalKz', 'RN-07', 'CONFIG_INVALIDA');
    if (minCap.lte(0) || maxCap.lt(minCap)) {
      throw new RuleException(
        'INVALID_CAPITAL_BOUNDS',
        'Limites de capital seguro inválidos na configuração do produto.',
        'RN-07',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const loading = parseStrictDecimal(cfg.loadingPct, 'loadingPct', 'RN-62', 'CONFIG_INVALIDA');
    if (loading.lt(0)) {
      throw new RuleException(
        'INVALID_RATE_BOUNDS',
        'O carregamento (loadingPct) não pode ser negativo.',
        'RN-62',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    const minRate = parseStrictDecimal(cfg.minRatePct, 'minRatePct', 'RN-62', 'CONFIG_INVALIDA');
    const maxRate = parseStrictDecimal(cfg.maxRatePct, 'maxRatePct', 'RN-62', 'CONFIG_INVALIDA');
    if (minRate.lt(0) || maxRate.lt(minRate) || maxRate.gt(100)) {
      throw new RuleException(
        'INVALID_RATE_BOUNDS',
        'Limites de taxa inválidos na configuração do produto (0 <= minRatePct <= maxRatePct <= 100).',
        'RN-62',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    const defaultSubsidy = parseStrictDecimal(
      cfg.defaultSubsidyPct,
      'defaultSubsidyPct',
      'RN-62',
      'CONFIG_INVALIDA',
    );
    if (defaultSubsidy.lt(0) || defaultSubsidy.gt(100)) {
      throw new RuleException(
        'INVALID_SUBSIDY_PCT',
        'O subsídio padrão (defaultSubsidyPct) deve estar entre 0 e 100.',
        'RN-62',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    if (!Array.isArray(cfg.windows) || cfg.windows.length === 0) {
      throw new RuleException(
        'MISSING_PRODUCT_WINDOWS',
        'O produto deve conter pelo menos uma janela de monitorização.',
        'RN-86',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    let totalWeight = new Decimal(0);
    for (const win of cfg.windows) {
      const weight = parseStrictDecimal(win.weightPct, 'weightPct', 'RN-56', 'CONFIG_INVALIDA');
      if (win.pctOfNormal) {
        // Anexo A.5: limites em % da normal. Valida a tabela convertendo-a com uma normal de teste
        // (100 mm); os mm reais saem da estação de referência de cada lavra.
        if (win.triggerT !== PCT_OF_NORMAL_PLACEHOLDER || win.exitE !== PCT_OF_NORMAL_PLACEHOLDER) {
          throw new RuleException(
            'CONFIG_INVALIDA',
            `Janela ${win.windowId}: com pctOfNormal, triggerT e exitE têm de ser "${PCT_OF_NORMAL_PLACEHOLDER}".`,
            'R26',
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }
        const probe = resolveWindowForNormal(win, '100');
        evaluateCurveAtRainfall(probe, parseStrictDecimal(probe.triggerT, 'triggerT', 'R28', 'CONFIG_INVALIDA'));
      } else {
        const triggerDec = parseStrictDecimal(win.triggerT, 'triggerT', 'RN-56', 'CONFIG_INVALIDA');
        parseStrictDecimal(win.exitE, 'exitE', 'RN-56', 'CONFIG_INVALIDA');
        // Validates curve direction, exitE vs triggerT, and breakpoints through pure engine
        evaluateCurveAtRainfall(win, triggerDec);
      }
      if (weight.lte(0) || weight.gt(100)) {
        throw new RuleException(
          'INVALID_WINDOW_WEIGHT',
          'O peso de cada janela (weightPct) deve estar em (0, 100].',
          'RN-56',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      totalWeight = totalWeight.plus(weight);
    }

    if (!totalWeight.eq(100)) {
      throw new RuleException(
        'INVALID_WINDOW_WEIGHT',
        'A soma dos pesos das janelas deve ser exactamente 100%.',
        'RN-56',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    return cfg;
  }

  async getCatalog(filters: {
    direction?: string;
    province?: string;
    crop?: string;
  }) {
    const products = await this.prisma.product.findMany({
      where: {
        active: true,
        versions: {
          some: { status: ProductVersionStatus.PUBLISHED },
        },
      },
      include: {
        versions: {
          where: { status: ProductVersionStatus.PUBLISHED },
          orderBy: { version: 'desc' },
        },
      },
      orderBy: [{ isPilot: 'desc' }, { createdAt: 'asc' }],
    });

    const filtered = products
      .map((product) => {
        const matchingVersions = product.versions.filter((ver) => {
          const cfg = ver.configJson as unknown as ProductSchemaConfig;
          if (filters.direction) {
            const dirNorm = filters.direction.trim().toUpperCase();
            const hasDir = cfg.windows?.some((w) => w.direction === dirNorm);
            if (!hasDir) return false;
          }
          if (filters.province) {
            if (
              !this.climateData.doesProductCoverLocation(
                cfg,
                filters.province,
                '',
                cfg.inametParams?.climateZoneCode ?? 'R5',
              )
            ) {
              return false;
            }
          }
          if (filters.crop) {
            if (!this.climateData.doesCropMatch(filters.crop, cfg.inametParams?.crop ?? '')) {
              return false;
            }
          }
          return true;
        });

        if (matchingVersions.length === 0) {
          return null;
        }

        const latest = matchingVersions[0];
        const cfg = latest.configJson as unknown as ProductSchemaConfig;

        return {
          id: product.id,
          code: product.code,
          name: product.name,
          isPilot: product.isPilot,
          active: product.active,
          latestVersionId: latest.id,
          latestVersion: latest.version,
          settlementModel: latest.settlementModel,
          direction: cfg.windows?.[0]?.direction ?? 'SECA',
          inametParams: cfg.inametParams,
          versions: matchingVersions.map((v) => ({
            id: v.id,
            version: v.version,
            status: v.status,
            settlementModel: v.settlementModel,
            publishedAt: v.publishedAt?.toISOString() ?? null,
            configJson: v.configJson,
            termsText: v.termsText,
          })),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    return filtered;
  }

  async getActiveForFarm(currentUser: AuthenticatedUser, farmId?: string) {
    let farm: {
      id: string;
      ownerId: string;
      province: string;
      municipality: string;
      climateZone: string;
      declaredCrop: string;
      pixelId: string;
    } | null = null;

    if (farmId) {
      farm = await this.prisma.farm.findUnique({
        where: { id: farmId },
        select: {
          id: true,
          ownerId: true,
          province: true,
          municipality: true,
          climateZone: true,
          declaredCrop: true,
          pixelId: true,
        },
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
          message: 'Sem permissão para consultar produtos desta lavra.',
          rule: 'RN-AUTH',
        });
      }
    }

    const versions = await this.prisma.productVersion.findMany({
      where: {
        status: ProductVersionStatus.PUBLISHED,
        product: { active: true },
      },
      include: { product: true },
      orderBy: [{ product: { isPilot: 'desc' } }, { version: 'desc' }],
    });

    const matched = versions.filter((ver) => {
      if (!farm) return true;
      const cfg = ver.configJson as unknown as ProductSchemaConfig;
      const coversLocation = this.climateData.doesProductCoverLocation(
        cfg,
        farm.province,
        farm.municipality,
        farm.climateZone,
        farm.pixelId,
      );
      if (!coversLocation) return false;
      return this.climateData.doesCropMatch(farm.declaredCrop, cfg.inametParams?.crop ?? '');
    });

    // R18: na estação da lavra, a taxa comercial pode passar o máximo e o produto não se vende ali. Diz-se já aqui,
    // com o motivo em linguagem simples, em vez de o agricultor só o descobrir na simulação (os vendáveis primeiro).
    const sellability = (v: (typeof matched)[number]): { sellable: boolean; notSellableReason: string | null } => {
      if (!farm) return { sellable: true, notSellableReason: null };
      try {
        const cfg = this.climateData.resolveProductConfig(v.configJson as unknown as ProductSchemaConfig, farm.pixelId);
        const series = this.climateData.getSeasonSeriesForQuote(farm.pixelId, farm.province, v.product.code, cfg);
        const pricing = calculatePremium(
          cfg,
          historicalPayoutPcts(cfg, series),
          String(cfg.maxCapitalKz ?? cfg.minCapitalKz ?? '100000'),
          undefined,
          { seriesFilledBySatellite: seriesFilledBySatellite(series) },
        );
        return pricing.sellable
          ? { sellable: true, notSellableReason: null }
          : {
              sellable: false,
              notSellableReason: `Ainda não há seguro de ${cfg.inametParams?.crop ?? 'esta cultura'} nesta zona: aqui ${cfg.windows?.[0]?.direction === 'EXCESSO' ? 'a chuva a mais' : 'a seca'} é frequente demais para um preço justo.`,
            };
      } catch {
        // Sem série ou configuração por resolver: a simulação dá o erro certo; aqui não se esconde nada.
        return { sellable: true, notSellableReason: null };
      }
    };
    const now = await this.clockService.now();
    const rows = matched.map((v) => {
      const cfg = v.configJson as unknown as ProductSchemaConfig;
      const subscription = subscriptionStatus(
        now,
        cfg.subscriptionStartMonthDay,
        cfg.subscriptionEndMonthDay,
        cfg.inametParams?.crop ?? '',
      );
      return { v, ...sellability(v), subscription };
    });
    // Primeiro os que se vendem aqui e têm a adesão aberta agora.
    const rank = (r: (typeof rows)[number]) => Number(r.sellable) * 2 + Number(r.subscription.open);
    rows.sort((a, b) => rank(b) - rank(a));

    return rows.map(({ v, sellable, notSellableReason, subscription }) => {
      const cfg = v.configJson as unknown as ProductSchemaConfig;
      return {
        sellable,
        notSellableReason,
        subscription,
        productId: v.productId,
        productVersionId: v.id,
        code: v.product.code,
        name: v.product.name,
        isPilot: v.product.isPilot,
        version: v.version,
        status: v.status,
        settlementModel: v.settlementModel,
        direction: cfg.windows?.[0]?.direction ?? 'SECA',
        configJson: v.configJson,
        termsText: v.termsText,
        publishedAt: v.publishedAt?.toISOString() ?? null,
      };
    });
  }

  async getCurrentTerms(productVersionId?: string) {
    let version = productVersionId
      ? await this.prisma.productVersion.findFirst({
        where: {
          id: productVersionId,
          status: ProductVersionStatus.PUBLISHED,
        },
        include: { product: true },
      })
      : null;

    if (!version && !productVersionId) {
      version = await this.prisma.productVersion.findFirst({
        where: {
          status: ProductVersionStatus.PUBLISHED,
          product: { active: true },
        },
        include: { product: true },
        orderBy: [{ product: { isPilot: 'desc' } }, { version: 'desc' }],
      });
    }

    if (!version) {
      throw new NotFoundException({
        code: 'PRODUCT_TERMS_NOT_FOUND',
        message: 'Termos publicados não encontrados.',
        rule: 'RN-08',
      });
    }

    assertPlainLanguage(version.termsText);

    return {
      productVersionId: version.id,
      productCode: version.product.code,
      version: `v${version.version}.0`,
      versionNumber: version.version,
      termsText: version.termsText,
      publishedAt: version.publishedAt?.toISOString() ?? null,
    };
  }

  async adminListAll() {
    const products = await this.prisma.product.findMany({
      include: {
        versions: {
          orderBy: { version: 'desc' },
        },
      },
      orderBy: [{ isPilot: 'desc' }, { createdAt: 'asc' }],
    });

    return products.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      isPilot: p.isPilot,
      active: p.active,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
      versions: p.versions.map((v) => ({
        id: v.id,
        productId: v.productId,
        version: v.version,
        status: v.status,
        settlementModel: v.settlementModel,
        configJson: v.configJson,
        termsText: v.termsText,
        publishedAt: v.publishedAt?.toISOString() ?? null,
        createdAt: v.createdAt.toISOString(),
      })),
    }));
  }

  async adminGetById(productId: string) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: {
        versions: {
          orderBy: { version: 'desc' },
        },
      },
    });
    if (!product) {
      throw new NotFoundException({
        code: 'PRODUCT_NOT_FOUND',
        message: 'Produto não encontrado.',
        rule: 'RN-86',
      });
    }

    const latestVersion = product.versions[0];
    const latestCfg = latestVersion
      ? (latestVersion.configJson as unknown as ProductSchemaConfig)
      : null;

    return {
      id: product.id,
      code: product.code,
      name: product.name,
      isPilot: product.isPilot,
      active: product.active,
      inametParams: latestCfg?.inametParams ?? null,
      direction: latestCfg?.windows?.[0]?.direction ?? null,
      settlementModel: latestVersion?.settlementModel ?? null,
      versions: product.versions.map((v) => ({
        id: v.id,
        productId: v.productId,
        version: v.version,
        status: v.status,
        settlementModel: v.settlementModel,
        configJson: v.configJson,
        termsText: v.termsText,
        publishedAt: v.publishedAt?.toISOString() ?? null,
        createdAt: v.createdAt.toISOString(),
      })),
    };
  }

  async adminCreate(currentUser: AuthenticatedUser, dto: CreateProductDto) {
    const code = dto.code.trim();
    const existing = await this.prisma.product.findUnique({
      where: { code },
      select: { id: true },
    });
    if (existing) {
      throw new RuleException(
        'DUPLICATE_PRODUCT_CODE',
        `Já existe um produto com o código "${code}".`,
        'RN-86',
        HttpStatus.CONFLICT,
      );
    }

    let validatedCfg: ProductSchemaConfig | null = null;
    if (dto.initialVersion) {
      validatedCfg = this.validateVersionPayload(dto.initialVersion);
    }

    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          code,
          name: dto.name.trim(),
          isPilot: dto.isPilot ?? false,
          active: dto.active ?? true,
        },
      });

      const versions = [];
      if (dto.initialVersion && validatedCfg) {
        const ver = await tx.productVersion.create({
          data: {
            productId: product.id,
            version: 1,
            status: ProductVersionStatus.DRAFT,
            settlementModel:
              dto.initialVersion.settlementModel ??
              validatedCfg.settlementModel ??
              SettlementModel.PARAMETRIC_AUTOMATIC,
            configJson: dto.initialVersion.configJson as Prisma.InputJsonValue,
            termsText: dto.initialVersion.termsText.trim(),
          },
        });
        versions.push({
          id: ver.id,
          productId: ver.productId,
          version: ver.version,
          status: ver.status,
          settlementModel: ver.settlementModel,
          configJson: ver.configJson,
          termsText: ver.termsText,
        });
      }

      await this.auditService.record(tx, {
        actorId: currentUser.id,
        actorRole: currentUser.role,
        action: 'PRODUCT_CREATED',
        entityType: 'Product',
        entityId: product.id,
        ruleCode: 'RN-86',
        payloadJson: {
          code: product.code,
          name: product.name,
          hasInitialVersion: Boolean(dto.initialVersion),
        },
      });

      return {
        id: product.id,
        code: product.code,
        name: product.name,
        isPilot: product.isPilot,
        active: product.active,
        versions,
      };
    });
  }

  async adminCreateVersion(
    currentUser: AuthenticatedUser,
    productId: string,
    dto: CreateProductVersionDto,
  ) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: {
        versions: {
          orderBy: { version: 'desc' },
          take: 1,
        },
      },
    });
    if (!product) {
      throw new NotFoundException({
        code: 'PRODUCT_NOT_FOUND',
        message: 'Produto não encontrado.',
        rule: 'RN-86',
      });
    }

    const validatedCfg = this.validateVersionPayload(dto);
    const nextVersion = (product.versions[0]?.version ?? 0) + 1;

    return this.prisma.$transaction(async (tx) => {
      const created = await tx.productVersion.create({
        data: {
          productId: product.id,
          version: nextVersion,
          status: ProductVersionStatus.DRAFT,
          settlementModel:
            dto.settlementModel ??
            validatedCfg.settlementModel ??
            SettlementModel.PARAMETRIC_AUTOMATIC,
          configJson: dto.configJson as Prisma.InputJsonValue,
          termsText: dto.termsText.trim(),
        },
      });

      await this.auditService.record(tx, {
        actorId: currentUser.id,
        actorRole: currentUser.role,
        action: 'PRODUCT_VERSION_CREATED',
        entityType: 'ProductVersion',
        entityId: created.id,
        ruleCode: 'RN-86',
        payloadJson: {
          productId: product.id,
          version: created.version,
          settlementModel: created.settlementModel,
        },
      });

      return {
        id: created.id,
        productId: created.productId,
        version: created.version,
        status: created.status,
        settlementModel: created.settlementModel,
        configJson: created.configJson,
        termsText: created.termsText,
        publishedAt: null,
        createdAt: created.createdAt.toISOString(),
      };
    });
  }

  async adminPublishVersion(
    currentUser: AuthenticatedUser,
    productId: string,
    versionNumber: number,
  ) {
    const version = await this.prisma.productVersion.findUnique({
      where: {
        productId_version: {
          productId,
          version: versionNumber,
        },
      },
      include: { product: true },
    });

    if (!version) {
      throw new NotFoundException({
        code: 'PRODUCT_VERSION_NOT_FOUND',
        message: 'Versão de produto não encontrada.',
        rule: 'RN-23',
      });
    }

    if (version.status === ProductVersionStatus.PUBLISHED) {
      throw new RuleException(
        'PRODUCT_VERSION_IMMUTABLE',
        'Esta versão já foi publicada e é imutável (RN-23). Crie uma nova versão.',
        'RN-23',
        HttpStatus.CONFLICT,
      );
    }

    const now = await this.clockService.now();

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.productVersion.update({
        where: { id: version.id },
        data: {
          status: ProductVersionStatus.PUBLISHED,
          publishedAt: now,
        },
      });

      await this.auditService.record(tx, {
        actorId: currentUser.id,
        actorRole: currentUser.role,
        action: 'PRODUCT_VERSION_PUBLISHED',
        entityType: 'ProductVersion',
        entityId: updated.id,
        ruleCode: 'RN-23',
        payloadJson: {
          productId: version.productId,
          productCode: version.product.code,
          version: updated.version,
          publishedAt: now.toISOString(),
        },
      });

      return {
        id: updated.id,
        productId: updated.productId,
        version: updated.version,
        status: updated.status,
        settlementModel: updated.settlementModel,
        publishedAt: updated.publishedAt?.toISOString() ?? now.toISOString(),
      };
    });
  }
}
