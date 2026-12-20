import { HttpStatus } from '@nestjs/common';
import {
  CampaignMode,
  ClaimStatus,
  ExceptionReason,
  ExceptionStatus,
  PolicyStatus,
  QualityFlag,
  SettlementModel,
  SettlementPhase,
} from '@prisma/client';
import { createVerificationReceipt, ProductSchemaConfig } from '@shared/engine';
import { RuleException } from '../../common/filters/rule-exception';
import { EvaluationService, finalDecisionDate } from './evaluation.service';

const PRODUCT_A_CONFIG: ProductSchemaConfig = {
  productCode: 'CS-MILHO',
  version: 1,
  inametParams: {
    regionName: 'Cuanza Sul (Cela, Amboim, Mussende)',
    climateZoneCode: 'R5',
    crop: 'Milho',
    agriculturalCalendar: 'Out–Mai',
    cycleDurationDays: 120,
    phenologicalPhases: ['Germinação', 'Floração'],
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
      label: 'Campanha Principal',
      startMonthDay: '12-01',
      endMonthDay: '03-31',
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
  earlyPayout: {
    enabled: true,
    percentileKey: 'P95_RESTANTE',
    minElapsedDekads: 3,
  },
};

function makeDailyObs(totalMm: number, days: number, sourceCode = 'FONTE_COMBINADA_NACIONAL') {
  const val = (totalMm / days).toFixed(4);
  return Array.from({ length: days }, (_, idx) => ({
    id: `obs-${sourceCode}-${idx}`,
    sourceCode,
    datasetVersion: 'v3.0-2026',
    pixelId: 'AO-CSU-CELA-EEAC',
    stationId: null,
    observedDate: `2026-12-${String((idx % 28) + 1).padStart(2, '0')}`,
    variable: 'PRECIP_MM' as const,
    valueDecimal: val,
    unit: 'mm',
    qualityFlag: QualityFlag.VALID,
    rawFileRef: 'test.json',
    rawFileSha256: 'a'.repeat(64),
    ingestedAt: '2027-04-01T00:00:00.000Z',
  }));
}

function makePolicy(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pol-1',
    policyNumber: 'NS-PAR-2026-000001',
    userId: 'user-1',
    farmId: 'farm-1',
    productVersionId: 'pv-1',
    quoteId: 'q-1',
    campaignMode: CampaignMode.PRODUCTION,
    season: '2026/27',
    status: PolicyStatus.ACTIVA,
    capitalKz: 100000,
    farmerShareKz: 5160,
    sponsorShareKz: 7740,
    user: { id: 'user-1', name: 'Dona Esperança', phone: '+244900000003' },
    farm: {
      id: 'farm-1',
      name: 'Lavra Cela',
      province: 'Cuanza Sul',
      municipality: 'Cela',
      pixelId: 'AO-CSU-CELA-EEAC',
      nearestInametStationId: 'INAMET-CELA-EEAC',
      ggpenNdviBaseline: '0.36',
      slopePct: '1.4',
    },
    productVersion: {
      id: 'pv-1',
      version: 1,
      settlementModel: SettlementModel.PARAMETRIC_AUTOMATIC,
      configJson: PRODUCT_A_CONFIG,
      product: { id: 'prod-a', code: 'CS-MILHO', name: 'Produto A' },
    },
    ...overrides,
  };
}

