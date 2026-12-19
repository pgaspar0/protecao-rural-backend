import {
  ANNEX_A5_DROUGHT_TIERS,
  ANNEX_A5_EXCESS_TIERS,
  EngineRuleError,
  ProductWindowConfig,
  computeIndexPct,
  detectIndexConflictPp,
  evaluateEarlyAdvance,
  evaluateIndexTier,
  evaluateWindow,
  tierLimitsInMm,
} from '../index';

/**
 * Anexo A.5 (tabela em % da normal), R28 (limites exactos), R31 (excesso: paga só a diferença)
 * e R35/R42 (conflito entre fontes em p.p. de I). Todos os números estão escritos à mão.
 */

const excessWindow = (over: Partial<ProductWindowConfig> = {}): ProductWindowConfig => ({
  windowId: 'IB-CHEIAS',
  label: 'Época das cheias (teste)',
  startMonthDay: '03-01',
  endMonthDay: '04-30',
  weightPct: '100',
  direction: 'EXCESSO',
  // Em % da normal os limites em mm não decidem; ficam só para compatibilidade do tipo.
  triggerT: '560',
  exitE: '720',
  curveMode: 'ESCALOES',
  breakpoints: [],
  indexBasis: 'PERCENT_OF_NORMAL',
  normalMm: '400',
  indexTiers: [...ANNEX_A5_EXCESS_TIERS],
  ...over,
});

const droughtWindow = (over: Partial<ProductWindowConfig> = {}): ProductWindowConfig => ({
  ...excessWindow(),
  windowId: 'CS-SECA',
  direction: 'SECA',
  triggerT: '375',
  exitE: '225',
  normalMm: '500',
  indexTiers: [...ANNEX_A5_DROUGHT_TIERS],
  ...over,
});

const expectRule = (fn: () => unknown, code: string, rule: string) => {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(EngineRuleError);
    expect((err as EngineRuleError).code).toBe(code);
    expect((err as EngineRuleError).rule).toBe(rule);
    return;
  }
  throw new Error('Era esperado um EngineRuleError.');
};

describe('Índice I em % da normal (Anexo A.5)', () => {
  it('I = 100 × R ÷ N, com 1 casa decimal', () => {
    expect(computeIndexPct('600', '400')).toBe('150.0');
    expect(computeIndexPct('100', '300')).toBe('33.3'); // 33,333…
    expect(computeIndexPct('0', '300')).toBe('0.0');
  });

  it('arredonda só no fim, com ROUND_HALF_EVEN', () => {
    expect(computeIndexPct('1.25', '100')).toBe('1.2'); // 1,25 → 1,2 (par)
    expect(computeIndexPct('1.35', '100')).toBe('1.4'); // 1,35 → 1,4 (par)
  });

  it('recusa normal nula e chuva negativa', () => {
    expectRule(() => computeIndexPct('100', '0'), 'CONFIG_INVALIDA', 'R28');
    expectRule(() => computeIndexPct('-1', '100'), 'VALOR_INVALIDO', 'R28');
  });
});

describe('Limites exactos (R28): o limite fica no escalão que paga menos', () => {
  it.each([
    ['100.0', '0'],
    ['140.0', '0'],
    ['140.1', '25'],
    ['160.0', '25'],
    ['160.1', '50'],
    ['180.0', '50'],
    ['180.1', '100'],
    ['250.0', '100'],
  ])('excesso: I = %s%% → paga %s%%', (i, pay) => {
    expect(evaluateIndexTier(i, 'EXCESSO', ANNEX_A5_EXCESS_TIERS).payoutPct).toBe(pay);
  });

  it.each([
    ['100.0', '0'],
    ['75.0', '0'],
    ['74.9', '25'],
    ['60.0', '25'],
    ['59.9', '50'],
    ['45.0', '50'],
    ['44.9', '100'],
    ['0.0', '100'],
  ])('seca: I = %s%% → paga %s%%', (i, pay) => {
    expect(evaluateIndexTier(i, 'SECA', ANNEX_A5_DROUGHT_TIERS).payoutPct).toBe(pay);
  });

  it('devolve o nível e o limite do escalão que pagou', () => {
    expect(evaluateIndexTier('165.0', 'EXCESSO', ANNEX_A5_EXCESS_TIERS)).toEqual({
      indexPct: '165.0',
      payoutPct: '50',
      severityLabel: 'MODERADA',
      tierLimitPct: '160',
    });
    expect(evaluateIndexTier('120.0', 'EXCESSO', ANNEX_A5_EXCESS_TIERS)).toEqual({
      indexPct: '120.0',
      payoutPct: '0',
      severityLabel: 'SEM_EVENTO',
      tierLimitPct: null,
    });
  });

  it('a ordem dos escalões na configuração não muda o resultado', () => {
    const shuffled = [ANNEX_A5_EXCESS_TIERS[2], ANNEX_A5_EXCESS_TIERS[0], ANNEX_A5_EXCESS_TIERS[1]];
    expect(evaluateIndexTier('170.0', 'EXCESSO', shuffled).payoutPct).toBe('50');
  });
});

