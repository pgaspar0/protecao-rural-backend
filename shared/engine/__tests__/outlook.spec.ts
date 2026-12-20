import Decimal from 'decimal.js';
import {
  ANNEX_A5_DROUGHT_TIERS,
  EngineRuleError,
  PCT_OF_NORMAL_PLACEHOLDER,
  ProductWindowConfig,
  projectRainOutlook,
  resolveWindowForNormal,
} from '../index';

/** CS-MILHO em Cela EEAC: normal 737,0 mm, limites 552,75 / 442,20 / 331,65 mm (Anexo A.5). */
const MILHO = resolveWindowForNormal(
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
  } as ProductWindowConfig,
  '737.0',
);

/** Chuva esperada do modelo em Cela EEAC (retrato de data/ml/rain_outlook_cuanza_sul.json). */
const CELA_EEAC_MONTHLY: Record<string, string> = {
  '1': '88.48', '2': '101.82', '3': '181.89', '4': '126.43', '5': '12.65', '6': '0.05',
  '7': '0.00', '8': '2.36', '9': '45.69', '10': '180.87', '11': '178.64', '12': '133.96',
};

const base = {
  windowCfg: MILHO,
  windowFromDate: '2026-11-01',
  windowToDate: '2027-03-31',
  monthlyExpectedMm: CELA_EEAC_MONTHLY,
  capitalKz: '100000',
};

describe('projectRainOutlook (RN-85: projecção informativa, nunca decide pagamentos)', () => {
  it('antes da janela, sem chuva medida: a projecção é a normal (factor de viés corrige o modelo)', () => {
    const r = projectRainOutlook({ ...base, asOfDate: '2026-10-15', observedThroughDate: null, accumulatedMm: '0' });
    expect(r.status).toBe('ANTES_DA_JANELA');
    expect(r.projectedMm).toBe('737.0');
    expect(r.projectedIndexPct).toBe('100.00');
    expect(r.projectedPayoutPct).toBe('0');
    expect(r.projectedKz).toBe('0');
    // 737,0 ÷ (178,64 + 133,96 + 88,48 + 101,82 + 181,89 = 684,79)
    expect(r.biasFactor).toBe('1.0762');
    expect(r.months.map((m) => m.month)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02', '2027-03']);
  });

  it('a meio da época com chuva fraca projecta o escalão de 25% e o valor em Kz (ROUND_DOWN)', () => {
    // Medido até 31/12: 150 mm. Faltam Jan–Mar: (88,48 + 101,82 + 181,89) × 737 / 684,79 = 400,57 mm.
    const r = projectRainOutlook({
      ...base,
      asOfDate: '2027-01-05',
      observedThroughDate: '2026-12-31',
      accumulatedMm: '150.0',
    });
    expect(r.status).toBe('EM_CURSO');
    const expected = new Decimal('372.19').mul('737.0').div('684.79');
    expect(r.expectedRemainingMm).toBe(expected.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1));
    expect(r.projectedMm).toBe(new Decimal(150).add(expected).toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1));
    expect(r.projectedMm).toBe('550.6');
    expect(r.projectedIndexPct).toBe('74.71');
    expect(r.projectedPayoutPct).toBe('25');
    expect(r.projectedSeverity).toBe('LEVE');
    expect(r.projectedKz).toBe('25000');
    expect(r.rainStillNeededMm).toBe('402.8');
    expect(r.months.filter((m) => m.daysRemaining > 0).map((m) => m.month)).toEqual(['2027-01', '2027-02', '2027-03']);
  });

  it('rateia o mês em curso pelos dias que faltam', () => {
    const r = projectRainOutlook({
      ...base,
      asOfDate: '2027-03-20',
      observedThroughDate: '2027-03-10',
      accumulatedMm: '600.0',
    });
    const march = r.months.find((m) => m.month === '2027-03');
    expect(march?.daysRemaining).toBe(21);
    expect(march?.daysInMonth).toBe(31);
    // 181,89 × 21/31 × 737/684,79
    const exp = new Decimal('181.89').mul(21).div(31).mul('737.0').div('684.79');
    expect(march?.expectedMm).toBe(exp.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1));
    expect(r.rainStillNeededMm).toBe('0.0');
  });

  it('depois da janela a projecção é a chuva medida e o escalão coincide com a liquidação', () => {
    const r = projectRainOutlook({
      ...base,
      asOfDate: '2027-04-12',
      observedThroughDate: '2027-03-31',
      accumulatedMm: '445.1',
    });
    expect(r.status).toBe('JANELA_TERMINADA');
    expect(r.expectedRemainingMm).toBe('0.0');
    expect(r.projectedMm).toBe('445.1');
    expect(r.projectedIndexPct).toBe('60.39');
    // 2016/17 em Cela EEAC: 60,39% → escalão de 25% (limite de 60% estrito).
    expect(r.projectedPayoutPct).toBe('25');
    expect(r.projectedKz).toBe('25000');
  });

  it('no último dia da janela, com tudo medido, a janela conta como terminada', () => {
    const r = projectRainOutlook({
      ...base,
      asOfDate: '2027-03-31',
      observedThroughDate: '2027-03-31',
      accumulatedMm: '445.1',
    });
    expect(r.status).toBe('JANELA_TERMINADA');
    expect(r.expectedRemainingMm).toBe('0.0');
  });

  it('recusa janela por resolver, mês em falta e datas inválidas (RN-85)', () => {
    const unresolved = { ...MILHO, normalMm: undefined };
    expect(() =>
      projectRainOutlook({ ...base, windowCfg: unresolved, asOfDate: '2027-01-01', observedThroughDate: null, accumulatedMm: '0' }),
    ).toThrow(EngineRuleError);

    const { '2': _feb, ...noFeb } = CELA_EEAC_MONTHLY;
    expect(() =>
      projectRainOutlook({ ...base, monthlyExpectedMm: noFeb, asOfDate: '2027-01-01', observedThroughDate: null, accumulatedMm: '0' }),
    ).toThrow(/mês 2/);

    try {
      projectRainOutlook({ ...base, asOfDate: '01/01/2027', observedThroughDate: null, accumulatedMm: '0' });
      throw new Error('devia falhar');
    } catch (err) {
      expect(err).toBeInstanceOf(EngineRuleError);
      expect((err as EngineRuleError).rule).toBe('RN-85');
    }
  });
});
