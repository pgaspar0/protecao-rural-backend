import { ConfigService } from '@nestjs/config';
import { CampaignMode, PolicyStatus, UserRole } from '@prisma/client';
import { assertPlainLanguage } from '@shared/engine';
import Decimal from 'decimal.js';
import * as path from 'path';
import { AngolaClimateDataService } from '../farms/angola-climate-data.service';
import { GenericCacheAdapter } from '../sources/generic-cache.adapter';
import { OutlookService } from './outlook.service';

const DATA_DIR = path.resolve(__dirname, '../../../../data');

/** CS-MILHO com limites em % da normal (Anexo A.5), resolvidos pela estação da lavra. */
const CS_MILHO_CONFIG = {
  productCode: 'CS-MILHO',
  version: 1,
  inametParams: { regionName: 'Cuanza Sul', climateZoneCode: 'R3', crop: 'Milho' },
  settlementModel: 'PARAMETRIC_AUTOMATIC',
  windows: [
    {
      windowId: 'MILHO_NOV_MAR',
      label: 'Milho (1 Nov – 31 Mar)',
      startMonthDay: '11-01',
      endMonthDay: '03-31',
      weightPct: '100',
      direction: 'SECA',
      triggerT: 'POR_LOCALIZACAO',
      exitE: 'POR_LOCALIZACAO',
      curveMode: 'ESCALOES',
      breakpoints: [],
      pctOfNormal: {
        tiers: [
          { limitPct: '75', payoutPct: '25', severity: 'LEVE' },
          { limitPct: '60', payoutPct: '50', severity: 'MODERADA' },
          { limitPct: '45', payoutPct: '100', severity: 'SEVERA' },
        ],
      },
    },
  ],
};

function makePolicy(overrides: Record<string, unknown> = {}) {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    policyNumber: 'PR-2026-0001',
    userId: 'client-1',
    season: '2026/27',
    capitalKz: 100000,
    status: PolicyStatus.ACTIVA,
    campaignMode: CampaignMode.PRODUCTION,
    farm: { pixelId: 'AO-CSU-CELA-EEAC' },
    quote: { pricingBreakdownJson: null },
    productVersion: { configJson: CS_MILHO_CONFIG, product: { code: 'CS-MILHO', name: 'Milho' } },
    indexReadings: [
      {
        windowId: 'MILHO_NOV_MAR',
        asOfDate: new Date('2026-12-31T00:00:00.000Z'),
        accumulatedMm: new Decimal('150.0'),
        sourceCode: 'FONTE_COMBINADA_NACIONAL',
      },
    ],
    ...overrides,
  };
}

function makeService(nowIso = '2027-01-05T10:00:00.000Z') {
  const config = { get: jest.fn((key: string) => (key === 'DATA_DIR' ? DATA_DIR : undefined)) } as unknown as ConfigService;
  const prisma: any = { policy: { findUnique: jest.fn(), findMany: jest.fn() } };
  const clock: any = {
    getClockMetadata: jest.fn().mockResolvedValue({ now: nowIso, label: 'SIMULADO' }),
  };
  const service = new OutlookService(
    prisma,
    clock,
    new AngolaClimateDataService(config),
    new GenericCacheAdapter(config),
  );
  return { service, prisma, clock };
}

