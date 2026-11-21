import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ProductVersionStatus, SettlementModel, UserRole } from '@prisma/client';
import { AngolaClimateDataService } from '../farms/angola-climate-data.service';
import { ProductsService } from './products.service';

describe('ProductsService', () => {
  const fixedNow = new Date('2026-10-15T10:00:00.000Z');
  const managerUser = {
    id: 'mgr-1',
    role: UserRole.MANAGER,
    name: 'Gestor',
  };

  const validConfigJson: Record<string, unknown> = {
    productCode: 'PROD_B_HUILA',
    version: 1,
    inametParams: {
      regionName: 'Huíla — Matala',
      climateZoneCode: 'R6',
      crop: 'Milho',
      agriculturalCalendar: 'Out–Mai',
      cycleDurationDays: 120,
      phenologicalPhases: ['Germinação', 'Floração'],
      climateRisk: 'Excesso hídrico',
      relevantIndex: 'Precipitação Acumulada',
      mostSensitivePhase: 'Floração',
    },
    settlementModel: 'PARAMETRIC_AUTOMATIC',
    subscriptionStartMonthDay: '09-15',
    subscriptionEndMonthDay: '10-31',
    minCapitalKz: '50000',
    maxCapitalKz: '150000',
    loadingPct: '30',
    minRatePct: '5',
    maxRatePct: '20',
    defaultSubsidyPct: '60',
    windows: [
      {
        windowId: 'JANELA_UNICA',
        label: 'Dez-Mar',
        startMonthDay: '12-01',
        endMonthDay: '03-31',
        weightPct: '100',
        direction: 'EXCESSO',
        triggerT: '600.0',
        exitE: '800.0',
        curveMode: 'ESCALOES',
        breakpoints: [
          { rainfallMm: '600.0', payoutPct: '25', severity: 'LEVE' },
          { rainfallMm: '800.0', payoutPct: '100', severity: 'MAXIMA' },
        ],
      },
    ],
    earlyPayout: { enabled: false, percentileKey: 'P95_RESTANTE', minElapsedDekads: 3 },
  };

  function makeService() {
    const climateData = new AngolaClimateDataService({
      get: jest.fn().mockReturnValue('/non-existent'),
    } as unknown as ConfigService);
    const prisma: any = {
      product: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
      },
      productVersion: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      farm: {
        findUnique: jest.fn(),
      },
      $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => cb(prisma)),
    };
    const auditService: any = {
      record: jest.fn().mockResolvedValue({ id: '1' }),
    };
    const clockService: any = {
      now: jest.fn().mockResolvedValue(fixedNow),
    };
    const service = new ProductsService(prisma, auditService, clockService, climateData);
    return { service, prisma, auditService, clockService };
  }

  it('rejects forbidden RN-89 jargon in termsText when creating product', async () => {
    const { service, prisma } = makeService();
    prisma.product.findUnique.mockResolvedValue(null);

    await expect(
      service.adminCreate(managerUser, {
        code: 'PROD_BAD',
        name: 'Produto Inválido',
        initialVersion: {
          configJson: validConfigJson,
          termsText: 'O limiar de sinistro activa o evento do indicador.',
        },
      }),
    ).rejects.toMatchObject({ rule: 'RN-89' });
  });

  it('creates product without initialVersion (optional) and creates product with DRAFT initialVersion', async () => {
    const { service, prisma } = makeService();
    prisma.product.findUnique.mockResolvedValue(null);
    prisma.product.create.mockResolvedValue({
      id: 'prod-1',
      code: 'PROD_DRAFT',
      name: 'Produto Rascunho',
      isPilot: false,
      active: true,
    });

    const withoutVer = await service.adminCreate(managerUser, {
      code: 'PROD_DRAFT',
      name: 'Produto Rascunho',
    });
    expect(withoutVer.versions).toEqual([]);

    prisma.productVersion.create.mockResolvedValue({
      id: 'ver-1',
      productId: 'prod-1',
      version: 1,
      status: ProductVersionStatus.DRAFT,
      settlementModel: SettlementModel.PARAMETRIC_AUTOMATIC,
      configJson: validConfigJson,
      termsText: 'Termos simples sobre chuva acumulada.',
    });

    const withVer = await service.adminCreate(managerUser, {
      code: 'PROD_B_HUILA',
      name: 'Produto Huíla',
      initialVersion: {
        configJson: validConfigJson,
        termsText: 'Termos simples sobre chuva acumulada.',
      },
    });
    expect(withVer.versions).toHaveLength(1);
    expect(withVer.versions[0].status).toBe(ProductVersionStatus.DRAFT);
  });

  it('publishes DRAFT version using ClockService.now() and blocks republishing with RN-23', async () => {
    const { service, prisma, clockService } = makeService();
    prisma.productVersion.findUnique.mockResolvedValueOnce({
      id: 'ver-1',
      productId: 'prod-1',
      version: 1,
      status: ProductVersionStatus.DRAFT,
      product: { code: 'PROD_B_HUILA' },
    });
    prisma.productVersion.update.mockResolvedValue({
      id: 'ver-1',
      productId: 'prod-1',
      version: 1,
      status: ProductVersionStatus.PUBLISHED,
      settlementModel: SettlementModel.PARAMETRIC_AUTOMATIC,
      publishedAt: fixedNow,
    });

    const pub = await service.adminPublishVersion(managerUser, 'prod-1', 1);
    expect(pub.status).toBe(ProductVersionStatus.PUBLISHED);
    expect(pub.publishedAt).toBe(fixedNow.toISOString());
    expect(clockService.now).toHaveBeenCalled();

    prisma.productVersion.findUnique.mockResolvedValueOnce({
      id: 'ver-1',
      productId: 'prod-1',
      version: 1,
      status: ProductVersionStatus.PUBLISHED,
      product: { code: 'PROD_B_HUILA' },
    });

    await expect(
      service.adminPublishVersion(managerUser, 'prod-1', 1),
    ).rejects.toMatchObject({
      rule: 'RN-23',
      status: HttpStatus.CONFLICT,
    });
  });

  it('validates minRate <= maxRate, defaultSubsidyPct in [0,100], weightPct in (0,100], and MM-DD subscription dates', () => {
    const { service } = makeService();

    expect(() =>
      service.validateVersionPayload({
        configJson: { ...validConfigJson, minRatePct: '25', maxRatePct: '20' },
        termsText: 'Termos simples sobre chuva acumulada.',
      }),
    ).toThrow(expect.objectContaining({ rule: 'RN-62' }));

    expect(() =>
      service.validateVersionPayload({
        configJson: { ...validConfigJson, defaultSubsidyPct: '105' },
        termsText: 'Termos simples sobre chuva acumulada.',
      }),
    ).toThrow(expect.objectContaining({ rule: 'RN-62' }));

    expect(() =>
      service.validateVersionPayload({
        configJson: {
          ...validConfigJson,
          windows: [{ ...(validConfigJson.windows as any[])[0], weightPct: '0' }],
        },
        termsText: 'Termos simples sobre chuva acumulada.',
      }),
    ).toThrow(expect.objectContaining({ rule: 'RN-56' }));

    expect(() =>
      service.validateVersionPayload({
        configJson: { ...validConfigJson, subscriptionStartMonthDay: '02-31' },
        termsText: 'Termos simples sobre chuva acumulada.',
      }),
    ).toThrow(expect.objectContaining({ rule: 'RN-04' }));

    const baseWin = (validConfigJson.windows as any[])[0];
    expect(() =>
      service.validateVersionPayload({
        configJson: {
          ...validConfigJson,
          windows: [
            { ...baseWin, windowId: 'JANELA_1', weightPct: '60' },
            { ...baseWin, windowId: 'JANELA_2', weightPct: '60' },
          ],
        },
        termsText: 'Termos simples sobre chuva acumulada.',
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'INVALID_WINDOW_WEIGHT',
        rule: 'RN-56',
      }),
    );
  });
});
