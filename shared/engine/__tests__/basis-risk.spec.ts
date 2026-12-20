import { basisRiskQuadrant, classifyBasisRisk, payoutPctAtLimits } from '../basis-risk';

const CELA_EEAC = {
  direction: 'SECA' as const,
  tiers: [
    { limitMm: '552.75', payoutPct: '25' },
    { limitMm: '442.20', payoutPct: '50' },
    { limitMm: '331.65', payoutPct: '100' },
  ],
};
const CELA_BAMBUCA = {
  direction: 'SECA' as const,
  tiers: [
    { limitMm: '534.75', payoutPct: '25' },
    { limitMm: '427.80', payoutPct: '50' },
    { limitMm: '320.85', payoutPct: '100' },
  ],
};
const QUIMINHA = {
  direction: 'EXCESSO' as const,
  tiers: [
    { limitMm: '405.58', payoutPct: '25' },
    { limitMm: '463.52', payoutPct: '50' },
    { limitMm: '521.46', payoutPct: '100' },
  ],
};

describe('Risco de base: estação de referência × estação vizinha (RN-88)', () => {
  it('usa os limites do contrato com comparação estrita (casos de referência)', () => {
    expect(payoutPctAtLimits('445.1', CELA_EEAC)).toBe('25');
    expect(payoutPctAtLimits('743.4', CELA_EEAC)).toBe('0');
    expect(payoutPctAtLimits('250', CELA_EEAC)).toBe('100');
    expect(payoutPctAtLimits('552.75', CELA_EEAC)).toBe('0');
    expect(payoutPctAtLimits('405.5', QUIMINHA)).toBe('0');
    expect(payoutPctAtLimits('405.6', QUIMINHA)).toBe('25');
    expect(payoutPctAtLimits('530', QUIMINHA)).toBe('100');
  });

  it('classifica os quatro quadrantes', () => {
    expect(basisRiskQuadrant('25', '25')).toBe('Q1');
    expect(basisRiskQuadrant('0', '25')).toBe('Q2');
    expect(basisRiskQuadrant('50', '0')).toBe('Q3');
    expect(basisRiskQuadrant('0', '0')).toBe('Q4');
  });

  it('conta, lista e calcula as taxas; épocas inválidas ficam fora', () => {
    const r = classifyBasisRisk(
      [
        { season: '2016/17', referenceRainfallMm: '445.1', neighbourRainfallMm: '480.0' },
        { season: '2013/14', referenceRainfallMm: '652.6', neighbourRainfallMm: '520.0' },
        { season: '1999/00', referenceRainfallMm: '743.4', neighbourRainfallMm: '760.0' },
        { season: '2024/25', referenceRainfallMm: '600.0', neighbourRainfallMm: null },
      ],
      CELA_EEAC,
      CELA_BAMBUCA,
    );
    expect(r.totalSeasons).toBe(3);
    expect(r.excludedSeasons).toEqual(['2024/25']);
    expect(r.quadrants).toEqual({ Q1: 1, Q2: 1, Q3: 0, Q4: 1 });
    expect(r.seasonsByQuadrant.Q2).toEqual(['2013/14']);
    expect(r.missedLossRatePct).toBe('50.0');
    expect(r.unsupportedPaymentRatePct).toBe('0.0');
    expect(r.agreementPct).toBe('66.7');
  });

  it('sem casos, as taxas ficam null em vez de inventar números', () => {
    const r = classifyBasisRisk([], CELA_EEAC, CELA_BAMBUCA);
    expect(r.missedLossRatePct).toBeNull();
    expect(r.agreementPct).toBeNull();
  });
});
