import Decimal from 'decimal.js';
import { EngineRuleError } from './types';

/**
 * Risco de base (RN-88): compara o que a estação de referência paga com o que a estação vizinha pagaria na
 * mesma época, usando a vizinha como aproximação da chuva na lavra. Função pura, sem I/O.
 *
 *   Q1: referência paga e vizinha pagaria   (acerto)
 *   Q2: referência não paga e vizinha pagaria (possível perda sem pagamento: vai ao Operador)
 *   Q3: referência paga e vizinha não pagaria (pagamento sem perda provável: só assinalado; o contrato paga)
 *   Q4: nenhuma paga                          (acerto)
 *
 * Limite: chuva noutro ponto não é perda medida na lavra. É um indicador do risco de base, não uma prova.
 */
export type BasisRiskQuadrant = 'Q1' | 'Q2' | 'Q3' | 'Q4';

export interface StationTierLimits {
  direction: 'SECA' | 'EXCESSO';
  /** Limites em mm do contrato da estação (os mesmos que decidem o pagamento), com a percentagem a pagar. */
  tiers: { limitMm: string; payoutPct: string }[];
}

export interface BasisRiskSeasonInput {
  season: string;
  /** `null` quando a época não é válida (dados em falta): fica fora da contagem. */
  referenceRainfallMm: string | null;
  neighbourRainfallMm: string | null;
}

export interface BasisRiskSeasonResult {
  season: string;
  referenceRainfallMm: string;
  neighbourRainfallMm: string;
  referencePayoutPct: string;
  neighbourPayoutPct: string;
  quadrant: BasisRiskQuadrant;
}

export interface BasisRiskSummary {
  totalSeasons: number;
  excludedSeasons: string[];
  quadrants: Record<BasisRiskQuadrant, number>;
  seasonsByQuadrant: Record<BasisRiskQuadrant, string[]>;
  /** Q2 ÷ (Q1 + Q2): das épocas em que a vizinha pagaria, quantas a referência não pagou. `null` sem casos. */
  missedLossRatePct: string | null;
  /** Q3 ÷ (Q1 + Q3): dos pagamentos da referência, quantos a vizinha não acompanharia. `null` sem casos. */
  unsupportedPaymentRatePct: string | null;
  /** (Q1 + Q4) ÷ total. */
  agreementPct: string | null;
  seasons: BasisRiskSeasonResult[];
}

function dec(value: string, field: string): Decimal {
  try {
    const d = new Decimal(value);
    if (!d.isFinite()) throw new Error('not finite');
    return d;
  } catch {
    throw new EngineRuleError('VALOR_INVALIDO', `Valor inválido em ${field}: ${value}.`, 'RN-88');
  }
}

/** Percentagem a pagar com os limites em mm do contrato (comparação estrita, Anexo A.5). */
export function payoutPctAtLimits(rainfallMm: string, limits: StationTierLimits): string {
  const r = dec(rainfallMm, 'rainfallMm');
  let best = new Decimal(0);
  for (const t of limits.tiers) {
    const limit = dec(t.limitMm, 'limitMm');
    const hit = limits.direction === 'SECA' ? r.lt(limit) : r.gt(limit);
    const pct = dec(t.payoutPct, 'payoutPct');
    if (hit && pct.gt(best)) best = pct;
  }
  return best.toString();
}

export function basisRiskQuadrant(referencePayoutPct: string, neighbourPayoutPct: string): BasisRiskQuadrant {
  const ref = dec(referencePayoutPct, 'referencePayoutPct').gt(0);
  const nb = dec(neighbourPayoutPct, 'neighbourPayoutPct').gt(0);
  if (ref && nb) return 'Q1';
  if (!ref && nb) return 'Q2';
  if (ref && !nb) return 'Q3';
  return 'Q4';
}

function ratePct(num: number, den: number): string | null {
  if (den === 0) return null;
  return new Decimal(num).mul(100).div(den).toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1);
}

export function classifyBasisRisk(
  seasons: BasisRiskSeasonInput[],
  referenceLimits: StationTierLimits,
  neighbourLimits: StationTierLimits,
): BasisRiskSummary {
  const quadrants: Record<BasisRiskQuadrant, number> = { Q1: 0, Q2: 0, Q3: 0, Q4: 0 };
  const seasonsByQuadrant: Record<BasisRiskQuadrant, string[]> = { Q1: [], Q2: [], Q3: [], Q4: [] };
  const excludedSeasons: string[] = [];
  const results: BasisRiskSeasonResult[] = [];

  for (const s of seasons) {
    if (s.referenceRainfallMm === null || s.neighbourRainfallMm === null) {
      excludedSeasons.push(s.season);
      continue;
    }
    const referencePayoutPct = payoutPctAtLimits(s.referenceRainfallMm, referenceLimits);
    const neighbourPayoutPct = payoutPctAtLimits(s.neighbourRainfallMm, neighbourLimits);
    const quadrant = basisRiskQuadrant(referencePayoutPct, neighbourPayoutPct);
    quadrants[quadrant] += 1;
    seasonsByQuadrant[quadrant].push(s.season);
    results.push({
      season: s.season,
      referenceRainfallMm: s.referenceRainfallMm,
      neighbourRainfallMm: s.neighbourRainfallMm,
      referencePayoutPct,
      neighbourPayoutPct,
      quadrant,
    });
  }

  const total = results.length;
  return {
    totalSeasons: total,
    excludedSeasons,
    quadrants,
    seasonsByQuadrant,
    missedLossRatePct: ratePct(quadrants.Q2, quadrants.Q1 + quadrants.Q2),
    unsupportedPaymentRatePct: ratePct(quadrants.Q3, quadrants.Q1 + quadrants.Q3),
    agreementPct: ratePct(quadrants.Q1 + quadrants.Q4, total),
    seasons: results,
  };
}