describe('EvaluationService', () => {
  let service: EvaluationService;
  let prisma: any;
  let clockService: any;
  let auditService: any;
  let sourcesService: any;
  let observationsService: any;
  let paymentsService: any;
  let notificationsService: any;
  let climateData: any;
  let createdClaims: any[];
  let createdExceptions: any[];

  beforeEach(() => {
    createdClaims = [];
    createdExceptions = [];

    prisma = {
      $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => cb(prisma)),
      policy: {
        findMany: jest.fn().mockResolvedValue([makePolicy()]),
        findUnique: jest.fn().mockResolvedValue(makePolicy()),
        count: jest.fn().mockResolvedValue(1),
      },
      claim: {
        findUnique: jest.fn().mockResolvedValue(null),
        findUniqueOrThrow: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(async ({ data }: any) => {
          const row = { id: `claim-${createdClaims.length + 1}`, evaluatedAt: new Date('2027-04-01T10:00:00Z'), ...data };
          createdClaims.push(row);
          return row;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const found = createdClaims.find((c) => c.id === where.id);
          if (found) Object.assign(found, data);
          return found ?? { id: where.id, ...data };
        }),
      },
      exceptionCase: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(async ({ data }: any) => {
          const now = new Date('2027-04-01T10:00:00Z');
          const row = {
            id: `exc-${createdExceptions.length + 1}`,
            operatorId: null,
            chosenSourceCode: null,
            justification: null,
            deadlineAt: null,
            decidedAt: null,
            createdAt: now,
            updatedAt: now,
            ...data,
          };
          createdExceptions.push(row);
          return row;
        }),
      },
    };

    clockService = {
      now: jest.fn().mockResolvedValue(new Date('2027-04-11T10:00:00.000Z')), // 31/3 + 10 dias (RN-50)
      getState: jest.fn().mockResolvedValue({
        id: 1,
        mode: 'SIMULATED',
        simulatedNowIso: '2027-04-01T10:00:00.000Z',
        injectedFailuresJson: {},
      }),
    };

    auditService = {
      record: jest.fn().mockResolvedValue({ id: '1' }),
    };

    sourcesService = {
      getUnavailableSourceCodes: jest.fn().mockResolvedValue(new Set()),
      getFallbackOrder: jest.fn().mockReturnValue([
        'FONTE_COMBINADA_NACIONAL',
        'CHIRPS_V3_FINAL',
        'CHIRPS_V3_PRELIM',
      ]),
      readParamsPilot: jest.fn().mockReturnValue({
        productA: { conflictToleranceDeltaMm: '25.0' },
      }),
      readSecondOpinionConfig: jest.fn().mockReturnValue({
        modelVersion: 'second-opinion-v1.0',
        decisionRule: { kThreshold: 3, totalIndicators: 6, operator: '>=' },
        indicators: [
          { id: 'GGPEN_NDVI', name: 'NDVI', operator: '<=', source: 'GGPEN_TECH_AGRO', threshold: '0.33', unit: 'index' },
          { id: 'SPI_3', name: 'SPI-3', operator: '<=', source: 'INAMET_CHIRPS', threshold: '-1.0', unit: 'z-score' },
          { id: 'CDD', name: 'CDD', operator: '>=', source: 'CHIRPS_V3_FINAL', threshold: '15', unit: 'days' },
          { id: 'P30', name: 'P30', operator: '<', source: 'CHIRPS_V3_FINAL', threshold: '42.0', unit: 'mm' },
          { id: 'ERA5_SOIL_MOISTURE_ANOMALY', name: 'Soil', operator: '<=', source: 'ERA5_LAND', threshold: '-1.0', unit: 'z-score' },
          { id: 'RELIEF_RUNOFF_RISK', name: 'Slope', operator: '>=', source: 'SRTM_DEM', threshold: '4.0', unit: 'pct' },
        ],
      }),
      getP95RemainingByDekad: jest.fn().mockReturnValue(['640.0', '595.0', '545.0', '475.0', '405.0', '335.0', '265.0', '190.0', '135.0', '105.0', '65.0', '0.0']),
    };

    observationsService = {
      getWindowObservations: jest.fn().mockResolvedValue([]),
      getEvidenceSnapshot: jest.fn().mockResolvedValue({
        pixelId: 'AO-CSU-CELA-EEAC',
        ndvi: '0.48',
        spi3: '0.1',
        soilMoistureAnomaly: '0.0',
        tmaxC: '31.0',
        precipObservations: [],
      }),
    };

    paymentsService = {
      createAndDispatchForClaim: jest.fn().mockResolvedValue({ id: 'pay-1', status: 'CONFIRMADO' }),
    };

    notificationsService = {
      sendClientNotification: jest.fn().mockResolvedValue({ notificationId: 'n-1' }),
    };

    climateData = {
      // RN-88: sem estação vizinha nestes testes (o risco de base tem os seus próprios testes)
      findNeighbourStation: jest.fn().mockReturnValue(null),
      getNeighbourOutcome: jest.fn().mockReturnValue(null),
      resolveFarmLocation: jest.fn(),
      // Configurações de teste já vêm em mm: o contrato usa-as tal como estão.
      resolveForContract: jest.fn((cfg: unknown) => cfg),
    };

    service = new EvaluationService(
      prisma,
      clockService,
      auditService,
      sourcesService,
      observationsService,
      paymentsService,
      notificationsService,
      climateData,
    );
  });

  it('RN-33: opens DADOS_INSUFICIENTES when only 108 of 121 expected days are present', async () => {
    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'FONTE_COMBINADA_NACIONAL') return makeDailyObs(200, 108);
      if (src === 'ERA5_LAND') return makeDailyObs(200, 121, 'ERA5_LAND');
      return [];
    });

    const res = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(res.claims).toHaveLength(0);
    expect(res.exceptions.some((e) => e.reason === ExceptionReason.DADOS_INSUFICIENTES)).toBe(true);
  });

  it('RN-33: settles 48 000 Kz automatically when 109 of 121 days (90.08%) have 250.0 mm', async () => {
    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'FONTE_COMBINADA_NACIONAL') return makeDailyObs(250, 109);
      if (src === 'ERA5_LAND') return makeDailyObs(250, 121, 'ERA5_LAND');
      return [];
    });

    const res = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(res.claims).toHaveLength(1);
    expect(res.claims[0].indemnityKz).toBe(48000);
    expect(paymentsService.createAndDispatchForClaim).toHaveBeenCalledTimes(1);
    // Verify post-commit call omits tx (only 2 args)
    expect(paymentsService.createAndDispatchForClaim.mock.calls[0]).toHaveLength(2);
  });

  it('RN-50: does not decide before the window end + 10 days (31/3 -> 10/4), then decides on 10/4', async () => {
    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'FONTE_COMBINADA_NACIONAL') return makeDailyObs(250, 121);
      if (src === 'ERA5_LAND') return makeDailyObs(250, 121, 'ERA5_LAND');
      return [];
    });

    clockService.now.mockResolvedValueOnce(new Date('2027-04-09T23:59:59.000Z'));
    const early = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(early.claims).toHaveLength(0);
    expect(early.exceptions).toHaveLength(0);
    expect(auditService.record).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ action: 'EVALUATION_WAITING_WINDOW_END', ruleCode: 'RN-50' }),
    );

    clockService.now.mockResolvedValueOnce(new Date('2027-04-10T00:00:00.000Z'));
    const onTime = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(onTime.claims).toHaveLength(1);
  });

  it('RN-50: finalDecisionDate adds 10 days across month ends', () => {
    expect(finalDecisionDate('2027-03-31')).toBe('2027-04-10');
    expect(finalDecisionDate('2027-04-30')).toBe('2027-05-10');
    expect(finalDecisionDate('2028-02-29')).toBe('2028-03-10');
  });

  it('RN-34: waits without DADOS_INSUFICIENTES when CHIRPS_V3_PRELIM is 279.0 mm (inside [279, 341])', async () => {
    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'CHIRPS_V3_PRELIM') return makeDailyObs(279.0, 121, 'CHIRPS_V3_PRELIM');
      if (src === 'ERA5_LAND') return makeDailyObs(279.0, 121, 'ERA5_LAND');
      return [];
    });

    const res = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(res.claims).toHaveLength(0);
    expect(res.exceptions).toHaveLength(0);
    expect(auditService.record).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ ruleCode: 'RN-34' }),
    );
  });

  it('RN-35: opens FONTE_INDISPONIVEL instead of double-using ERA5_LAND when all decision sources are unavailable', async () => {
    sourcesService.getUnavailableSourceCodes.mockResolvedValue(
      new Set(['FONTE_COMBINADA_NACIONAL', 'CHIRPS_V3_FINAL', 'CHIRPS_V3_PRELIM']),
    );
    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'ERA5_LAND') return makeDailyObs(200, 121, 'ERA5_LAND');
      return [];
    });

    const res = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(res.claims).toHaveLength(0);
    expect(res.exceptions).toHaveLength(1);
    expect(res.exceptions[0].reason).toBe(ExceptionReason.FONTE_INDISPONIVEL);
  });

  it('RN-36: opens CONFLITO_FONTES at R_dec=330 vs R_conf=285, and settles 0 Kz cleanly at R_conf=286', async () => {
    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'FONTE_COMBINADA_NACIONAL') return makeDailyObs(330, 121);
      if (src === 'ERA5_LAND') return makeDailyObs(285, 121, 'ERA5_LAND');
      return [];
    });

    const conflictRes = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(conflictRes.exceptions.some((e) => e.reason === ExceptionReason.CONFLITO_FONTES)).toBe(true);
    expect(conflictRes.claims[0].status).toBe(ClaimStatus.EM_ANALISE);
    expect(paymentsService.createAndDispatchForClaim).not.toHaveBeenCalled();

    createdClaims = [];
    createdExceptions = [];
    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'FONTE_COMBINADA_NACIONAL') return makeDailyObs(330, 121);
      if (src === 'ERA5_LAND') return makeDailyObs(286, 121, 'ERA5_LAND');
      return [];
    });

    const okRes = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(okRes.exceptions.filter((e) => e.reason === ExceptionReason.CONFLITO_FONTES)).toHaveLength(0);
    expect(okRes.claims[0].indemnityKz).toBe(0);
  });

  it('R35/R42: janela de excesso em % da normal vai ao Operador com 10,0 p.p. (600 vs 560 mm, normal 400) e paga 25 000 Kz com 9,8 p.p.', async () => {
    const excessConfig: ProductSchemaConfig = {
      ...PRODUCT_A_CONFIG,
      productCode: 'IB_TESTE_EXCESSO',
      windows: [
        {
          ...PRODUCT_A_CONFIG.windows[0],
          direction: 'EXCESSO',
          // Em mm, a regra antiga (RN-36, delta 25) NÃO veria conflito: 600 > 560 e 560 > 535.
          triggerT: '560.0',
          exitE: '720.0',
          curveMode: 'ESCALOES',
          breakpoints: [],
          indexBasis: 'PERCENT_OF_NORMAL',
          normalMm: '400.0',
          indexTiers: [
            { limitPct: '140', payoutPct: '25', severity: 'LEVE' },
            { limitPct: '160', payoutPct: '50', severity: 'MODERADA' },
            { limitPct: '180', payoutPct: '100', severity: 'MAXIMA' },
          ],
        },
      ],
      earlyPayout: { ...PRODUCT_A_CONFIG.earlyPayout, enabled: false },
    };
    const excessPolicy = makePolicy({
      productVersion: { ...makePolicy().productVersion, configJson: excessConfig },
    });
    prisma.policy.findUnique.mockResolvedValue(excessPolicy);
    prisma.policy.findMany.mockResolvedValue([excessPolicy]);

    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'FONTE_COMBINADA_NACIONAL') return makeDailyObs(600, 121); // I = 150,0%
      if (src === 'ERA5_LAND') return makeDailyObs(560, 121, 'ERA5_LAND'); // I = 140,0%
      return [];
    });

    const conflictRes = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    const conflict = conflictRes.exceptions.find((e) => e.reason === ExceptionReason.CONFLITO_FONTES);
    expect(conflict).toBeDefined();
    expect(createdExceptions[0].evidenceJson).toEqual(
      expect.objectContaining({ indexRule: 'R35', differencePp: '10.0', thresholdPp: '10' }),
    );
    expect(conflictRes.claims[0].status).toBe(ClaimStatus.EM_ANALISE);
    expect(paymentsService.createAndDispatchForClaim).not.toHaveBeenCalled();

    createdClaims = [];
    createdExceptions = [];
    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'FONTE_COMBINADA_NACIONAL') return makeDailyObs(600, 121);
      if (src === 'ERA5_LAND') return makeDailyObs(561, 121, 'ERA5_LAND'); // 140,25 → 140,2% → 9,8 p.p.
      return [];
    });

    const okRes = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(okRes.exceptions.filter((e) => e.reason === ExceptionReason.CONFLITO_FONTES)).toHaveLength(0);
    expect(okRes.claims[0].indemnityKz).toBe(25000);
    expect(paymentsService.createAndDispatchForClaim).toHaveBeenCalledTimes(1);

    // 500 mm (125,0%) contra 545 mm (136,2%): 11,2 p.p., mas nenhuma fonte paga → sem Operador, 0 Kz automático.
    createdClaims = [];
    createdExceptions = [];
    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'FONTE_COMBINADA_NACIONAL') return makeDailyObs(500, 121);
      if (src === 'ERA5_LAND') return makeDailyObs(545, 121, 'ERA5_LAND');
      return [];
    });
    const noPayRes = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(noPayRes.exceptions.filter((e) => e.reason === ExceptionReason.CONFLITO_FONTES)).toHaveLength(0);
    expect(noPayRes.claims[0].status).toBe(ClaimStatus.APROVADO);
    expect(noPayRes.claims[0].indemnityKz).toBe(0);
  });

  it('RN-51: rejects duplicate evaluation and records "duplicado rejeitado" in AuditLog', async () => {
    prisma.claim.findUnique.mockResolvedValue({
      id: 'claim-existing',
      policyId: 'pol-1',
      windowId: 'JANELA_UNICA',
      settlementPhase: SettlementPhase.FINAL_SETTLEMENT,
      dekadKey: 'FULL',
      campaignMode: CampaignMode.PRODUCTION,
      status: ClaimStatus.PAGO,
      ruleCode: 'RN-50',
      decisionSourceCode: 'FONTE_COMBINADA_NACIONAL',
      decisionRainfallMm: '261.4',
      confirmationSourceCode: 'ERA5_LAND',
      confirmationRainfallMm: '261.4',
      payoutPct: '38.88',
      indemnityKz: 38880,
      alreadyPaidAdvanceKz: 0,
      netPayableKz: 38880,
      severityLabel: 'MODERADA',
      explanationJson: {},
      receiptJson: {},
      receiptHash: 'h'.repeat(64),
      evaluatedAt: new Date('2027-04-01T10:00:00Z'),
    });

    const res = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(res.duplicatesRejected).toBe(1);
    expect(paymentsService.createAndDispatchForClaim).not.toHaveBeenCalled();
    expect(auditService.record).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({
        ruleCode: 'RN-51',
        payloadJson: expect.objectContaining({
          message: expect.stringMatching(/duplicado rejeitado/i),
        }),
      }),
    );
  });

  it('RN-54: opens LIMITE_CARTEIRA on batch run when >30% hit 100% payout, but NOT on single-policy run', async () => {
    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'FONTE_COMBINADA_NACIONAL') return makeDailyObs(150, 121);
      if (src === 'ERA5_LAND') return makeDailyObs(150, 121, 'ERA5_LAND');
      return [];
    });

    // Single policy run -> NO LIMITE_CARTEIRA
    const singleRes = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(singleRes.exceptions.filter((e) => e.reason === ExceptionReason.LIMITE_CARTEIRA)).toHaveLength(0);

    // Batch run with 2/2 hitting 100% -> LIMITE_CARTEIRA
    createdClaims = [];
    createdExceptions = [];
    prisma.policy.findMany.mockResolvedValue([makePolicy({ id: 'pol-1' }), makePolicy({ id: 'pol-2', policyNumber: 'NS-PAR-2026-000002' })]);
    prisma.policy.count.mockResolvedValue(2);

    const batchRes = await service.runEvaluation({ campaignMode: CampaignMode.PRODUCTION }, { id: 'mgr-1', role: 'MANAGER' });
    expect(batchRes.exceptions.filter((e) => e.reason === ExceptionReason.LIMITE_CARTEIRA)).toHaveLength(2);
    expect(batchRes.claims.every((c) => c.status === ClaimStatus.EM_ANALISE)).toBe(true);
  });

  it('RN-85: opens SEGUNDA_OPINIAO without altering 0 Kz payout when >= 3 of 6 indicators are in stress', async () => {
    const precipStress = [...makeDailyObs(330, 91), ...makeDailyObs(0, 30)];
    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'FONTE_COMBINADA_NACIONAL') return precipStress;
      if (src === 'ERA5_LAND') return makeDailyObs(330, 121, 'ERA5_LAND');
      return [];
    });
    observationsService.getEvidenceSnapshot.mockResolvedValue({
      pixelId: 'AO-CSU-CELA-EEAC',
      ndvi: '0.24',
      spi3: '-1.60',
      soilMoistureAnomaly: '-1.45',
      tmaxC: '35.0',
      precipObservations: precipStress,
    });

    const res = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(res.claims).toHaveLength(1);
    expect(res.claims[0].indemnityKz).toBe(0);
    const soExc = res.exceptions.find((e) => e.reason === ExceptionReason.SEGUNDA_OPINIAO);
    expect(soExc).toBeDefined();
    expect((soExc!.evidenceJson as any).stressCount).toBeGreaterThanOrEqual(3);
    expect((soExc!.evidenceJson as any).neverAltersPayout).toBe(true);
  });

  it('TRADITIONAL_INDEMNITY: deducts 10% deductible cleanly (100% loss -> 90 000 Kz)', async () => {
    const tradConfig: ProductSchemaConfig = {
      ...PRODUCT_A_CONFIG,
      settlementModel: 'TRADITIONAL_INDEMNITY',
      deductiblePct: '10',
    };
    prisma.policy.findMany.mockResolvedValue([
      makePolicy({
        productVersion: {
          id: 'pv-trad',
          version: 1,
          settlementModel: SettlementModel.TRADITIONAL_INDEMNITY,
          configJson: tradConfig,
          product: { id: 'prod-trad', code: 'PROD_TRAD', name: 'Tradicional' },
        },
      }),
    ]);
    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'FONTE_COMBINADA_NACIONAL') return makeDailyObs(185, 121);
      if (src === 'ERA5_LAND') return makeDailyObs(185, 121, 'ERA5_LAND');
      return [];
    });

    const res = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(res.claims).toHaveLength(1);
    expect(res.claims[0].indemnityKz).toBe(90000);
  });

  it('RN-96: verifyReceipt rejects empty {} with 400 and validates / detects tampered receipts', () => {
    expect(() => service.verifyReceipt({})).toThrow(RuleException);
    try {
      service.verifyReceipt({});
    } catch (err) {
      expect((err as RuleException).getStatus()).toBe(HttpStatus.BAD_REQUEST);
      expect((err as RuleException).rule).toBe('RN-96');
    }

    const receipt = createVerificationReceipt({
      policyNumber: 'NS-PAR-2026-000001',
      productCode: 'CS-MILHO',
      productVersion: 1,
      capitalKz: '100000',
      windowConfig: PRODUCT_A_CONFIG.windows[0],
      settlementPhase: 'FINAL_SETTLEMENT',
      alreadyPaidKz: '0',
      observations: [{ valueMm: '261.4', valid: true }],
      sourceCode: 'FONTE_COMBINADA_NACIONAL',
      datasetVersion: 'v3.0',
      rawFileSha256: 'a'.repeat(64),
      ruleCodesApplied: ['RN-57', 'RN-96'],
    });

    const valid = service.verifyReceipt(receipt as unknown as Record<string, unknown>);
    expect(valid).toEqual({
      hashValid: true,
      mathValid: true,
      recomputedIndemnityKz: '38880',
      discrepancyKz: '0',
    });

    const tampered = service.verifyReceipt({ ...receipt, indemnityKz: '99999' });
    expect(tampered.hashValid).toBe(false);
    expect(tampered.mathValid).toBe(false);
    expect(Number(tampered.discrepancyKz)).toBeGreaterThan(0);
  });

  it('RN-51: duplicate zero-payout run sends 0 client notifications and 0 payment calls', async () => {
    prisma.claim.findUnique.mockResolvedValue({
      id: 'claim-dup-zero',
      policyId: 'pol-1',
      windowId: 'JANELA_UNICA',
      settlementPhase: SettlementPhase.FINAL_SETTLEMENT,
      dekadKey: 'FULL',
      campaignMode: CampaignMode.PRODUCTION,
      status: ClaimStatus.APROVADO,
      ruleCode: 'RN-56',
      decisionSourceCode: 'FONTE_COMBINADA_NACIONAL',
      decisionRainfallMm: '420.0',
      confirmationSourceCode: 'ERA5_LAND',
      confirmationRainfallMm: '420.0',
      payoutPct: '0.00',
      indemnityKz: 0,
      alreadyPaidAdvanceKz: 0,
      netPayableKz: 0,
      severityLabel: 'SEM_EVENTO',
      explanationJson: {},
      receiptJson: {},
      receiptHash: 'h'.repeat(64),
      evaluatedAt: new Date('2027-04-01T10:00:00Z'),
    });

    const res = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(res.duplicatesRejected).toBe(1);
    expect(notificationsService.sendClientNotification).not.toHaveBeenCalled();
    expect(paymentsService.createAndDispatchForClaim).not.toHaveBeenCalled();
  });

  it('RN-95: runEvaluation ADVANCE uses dekadKey P95 index (2027-01-D1 -> 475.0, clamped toDate 2027-01-10) and updates status to PAGO', async () => {
    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'FONTE_COMBINADA_NACIONAL') {
        return makeDailyObs(102.0, 41);
      }
      return [];
    });

    // At 2027-01-D1, p95Series[3] = 475.0 -> 102 + 475 = 577 >= 310 -> MUST NOT trigger
    const earlyRes = await service.runEvaluation(
      { policyId: 'pol-1', settlementPhase: SettlementPhase.ADVANCE, dekadKey: '2027-01-D1' },
      { id: 'mgr-1', role: 'MANAGER' },
    );
    expect(observationsService.getWindowObservations).toHaveBeenCalledWith(
      'AO-CSU-CELA-EEAC',
      'FONTE_COMBINADA_NACIONAL',
      '2026-12-01',
      '2027-01-10',
    );
    expect(earlyRes.claims).toHaveLength(0);

    // At 2027-02-D2, p95Series[7] = 190.0 -> 102 + 190 = 292 < 310 -> triggers 14400 Kz and returns PAGO
    const advRes = await service.runEvaluation(
      { policyId: 'pol-1', settlementPhase: SettlementPhase.ADVANCE, dekadKey: '2027-02-D2' },
      { id: 'mgr-1', role: 'MANAGER' },
    );
    expect(observationsService.getWindowObservations).toHaveBeenCalledWith(
      'AO-CSU-CELA-EEAC',
      'FONTE_COMBINADA_NACIONAL',
      '2026-12-01',
      '2027-02-20',
    );
    expect(advRes.claims).toHaveLength(1);
    expect(advRes.claims[0].netPayableKz).toBe(14400);
    expect(advRes.claims[0].status).toBe(ClaimStatus.PAGO);
  });

  it('RN-85: deduplicates dual-source PRECIP_MM by observedDate so 10 dry days yields cdd === 10 (not 20) and full 30-day P30', async () => {
    const startMs = Date.UTC(2026, 11, 1);
    const makeCalendarSeries = (sourceCode: string) =>
      Array.from({ length: 121 }, (_, idx) => {
        const dt = new Date(startMs + idx * 86_400_000).toISOString().slice(0, 10);
        const valueDecimal = idx < 111 ? '3.0000' : '0.0000';
        return {
          id: `obs-${sourceCode}-${idx}`,
          sourceCode,
          datasetVersion: 'v3.0-2026',
          pixelId: 'AO-CSU-CELA-EEAC',
          stationId: null,
          observedDate: dt,
          variable: 'PRECIP_MM' as const,
          valueDecimal,
          unit: 'mm',
          qualityFlag: QualityFlag.VALID,
          rawFileRef: 'test.json',
          rawFileSha256: 'a'.repeat(64),
          ingestedAt: '2027-04-01T00:00:00.000Z',
        };
      });

    const primarySeries = makeCalendarSeries('FONTE_COMBINADA_NACIONAL');
    const confirmSeries = makeCalendarSeries('ERA5_LAND');
    const interleaved = primarySeries.flatMap((row, i) => [row, confirmSeries[i]]);

    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'FONTE_COMBINADA_NACIONAL') return primarySeries;
      if (src === 'ERA5_LAND') return confirmSeries;
      return [];
    });
    observationsService.getEvidenceSnapshot.mockResolvedValue({
      pixelId: 'AO-CSU-CELA-EEAC',
      ndvi: '0.25',
      spi3: '-1.50',
      soilMoistureAnomaly: '0.0',
      tmaxC: '32.0',
      precipObservations: interleaved,
    });

    // True CDD = 10 (< 15), true P30 = 20 * 3.0 = 60.0 (>= 42.0) -> only 2/6 stress -> NO SEGUNDA_OPINIAO
    const noSoRes = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(noSoRes.exceptions.filter((e) => e.reason === ExceptionReason.SEGUNDA_OPINIAO)).toHaveLength(0);

    // With 3rd stress indicator (soilMoistureAnomaly = -1.5), SEGUNDA_OPINIAO opens with CDD = '10' & P30 = '60.0'
    observationsService.getEvidenceSnapshot.mockResolvedValue({
      pixelId: 'AO-CSU-CELA-EEAC',
      ndvi: '0.25',
      spi3: '-1.50',
      soilMoistureAnomaly: '-1.50',
      tmaxC: '32.0',
      precipObservations: interleaved,
    });
    const soRes = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    const soExc = soRes.exceptions.find((e) => e.reason === ExceptionReason.SEGUNDA_OPINIAO);
    expect(soExc).toBeDefined();
    const indicators = (soExc!.evidenceJson as any).indicators as Array<{ id: string; value: string }>;
    expect(indicators.find((i) => i.id === 'CDD')?.value).toBe('10');
    expect(indicators.find((i) => i.id === 'P30')?.value).toBe('60.0');
  });

  it('RN-33: unavailable ERA5_LAND alone does not mask DADOS_INSUFICIENTES when decision sources have 0 rows', async () => {
    sourcesService.getUnavailableSourceCodes.mockResolvedValue(new Set(['ERA5_LAND']));
    observationsService.getWindowObservations.mockResolvedValue([]);

    const res = await service.runEvaluation({ policyId: 'pol-1' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(res.exceptions).toHaveLength(1);
    expect(res.exceptions[0].reason).toBe(ExceptionReason.DADOS_INSUFICIENTES);
  });

  it('RN-33: ADVANCE with 100% INVALID or <90% valid observations opens DADOS_INSUFICIENTES and pays 0 Kz', async () => {
    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'FONTE_COMBINADA_NACIONAL') {
        return makeDailyObs(50, 10).map((o) => ({
          ...o,
          qualityFlag: QualityFlag.INVALID,
        }));
      }
      return [];
    });

    const allInvalid = await service.runEvaluation(
      { policyId: 'pol-1', settlementPhase: SettlementPhase.ADVANCE, dekadKey: '2027-02-D2' },
      { id: 'mgr-1', role: 'MANAGER' },
    );
    expect(allInvalid.claims).toHaveLength(0);
    expect(allInvalid.exceptions).toHaveLength(1);
    expect(allInvalid.exceptions[0].reason).toBe(ExceptionReason.DADOS_INSUFICIENTES);
    expect(paymentsService.createAndDispatchForClaim).not.toHaveBeenCalled();

    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'FONTE_COMBINADA_NACIONAL') {
        return makeDailyObs(50, 10).map((o, idx) => ({
          ...o,
          qualityFlag: idx < 8 ? QualityFlag.VALID : QualityFlag.INVALID,
        }));
      }
      return [];
    });

    const belowNinety = await service.runEvaluation(
      { policyId: 'pol-1', settlementPhase: SettlementPhase.ADVANCE, dekadKey: '2027-02-D2' },
      { id: 'mgr-1', role: 'MANAGER' },
    );
    expect(belowNinety.claims).toHaveLength(0);
    expect(belowNinety.exceptions.some((e) => e.reason === ExceptionReason.DADOS_INSUFICIENTES)).toBe(true);
    expect(paymentsService.createAndDispatchForClaim).not.toHaveBeenCalled();
  });

  it('RN-51: ADVANCE catches concurrent Prisma P2002, returns existing claim, and skips duplicate payment dispatch', async () => {
    observationsService.getWindowObservations.mockImplementation(async (_px: string, src: string) => {
      if (src === 'FONTE_COMBINADA_NACIONAL') {
        return makeDailyObs(102.0, 41);
      }
      return [];
    });

    const existingAdvClaim = {
      id: 'claim-adv-dup',
      policyId: 'pol-1',
      windowId: 'JANELA_UNICA',
      settlementPhase: SettlementPhase.ADVANCE,
      dekadKey: '2027-02-D2',
      campaignMode: CampaignMode.PRODUCTION,
      status: ClaimStatus.PAGO,
      ruleCode: 'RN-95',
      decisionSourceCode: 'FONTE_COMBINADA_NACIONAL',
      decisionRainfallMm: '102.0',
      confirmationSourceCode: null,
      confirmationRainfallMm: null,
      payoutPct: '14.40',
      indemnityKz: 14400,
      alreadyPaidAdvanceKz: 0,
      netPayableKz: 14400,
      severityLabel: 'LEVE',
      explanationJson: {},
      receiptJson: {},
      receiptHash: 'h'.repeat(64),
      evaluatedAt: new Date('2027-02-20T10:00:00Z'),
    };

    prisma.claim.create.mockRejectedValueOnce({ code: 'P2002' });
    prisma.claim.findUniqueOrThrow.mockResolvedValueOnce(existingAdvClaim);

    const res = await service.runEvaluation(
      { policyId: 'pol-1', settlementPhase: SettlementPhase.ADVANCE, dekadKey: '2027-02-D2' },
      { id: 'mgr-1', role: 'MANAGER' },
    );

    expect(res.duplicatesRejected).toBe(1);
    expect(res.claims).toHaveLength(1);
    expect(res.claims[0].id).toBe('claim-adv-dup');
    expect(paymentsService.createAndDispatchForClaim).not.toHaveBeenCalled();
    expect(auditService.record).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({
        action: 'CLAIM_DUPLICATE_REJECTED',
        ruleCode: 'RN-51',
      }),
    );
  });
});
