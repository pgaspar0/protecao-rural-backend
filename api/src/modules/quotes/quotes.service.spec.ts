import { ConfigService } from '@nestjs/config';
import { CampaignMode, ProductVersionStatus, QuoteStatus, UserRole } from '@prisma/client';
import {
  ANNEX_A5_DROUGHT_TIERS,
  PCT_OF_NORMAL_PLACEHOLDER,
  ProductSchemaConfig,
} from '@shared/engine';
import * as path from 'path';
import { AngolaClimateDataService } from '../farms/angola-climate-data.service';
import { QuotesService } from './quotes.service';

describe('QuotesService', () => {
  const clientUser = {
    id: 'client-1',
    role: UserRole.CLIENT,
    name: 'Dona Esperança',
  };

  // CS-MILHO: limites em % da normal (Anexo A.5) e prémio em 4 camadas (Anexo A.3).
  const productAConfig: ProductSchemaConfig = {
    productCode: 'CS-MILHO',
    version: 1,
    inametParams: {
      regionName: 'Cuanza Sul (Cela, Amboim, Mussende)',
      climateZoneCode: 'R3',
      crop: 'Milho',
      agriculturalCalendar: 'Nov–Mar',
      cycleDurationDays: 151,
      phenologicalPhases: ['Germinação', 'Floração', 'Maturação'],
      climateRisk: 'Seca',
      relevantIndex: 'Chuva acumulada em % da normal',
      mostSensitivePhase: 'Floração',
    },
    settlementModel: 'PARAMETRIC_AUTOMATIC',
    subscriptionStartMonthDay: '09-15',
    subscriptionEndMonthDay: '10-31',
    minCapitalKz: '50000',
    maxCapitalKz: '100000',
    loadingPct: '25',
    minRatePct: '0',
    maxRatePct: '100',
    defaultSubsidyPct: '60',
    pricingParams: {
      version: 'tarifa-anexo-a-v1',
      lambda: '0.30',
      lambdaUncertain: '0.40',
      minYearsForBaseLambda: 30,
      minSeriesYears: 20,
      managementPct: '10',
      distributionPct: '10',
      marginPct: '5',
      taxesPct: '0',
      minPremiumKz: '0',
      maxCommercialRatePct: '12',
    },
    windows: [
      {
        windowId: 'MILHO_NOV_MAR',
        label: 'Milho (1 Nov – 31 Mar)',
        startMonthDay: '11-01',
        endMonthDay: '03-31',
        weightPct: '100',
        direction: 'SECA',
        triggerT: PCT_OF_NORMAL_PLACEHOLDER,
        exitE: PCT_OF_NORMAL_PLACEHOLDER,
        curveMode: 'ESCALOES',
        breakpoints: [],
        pctOfNormal: { tiers: ANNEX_A5_DROUGHT_TIERS },
      },
    ],
    earlyPayout: { enabled: false, percentileKey: 'P95_RESTANTE', minElapsedDekads: 3 },
  };

  const DATA_DIR = path.resolve(__dirname, '../../../../data');

  function makeService(nowIso = '2026-10-15T10:00:00.000Z', replayActive = false, replaySeason: string | null = null) {
    const climateData = new AngolaClimateDataService({
      get: jest.fn().mockReturnValue(DATA_DIR),
    } as unknown as ConfigService);
    const nowDate = new Date(nowIso);
    const clockService: any = {
      now: jest.fn().mockResolvedValue(nowDate),
      getClockMetadata: jest.fn().mockResolvedValue({
        now: nowIso,
        mode: 'SIMULATED',
        label: 'SIMULADO',
        isSimulated: true,
        replaySeason,
        replayActive,
        injectedFailures: {},
      }),
      nowPlusMs: jest.fn(async (ms: number) => new Date(nowDate.getTime() + ms)),
      isSimulated: jest.fn().mockResolvedValue(true),
    };
    const prisma: any = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'client-1', isActive: true }),
      },
      farm: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'farm-1',
          ownerId: 'client-1',
          province: 'Cuanza Sul',
          municipality: 'Cela',
          climateZone: 'R3',
          pixelId: 'AO-CSU-CELA-EEAC',
          declaredCrop: 'milho',
        }),
      },
      productVersion: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'pv-prod-a',
            status: ProductVersionStatus.PUBLISHED,
            configJson: productAConfig,
            product: { id: 'prod-a', code: 'CS-MILHO', active: true, isPilot: true },
          },
        ]),
        findUnique: jest.fn().mockResolvedValue({
          id: 'pv-prod-a',
          status: ProductVersionStatus.PUBLISHED,
          configJson: productAConfig,
          product: { id: 'prod-a', code: 'CS-MILHO', active: true, isPilot: true },
        }),
      },
      quote: {
        create: jest.fn(async ({ data }: any) => ({
          id: 'quote-1',
          ...data,
          status: QuoteStatus.ACTIVE,
          createdAt: nowDate,
        })),
      },
      $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => cb(prisma)),
    };
    const auditService: any = {
      record: jest.fn().mockResolvedValue({ id: '1' }),
    };

    const service = new QuotesService(prisma, auditService, clockService, climateData);
    return { service, prisma, auditService };
  }

  it('CS-MILHO em Cela EEAC, C = 100 000 Kz: 4/34 secas, taxa 7,14%, prémio 7 143 (4 285 + 2 858)', async () => {
    // PE = 4 × 25 ÷ 34 = 2,94% · σ = 8,05% · PR = 5 357,6 · PC = 5 357,6 ÷ 0,75 = 7 143,5 → 7 143
    // Subsídio 60%: 7 143 × 0,60 = 4 285,8 → 4 285 (para baixo); agricultor 7 143 − 4 285 = 2 858
    const { service, prisma } = makeService('2026-10-15T10:00:00.000Z');
    const quote = await service.create(clientUser, {
      farmId: 'farm-1',
      capitalKz: 100000,
    });

    expect(quote.totalPremiumKz).toBe(7143);
    expect(quote.sponsorShareKz).toBe(4285);
    expect(quote.farmerShareKz).toBe(2858);
    expect(quote.historicalTriggerCount).toBe(4);
    expect(quote.historicalTotalYears).toBe(34);
    expect(quote.severityTable[0]).toHaveProperty('payoutKz');
    expect(quote.summary.toLowerCase()).not.toMatch(/limiar|indicador|sinistro|evento/);

    // RN-23: limite em mm da estação e normal congelada na cotação
    const data = prisma.quote.create.mock.calls[0][0].data;
    expect(data.triggerT).toBe('552.75');
    expect(data.exitE).toBe('331.65');
    expect(data.pricingBreakdownJson.normalsByWindowId).toEqual({ MILHO_NOV_MAR: '737' });
    expect(data.pricingBreakdownJson.referenceStation).toBe('Cela EEAC');
    expect(data.pricingBreakdownJson.commercialRatePct).toBe('7.14');
  });

  it('C = 50 000 Kz: prémio 3 571 (2 142 + 1 429)', async () => {
    // PC = 50 000 × 7,1435% = 3 571,7 → 3 571 · 3 571 × 0,60 = 2 142,6 → 2 142 · agricultor 1 429
    const { service } = makeService('2026-10-15T10:00:00.000Z');
    const quote = await service.create(clientUser, {
      farmId: 'farm-1',
      capitalKz: 50000,
    });

    expect(quote.totalPremiumKz).toBe(3571);
    expect(quote.sponsorShareKz).toBe(2142);
    expect(quote.farmerShareKz).toBe(1429);
  });

  it('Anexo A.1/A.4: lavra sem estação INAMET a menos de 20 km não é coberta', async () => {
    const { service, prisma } = makeService('2026-10-15T10:00:00.000Z');
    prisma.farm.findUnique.mockResolvedValueOnce({
      id: 'farm-longe',
      ownerId: 'client-1',
      province: 'Cuanza Sul',
      municipality: 'Sumbe',
      climateZone: 'R3',
      pixelId: 'AO-CSU-01',
      declaredCrop: 'milho',
    });

    await expect(
      service.create(clientUser, { farmId: 'farm-longe', capitalKz: 100000 }),
    ).rejects.toMatchObject({ code: 'REGION_NOT_COVERED', rule: 'RN-02' });
  });

  it('enforces RN-07 capital bounds and RN-03 crop mismatch', async () => {
    const { service, prisma } = makeService('2026-10-15T10:00:00.000Z');

    await expect(
      service.create(clientUser, { farmId: 'farm-1', capitalKz: 49999 }),
    ).rejects.toMatchObject({ rule: 'RN-07' });

    await expect(
      service.create(clientUser, { farmId: 'farm-1', capitalKz: 100001 }),
    ).rejects.toMatchObject({ rule: 'RN-07' });

    prisma.farm.findUnique.mockResolvedValueOnce({
      id: 'farm-cafe',
      ownerId: 'client-1',
      province: 'Cuanza Sul',
      municipality: 'Cela',
      climateZone: 'R3',
      pixelId: 'AO-CSU-CELA-EEAC',
      declaredCrop: 'cafe',
    });

    await expect(
      service.create(clientUser, { farmId: 'farm-cafe', capitalKz: 100000 }),
    ).rejects.toMatchObject({ rule: 'RN-03' });
  });

  it('caps expiresAt at subscription window close 2026-10-31 when quoted on 2026-10-28 (RN-12)', async () => {
    const { service } = makeService('2026-10-28T10:00:00.000Z');
    const quote = await service.create(clientUser, {
      farmId: 'farm-1',
      capitalKz: 100000,
    });

    expect(quote.expiresAt.slice(0, 10)).toBe('2026-10-31');
  });

  it('tags REPLAY campaignMode & season in replay mode (RN-92)', async () => {
    const { service } = makeService('2018-10-15T10:00:00.000Z', true, '2018/19');
    const quote = await service.create(clientUser, {
      farmId: 'farm-1',
      capitalKz: 100000,
    });

    expect(quote.campaignMode).toBe(CampaignMode.REPLAY);
    expect(quote.season).toBe('2018/19');
    expect(quote.simulationLabel).toBe('SIMULADO');
  });
});
