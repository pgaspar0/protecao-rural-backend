import {
  ANNEX_A5_DROUGHT_TIERS,
  EngineRuleError,
  PCT_OF_NORMAL_PLACEHOLDER,
  PricingParamsConfig,
  ProductSchemaConfig,
  ProductWindowConfig,
  calculatePremium,
  evaluateWindow,
  indexPctOfNormal,
  isUnresolvedPctWindow,
  resolveConfigForNormals,
  resolveWindowForNormal,
} from '../index';

/**
 * Anexo A.5 (R26–R28): limites em % da normal, convertidos em mm por localização.
 * Caso real: CS-MILHO (1/11–31/3) na estação INAMET Cela EEAC, 34 épocas válidas (1991/92–2024/25).
 */
const MILHO_WINDOW: ProductWindowConfig = {
  windowId: 'MILHO_NOV_MAR',
  label: 'Milho: sementeira à colheita (1 Nov – 31 Mar)',
  startMonthDay: '11-01',
  endMonthDay: '03-31',
  weightPct: '100',
  direction: 'SECA',
  triggerT: PCT_OF_NORMAL_PLACEHOLDER,
  exitE: PCT_OF_NORMAL_PLACEHOLDER,
  curveMode: 'ESCALOES',
  breakpoints: [],
  pctOfNormal: { tiers: ANNEX_A5_DROUGHT_TIERS },
};

// Totais de 1/11 a 31/3 em Cela EEAC (mm), épocas 1991/92 a 2024/25, tal como na cache.
const CELA_EEAC_MILHO_MM = [
  '838.8', '640.5', '779.9', '1023.4', '821.2', '777.6', '867.1', '686.4', '743.4', '532.3',
  '816.5', '789.8', '837.7', '945.4', '681.1', '857.5', '673.5', '692.1', '785.7', '711.6',
  '486.9', '897.9', '652.6', '652.3', '860.6', '445.1', '797.1', '634.3', '603.5', '493.8',
  '820.7', '621.8', '830.6', '760.3',
];
const CELA_EEAC_NORMAL = '737.0'; // 25 059,0 ÷ 34 = 737,03 → 737,0 (1 casa, como na cache)

describe('Limites em % da normal (Anexo A.5, R26–R28)', () => {
  it('converte 75/60/45% da normal de Cela EEAC (737,0 mm) em mm exactos', () => {
    const w = resolveWindowForNormal(MILHO_WINDOW, CELA_EEAC_NORMAL);
    // 737 × 0,75 = 552,75 · 737 × 0,60 = 442,2 · 737 × 0,45 = 331,65
    expect(w.breakpoints.map((b) => b.rainfallMm)).toEqual(['552.75', '442.2', '331.65']);
    expect(w.breakpoints.map((b) => b.payoutPct)).toEqual(['25', '50', '100']);
    expect(w.triggerT).toBe('552.75');
    expect(w.exitE).toBe('331.65');
    expect(w.normalMm).toBe('737');
    expect(w.curveMode).toBe('ESCALOES');
    expect(w.strictBoundaries).toBe(true);
    expect(isUnresolvedPctWindow(MILHO_WINDOW)).toBe(true);
    expect(isUnresolvedPctWindow(w)).toBe(false);
  });

  it('R28: os limites são estritos ("de 60% a menos de 75%"); a chuva conta em décimas de mm (RN-57)', () => {
    const w = resolveWindowForNormal(MILHO_WINDOW, CELA_EEAC_NORMAL);
    const pay = (mm: string) => evaluateWindow(w, [{ valueMm: mm, valid: true }], '100000').payoutPct;
    expect(pay('552.75')).toBe('0'); // I = 75% exactos: sem evento
    expect(pay('552.7')).toBe('25'); // I < 75%: seca ligeira
    expect(pay('442.2')).toBe('25'); // I = 60% exactos: ainda ligeira
    expect(pay('442.1')).toBe('50'); // I < 60%: moderada
    expect(pay('331.7')).toBe('50'); // I = 45,01%: ainda moderada (331,65 não se mede em décimas)
    expect(pay('331.6')).toBe('100'); // I < 45%: severa
  });

  it('o índice I é a chuva ÷ normal × 100 (2016/17 em Cela EEAC: 445,1 mm → 60,39%)', () => {
    expect(indexPctOfNormal('445.1', CELA_EEAC_NORMAL)).toBe('60.39');
    expect(indexPctOfNormal('737.0', CELA_EEAC_NORMAL)).toBe('100.00');
  });

  it('uma janela por resolver nunca é avaliada (CONFIG_INVALIDA)', () => {
    expect(() => evaluateWindow(MILHO_WINDOW, [{ valueMm: '400', valid: true }], '100000')).toThrow(
      EngineRuleError,
    );
  });

  it('resolveConfigForNormals exige a normal de cada janela em %', () => {
    const cfg = { windows: [MILHO_WINDOW] } as unknown as ProductSchemaConfig;
    try {
      resolveConfigForNormals(cfg, {});
      fail('Esperava NORMAL_INDISPONIVEL');
    } catch (err) {
      expect((err as EngineRuleError).code).toBe('NORMAL_INDISPONIVEL');
    }
    expect(resolveConfigForNormals(cfg, { MILHO_NOV_MAR: '737.0' }).windows[0].triggerT).toBe('552.75');
  });

  it('recusa escalões fora de ordem', () => {
    const bad: ProductWindowConfig = {
      ...MILHO_WINDOW,
      pctOfNormal: {
        tiers: [
          { limitPct: '60', payoutPct: '25', severity: 'LEVE' },
          { limitPct: '75', payoutPct: '50', severity: 'MODERADA' },
        ],
      },
    };
    expect(() => resolveWindowForNormal(bad, CELA_EEAC_NORMAL)).toThrow(EngineRuleError);
  });

  it('excesso: 140/160/180% com limites estritos ("mais de 140%")', () => {
    const excess: ProductWindowConfig = {
      ...MILHO_WINDOW,
      direction: 'EXCESSO',
      pctOfNormal: {
        tiers: [
          { limitPct: '140', payoutPct: '25', severity: 'LEVE' },
          { limitPct: '160', payoutPct: '50', severity: 'MODERADA' },
          { limitPct: '180', payoutPct: '100', severity: 'SEVERA' },
        ],
      },
    };
    const w = resolveWindowForNormal(excess, '500');
    expect([w.triggerT, w.exitE]).toEqual(['700', '900']);
    const pay = (mm: string) => evaluateWindow(w, [{ valueMm: mm, valid: true }], '100000').payoutPct;
    expect(pay('700')).toBe('0');
    expect(pay('700.1')).toBe('25');
    expect(pay('800.1')).toBe('50');
    expect(pay('900.1')).toBe('100');
  });
});

