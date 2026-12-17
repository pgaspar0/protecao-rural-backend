import { ConfigService } from '@nestjs/config';
import { CampaignMode, ProductVersionStatus, QuoteStatus, UserRole } from '@prisma/client';
import { ProductSchemaConfig } from '@nossa/shared-engine';
import { AngolaClimateDataService } from '../farms/angola-climate-data.service';
import { QuotesService } from './quotes.service';

describe('QuotesService', () => {
  const clientUser = {
    id: 'client-1',
    role: UserRole.CLIENT,
    name: 'Dona Ndapandula',
  };

  const productAConfig: ProductSchemaConfig = {
    productCode: 'PROD_A_CUNENE',
    version: 1,
    inametParams: {
      regionName: 'Cunene — Ombadja e Cuanhama',
      climateZoneCode: 'R5',
      crop: 'Massango',
      agriculturalCalendar: 'Out–Mai',
      cycleDurationDays: 120,
      phenologicalPhases: ['Germinação', 'Floração', 'Maturação'],
      climateRisk: 'Seca',
      relevantIndex: 'Precipitação Acumulada',
      mostSensitivePhase: 'Floração',
    },
    settlementModel: 'PARAMETRIC_AUTOMATIC',
    subscriptionStartMonthDay: '09-15',
    subscriptionEndMonthDay: '10-31',
    minCapitalKz: '50000',
    maxCapitalKz: '100000',
    loadingPct: '30',
    minRatePct: '5',
    maxRatePct: '20',
    defaultSubsidyPct: '60',
    windows: [
      {
        windowId: 'JANELA_UNICA',
        label: 'Dez–Mar',
        startMonthDay: '12-01',
        endMonthDay: '03-31',
        weightPct: '100',
        direction: 'SECA',
        triggerT: '310.0',
        exitE: '185.0',
        curveMode: 'LINEAR',
        breakpoints: [
          { rainfallMm: '310.0', payoutPct: '0', severity: 'SEM_EVENTO' },
          { rainfallMm: '279.0', payoutPct: '24.8', severity: 'LEVE' },
          { rainfallMm: '248.0', payoutPct: '49.6', severity: 'MODERADA' },
          { rainfallMm: '216.0', payoutPct: '75.2', severity: 'SEVERA' },
          { rainfallMm: '185.0', payoutPct: '100', severity: 'MAXIMA' },
        ],
      },
    ],
    earlyPayout: { enabled: true, percentileKey: 'P95_RESTANTE', minElapsedDekads: 3 },
  };

  function makeService(nowIso = '2026-10-15T10:00:00.000Z', replayActive = false, replaySeason: string | null = null) {
    const climateData = new AngolaClimateDataService({
      get: jest.fn().mockReturnValue('/non-existent'),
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
          province: 'Cunene',
          municipality: 'Ombadja',
          climateZone: 'R5',
          pixelId: 'AO-CUN-OMBADJA-01',
          declaredCrop: 'massango',
        }),
      },
      productVersion: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'pv-prod-a',
            status: ProductVersionStatus.PUBLISHED,
            configJson: productAConfig,
            product: { id: 'prod-a', code: 'PROD_A_CUNENE', active: true, isPilot: true },
          },
        ]),
        findUnique: jest.fn().mockResolvedValue({
          id: 'pv-prod-a',
          status: ProductVersionStatus.PUBLISHED,
          configJson: productAConfig,
          product: { id: 'prod-a', code: 'PROD_A_CUNENE', active: true, isPilot: true },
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

  it('computes exact Product A reference pricing for C = 100 000 Kz (10620 / 6372 / 4248, 7/44)', async () => {
    const { service } = makeService('2026-10-15T10:00:00.000Z');
    const quote = await service.create(clientUser, {
      farmId: 'farm-1',
      capitalKz: 100000,
    });

    expect(quote.totalPremiumKz).toBe(10620);
    expect(quote.sponsorShareKz).toBe(6372);
    expect(quote.farmerShareKz).toBe(4248);
    expect(quote.historicalTriggerCount).toBe(7);
    expect(quote.historicalTotalYears).toBe(44);
    expect(quote.severityTable[0]).toHaveProperty('payoutKz');
    expect(quote.summary.toLowerCase()).not.toMatch(/limiar|indicador|sinistro|evento/);
  });

  it('scales proportionally for C = 50 000 Kz (5310 / 3186 / 2124)', async () => {
    const { service } = makeService('2026-10-15T10:00:00.000Z');
    const quote = await service.create(clientUser, {
      farmId: 'farm-1',
      capitalKz: 50000,
    });

    expect(quote.totalPremiumKz).toBe(5310);
    expect(quote.sponsorShareKz).toBe(3186);
    expect(quote.farmerShareKz).toBe(2124);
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
      province: 'Cunene',
      municipality: 'Ombadja',
      climateZone: 'R5',
      pixelId: 'AO-CUN-OMBADJA-01',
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
