import { classifyBasisRisk } from '@shared/engine';
import { HttpStatus } from '@nestjs/common';
import {
  CampaignMode,
  ExceptionReason,
  ExceptionStatus,
  PaymentOrderStatus,
  PolicyStatus,
} from '@prisma/client';
import { PortfolioService } from './portfolio.service';

describe('PortfolioService', () => {
  let service: PortfolioService;
  let prisma: any;
  let sourcesService: any;
  let observationsService: any;
  let climateData: any;

  beforeEach(() => {
    prisma = {
      policy: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'pol-prod-1',
            policyNumber: 'NS-PAR-2026-000001',
            status: PolicyStatus.ACTIVA,
            campaignMode: CampaignMode.PRODUCTION,
            season: '2026/27',
            capitalKz: 100000,
            farmerShareKz: 5160,
            sponsorShareKz: 7740,
            sponsorReceivableStatus: 'A_RECEBER',
            user: { id: 'u1', name: 'Esperança', phone: '+244900000003', cooperativeName: 'Cela' },
            farm: { id: 'f1', name: 'Lavra', province: 'Cuanza Sul', municipality: 'Cela', climateZone: 'R3', pixelId: 'AO-CSU-CELA-EEAC', declaredCrop: 'milho' },
            productVersion: {
              id: 'pv1',
              version: 1,
              settlementModel: 'PARAMETRIC_AUTOMATIC',
              product: { id: 'prod-a', code: 'CS-MILHO', name: 'Produto A' },
            },
            issuedAt: new Date('2026-10-15T10:00:00Z'),
            createdAt: new Date('2026-10-15T10:00:00Z'),
          },
        ]),
        findUnique: jest.fn().mockResolvedValue(null),
      },
      claim: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      paymentOrder: {
        findMany: jest.fn().mockResolvedValue([
          { status: PaymentOrderStatus.CONFIRMADO, amountKz: 38880 },
        ]),
      },
      exceptionCase: {
        count: jest.fn().mockResolvedValue(1),
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'exc-so-1',
            policyId: 'pol-1',
            claimId: 'claim-1',
            reason: ExceptionReason.SEGUNDA_OPINIAO,
            status: ExceptionStatus.ABERTA,
            evidenceJson: {
              modelVersion: 'second-opinion-v1.0',
              stressCount: 4,
              thresholdK: 3,
              totalIndicators: 6,
              triggeredIndicators: ['GGPEN_NDVI', 'SPI_3', 'CDD', 'P30'],
              indicators: [],
              uncertaintyPct: '66.67',
            },
            createdAt: new Date('2027-04-01T10:00:00Z'),
          },
        ]),
      },
      productVersion: {
        findFirst: jest.fn().mockResolvedValue({
          productId: 'prod-a',
          product: { code: 'CS-MILHO' },
          configJson: {
            settlementModel: 'PARAMETRIC_AUTOMATIC',
            windows: [
              {
                windowId: 'JANELA_UNICA',
                weightPct: '100',
                direction: 'SECA',
                triggerT: '310.0',
                exitE: '185.0',
                curveMode: 'LINEAR',
                breakpoints: [
                  { rainfallMm: '310.0', payoutPct: '0', severity: 'SEM_EVENTO' },
                  { rainfallMm: '185.0', payoutPct: '100', severity: 'MAXIMA' },
                ],
              },
            ],
          },
        }),
      },
    };

    sourcesService = {
      readParamsPilot: jest.fn().mockReturnValue({
        productA: {
          commercialRatePct: '12.9',
          defaultSubsidyPct: '60.0',
          triggerTMm: '310.0',
          conflictRatePct: '4.55',
          totalSeasons: 44,
          quadrants: { Q1: 7, Q2: 1, Q3: 2, Q4: 34 },
        },
      }),
      readCacheJsonWithManifestCheck: jest.fn().mockReturnValue({
        data: {
          pixels: {
            'AO-CSU-CELA-BAMBUCA': {
              seasons: [
                { season: '2018/19', decisionRainfallMm: '195.3', era5QmRainfallMm: '202.0', payoutPct: '91.76', conflictDetected: false },
              ],
            },
          },
        },
      }),
      readSecondOpinionConfig: jest.fn().mockReturnValue({
        modelVersion: 'second-opinion-v1.0',
        decisionRule: { kThreshold: 3, totalIndicators: 6, operator: '>=' },
        ndviTiers: [],
        indicators: [],
      }),
    };

    observationsService = {
      getEvidenceSnapshot: jest.fn().mockResolvedValue({
        pixelId: 'AO-CSU-CELA-EEAC',
        ndvi: '0.24',
        spi3: '-1.60',
        soilMoistureAnomaly: '-1.45',
        tmaxC: '34.0',
        precipObservations: [],
      }),
    };

    climateData = {
      getBasisRiskPairs: jest.fn(() => {
        const limits = (mm: string[]) => ({
          direction: 'SECA' as const,
          tiers: [
            { limitMm: mm[0], payoutPct: '25' },
            { limitMm: mm[1], payoutPct: '50' },
            { limitMm: mm[2], payoutPct: '100' },
          ],
        });
        return [
          {
            province: 'Cuanza Sul',
            windowId: 'MILHO_NOV_MAR',
            productCodes: ['CS-MILHO'],
            direction: 'SECA',
            reference: { pixelId: 'AO-CSU-CELA-EEAC', stationName: 'Cela EEAC', distanceKm: '0.0', normalMm: '737.0' },
            neighbour: { pixelId: 'AO-CSU-CELA-BAMBUCA', stationName: 'Cela Bambuca', distanceKm: '18.5', normalMm: '713.0' },
            summary: classifyBasisRisk(
              [
                { season: '2016/17', referenceRainfallMm: '445.1', neighbourRainfallMm: '470.0' },
                { season: '2013/14', referenceRainfallMm: '652.6', neighbourRainfallMm: '520.0' },
                { season: '1999/00', referenceRainfallMm: '743.4', neighbourRainfallMm: '760.0' },
              ],
              limits(['552.75', '442.20', '331.65']),
              limits(['534.75', '427.80', '320.85']),
            ),
          },
        ];
      }),
      resolveProductConfig: jest.fn((cfg: unknown) => cfg),
      getSeasonSeriesForQuote: jest.fn().mockReturnValue({
        seasons: [
          { season: '2010/11', rainfallMm: '724.0' },
          { season: '2020/21', rainfallMm: '178.0' },
        ],
      }),
    };

    service = new PortfolioService(
      prisma,
      sourcesService,
      observationsService,
      climateData,
    );
  });

  it('RN-92: getDashboard filters strictly by campaignMode and computes Decimal totals', async () => {
    const res = await service.getDashboard({ campaignMode: CampaignMode.PRODUCTION });
    expect(prisma.policy.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { campaignMode: CampaignMode.PRODUCTION } }),
    );
    expect(res.activePoliciesCount).toBe(1);
    expect(res.exposedCapitalKz).toBe('100000');
    expect(res.totalPremiumsKz).toBe('12900');
    expect(res.farmerPremiumsKz).toBe('5160');
    expect(res.sponsorReceivablesKz).toBe('7740');
  });

  it('getStress isolates PRODUCTION policies and computes worstSeason & subsidy loss ratios', async () => {
    const res = await service.getStress({ product_id: 'prod-a', scenario: 'worst_year' });
    expect(prisma.policy.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ campaignMode: CampaignMode.PRODUCTION }),
      }),
    );
    expect(res.worstSeason).toBe('2020/21');
    expect(res.worstYearLossKz).toBe('100000');
    expect(res.lossRatioWithoutSubsidy).toBe('775.19');
    expect(res.lossRatioWithSubsidy).toBe('1937.98');
  });

  it('getQuadrants: estação vizinha como aproximação (RN-88), por produto e por época', async () => {
    prisma.product = { findFirst: jest.fn().mockResolvedValue({ code: 'CS-MILHO' }) };
    const full = await service.getQuadrants({ product_id: 'prod-a' });
    expect(full).toMatchObject({
      status: 'CALCULADO',
      productCode: 'CS-MILHO',
      method: { code: 'ESTACAO_VIZINHA' },
      totalSeasons: 3,
      truePositive: 1,
      falseNegative: 1,
      falsePositive: 0,
      trueNegative: 1,
      seasonsByQuadrant: { Q2: ['2013/14'] },
      missedLossRatePct: '50.0',
      conflictRatePct: '33.3',
    });

    const one = await service.getQuadrants({ season: '2013/14' });
    expect(one).toMatchObject({ totalSeasons: 1, quadrants: { Q1: 0, Q2: 1, Q3: 0, Q4: 0 } });

    const unknown = await service.getQuadrants({ season: '1900/01' });
    expect(unknown).toMatchObject({ status: 'SEM_DADOS', totalSeasons: 0, truePositive: 0, conflictRatePct: null });
  });

  it('getAdminPolicyById throws 404 when missing', async () => {
    await expect(service.getAdminPolicyById('missing')).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      rule: 'RN-22',
    });
  });

  it('getSecondOpinionFlags returns stressCount >= 3, thresholdK === 3, and neverAltersPayout: true', async () => {
    const flags = await service.getSecondOpinionFlags({ claim_id: 'claim-1' });
    expect(flags).toHaveLength(1);
    expect(flags[0].stressCount).toBe(4);
    expect(flags[0].thresholdK).toBe(3);
    expect(flags[0].triggeredIndicators).toHaveLength(4);
    expect(flags[0].neverAltersPayout).toBe(true);
  });

  it('RN-85: getIndicators deduplicates dual-source PRECIP_MM by date so 8 dry days yield cdd === 8 and 30-day p30Mm', async () => {
    prisma.policy.findUnique.mockResolvedValue({
      id: 'pol-prod-1',
      season: '2026/27',
      farm: {
        pixelId: 'AO-CSU-CELA-EEAC',
        ggpenNdviBaseline: '0.35',
        ggpenNdviTier: 'VEGETACAO_SPARSA_VULNERAVEL',
        slopePct: '1.4',
      },
    });

    const startMs = Date.UTC(2026, 11, 1);
    const makeRows = (sourceCode: string, wetValue: string) =>
      Array.from({ length: 121 }, (_, idx) => ({
        id: `${sourceCode}-${idx}`,
        sourceCode,
        datasetVersion: 'v3.0',
        pixelId: 'AO-CSU-CELA-EEAC',
        stationId: null,
        observedDate: new Date(startMs + idx * 86_400_000).toISOString().slice(0, 10),
        variable: 'PRECIP_MM',
        valueDecimal: idx < 113 ? wetValue : '0.0000',
        unit: 'mm',
        qualityFlag: 'VALID',
        rawFileRef: 'test.json',
        rawFileSha256: 'a'.repeat(64),
        ingestedAt: '2027-04-01T00:00:00.000Z',
      }));

    const primary = makeRows('FONTE_COMBINADA_NACIONAL', '2.5000');
    const era5 = makeRows('ERA5_LAND', '4.0000');
    observationsService.getEvidenceSnapshot.mockResolvedValue({
      pixelId: 'AO-CSU-CELA-EEAC',
      ndvi: '0.28',
      spi3: '-1.30',
      soilMoistureAnomaly: '-1.10',
      tmaxC: '33.0',
      precipObservations: primary.flatMap((row, idx) => [row, era5[idx]]),
    });

    const res = await service.getIndicators({ policy_id: 'pol-prod-1' });
    expect(res.cdd).toBe(8);
    // Last 30 calendar days: 22 days * 2.5 + 8 days * 0 = 55.0 mm (from FONTE_COMBINADA_NACIONAL, not ERA5_LAND or 2x)
    expect(res.p30Mm).toBe('55.0');
  });

  it('getStress resolves Product B region/pricing dynamically and throws 404 for unknown product_id', async () => {
    prisma.policy.findMany.mockResolvedValue([]);
    prisma.productVersion.findFirst.mockResolvedValue({
      productId: 'prod-b',
      product: { code: 'PROD_B_EXCESSO' },
      configJson: {
        productCode: 'PROD_B_EXCESSO',
        version: 1,
        inametParams: {
          regionName: 'Benguela — Catumbela',
          climateZoneCode: 'R3',
          crop: 'Feijão',
        },
        settlementModel: 'PARAMETRIC_AUTOMATIC',
        minCapitalKz: '50000',
        maxCapitalKz: '200000',
        loadingPct: '30',
        minRatePct: '5',
        maxRatePct: '20',
        defaultSubsidyPct: '60',
        windows: [
          {
            windowId: 'JANELA_EXCESSO',
            weightPct: '100',
            direction: 'EXCESSO',
            triggerT: '600.0',
            exitE: '800.0',
            curveMode: 'LINEAR',
            breakpoints: [
              { rainfallMm: '600.0', payoutPct: '0', severity: 'SEM_EVENTO' },
              { rainfallMm: '800.0', payoutPct: '100', severity: 'MAXIMA' },
            ],
          },
        ],
      },
    });
    climateData.getSeasonSeriesForQuote.mockReturnValue({
      seasons: [
        { season: '2010/11', rainfallMm: '490.0' },
        { season: '2021/22', rainfallMm: '800.0' },
      ],
    });

    const res = await service.getStress({ product_id: 'prod-b', scenario: 'worst_year' });
    expect(climateData.getSeasonSeriesForQuote).toHaveBeenCalledWith(
      'AO-BGU-01',
      'Benguela',
      'PROD_B_EXCESSO',
      expect.objectContaining({ productCode: 'PROD_B_EXCESSO' }),
    );
    expect(res.productCode).toBe('PROD_B_EXCESSO');
    expect(res.worstSeason).toBe('2021/22');
    // 50% avg payout * 1.3 loading = 65% clamped to maxRatePct 20% -> 20000 Kz total, 8000 Kz farmer
    expect(res.totalPremiumsKz).toBe('20000');
    expect(res.farmerPremiumsKz).toBe('8000');

    prisma.productVersion.findFirst.mockResolvedValue(null);
    await expect(service.getStress({ product_id: 'unknown-prod' })).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      rule: 'RN-20',
    });
  });

  it('RN-92: getSecondOpinionFlags always isolates query to PRODUCTION policies', async () => {
    await service.getSecondOpinionFlags({});
    expect(prisma.exceptionCase.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          reason: ExceptionReason.SEGUNDA_OPINIAO,
          policy: { campaignMode: CampaignMode.PRODUCTION },
        }),
      }),
    );
  });
});