describe('OutlookService (RN-85: chuva esperada, nunca decide pagamentos)', () => {
  const client = { id: 'client-1', role: UserRole.CLIENT } as any;

  it('lê o retrato versionado com SHA-256 e exclui o Calulo (sazonalidade invertida)', () => {
    const { service } = makeService();
    const info = service.getSourceInfo();
    expect(info.decidesPayment).toBe(false);
    expect(info.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(info.stations.map((s) => s.pixelId).sort()).toEqual([
      'AO-CSU-CELA-BAMBUCA',
      'AO-CSU-CELA-EEAC',
      'AO-CSU-GABELA',
      'AO-CSU-MUSSENDE',
    ]);
    expect(info.excludedStations).toHaveLength(1);
    expect(info.excludedStations[0].apiStation).toContain('Calulo');
    expect(info.excludedStations[0].reason).toContain('SAZONALIDADE_INVERTIDA');
  });

  it('projecta a apólice do cliente com a curva do contrato e texto simples', async () => {
    const { service, prisma } = makeService();
    prisma.policy.findUnique.mockResolvedValue(makePolicy());

    const out = await service.getPolicyOutlook('11111111-1111-1111-1111-111111111111', client);

    expect(out.label).toBe('PREVISAO');
    expect(out.clockLabel).toBe('SIMULADO');
    expect(out.decidesPayment).toBe(false);
    const w = out.calculation.windows[0];
    expect(w.status).toBe('EM_CURSO');
    expect(w.normalMm).toBe('737.0');
    expect(w.observedThroughDate).toBe('2026-12-31');
    expect(w.projectedMm).toBe('550.6');
    expect(w.projectedPayoutPct).toBe('25');
    expect(out.calculation.projectedTotalKz).toBe('25000');
    expect(out.calculation.source.apiStation).toBe('CELA_EEAC');
    expect(out.calculation.source.fileSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(() => assertPlainLanguage(out.summary)).not.toThrow();
    expect(out.summary).toContain('25000 Kz');
  });

  it('recusa a apólice de outro cliente (RN-AUTH)', async () => {
    const { service, prisma } = makeService();
    prisma.policy.findUnique.mockResolvedValue(makePolicy({ userId: 'outro' }));
    await expect(service.getPolicyOutlook('x', client)).rejects.toMatchObject({
      response: { code: 'FORBIDDEN_POLICY_ACCESS', rule: 'RN-AUTH' },
    });
  });

  it('recusa estação sem chuva esperada com código e regra RN-85', async () => {
    const { service, prisma } = makeService();
    prisma.policy.findUnique.mockResolvedValue(makePolicy({ farm: { pixelId: 'AO-HUI-LUBANGO' } }));
    await expect(service.getPolicyOutlook('x', client)).rejects.toMatchObject({
      code: 'RAIN_OUTLOOK_NOT_AVAILABLE',
      rule: 'RN-85',
    });
  });

  it('carteira: filtra por campaignMode (RN-92), soma a reserva estimada e lista os alertas', async () => {
    const { service, prisma } = makeService();
    prisma.policy.findMany.mockResolvedValue([
      makePolicy(),
      makePolicy({
        id: '22222222-2222-2222-2222-222222222222',
        policyNumber: 'PR-2026-0002',
        indexReadings: [
          {
            windowId: 'MILHO_NOV_MAR',
            asOfDate: new Date('2026-12-31T00:00:00.000Z'),
            accumulatedMm: new Decimal('400.0'),
            sourceCode: 'FONTE_COMBINADA_NACIONAL',
          },
        ],
      }),
      makePolicy({ policyNumber: 'PR-2026-0003', farm: { pixelId: 'AO-HUI-LUBANGO' } }),
    ]);

    const out = await service.getPortfolioOutlook(CampaignMode.REPLAY);

    expect(prisma.policy.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: PolicyStatus.ACTIVA, campaignMode: CampaignMode.REPLAY } }),
    );
    expect(out.totals.activePolicies).toBe(3);
    expect(out.totals.projectedPolicies).toBe(2);
    expect(out.totals.estimatedReserveKz).toBe('25000');
    expect(out.alerts).toHaveLength(1);
    expect(out.alerts[0].policyNumber).toBe('PR-2026-0001');
    expect(out.skipped).toEqual([
      { policyNumber: 'PR-2026-0003', pixelId: 'AO-HUI-LUBANGO', reason: 'SEM_CHUVA_ESPERADA' },
    ]);
    expect(out.byTier.find((t) => t.payoutPct === '0%')?.policies).toBe(1);
    expect(out.byTier.find((t) => t.payoutPct === '25%')?.policies).toBe(1);
  });
});