describe('Configuração inválida da tabela A.5', () => {
  it('pagamento que não cresce com a gravidade', () => {
    const bad = [
      { limitPct: '140', payoutPct: '50', severity: 'LEVE' as const },
      { limitPct: '160', payoutPct: '25', severity: 'MODERADA' as const },
    ];
    expectRule(() => evaluateIndexTier('150', 'EXCESSO', bad), 'CONFIG_INVALIDA', 'R28');
  });

  it('limites do excesso abaixo de 100% e da seca acima de 100%', () => {
    expectRule(() => evaluateIndexTier('150', 'EXCESSO', ANNEX_A5_DROUGHT_TIERS), 'CONFIG_INVALIDA', 'R28');
    expectRule(() => evaluateIndexTier('50', 'SECA', ANNEX_A5_EXCESS_TIERS), 'CONFIG_INVALIDA', 'R28');
  });

  it('tabela vazia e limites repetidos', () => {
    expectRule(() => evaluateIndexTier('150', 'EXCESSO', []), 'CONFIG_INVALIDA', 'R28');
    const dup = [
      { limitPct: '140', payoutPct: '25', severity: 'LEVE' as const },
      { limitPct: '140', payoutPct: '50', severity: 'MODERADA' as const },
    ];
    expectRule(() => evaluateIndexTier('150', 'EXCESSO', dup), 'CONFIG_INVALIDA', 'R28');
  });

  it('janela AMBOS em % da normal e janela sem normal', () => {
    const obs = [{ valueMm: '600.0' }];
    expectRule(() => evaluateWindow(excessWindow({ direction: 'AMBOS' }), obs, '100000'), 'CONFIG_INVALIDA', 'R28');
    expectRule(() => evaluateWindow(excessWindow({ normalMm: undefined }), obs, '100000'), 'CONFIG_INVALIDA', 'R28');
  });
});

describe('Limites em mm e em % (R26)', () => {
  it('normal 400 mm → 560, 640 e 720 mm', () => {
    expect(tierLimitsInMm('400', ANNEX_A5_EXCESS_TIERS)).toEqual([
      { limitPct: '140', limitMm: '560.0', payoutPct: '25' },
      { limitPct: '160', limitMm: '640.0', payoutPct: '50' },
      { limitPct: '180', limitMm: '720.0', payoutPct: '100' },
    ]);
  });
});

describe('Pagamento de uma janela em % da normal', () => {
  it('excesso: 650 mm com normal 400 → I 162,5% → 50% de 500 000 = 250 000 Kz', () => {
    const r = evaluateWindow(excessWindow(), [{ valueMm: '650.0' }], '500000');
    expect(r.indexPct).toBe('162.5');
    expect(r.payoutPct).toBe('50');
    expect(r.severityLabel).toBe('MODERADA');
    expect(r.indemnityKz).toBe('250000');
    expect(r.netPayableKz).toBe('250000');
    expect(r.ruleCodesApplied).toContain('R28');
    expect(r.ruleCodesApplied).not.toContain('R31');
  });

  it('excesso no limite exacto: 560 mm = 140,0% → 0 Kz', () => {
    const r = evaluateWindow(excessWindow(), [{ valueMm: '560.0' }], '500000');
    expect(r.indexPct).toBe('140.0');
    expect(r.indemnityKz).toBe('0');
    expect(r.triggered).toBe(false);
  });

  it('R31: já pagos 125 000 Kz (25%); sobe para 50% → paga só a diferença, 125 000 Kz', () => {
    const r = evaluateWindow(excessWindow(), [{ valueMm: '650.0' }], '500000', '125000');
    expect(r.indemnityKz).toBe('250000');
    expect(r.alreadyPaidKz).toBe('125000');
    expect(r.netPayableKz).toBe('125000');
    expect(r.ruleCodesApplied).toEqual(expect.arrayContaining(['R28', 'R31', 'RN-95']));
  });

  it('R31: se ficar no mesmo nível, não paga outra vez', () => {
    const r = evaluateWindow(excessWindow(), [{ valueMm: '600.0' }], '500000', '125000');
    expect(r.payoutPct).toBe('25');
    expect(r.netPayableKz).toBe('0');
  });

  it('peso 60% e truncagem: 333 333 Kz × 60% × 100% = 199 999,8 → 199 999 Kz', () => {
    const r = evaluateWindow(excessWindow({ weightPct: '60' }), [{ valueMm: '740.0' }], '333333');
    expect(r.indexPct).toBe('185.0');
    expect(r.indemnityKz).toBe('199999');
  });

  it('seca: 280 mm com normal 500 → I 56,0% → 50% de 100 000 = 50 000 Kz', () => {
    const r = evaluateWindow(droughtWindow(), [{ valueMm: '280.0' }], '100000');
    expect(r.indexPct).toBe('56.0');
    expect(r.indemnityKz).toBe('50000');
  });

  it('janela em mm (Produto A) continua igual: R 261,4 → 38 880 Kz', () => {
    const produtoA: ProductWindowConfig = {
      windowId: 'W1',
      label: 'Janela única',
      startMonthDay: '12-01',
      endMonthDay: '03-31',
      weightPct: '100',
      direction: 'SECA',
      triggerT: '310',
      exitE: '185',
      curveMode: 'LINEAR',
      breakpoints: [],
    };
    const r = evaluateWindow(produtoA, [{ valueMm: '261.4' }], '100000');
    expect(r.indemnityKz).toBe('38880');
    expect(r.indexPct).toBeUndefined();
    expect(r.ruleCodesApplied).not.toContain('R28');
  });
});

