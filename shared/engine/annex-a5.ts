import Decimal from 'decimal.js';
import { EngineRuleError, IndexTier, SeverityLabel } from './types';

/**
 * Anexo A.5: índice I em % da chuva normal e escalões de pagamento.
 *
 *   I = 100 × R ÷ N   (R = chuva medida na janela, N = chuva normal da janela, ambos em mm)
 *
 * Regra dos limites exactos (R28), igual para os dois lados:
 *   o limite exacto fica no escalão que paga MENOS.
 *   - Seca:    paga o escalão quando I < limite  (I = 75,0 → 0%;   I = 74,9 → 25%).
 *   - Excesso: paga o escalão quando I > limite  (I = 140,0 → 0%;  I = 140,1 → 25%).
 *
 * I é arredondado a 1 casa decimal com ROUND_HALF_EVEN antes de se comparar com os limites,
 * para que o valor mostrado ao agricultor seja exactamente o valor que decide (RN-57, RN-89).
 */

const ZERO = new Decimal(0);
const HUNDRED = new Decimal(100);

/** Tabela A.5 da seca: 75–60% → 25%, 60–45% → 50%, abaixo de 45% → 100%. */
export const ANNEX_A5_DROUGHT_TIERS: readonly IndexTier[] = Object.freeze([
  { limitPct: '75', payoutPct: '25', severity: 'LEVE' },
  { limitPct: '60', payoutPct: '50', severity: 'MODERADA' },
  { limitPct: '45', payoutPct: '100', severity: 'SEVERA' },
]);

/** Tabela A.5 do excesso: 140–160% → 25%, 160–180% → 50%, acima de 180% → 100%. */
export const ANNEX_A5_EXCESS_TIERS: readonly IndexTier[] = Object.freeze([
  { limitPct: '140', payoutPct: '25', severity: 'LEVE' },
  { limitPct: '160', payoutPct: '50', severity: 'MODERADA' },
  { limitPct: '180', payoutPct: '100', severity: 'SEVERA' },
]);

/** R35/R42: diferença entre fontes, em pontos percentuais de I, a partir da qual o caso vai ao Operador. */
export const ANNEX_SOURCE_CONFLICT_PP = '10';

export interface IndexTierOutcome {
  indexPct: string;
  payoutPct: string;
  severityLabel: SeverityLabel;
  /** Limite do escalão que pagou (em % da normal), ou null quando não paga. */
  tierLimitPct: string | null;
}

export interface IndexConflictResult {
  conflict: boolean;
  decisionIndexPct: string;
  confirmationIndexPct: string;
  differencePp: string;
  thresholdPp: string;
}

function dec(value: string, field: string, rule: string): Decimal {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new EngineRuleError('CONFIG_INVALIDA', `Campo numérico obrigatório inválido: ${field}.`, rule);
  }
  let parsed: Decimal;
  try {
    parsed = new Decimal(value.trim());
  } catch {
    throw new EngineRuleError('CONFIG_INVALIDA', `Valor decimal inválido em ${field}: ${value}.`, rule);
  }
  if (!parsed.isFinite()) {
    throw new EngineRuleError('CONFIG_INVALIDA', `Valor não finito em ${field}.`, rule);
  }
  return parsed;
}

/** I = 100 × R ÷ N, arredondado a 1 casa (ROUND_HALF_EVEN) só no fim. */
export function computeIndexPct(rainfallMm: string, normalMm: string): string {
  const r = dec(rainfallMm, 'rainfallMm', 'R28');
  const n = dec(normalMm, 'normalMm', 'R28');
  if (n.lte(ZERO)) {
    throw new EngineRuleError('CONFIG_INVALIDA', 'A chuva normal da janela tem de ser positiva.', 'R28');
  }
  if (r.lt(ZERO)) {
    throw new EngineRuleError('VALOR_INVALIDO', 'A chuva medida não pode ser negativa.', 'R28');
  }
  return r.mul(HUNDRED).div(n).toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1);
}

/**
 * Valida e ordena os escalões do mais leve para o mais grave.
 * Seca: limites a descer (75 → 60 → 45). Excesso: limites a subir (140 → 160 → 180).
 * O pagamento tem de crescer com a gravidade.
 */