describe('CS-MILHO em Cela EEAC: burning cost do Anexo A.2/A.3, contas feitas à mão', () => {
  const params: PricingParamsConfig = {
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
  };
  const config = {
    productCode: 'CS-MILHO',
    version: 1,
    minCapitalKz: '1000',
    maxCapitalKz: '10000000',
    loadingPct: '0',
    minRatePct: '0',
    maxRatePct: '100',
    defaultSubsidyPct: '0',
    windows: [MILHO_WINDOW],
    pricingParams: params,
  } as unknown as ProductSchemaConfig;

  const resolved = resolveConfigForNormals(config, { MILHO_NOV_MAR: CELA_EEAC_NORMAL });
  const payouts = CELA_EEAC_MILHO_MM.map(
    (mm) => evaluateWindow(resolved.windows[0], [{ valueMm: mm, valid: true }], '100000').payoutPct,
  );

  it('4 secas ligeiras em 34 épocas: 2000/01, 2011/12, 2016/17 e 2020/21', () => {
    // 532,3 (72,2%) · 486,9 (66,1%) · 445,1 (60,4%) · 493,8 (67,0%): todas entre 60% e 75% → 25%
    expect(payouts.filter((p) => p !== '0')).toEqual(['25', '25', '25', '25']);
    expect(payouts[9]).toBe('25'); // 2000/01
    expect(payouts[20]).toBe('25'); // 2011/12
    expect(payouts[25]).toBe('25'); // 2016/17
    expect(payouts[29]).toBe('25'); // 2020/21
  });

  it('PE 2,94% · σ 8,05% · PP 2 941 · PR 5 357 · PC 7 143 · taxa 7,14% (vende)', () => {
    // PE = 4 × 25 ÷ 34 = 2,9412%
    // σ² = 4 × 25² ÷ 34 − 2,9412² = 73,529 − 8,651 = 64,879 → σ = 8,0547%
    // PR = 100 000 × (2,9412% + 0,30 × 8,0547%) = 5 357,6 → 5 357
    // PC = 5 357,6 ÷ 0,75 = 7 143,5 → 7 143 · taxa = 7,14% ≤ 12%
    const q = calculatePremium(resolved, payouts, '100000');
    const b = q.breakdown!;
    expect(q.historicalTotalYears).toBe(34);
    expect(q.historicalTriggerCount).toBe(4);
    expect(b.expectedLossPct).toBe('2.94');
    expect(b.sigmaPct).toBe('8.05');
    expect(b.lambda).toBe('0.30');
    expect(b.purePremiumKz).toBe('2941');
    expect(b.riskPremiumKz).toBe('5357');
    expect(b.commercialPremiumKz).toBe('7143');
    expect(b.commercialRatePct).toBe('7.14');
    expect(q.sellable).toBe(true);
    expect(q.severityTable.map((r) => [r.rainfallMm, r.payoutPct, r.indemnityKz])).toEqual([
      ['552.75', '25', '25000'],
      ['442.2', '50', '50000'],
      ['331.65', '100', '100000'],
    ]);
  });
});
