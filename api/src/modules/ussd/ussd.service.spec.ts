import {
  CampaignMode,
  ObservationVariable,
  PolicyStatus,
  QualityFlag,
} from '@prisma/client';
import { FORBIDDEN_CLIENT_TERMS } from '@shared/engine';
import { UssdService } from './ussd.service';

describe('UssdService', () => {
  let service: UssdService;
  let prisma: any;
  let clockService: any;
  let notificationsService: any;
  let sourcesService: any;

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      observation: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      productVersion: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    clockService = {
      now: jest.fn().mockResolvedValue(new Date('2026-10-15T10:00:00.000Z')),
    };
    notificationsService = {
      sendClientNotification: jest.fn().mockResolvedValue({ notificationId: 'n-1' }),
    };
    sourcesService = {
      readParamsPilot: jest.fn().mockReturnValue({
        productA: {
          commercialRatePct: '12.9',
          defaultSubsidyPct: '60.0',
          triggerTMm: '310.0',
        },
      }),
    };

    service = new UssdService(
      prisma,
      clockService,
      notificationsService,
      sourcesService,
      { resolveProductConfig: jest.fn((cfg: unknown) => cfg) } as any,
    );
  });

  function assertUssdCompliance(res: string) {
    expect(res.startsWith('CON ') || res.startsWith('END ')).toBe(true);
    expect(res.length).toBeLessThanOrEqual(160);
    expect(res).toMatch(/^[\x20-\x7E\r\n]+$/);
    const lower = res.toLowerCase();
    for (const term of FORBIDDEN_CLIENT_TERMS) {
      expect(lower).not.toContain(term);
    }
  }

  it('handles all standard menu paths strictly <= 160 ASCII chars and clean of RN-89 words', async () => {
    const paths = ['', '1', '1*1', '1*2', '2', '2*2', '3', '4', '0', '99'];
    for (const text of paths) {
      const res = await service.handleRequest({
        sessionId: `sess-${text || 'root'}`,
        phoneNumber: '+244900000003',
        text,
      });
      assertUssdCompliance(res);
    }
  });

  it('computes calibrated Product A quote on 1*2 (100 000 Kz -> total 12900, farmer 5160)', async () => {
    const res = await service.handleRequest({
      sessionId: 'sess-quote',
      phoneNumber: '+244900000003',
      text: '1*2',
    });
    assertUssdCompliance(res);
    expect(res).toContain('12900 Kz');
    expect(res).toContain('5160 Kz');
    expect(res).toContain('7740 Kz');
  });

  it('sends SMS confirmation on 2*1 when registered farmer has a farm', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'u-1',
      farms: [{ id: 'f-1', name: 'Lavra Ombadja' }],
    });

    const res = await service.handleRequest({
      sessionId: 'sess-enroll',
      phoneNumber: '+244900000003',
      text: '2*1',
    });
    assertUssdCompliance(res);
    expect(res.startsWith('END ')).toBe(true);
    expect(notificationsService.sendClientNotification).toHaveBeenCalledTimes(1);
  });

  it('returns active policy info on option 3 when user has a policy', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'u-1',
      policies: [
        {
          policyNumber: 'NS-PAR-2026-000001',
          status: 'ACTIVA',
          capitalKz: 100000,
          season: '2026/27',
        },
      ],
    });

    const res = await service.handleRequest({
      sessionId: 'sess-pol',
      phoneNumber: '+244900000003',
      text: '3',
    });
    assertUssdCompliance(res);
    expect(res).toContain('NS-PAR-2026-000001');
  });

  it('prunes expired 180s sessions using ClockService.now()', async () => {
    await service.handleRequest({
      sessionId: 'sess-ttl',
      phoneNumber: '+244900000003',
      text: '1',
    });
    // Advance simulated clock by 181 seconds
    clockService.now.mockResolvedValue(new Date('2026-10-15T10:03:01.000Z'));
    const nextRes = await service.handleRequest({
      sessionId: 'sess-ttl',
      phoneNumber: '+244900000003',
      text: '',
    });
    assertUssdCompliance(nextRes);
    expect(nextRes.startsWith('CON NOSSA')).toBe(true);
  });

  it('option 4 reads triggerT frozen in the farmer active policy quote when present', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'u-2',
      farms: [{ municipality: 'Catumbela' }],
      policies: [
        {
          quote: { triggerT: '600.0' },
          indexReadings: [{ accumulatedMm: '420.5' }],
        },
      ],
    });

    const res = await service.handleRequest({
      sessionId: 'sess-rain-b',
      phoneNumber: '+244900000009',
      text: '4',
    });
    assertUssdCompliance(res);
    expect(res).toContain('Catumbela');
    expect(res).toContain('420.5 mm');
    expect(res).toContain('600 mm');
  });

  it('rejects expired continued sessions (1*1 and 2*1) after 180s TTL without dispatching SMS', async () => {
    await service.handleRequest({
      sessionId: 's-exp-1',
      phoneNumber: '+244900000003',
      text: '1',
    });
    clockService.now.mockResolvedValue(new Date('2026-10-15T10:03:01.000Z'));

    const resQuote = await service.handleRequest({
      sessionId: 's-exp-1',
      phoneNumber: '+244900000003',
      text: '1*1',
    });
    assertUssdCompliance(resQuote);
    expect(resQuote).toContain('Sessao expirada');

    await service.handleRequest({
      sessionId: 's-exp-2',
      phoneNumber: '+244900000003',
      text: '2',
    });
    clockService.now.mockResolvedValue(new Date('2026-10-15T10:06:02.000Z'));

    const resEnroll = await service.handleRequest({
      sessionId: 's-exp-2',
      phoneNumber: '+244900000003',
      text: '2*1',
    });
    assertUssdCompliance(resEnroll);
    expect(resEnroll).toContain('Sessao expirada');
    expect(notificationsService.sendClientNotification).not.toHaveBeenCalled();
  });

  it('sanitizes RN-89 forbidden terms, emojis, and long farm names in 2*1 without throwing 422', async () => {
    const longForbiddenName = `Lavra do Limiar Indicador Sinistro Evento São João 🌱🔥 ${'x'.repeat(180)}`;
    prisma.user.findUnique.mockResolvedValue({
      id: 'u-1',
      farms: [{ id: 'f-1', name: longForbiddenName }],
    });

    const res = await service.handleRequest({
      sessionId: 'sess-san',
      phoneNumber: '+244900000003',
      text: '2*1',
    });
    assertUssdCompliance(res);
    expect(notificationsService.sendClientNotification).toHaveBeenCalledTimes(1);
    const smsPayload = notificationsService.sendClientNotification.mock.calls[0][0];
    expect(smsPayload.summaryText.length).toBeLessThanOrEqual(160);
    expect(smsPayload.summaryText).toMatch(/^[\x20-\x7E\r\n]+$/);
    for (const term of FORBIDDEN_CLIENT_TERMS) {
      expect(smsPayload.summaryText.toLowerCase()).not.toContain(term);
    }
  });

  it('filters option 4 policies to PRODUCTION and falls back to VALID Observation rows when indexReadings empty', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'u-3',
      farms: [{ pixelId: 'AO-CUN-OMBADJA-01', municipality: 'Vila Limiar' }],
      policies: [],
    });
    prisma.observation.findMany.mockResolvedValue([
      { valueDecimal: '45.2' },
      { valueDecimal: '10.3' },
    ]);

    const res = await service.handleRequest({
      sessionId: 'sess-obs-fallback',
      phoneNumber: '+244900000010',
      text: '4',
    });
    assertUssdCompliance(res);
    expect(res).toContain('55.5 mm medidos');
    expect(prisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          policies: expect.objectContaining({
            where: {
              campaignMode: CampaignMode.PRODUCTION,
              status: { not: PolicyStatus.CANCELADA },
            },
          }),
        }),
      }),
    );
    expect(prisma.observation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          pixelId: 'AO-CUN-OMBADJA-01',
          variable: ObservationVariable.PRECIP_MM,
          qualityFlag: QualityFlag.VALID,
        }),
      }),
    );
  });
});
