import { ClockMode, SystemClockState } from '@prisma/client';
import { RuleException } from '../filters/rule-exception';
import { PrismaService } from '../prisma/prisma.service';
import { ClockService } from './clock.service';

describe('ClockService (RN-90)', () => {
  let state: SystemClockState;
  let prismaMock: {
    systemClockState: {
      findUnique: jest.Mock;
      upsert: jest.Mock;
      update: jest.Mock;
    };
  };
  let clockService: ClockService;

  beforeEach(() => {
    state = {
      id: 1,
      mode: ClockMode.REAL,
      simulatedNowIso: null,
      replaySeason: null,
      replayActive: false,
      injectedFailuresJson: {},
      updatedAt: new Date('2026-10-01T00:00:00.000Z'),
    };

    prismaMock = {
      systemClockState: {
        findUnique: jest.fn(async () => state),
        upsert: jest.fn(async ({ update, create }) => {
          state = {
            ...state,
            ...create,
            ...update,
            id: 1,
          };
          return state;
        }),
        update: jest.fn(async ({ data }) => {
          state = {
            ...state,
            ...data,
          };
          return state;
        }),
      },
    };

    clockService = new ClockService(prismaMock as unknown as PrismaService);
  });

  it('returns real wall-clock Date and REAL metadata when mode=REAL', async () => {
    const before = Date.now();
    const now = await clockService.now();
    const after = Date.now();

    expect(now).toBeInstanceOf(Date);
    expect(now.getTime()).toBeGreaterThanOrEqual(before - 50);
    expect(now.getTime()).toBeLessThanOrEqual(after + 50);
    expect(await clockService.isSimulated()).toBe(false);

    const meta = await clockService.getClockMetadata();
    expect(meta.mode).toBe(ClockMode.REAL);
    expect(meta.label).toBe('REAL');
    expect(meta.isSimulated).toBe(false);
    expect(meta.replayActive).toBe(false);
  });

  it('returns exact UTC Date and SIMULADO label when mode=SIMULATED with valid ISO date', async () => {
    state.mode = ClockMode.SIMULATED;
    state.simulatedNowIso = '2026-10-15T12:00:00Z';
    state.replaySeason = '2018/19';
    state.replayActive = true;
    state.injectedFailuresJson = { PAYMENT_FAIL: true };

    const now = await clockService.now();
    expect(now.toISOString()).toBe('2026-10-15T12:00:00.000Z');
    expect(await clockService.isSimulated()).toBe(true);

    const meta = await clockService.getClockMetadata();
    expect(meta.mode).toBe(ClockMode.SIMULATED);
    expect(meta.label).toBe('SIMULADO');
    expect(meta.isSimulated).toBe(true);
    expect(meta.replaySeason).toBe('2018/19');
    expect(meta.replayActive).toBe(true);
    expect(meta.injectedFailures).toEqual({ PAYMENT_FAIL: true });
  });

  it('throws RuleException RN-90 when mode=SIMULATED and simulatedNowIso is null', async () => {
    state.mode = ClockMode.SIMULATED;
    state.simulatedNowIso = null;

    await expect(clockService.now()).rejects.toThrow(RuleException);
    await expect(clockService.now()).rejects.toMatchObject({
      code: 'CLOCK_MISSING_SIMULATED_DATE',
      rule: 'RN-90',
    });
  });

  it('throws RuleException RN-90 when mode=SIMULATED and simulatedNowIso is malformed', async () => {
    state.mode = ClockMode.SIMULATED;
    state.simulatedNowIso = 'not-an-iso-timestamp';

    await expect(clockService.now()).rejects.toThrow(RuleException);
    await expect(clockService.now()).rejects.toMatchObject({
      code: 'CLOCK_INVALID_SIMULATED_DATE',
      rule: 'RN-90',
    });
  });

  it('advances simulated clock by exact number of days without calling OS wall clock', async () => {
    await clockService.setClock({
      isoDate: '2026-10-10T10:00:00Z',
      mode: 'SIMULATED',
    });

    const advanced = await clockService.setClock({ advanceDays: 5 });
    expect(advanced.mode).toBe(ClockMode.SIMULATED);
    expect(advanced.label).toBe('SIMULADO');
    expect(advanced.now).toBe('2026-10-15T10:00:00.000Z');

    const offset = await clockService.nowPlusMs(60_000);
    expect(offset.toISOString()).toBe('2026-10-15T10:01:00.000Z');
  });

  it('restores REAL mode and clears simulatedNowIso', async () => {
    await clockService.setClock({
      isoDate: '2026-10-10T10:00:00Z',
      mode: 'SIMULATED',
    });
    const restored = await clockService.setClock({ mode: 'REAL' });
    expect(restored.mode).toBe(ClockMode.REAL);
    expect(restored.label).toBe('REAL');
    expect(state.simulatedNowIso).toBeNull();
  });

  it('rejects invalid ISO date on setClock with RN-90', async () => {
    await expect(
      clockService.setClock({ isoDate: 'invalid-date', mode: 'SIMULATED' }),
    ).rejects.toMatchObject({
      code: 'CLOCK_INVALID_ISO_DATE',
      rule: 'RN-90',
    });
  });
});
