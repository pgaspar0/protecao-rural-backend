import {
  EngineRuleError,
  ProductSchemaConfig,
  ProductWindowConfig,
  evaluateWindow,
  evaluateEarlyAdvance,
  calculatePremium,
  buildExplanation,
  assertPlainLanguage,
  FORBIDDEN_CLIENT_TERMS,
  createVerificationReceipt,
  verifyVerificationReceipt,
  canonicalJson,
} from '../index';

describe('Pure Actuarial Engine (T01-T09: RN-07, RN-14, RN-32, RN-33, RN-56, RN-57, RN-60..63, RN-86, RN-89, RN-95, RN-96)', () => {
  const prodAWindow: ProductWindowConfig = {
    windowId: 'JANELA_UNICA',
    label: 'Campanha Principal Dez-Mar',
    startMonthDay: '12-01',
    endMonthDay: '03-31',
    weightPct: '100',
    direction: 'SECA',
    triggerT: '310.0',
    exitE: '185.0',
    curveMode: 'LINEAR',
    breakpoints: [
      { rainfallMm: '310.0', payoutPct: '0', severity: 'SEM_EVENTO' },
      { rainfallMm: '279.0', payoutPct: '24.8', severity: 'LEVE' },
      { rainfallMm: '248.0', payoutPct: '49.6', severity: 'MODERADA' },
      { rainfallMm: '216.0', payoutPct: '75.2', severity: 'SEVERA' },
      { rainfallMm: '185.0', payoutPct: '100', severity: 'MAXIMA' },
    ],
  };

  const prodAConfig: ProductSchemaConfig = {
    productCode: 'PROD_A_CUNENE',
    version: 1,
    inametParams: {
      regionName: 'Cunene — Ombadja e Cuanhama',
      climateZoneCode: 'R5',
      crop: 'Massango',
      agriculturalCalendar: 'Out-Mai',
      cycleDurationDays: 120,
      phenologicalPhases: ['Sementeira', 'Crescimento', 'Floração', 'Maturação'],
      climateRisk: 'Défice hídrico severo',
      relevantIndex: 'Precipitação Acumulada',
      mostSensitivePhase: 'Floração e enchimento de grão',
    },
    settlementModel: 'PARAMETRIC_AUTOMATIC',
    subscriptionStartMonthDay: '09-15',
    subscriptionEndMonthDay: '10-31',
    minCapitalKz: '20000',
    maxCapitalKz: '500000',
    loadingPct: '30',
    minRatePct: '5',
    maxRatePct: '20',
    defaultSubsidyPct: '60',
    windows: [prodAWindow],
    earlyPayout: {
      enabled: true,
      percentileKey: 'P95_RESTANTE',
      minElapsedDekads: 3,
    },
  };

  describe('T01-T04: Product A Reference Cases (RN-56, RN-57)', () => {
    it('computes exact Product A reference payouts to the Kwanza', () => {
      const r2010 = evaluateWindow(prodAWindow, [{ valueMm: '724.0', valid: true }], '100000');
      expect(r2010.indemnityKz).toBe('0');
      expect(r2010.triggered).toBe(false);
      expect(r2010.severityLabel).toBe('SEM_EVENTO');

      const r2012 = evaluateWindow(prodAWindow, [{ valueMm: '261.4', valid: true }], '100000');
      expect(r2012.indemnityKz).toBe('38880');
      expect(r2012.payoutPct).toBe('38.88');
      expect(r2012.severityLabel).toBe('MODERADA');

      const r2018 = evaluateWindow(prodAWindow, [{ valueMm: '195.3', valid: true }], '100000');
      expect(r2018.indemnityKz).toBe('91760');
      expect(r2018.payoutPct).toBe('91.76');
      expect(r2018.severityLabel).toBe('SEVERA');

      const rExit = evaluateWindow(prodAWindow, [{ valueMm: '185.0', valid: true }], '100000');
      expect(rExit.indemnityKz).toBe('100000');
      expect(rExit.severityLabel).toBe('MAXIMA');

      const rBelowExit = evaluateWindow(prodAWindow, [{ valueMm: '120.0', valid: true }], '100000');
      expect(rBelowExit.indemnityKz).toBe('100000');
      expect(rBelowExit.severityLabel).toBe('MAXIMA');

      const rTriggerExact = evaluateWindow(prodAWindow, [{ valueMm: '310.0', valid: true }], '100000');
      expect(rTriggerExact.indemnityKz).toBe('0');
      expect(rTriggerExact.triggered).toBe(false);

      const rTrunc = evaluateWindow(prodAWindow, [{ valueMm: '309.9', valid: true }], '100000');
      expect(rTrunc.indemnityKz).toBe('80');
      expect(rTrunc.severityLabel).toBe('LEVE');
    });
  });

  describe('T05: Rounding (ROUND_HALF_EVEN on R, ROUND_DOWN on Kz), RN-32 & RN-33', () => {
    it('applies ROUND_HALF_EVEN only at final R sum (261.25 -> 261.2, 261.35 -> 261.4) and ROUND_DOWN on fractional Kz', () => {
      const evenDown = evaluateWindow(
        prodAWindow,
        [
          { valueMm: '100.12', valid: true, isDaily: true },
          { valueMm: '161.13', valid: true, isDaily: true },
        ],
        '100000',
      );
      expect(evenDown.observedRainfallMm).toBe('261.2');

      const evenUp = evaluateWindow(
        prodAWindow,
        [
          { valueMm: '100.12', valid: true, isDaily: true },
          { valueMm: '161.23', valid: true, isDaily: true },
        ],
        '100000',
      );
      expect(evenUp.observedRainfallMm).toBe('261.4');
      expect(evenUp.indemnityKz).toBe('38880');

      // 77777 * 38.88 / 100 = 30239.6976 -> ROUND_DOWN => 30239
      const fracKz = evaluateWindow(prodAWindow, [{ valueMm: '261.4', valid: true }], '77777');
      expect(fracKz.indemnityKz).toBe('30239');
    });

    it('excludes < 0 and > 300 mm/day in multi-day series (RN-32) while accepting qualityFlag SIMULATED', () => {
      const obs = [
        ...Array.from({ length: 18 }, () => ({ valueMm: '10.0', qualityFlag: 'SIMULATED' as const })),
        { valueMm: '81.4', valid: true }, // sum of valid = 261.4
        { valueMm: '-5.0', valid: true }, // invalid RN-32
        { valueMm: '305.0', valid: true }, // invalid RN-32
      ];
      // 19 valid of 21 total => 90.48% >= 90%
      const res = evaluateWindow(prodAWindow, obs, '100000');
      expect(res.validDays).toBe(19);
      expect(res.excludedInvalidDays).toBe(2);
      expect(res.observedRainfallMm).toBe('261.4');
      expect(res.indemnityKz).toBe('38880');
    });

    it('throws EngineRuleError with rule RN-33 when valid coverage is below 90%', () => {
      const obs = Array.from({ length: 10 }, (_, idx) => ({
        valueMm: idx < 8 ? '20.0' : '-1.0',
        valid: true,
      }));
      try {
        evaluateWindow(prodAWindow, obs, '100000', '0', 10);
        fail('Expected RN-33 EngineRuleError');
      } catch (err) {
        expect(err).toBeInstanceOf(EngineRuleError);
        expect((err as EngineRuleError).code).toBe('DADOS_INSUFICIENTES');
        expect((err as EngineRuleError).rule).toBe('RN-33');
      }
    });
  });

  describe('T06: ESCALOES, EXCESSO, AMBOS & TRADITIONAL_INDEMNITY (RN-56, RN-86)', () => {
    const excessStepWindow: ProductWindowConfig = {
      ...prodAWindow,
      windowId: 'EXCESSO_CHUVA',
      direction: 'EXCESSO',
      triggerT: '600.0',
      exitE: '800.0',
      curveMode: 'ESCALOES',
      breakpoints: [
        { rainfallMm: '600.0', payoutPct: '25', severity: 'LEVE' },
        { rainfallMm: '700.0', payoutPct: '50', severity: 'MODERADA' },
        { rainfallMm: '800.0', payoutPct: '100', severity: 'MAXIMA' },
      ],
    };

    it('computes ESCALOES and EXCESSO direction accurately including exact breakpoint at T', () => {
      expect(evaluateWindow(excessStepWindow, [{ valueMm: '599.9', valid: true }], '100000').indemnityKz).toBe('0');
      const atT = evaluateWindow(excessStepWindow, [{ valueMm: '600.0', valid: true }], '100000');
      expect(atT.indemnityKz).toBe('25000');
      expect(atT.severityLabel).toBe('LEVE');

      const mid = evaluateWindow(excessStepWindow, [{ valueMm: '720.0', valid: true }], '100000');
      expect(mid.indemnityKz).toBe('50000');
      expect(mid.severityLabel).toBe('MODERADA');

      expect(evaluateWindow(excessStepWindow, [{ valueMm: '850.0', valid: true }], '100000').indemnityKz).toBe('100000');
    });

    it('computes SECA ESCALOES and LINEAR EXCESSO', () => {
      const secaStepWindow: ProductWindowConfig = {
        ...prodAWindow,
        curveMode: 'ESCALOES',
        breakpoints: [
          { rainfallMm: '310.0', payoutPct: '0', severity: 'SEM_EVENTO' },
          { rainfallMm: '263.5', payoutPct: '25', severity: 'LEVE' },
          { rainfallMm: '217.0', payoutPct: '50', severity: 'MODERADA' },
          { rainfallMm: '185.0', payoutPct: '100', severity: 'MAXIMA' },
        ],
      };
      expect(evaluateWindow(secaStepWindow, [{ valueMm: '250.0', valid: true }], '100000').indemnityKz).toBe('25000');
      expect(evaluateWindow(secaStepWindow, [{ valueMm: '217.0', valid: true }], '100000').indemnityKz).toBe('50000');

      const excessLinear: ProductWindowConfig = {
        ...excessStepWindow,
        curveMode: 'LINEAR',
        breakpoints: [
          { rainfallMm: '600.0', payoutPct: '0', severity: 'SEM_EVENTO' },
          { rainfallMm: '800.0', payoutPct: '100', severity: 'MAXIMA' },
        ],
      };
      expect(evaluateWindow(excessLinear, [{ valueMm: '700.0', valid: true }], '100000').indemnityKz).toBe('50000');
    });

    it('evaluates AMBOS dual-limit windows on drought, normal zone, and excess rain', () => {
      const ambosWindow: ProductWindowConfig = {
        ...prodAWindow,
        windowId: 'DUPLO_LIMITE',
        direction: 'AMBOS',
        triggerT: '310.0',
        exitE: '185.0',
        excessTriggerT: '600.0',
        excessExitE: '800.0',
        curveMode: 'LINEAR',
        breakpoints: [
          { rainfallMm: '310.0', payoutPct: '0', severity: 'SEM_EVENTO', directionSide: 'SECA' },
          { rainfallMm: '247.5', payoutPct: '50', severity: 'MODERADA', directionSide: 'SECA' },
          { rainfallMm: '185.0', payoutPct: '100', severity: 'MAXIMA', directionSide: 'SECA' },
          { rainfallMm: '600.0', payoutPct: '0', severity: 'SEM_EVENTO', directionSide: 'EXCESSO' },
          { rainfallMm: '700.0', payoutPct: '50', severity: 'MODERADA', directionSide: 'EXCESSO' },
          { rainfallMm: '800.0', payoutPct: '100', severity: 'MAXIMA', directionSide: 'EXCESSO' },
        ],
      };
      expect(evaluateWindow(ambosWindow, [{ valueMm: '247.5', valid: true }], '100000').indemnityKz).toBe('50000');
      expect(evaluateWindow(ambosWindow, [{ valueMm: '450.0', valid: true }], '100000').indemnityKz).toBe('0');
      expect(evaluateWindow(ambosWindow, [{ valueMm: '700.0', valid: true }], '100000').indemnityKz).toBe('50000');
    });

    it('applies TRADITIONAL_INDEMNITY deductible with ROUND_DOWN floored at 0', () => {
      const tradRes = evaluateWindow(
        prodAWindow,
        [{ valueMm: '195.3', valid: true }],
        '100000',
        '0',
        undefined,
        { settlementModel: 'TRADITIONAL_INDEMNITY', deductiblePct: '10', evaluatedLossKz: '45000.9' },
      );
      expect(tradRes.indemnityKz).toBe('35000');

      const zeroFloor = evaluateWindow(
        prodAWindow,
        [{ valueMm: '195.3', valid: true }],
        '100000',
        '0',
        undefined,
        { settlementModel: 'TRADITIONAL_INDEMNITY', deductiblePct: '20', evaluatedLossKz: '15000' },
      );
      expect(zeroFloor.indemnityKz).toBe('0');
    });

    it('clamps out-of-range LINEAR breakpoints to [exitE, triggerT] for SECA and [triggerT, exitE] for EXCESSO', () => {
      const secaOutOfRange: ProductWindowConfig = {
        ...prodAWindow,
        breakpoints: [
          { rainfallMm: '350.0', payoutPct: '0', severity: 'SEM_EVENTO' },
          { rainfallMm: '150.0', payoutPct: '100', severity: 'MAXIMA' },
        ],
      };
      // At r = 310.0 -> 0%; at r = 247.5 (midpoint of [185, 310]) -> 50% (50000 Kz)
      expect(evaluateWindow(secaOutOfRange, [{ valueMm: '310.0', valid: true }], '100000').indemnityKz).toBe('0');
      expect(evaluateWindow(secaOutOfRange, [{ valueMm: '247.5', valid: true }], '100000').indemnityKz).toBe('50000');

      const excessOutOfRange: ProductWindowConfig = {
        ...excessStepWindow,
        curveMode: 'LINEAR',
        breakpoints: [
          { rainfallMm: '500.0', payoutPct: '0', severity: 'SEM_EVENTO' },
          { rainfallMm: '900.0', payoutPct: '100', severity: 'MAXIMA' },
        ],
      };
      expect(evaluateWindow(excessOutOfRange, [{ valueMm: '600.0', valid: true }], '100000').indemnityKz).toBe('0');
      expect(evaluateWindow(excessOutOfRange, [{ valueMm: '700.0', valid: true }], '100000').indemnityKz).toBe('50000');
    });
  });

  describe('T07: Early Guaranteed Payout (RN-95)', () => {
    it('computes RN-95 advance (48000 Kz) and deducts it from final settlement (43760 Kz)', () => {
      const adv = evaluateEarlyAdvance(prodAWindow, '120.0', '130.0', '100000', '0', '2019-02-D2');
      expect(adv.triggered).toBe(true);
      expect(adv.maxPossibleMm).toBe('250.0');
      expect(adv.guaranteedPct).toBe('48');
      expect(adv.grossGuaranteedKz).toBe('48000');
      expect(adv.advancePayableKz).toBe('48000');
      expect(adv.ruleCode).toBe('RN-95');

      const finalRes = evaluateWindow(prodAWindow, [{ valueMm: '195.3', valid: true }], '100000', '48000');
      expect(finalRes.indemnityKz).toBe('91760');
      expect(finalRes.netPayableKz).toBe('43760');
    });

    it('never produces negative net payable when late rain reduces final indemnity below alreadyPaidKz', () => {
      const lateRain = evaluateWindow(prodAWindow, [{ valueMm: '320.0', valid: true }], '100000', '48000');
      expect(lateRain.indemnityKz).toBe('0');
      expect(lateRain.netPayableKz).toBe('0');
    });

    it('returns triggered: false for EXCESSO direction in evaluateEarlyAdvance', () => {
      const excessWin: ProductWindowConfig = {
        ...prodAWindow,
        direction: 'EXCESSO',
        triggerT: '600.0',
        exitE: '800.0',
      };
      const adv = evaluateEarlyAdvance(excessWin, '550.0', '150.0', '100000', '0', '2024-02-D2');
      expect(adv.triggered).toBe(false);
      expect(adv.advancePayableKz).toBe('0');
    });

    it('supports ESCALOES in evaluateEarlyAdvance and handles non-triggering maxPossible >= T', () => {
      const secaStepWindow: ProductWindowConfig = {
        ...prodAWindow,
        curveMode: 'ESCALOES',
        breakpoints: [
          { rainfallMm: '310.0', payoutPct: '0', severity: 'SEM_EVENTO' },
          { rainfallMm: '263.5', payoutPct: '25', severity: 'LEVE' },
          { rainfallMm: '217.0', payoutPct: '50', severity: 'MODERADA' },
          { rainfallMm: '185.0', payoutPct: '100', severity: 'MAXIMA' },
        ],
      };
      const stepAdv = evaluateEarlyAdvance(secaStepWindow, '120.0', '130.0', '100000', '0', '2019-02-D2');
      expect(stepAdv.triggered).toBe(true);
      expect(stepAdv.advancePayableKz).toBe('25000');

      const noAdv = evaluateEarlyAdvance(prodAWindow, '200.0', '130.0', '100000', '0', '2019-02-D2');
      expect(noAdv.triggered).toBe(false);
      expect(noAdv.advancePayableKz).toBe('0');
    });
  });

  describe('T08: Cryptographic Receipt & Independent Verifier (RN-96)', () => {
    it('generates verifiable SHA-256 receipt, preserves hash across JSON round-trip, and detects tampering', () => {
      const receipt = createVerificationReceipt({
        policyNumber: 'NS-PAR-2026-000001',
        productCode: 'PROD_A_CUNENE',
        productVersion: 1,
        capitalKz: '100000',
        windowConfig: prodAWindow,
        settlementPhase: 'FINAL_SETTLEMENT',
        alreadyPaidKz: '0',
        observations: [{ valueMm: '195.3', valid: true }],
        sourceCode: 'FONTE_COMBINADA_NACIONAL',
        datasetVersion: 'v3.0-2026',
        rawFileSha256: 'abc123',
        ruleCodesApplied: ['RN-50', 'RN-56', 'RN-57'],
      });

      expect(verifyVerificationReceipt(receipt)).toEqual({
        hashValid: true,
        mathValid: true,
        recomputedIndemnityKz: '91760',
        discrepancyKz: '0',
      });

      const roundTripped = JSON.parse(JSON.stringify(receipt));
      expect(verifyVerificationReceipt(roundTripped).hashValid).toBe(true);
      expect(canonicalJson({ b: 1, a: 2, u: undefined })).toBe('{"a":2,"b":1}');

      const tamperedIndemnity = { ...receipt, indemnityKz: '99999' };
      const resTampered = verifyVerificationReceipt(tamperedIndemnity);
      expect(resTampered.hashValid).toBe(false);
      expect(resTampered.mathValid).toBe(false);

      const tamperedCapital = { ...receipt, capitalKz: '200000' };
      expect(verifyVerificationReceipt(tamperedCapital).hashValid).toBe(false);

      const tamperedObs = { ...receipt, observations: [{ valueMm: '250.0', valid: true }] };
      expect(verifyVerificationReceipt(tamperedObs).hashValid).toBe(false);

      const tamperedHash = { ...receipt, receiptHash: '0'.repeat(64) };
      expect(verifyVerificationReceipt(tamperedHash)).toEqual({
        hashValid: false,
        mathValid: true,
        recomputedIndemnityKz: '91760',
        discrepancyKz: '0',
      });
    });

    it('supports ADVANCE receipt creation and verification', () => {
      const advReceipt = createVerificationReceipt({
        policyNumber: 'NS-PAR-2026-000002',
        productCode: 'PROD_A_CUNENE',
        productVersion: 1,
        capitalKz: '100000',
        windowConfig: prodAWindow,
        settlementPhase: 'ADVANCE',
        alreadyPaidKz: '0',
        dekadKey: '2019-02-D2',
        accumulatedMm: '120.0',
        p95RemainingMm: '130.0',
        observations: [{ valueMm: '120.0', valid: true }],
        sourceCode: 'FONTE_COMBINADA_NACIONAL',
        datasetVersion: 'v3.0-2026',
        rawFileSha256: 'abc123',
        ruleCodesApplied: ['RN-95'],
      });
      expect(verifyVerificationReceipt(advReceipt)).toEqual({
        hashValid: true,
        mathValid: true,
        recomputedIndemnityKz: '48000',
        discrepancyKz: '0',
      });

      const malformed = verifyVerificationReceipt({} as unknown as typeof advReceipt);
      expect(malformed.hashValid).toBe(false);
      expect(malformed.mathValid).toBe(false);
    });

    it('creates TRADITIONAL_INDEMNITY receipt and detects tampering on deductiblePct, settlementModel, and evaluatedLossKz', () => {
      const tradReceipt = createVerificationReceipt({
        policyNumber: 'NS-PAR-2026-000003',
        productCode: 'PROD_TRAD',
        productVersion: 1,
        capitalKz: '100000',
        windowConfig: prodAWindow,
        settlementPhase: 'FINAL_SETTLEMENT',
        alreadyPaidKz: '0',
        observations: [{ valueMm: '195.3', valid: true }],
        settlementModel: 'TRADITIONAL_INDEMNITY',
        deductiblePct: '10',
        evaluatedLossKz: '45000',
        sourceCode: 'FONTE_COMBINADA_NACIONAL',
        datasetVersion: 'v3.0-2026',
        rawFileSha256: 'abc123',
        ruleCodesApplied: ['RN-56', 'RN-57'],
      });

      expect(verifyVerificationReceipt(tradReceipt)).toEqual({
        hashValid: true,
        mathValid: true,
        recomputedIndemnityKz: '35000',
        discrepancyKz: '0',
      });

      const tamperedDeductible = verifyVerificationReceipt({
        ...tradReceipt,
        deductiblePct: '5',
      });
      expect(tamperedDeductible.hashValid).toBe(false);
      expect(tamperedDeductible.mathValid).toBe(false);
      expect(tamperedDeductible.recomputedIndemnityKz).toBe('40000');
      expect(tamperedDeductible.discrepancyKz).toBe('5000');

      const tamperedModel = verifyVerificationReceipt({
        ...tradReceipt,
        settlementModel: 'PARAMETRIC_AUTOMATIC',
      });
      expect(tamperedModel.hashValid).toBe(false);
      expect(tamperedModel.mathValid).toBe(false);
      expect(tamperedModel.recomputedIndemnityKz).toBe('91760');

      const tamperedLoss = verifyVerificationReceipt({
        ...tradReceipt,
        evaluatedLossKz: '60000',
      });
      expect(tamperedLoss.hashValid).toBe(false);
      expect(tamperedLoss.mathValid).toBe(false);
      expect(tamperedLoss.recomputedIndemnityKz).toBe('50000');
    });
  });

  describe('T09: Pricing (RN-07, RN-60..63) & Two-Layer Plain Language (RN-89)', () => {
    it('calculates Product A premium (12900 / 7740 / 5160, 8 em 44), severity table, clamping, and RN-07 bounds', () => {
      // 8 payouts out of 44 summing to 436.6153846153846% => pureRate = 9.9230769%, * 1.30 = 12.90%
      const historicalPayoutPcts = [
        '100', '91.76', '60', '50', '45', '38.88', '30', '20.9753846153846',
        ...Array.from({ length: 36 }, () => '0'),
      ];
      const quote = calculatePremium(prodAConfig, historicalPayoutPcts, '100000', '60');
      expect(quote.finalRatePct).toBe('12.90');
      expect(quote.totalPremiumKz).toBe('12900');
      expect(quote.sponsorShareKz).toBe('7740');
      expect(quote.farmerShareKz).toBe('5160');
      expect(quote.historicalTriggerCount).toBe(8);
      expect(quote.historicalTotalYears).toBe(44);
      expect(quote.worstYearLossKz).toBe('100000');
      expect(quote.severityTable.map((r) => r.severity)).toEqual(['LEVE', 'MODERADA', 'SEVERA', 'MAXIMA']);

      // Clamping floor (5%) and ceiling (20%)
      const lowQuote = calculatePremium(prodAConfig, Array.from({ length: 44 }, () => '0'), '100000');
      expect(lowQuote.finalRatePct).toBe('5.00');
      expect(lowQuote.totalPremiumKz).toBe('5000');

      const highQuote = calculatePremium(prodAConfig, Array.from({ length: 44 }, () => '50'), '100000');
      expect(highQuote.finalRatePct).toBe('20.00');
      expect(highQuote.totalPremiumKz).toBe('20000');

      // RN-07 out-of-bounds capital
      expect(() => calculatePremium(prodAConfig, historicalPayoutPcts, '5000')).toThrow(EngineRuleError);
      try {
        calculatePremium(prodAConfig, historicalPayoutPcts, '600000');
        fail('Expected RN-07 error');
      } catch (err) {
        expect((err as EngineRuleError).rule).toBe('RN-07');
      }
    });

    it('enforces plain-language blocklist on client summary and rejects forbidden terms (RN-89)', () => {
      const exp = buildExplanation({
        crop: 'massango',
        direction: 'SECA',
        observedMm: '195.3',
        triggerMm: '310.0',
        exitMm: '185.0',
        indemnityKz: '91760',
        capitalKz: '100000',
        ruleCodes: ['RN-56', 'RN-57'],
        sourceCode: 'FONTE_COMBINADA_NACIONAL',
        datasetHash: 'abc123',
      });

      for (const forbidden of FORBIDDEN_CLIENT_TERMS) {
        expect(exp.summary.toLowerCase()).not.toContain(forbidden);
      }
      expect(exp.calculation.rules).toContain('RN-56');

      for (const term of [
        'Limiar atingido',
        'Indicadores de seca',
        'Sinistro aprovado',
        'Eventos extremos',
        'LÍMIAR',
        'Indicadores',
        'SINISTRO',
        'Eventos',
      ]) {
        expect(() => assertPlainLanguage(term)).toThrow(EngineRuleError);
        try {
          assertPlainLanguage(term);
        } catch (err) {
          expect((err as EngineRuleError).rule).toBe('RN-89');
        }
      }

      // Modes QUOTE, MONITORING, ADVANCE, and EXCESSO must also pass blocklist
      for (const mode of ['QUOTE', 'MONITORING', 'ADVANCE', 'FINAL_SETTLEMENT'] as const) {
        const res = buildExplanation({
          mode,
          crop: 'milho',
          direction: mode === 'FINAL_SETTLEMENT' ? 'EXCESSO' : 'SECA',
          observedMm: '400.0',
          accumulatedMm: '120.0',
          p95RemainingMm: '130.0',
          maxPossibleMm: '250.0',
          triggerMm: '310.0',
          exitMm: '185.0',
          indemnityKz: '0',
          capitalKz: '100000',
          historicalTriggerCount: 8,
          historicalTotalYears: 44,
          farmerShareKz: '5160',
          ruleCodes: ['RN-89'],
          sourceCode: 'CHIRPS_V3_FINAL',
          datasetHash: 'def456',
        });
        for (const forbidden of FORBIDDEN_CLIENT_TERMS) {
          expect(res.summary.toLowerCase()).not.toContain(forbidden);
        }
      }

      expect(() =>
        buildExplanation({
          crop: 'massango',
          direction: 'SECA',
          triggerMm: '310.0',
          exitMm: '185.0',
          indemnityKz: '0',
          capitalKz: '100000',
          ruleCodes: ['RN-89'],
          sourceCode: 'CHIRPS_V3_FINAL',
          datasetHash: 'def456',
          customSummaryOverride: 'O limiar foi ultrapassado.',
        }),
      ).toThrow(EngineRuleError);
    });
  });
});
