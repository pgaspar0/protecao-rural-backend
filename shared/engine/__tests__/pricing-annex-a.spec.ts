import {
  EngineRuleError,
  PricingParamsConfig,
  ProductSchemaConfig,
  calculatePremium,
} from '../index';

/**
 * Anexo A.3 (R14–R20) e exemplo A.8 (R45).
 * 2 ha de milho a 250 000 Kz/ha → capital 500 000 Kz; 30 anos com 3 × 25% e 1 × 50%.
 */
describe('Prémio em 4 camadas (Anexo A.3, R14–R20) e exemplo R45', () => {
  const annexParams: PricingParamsConfig = {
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

  const config = (params: Partial<PricingParamsConfig> = {}): ProductSchemaConfig =>
    ({
      productCode: 'TESTE_ANEXO_A',
      version: 1,
      minCapitalKz: '1000',
      maxCapitalKz: '10000000',
      loadingPct: '30',
      minRatePct: '5',
      maxRatePct: '20',
      defaultSubsidyPct: '0',
      windows: [],
      pricingParams: { ...annexParams, ...params },
    }) as unknown as ProductSchemaConfig;

  const r45Series = ['25', '25', '25', '50', ...Array.from({ length: 26 }, () => '0')];

  it('R45: PE 4,17%, σ 11,33%, frequência 4/30, PP 20 833, taxa 10,1%', () => {
    const q = calculatePremium(config(), r45Series, '500000');
    const b = q.breakdown!;

    expect(q.pricingModel).toBe('ANEXO_A_4_CAMADAS');
    expect(b.expectedLossPct).toBe('4.17');
    expect(b.sigmaPct).toBe('11.33');
    expect(q.historicalTriggerCount).toBe(4);
    expect(q.historicalTotalYears).toBe(30);
    expect(b.lambda).toBe('0.30');
    expect(b.expensesPct).toBe('25.00');
    expect(b.purePremiumKz).toBe('20833');
    expect(b.commercialRatePct).toBe('10.09');
    expect(q.sellable).toBe(true);
  });

  it('R45: PR e PC com σ exacto (37 835 e 50 446); o Anexo mostra 37 833 e 50 444 por arredondar σ antes', () => {
    // σ exacto = 11,3346…%; PR = 500 000 × (4,1667% + 0,30 × 11,3346%) = 37 835,2 → 37 835 (ROUND_DOWN).
    // PC = 37 835,2 ÷ 0,75 = 50 446,9 → 50 446 (ROUND_DOWN, regra 6).
    // O Anexo chega a 37 833 com σ ≈ 11,333%. A diferença (2–3 Kz) vem só do arredondamento intermédio.
    const b = calculatePremium(config(), r45Series, '500000').breakdown!;
    expect(b.riskPremiumKz).toBe('37835');
    expect(b.commercialPremiumKz).toBe('50446');
    expect(b.totalPremiumKz).toBe('50446');
    expect(Math.abs(Number(b.riskPremiumKz) - 37833)).toBeLessThanOrEqual(3);
    expect(Math.abs(Number(b.commercialPremiumKz) - 50444)).toBeLessThanOrEqual(3);
  });

  it('R15: λ agravado (0,40) com série < 30 anos ou preenchida por satélite', () => {
    const satellite = calculatePremium(config(), r45Series, '500000', undefined, {
      seriesFilledBySatellite: true,
    }).breakdown!;
    expect(satellite.lambda).toBe('0.40');
    expect(satellite.seriesFilledBySatellite).toBe(true);
    // PR = 500 000 × (4,1667% + 0,40 × 11,3346%) = 43 502,5
    expect(satellite.riskPremiumKz).toBe('43502');

    const short = calculatePremium(config(), r45Series.slice(0, 25), '500000').breakdown!;
    expect(short.seriesYears).toBe(25);
    expect(short.lambda).toBe('0.40');
  });

  it('R18: acima de 12% não vende, e a taxa NÃO é cortada', () => {
    const risky = ['50', '50', '25', '25', '25', '100', ...Array.from({ length: 24 }, () => '0')];
    const q = calculatePremium(config(), risky, '500000');
    expect(q.sellable).toBe(false);
    expect(q.breakdown!.sellable).toBe(false);
    expect(Number(q.breakdown!.commercialRatePct)).toBeGreaterThan(12);
    expect(q.finalRatePct).toBe(q.breakdown!.commercialRatePct);
    expect(q.breakdown!.blockedReason).toMatch(/acima do máximo de 12\.00%/);
  });

  it('R17 e R19: impostos somam ao PC e o prémio mínimo aplica-se ao total', () => {
    const withTaxes = calculatePremium(config({ taxesPct: '2' }), r45Series, '500000').breakdown!;
    expect(withTaxes.taxesKz).toBe('1008'); // 2% de 50 446,9 → 1 008,9 → 1 008
    expect(withTaxes.totalPremiumKz).toBe('51454');

    const zeroRisk = Array.from({ length: 30 }, () => '0');
    const minimum = calculatePremium(config({ minPremiumKz: '2500' }), zeroRisk, '500000');
    expect(minimum.breakdown!.commercialPremiumKz).toBe('0');
    expect(minimum.breakdown!.minPremiumApplied).toBe(true);
    expect(minimum.totalPremiumKz).toBe('2500');
  });

  it('o subsídio do patrocinador reparte o prémio total (PT)', () => {
    const q = calculatePremium(config(), r45Series, '500000', '60');
    expect(q.totalPremiumKz).toBe('50446');
    expect(q.sponsorShareKz).toBe('30267'); // 60% de 50 446 = 30 267,6 → 30 267
    expect(q.farmerShareKz).toBe('20179');
  });

  it('R7: série com menos de 20 anos é recusada', () => {
    try {
      calculatePremium(config(), r45Series.slice(0, 19), '500000');
      fail('Esperava HISTORICO_INSUFICIENTE');
    } catch (err) {
      expect(err).toBeInstanceOf(EngineRuleError);
      expect((err as EngineRuleError).code).toBe('HISTORICO_INSUFICIENTE');
      expect((err as EngineRuleError).rule).toBe('R7');
    }
  });

  it('R20: grava a versão dos parâmetros e recusa parâmetros inválidos', () => {
    expect(calculatePremium(config(), r45Series, '500000').breakdown!.pricingParamsVersion).toBe(
      'tarifa-anexo-a-v1',
    );
    expect(() => calculatePremium(config({ marginPct: '80' }), r45Series, '500000')).toThrow(
      EngineRuleError,
    );
    expect(() => calculatePremium(config({ lambdaUncertain: '0.10' }), r45Series, '500000')).toThrow(
      EngineRuleError,
    );
  });

  it('sem pricingParams mantém o modelo antigo (versões já publicadas, R43)', () => {
    const legacy = { ...config(), pricingParams: undefined } as ProductSchemaConfig;
    const q = calculatePremium(legacy, r45Series, '500000');
    expect(q.pricingModel).toBe('CARREGAMENTO_SIMPLES');
    expect(q.breakdown).toBeUndefined();
    expect(q.sellable).toBe(true);
    expect(q.finalRatePct).toBe('5.42'); // 4,17% × 1,30
    expect(q.totalPremiumKz).toBe('27100');
  });
});