function parseTiers(
  tiers: readonly IndexTier[],
  direction: 'SECA' | 'EXCESSO',
): { limit: Decimal; payout: Decimal; tier: IndexTier }[] {
  if (!Array.isArray(tiers) || tiers.length === 0) {
    throw new EngineRuleError('CONFIG_INVALIDA', 'A tabela de escalões (A.5) está vazia.', 'R28');
  }
  const parsed = tiers.map((tier, i) => {
    const limit = dec(tier.limitPct, `indexTiers[${i}].limitPct`, 'R28');
    const payout = dec(tier.payoutPct, `indexTiers[${i}].payoutPct`, 'R28');
    if (limit.lte(ZERO)) {
      throw new EngineRuleError('CONFIG_INVALIDA', `Limite não positivo em indexTiers[${i}].`, 'R28');
    }
    if (payout.lte(ZERO) || payout.gt(HUNDRED)) {
      throw new EngineRuleError('CONFIG_INVALIDA', `Pagamento fora de ]0, 100] em indexTiers[${i}].`, 'R28');
    }
    return { limit, payout, tier };
  });

  parsed.sort((a, b) => (direction === 'SECA' ? b.limit.cmp(a.limit) : a.limit.cmp(b.limit)));

  for (let i = 1; i < parsed.length; i += 1) {
    if (parsed[i].limit.eq(parsed[i - 1].limit)) {
      throw new EngineRuleError('CONFIG_INVALIDA', 'Dois escalões com o mesmo limite.', 'R28');
    }
    if (parsed[i].payout.lte(parsed[i - 1].payout)) {
      throw new EngineRuleError(
        'CONFIG_INVALIDA',
        'O pagamento tem de crescer com a gravidade do escalão.',
        'R28',
      );
    }
  }

  if (direction === 'SECA' && parsed[0].limit.gt(HUNDRED)) {
    throw new EngineRuleError('CONFIG_INVALIDA', 'Na seca os limites têm de ficar abaixo de 100% da normal.', 'R28');
  }
  if (direction === 'EXCESSO' && parsed[0].limit.lt(HUNDRED)) {
    throw new EngineRuleError('CONFIG_INVALIDA', 'No excesso os limites têm de ficar acima de 100% da normal.', 'R28');
  }
  return parsed;
}

/** Escalão A.5 que se aplica a um índice I já arredondado (ver regra dos limites exactos acima). */
export function evaluateIndexTier(
  indexPct: string,
  direction: 'SECA' | 'EXCESSO',
  tiers: readonly IndexTier[],
): IndexTierOutcome {
  const i = dec(indexPct, 'indexPct', 'R28').toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN);
  const sorted = parseTiers(tiers, direction);

  let matched: (typeof sorted)[number] | null = null;
  for (const t of sorted) {
    const pays = direction === 'SECA' ? i.lt(t.limit) : i.gt(t.limit);
    if (pays) {
      matched = t;
    }
  }

  if (!matched) {
    return { indexPct: i.toFixed(1), payoutPct: '0', severityLabel: 'SEM_EVENTO', tierLimitPct: null };
  }
  return {
    indexPct: i.toFixed(1),
    payoutPct: matched.payout.toString(),
    severityLabel: matched.tier.severity === 'SEM_EVENTO' ? 'LEVE' : matched.tier.severity,
    tierLimitPct: matched.limit.toString(),
  };
}

/** Limites da tabela convertidos para mm, para mostrar «limites em mm e em %» (R26). Por defeito, 1 casa. */
export function tierLimitsInMm(
  normalMm: string,
  tiers: readonly IndexTier[],
): { limitPct: string; limitMm: string; payoutPct: string }[] {
  const n = dec(normalMm, 'normalMm', 'R28');
  if (n.lte(ZERO)) {
    throw new EngineRuleError('CONFIG_INVALIDA', 'A chuva normal da janela tem de ser positiva.', 'R28');
  }
  return tiers.map((t, i) => ({
    limitPct: dec(t.limitPct, `indexTiers[${i}].limitPct`, 'R28').toString(),
    limitMm: n
      .mul(dec(t.limitPct, `indexTiers[${i}].limitPct`, 'R28'))
      .div(HUNDRED)
      .toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN)
      .toFixed(1),
    payoutPct: dec(t.payoutPct, `indexTiers[${i}].payoutPct`, 'R28').toString(),
  }));
}

/**
 * R35/R42: as duas fontes (decisão e confirmação) discordam quando os seus índices I
 * diferem 10 p.p. ou mais. Nesse caso não há pagamento automático: vai ao Operador (R36).
 * Os dois I são arredondados como em computeIndexPct antes da diferença.
 */
export function detectIndexConflictPp(
  decisionRainfallMm: string,
  confirmationRainfallMm: string,
  normalMm: string,
  thresholdPp: string = ANNEX_SOURCE_CONFLICT_PP,
): IndexConflictResult {
  const threshold = dec(thresholdPp, 'thresholdPp', 'R35');
  if (threshold.lte(ZERO)) {
    throw new EngineRuleError('CONFIG_INVALIDA', 'A tolerância entre fontes tem de ser positiva.', 'R35');
  }
  const iDecision = new Decimal(computeIndexPct(decisionRainfallMm, normalMm));
  const iConfirmation = new Decimal(computeIndexPct(confirmationRainfallMm, normalMm));
  const difference = iDecision.minus(iConfirmation).abs();
  return {
    conflict: difference.gte(threshold),
    decisionIndexPct: iDecision.toFixed(1),
    confirmationIndexPct: iConfirmation.toFixed(1),
    differencePp: difference.toFixed(1),
    thresholdPp: threshold.toString(),
  };
}