describe('Adiantamento numa janela de seca em % da normal', () => {
  it('acumulado 200 + P95 restante 70 = 270 mm; normal 500 → I 54,0% → garante 50 000 Kz', () => {
    const w = droughtWindow({
      earlyPayout: { enabled: true, percentileKey: 'P95_RESTANTE', minElapsedDekads: 3 },
    });
    const adv = evaluateEarlyAdvance(w, '200', '70', '100000', '0', '2027-D05');
    expect(adv.maxPossibleMm).toBe('270.0');
    expect(adv.guaranteedPct).toBe('50');
    expect(adv.advancePayableKz).toBe('50000');
  });

  it('desligado no produto → não adianta nada', () => {
    const w = droughtWindow({
      earlyPayout: { enabled: false, percentileKey: 'P95_RESTANTE', minElapsedDekads: 3 },
    });
    const adv = evaluateEarlyAdvance(w, '200', '70', '100000', '0', '2027-D05');
    expect(adv.advancePayableKz).toBe('0');
    expect(adv.triggered).toBe(false);
  });
});

describe('Conflito entre fontes em p.p. de I (R35, R42)', () => {
  it('normal 400: 600 mm (150,0%) contra 560 mm (140,0%) → 10,0 p.p. → vai ao Operador', () => {
    expect(detectIndexConflictPp('600', '560', '400')).toEqual({
      conflict: true,
      requiresOperator: true,
      decisionIndexPct: '150.0',
      confirmationIndexPct: '140.0',
      differencePp: '10.0',
      thresholdPp: '10',
    });
  });

  it('9,8 p.p. → paga sozinho', () => {
    // 561 ÷ 400 × 100 = 140,25 → 140,2 (ROUND_HALF_EVEN); 150,0 − 140,2 = 9,8 p.p.
    const r = detectIndexConflictPp('600', '561', '400');
    expect(r.confirmationIndexPct).toBe('140.2');
    expect(r.differencePp).toBe('9.8');
    expect(r.conflict).toBe(false);
  });

  it('com a tabela: 150,0% (paga 25%) contra 140,0% (paga 0%) → vai ao Operador', () => {
    const r = detectIndexConflictPp('600', '560', '400', '10', {
      direction: 'EXCESSO',
      tiers: ANNEX_A5_EXCESS_TIERS,
    });
    expect(r.requiresOperator).toBe(true);
    expect(r.decisionPayoutPct).toBe('25');
    expect(r.confirmationPayoutPct).toBe('0');
  });

  it('com a tabela: 125,0% contra 136,2% → 11,2 p.p., mas nenhuma paga → decisão automática', () => {
    // 545 ÷ 400 × 100 = 136,25 → 136,2; 500 ÷ 400 × 100 = 125,0; diferença 11,2 p.p.
    const r = detectIndexConflictPp('500', '545', '400', '10', {
      direction: 'EXCESSO',
      tiers: ANNEX_A5_EXCESS_TIERS,
    });
    expect(r.conflict).toBe(true);
    expect(r.differencePp).toBe('11.2');
    expect(r.requiresOperator).toBe(false);
  });

  it('cada fonte com o seu normal: ERA5 com normal 360 → 540 mm = 150,0%, igual à decisão', () => {
    // Decisão 600 ÷ 400 = 150,0%; confirmação 540 ÷ 360 = 150,0%. Com um só normal daria 135,0% (15 p.p.).
    const own = detectIndexConflictPp('600', '540', '400', '10', { confirmationNormalMm: '360' });
    expect(own.confirmationIndexPct).toBe('150.0');
    expect(own.conflict).toBe(false);
    expect(detectIndexConflictPp('600', '540', '400').conflict).toBe(true);
  });

  it('é simétrico e aceita outra tolerância', () => {
    expect(detectIndexConflictPp('560', '600', '400').conflict).toBe(true);
    expect(detectIndexConflictPp('600', '560', '400', '15').conflict).toBe(false);
    expectRule(() => detectIndexConflictPp('600', '560', '400', '0'), 'CONFIG_INVALIDA', 'R35');
  });
});
