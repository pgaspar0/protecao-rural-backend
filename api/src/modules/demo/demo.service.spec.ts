import { HttpStatus } from '@nestjs/common';
import {
  CampaignMode,
  ClockMode,
  NotificationChannel,
  QualityFlag,
  UserRole,
} from '@prisma/client';
import { DemoModeGuard } from './demo-mode.guard';
import { DemoService } from './demo.service';

describe('DemoService & DemoModeGuard', () => {
  let service: DemoService;
  let guard: DemoModeGuard;
  let configService: any;
  let prisma: any;
  let clockService: any;
  let auditService: any;
  let sourcesService: any;
  let observationsService: any;
  let evaluationService: any;

  let clockState: any;

  beforeEach(() => {
    clockState = {
      id: 1,
      mode: ClockMode.REAL,
      simulatedNowIso: null,
      replaySeason: null,
      replayActive: false,
      injectedFailuresJson: {},
    };

    configService = {
      get: jest.fn((key: string) => (key === 'DEMO_MODE' ? 'true' : undefined)),
    };
    guard = new DemoModeGuard(configService);

    prisma = {
      $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => cb(prisma)),
      policy: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'pol-rep-1',
          policyNumber: 'NS-PAR-REP-201617-000001',
          campaignMode: CampaignMode.REPLAY,
          season: '2016/17',
          farm: { pixelId: 'AO-CSU-CELA-EEAC' },
          productVersion: {
            configJson: {
              windows: [{ windowId: 'MILHO_NOV_MAR', normalMm: '737' }],
              earlyPayout: { enabled: true, minElapsedDekads: 3 },
            },
          },
        }),
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      indexReading: {
        count: jest.fn().mockResolvedValue(0),
        upsert: jest.fn().mockResolvedValue({ id: 'ir-1' }),
        deleteMany: jest.fn().mockResolvedValue({ count: 12 }),
      },
      paymentOrder: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      exceptionCase: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      claim: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
      notification: {
        deleteMany: jest.fn().mockResolvedValue({ count: 2 }),
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'notif-1',
            userId: 'u-client',
            policyId: 'pol-1',
            channel: NotificationChannel.SMS,
            phoneNumber: '+244900000003',
            messageType: 'PAYOUT_CONFIRMED',
            summaryText: 'Pagamento confirmado.',
            payloadJson: {},
            status: 'SIMULATED',
            createdAt: new Date('2026-10-15T10:00:00Z'),
          },
        ]),
      },
      quote: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      observation: { deleteMany: jest.fn().mockResolvedValue({ count: 36 }) },
      systemClockState: { upsert: jest.fn().mockResolvedValue(clockState) },
      auditLog: { deleteMany: jest.fn() },
    };

    clockService = {
      getState: jest.fn(async () => clockState),
      getClockMetadata: jest.fn(async () => ({
        now: '2026-10-15T10:00:00.000Z',
        mode: clockState.mode,
        label: clockState.mode === ClockMode.SIMULATED ? 'SIMULADO' : 'REAL',
        isSimulated: clockState.mode === ClockMode.SIMULATED,
        replaySeason: clockState.replaySeason,
        replayActive: clockState.replayActive,
        injectedFailures: clockState.injectedFailuresJson,
      })),
      setClock: jest.fn(async (input: any) => {
        clockState.mode = input.mode ?? ClockMode.SIMULATED;
        clockState.simulatedNowIso = input.isoDate ?? '2026-10-15T10:00:00.000Z';
        return clockService.getClockMetadata();
      }),
      setReplayState: jest.fn(async (input: any) => {
        Object.assign(clockState, input);
        return clockState;
      }),
      setInjectedFailures: jest.fn(async (json: any) => {
        clockState.injectedFailuresJson = json;
        return clockState;
      }),
    };

    auditService = {
      record: jest.fn().mockResolvedValue({ id: '1' }),
    };

    sourcesService = {
      // CS-MILHO em Cela EEAC, 2016/17 (excerto de data/replay/2016_17.csv)
      readReplayCsv: jest.fn().mockReturnValue([
        { season: '2016/17', dekadKey: '2016-11-D1', dekadStart: '2016-11-01', dekadEnd: '2016-11-10', rainfallMm: '54.60', accumulatedMm: '54.6', p95RemainingMm: '835.6', ndvi: '0.63', spi3: '-0.77', cdd: 0 },
        { season: '2016/17', dekadKey: '2017-01-D1', dekadStart: '2017-01-01', dekadEnd: '2017-01-10', rainfallMm: '7.60', accumulatedMm: '281.2', p95RemainingMm: '498.4', ndvi: '0.47', spi3: '-0.87', cdd: 0 },
        { season: '2016/17', dekadKey: '2017-03-D3', dekadStart: '2017-03-21', dekadEnd: '2017-03-31', rainfallMm: '59.00', accumulatedMm: '445.1', p95RemainingMm: '0.0', ndvi: '0.34', spi3: '-2.70', cdd: 0 },
      ]),
    };

    observationsService = {
      ingestObservations: jest.fn().mockResolvedValue({ ingestedCount: 3 }),
    };

    evaluationService = {
      evaluateReplayAdvance: jest.fn().mockResolvedValue({
        id: 'adv-1',
        settlementPhase: 'ADVANCE',
        netPayableKz: 14400,
      }),
      evaluateReplayFinal: jest.fn().mockResolvedValue({
        id: 'fin-1',
        settlementPhase: 'FINAL_SETTLEMENT',
        indemnityKz: 91760,
        alreadyPaidAdvanceKz: 14400,
        netPayableKz: 77360,
      }),
    };

    service = new DemoService(
      prisma,
      clockService,
      auditService,
      sourcesService,
      observationsService,
      evaluationService,
      { resolveForContract: jest.fn((cfg: unknown) => cfg) } as any,
    );
  });

  it('DemoModeGuard allows when DEMO_MODE=true and respects runtime process.env.DEMO_MODE override', () => {
    const prevEnv = process.env.DEMO_MODE;
    delete process.env.DEMO_MODE;
    expect(guard.canActivate({} as any)).toBe(true);

    // Even if ConfigService cached 'true', process.env.DEMO_MODE='false' disables the guard
    process.env.DEMO_MODE = 'false';
    expect(() => guard.canActivate({} as any)).toThrow();
    try {
      guard.canActivate({} as any);
    } catch (err: any) {
      expect(err.status).toBe(HttpStatus.FORBIDDEN);
      expect(err.rule).toBe('RN-90');
    }
    if (prevEnv === undefined) {
      delete process.env.DEMO_MODE;
    } else {
      process.env.DEMO_MODE = prevEnv;
    }
  });

  it('injectFailure accumulates unavailableSources across sequential FONTE_INDISPONIVEL calls until CLEAR', async () => {
    await service.injectFailure(
      { type: 'FONTE_INDISPONIVEL', sourceCode: 'FONTE_COMBINADA_NACIONAL' },
      { id: 'mgr-1', role: 'MANAGER' },
    );
    await service.injectFailure(
      { type: 'FONTE_INDISPONIVEL', sourceCode: 'CHIRPS_V3_FINAL' },
      { id: 'mgr-1', role: 'MANAGER' },
    );
    expect(clockState.injectedFailuresJson.unavailableSources).toEqual([
      'FONTE_COMBINADA_NACIONAL',
      'CHIRPS_V3_FINAL',
    ]);

    await service.injectFailure({ type: 'CLEAR' }, { id: 'mgr-1', role: 'MANAGER' });
    expect(clockState.injectedFailuresJson).toEqual({});
  });

  it('runReplay executes dekad stepping, sets SIMULADO label, and evaluates ADVANCE + FINAL', async () => {
    const res = await service.runReplay(
      { season: '2016/17', speed: 'full' },
      { id: 'mgr-1', role: 'MANAGER' },
    );
    expect(res.campaignMode).toBe(CampaignMode.REPLAY);
    expect(res.label).toBe('SIMULADO');
    expect(res.accumulatedMm).toBe('445.1');
    // normal até à data = 737 × décadas ÷ total (3 décadas no excerto): 245,7 / 491,3 / 737,0
    expect(prisma.indexReading.upsert.mock.calls.map((c: any) => c[0].create.normalToDateMm)).toEqual([
      '245.7',
      '491.3',
      '737.0',
    ]);
    expect(evaluationService.evaluateReplayFinal).toHaveBeenCalledTimes(1);
  });

  it('RN-93: resetDemo clears ONLY REPLAY/SIMULATED records and preserves PRODUCTION + AuditLog', async () => {
    const res = await service.resetDemo({ id: 'mgr-1', role: 'MANAGER' });
    expect(res.reset).toBe(true);
    expect(res.auditPreserved).toBe(true);
    expect(prisma.policy.deleteMany).toHaveBeenCalledWith({
      where: { campaignMode: CampaignMode.REPLAY },
    });
    expect(prisma.observation.deleteMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { sourceCode: 'REPLAY_SOURCE' },
          { qualityFlag: QualityFlag.SIMULATED },
        ],
      },
    });
    expect(prisma.auditLog.deleteMany).not.toHaveBeenCalled();
  });

  it('getSmsOutbox scopes CLIENT requests to own userId and supports phone filter for MANAGER', async () => {
    await service.getSmsOutbox(
      { phone: '+244900000003' },
      { id: 'u-client', role: UserRole.CLIENT } as any,
    );
    expect(prisma.notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'u-client',
          phoneNumber: '+244900000003',
        }),
      }),
    );
  });

  it('runReplay avoids overcounting already-existing advances in advancesGenerated on step re-runs', async () => {
    prisma.claim.findMany.mockResolvedValue([{ dekadKey: '2017-01-D1' }]);
    const res = await service.runReplay(
      { season: '2016/17', speed: 'full' },
      { id: 'mgr-1', role: 'MANAGER' },
    );
    expect(res.advancesGenerated).toBe(0);
  });
});
