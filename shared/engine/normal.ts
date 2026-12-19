import Decimal from 'decimal.js';
import { parseStrictDecimal } from './curve';
import {
  CurveBreakpoint,
  EngineRuleError,
  PCT_OF_NORMAL_PLACEHOLDER,
  PctOfNormalTier,
  ProductSchemaConfig,
  ProductWindowConfig,
} from './types';

const ZERO = new Decimal(0);
const HUNDRED = new Decimal(100);

/** Tabela de seca do Anexo A.5: I < 75% → 25%, I < 60% → 50%, I < 45% → 100%. */
export const ANNEX_A5_DROUGHT_TIERS: PctOfNormalTier[] = [
  { limitPct: '75', payoutPct: '25', severity: 'LEVE' },
  { limitPct: '60', payoutPct: '50', severity: 'MODERADA' },
  { limitPct: '45', payoutPct: '100', severity: 'SEVERA' },
];

/** Tabela de excesso do Anexo A.5: I > 140% → 25%, I > 160% → 50%, I > 180% → 100%. */
export const ANNEX_A5_EXCESS_TIERS: PctOfNormalTier[] = [
  { limitPct: '140', payoutPct: '25', severity: 'LEVE' },
  { limitPct: '160', payoutPct: '50', severity: 'MODERADA' },
  { limitPct: '180', payoutPct: '100', severity: 'SEVERA' },
];

/** Índice do Anexo A.5: I = chuva acumulada ÷ normal × 100, com 2 casas (ROUND_HALF_EVEN). */
export function indexPctOfNormal(rainfallMm: string, normalMm: string): string {
  const rain = parseStrictDecimal(rainfallMm, 'rainfallMm', 'R26', 'VALOR_INVALIDO');
  const normal = parseStrictDecimal(normalMm, 'normalMm', 'R26', 'CONFIG_INVALIDA');
  if (normal.lte(ZERO)) {
    throw new EngineRuleError('CONFIG_INVALIDA', 'A normal da janela tem de ser positiva.', 'R26');
  }
  return rain.div(normal).mul(HUNDRED).toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN).toFixed(2);
}

/** Converte um limite em % da normal para mm, sem arredondar (o limite fica exacto). */
function limitMm(normal: Decimal, limitPct: Decimal): string {
  return normal.mul(limitPct).div(HUNDRED).toString();
}

/**
 * Anexo A.5 (R26–R28): converte a tabela em % da normal de uma janela nos limites em mm
 * da localização de referência. Devolve uma cópia; uma janela sem `pctOfNormal` volta igual.
 *
 * - Seca: escalões com limites decrescentes (75 → 60 → 45) e pagamentos crescentes.
 * - Excesso: escalões com limites crescentes (140 → 160 → 180) e pagamentos crescentes.
 * - Os limites são estritos (`strictBoundaries`): I = 75% exactos não paga.
 */
export function resolveWindowForNormal(
  windowCfg: ProductWindowConfig,
  normalMm: string,
): ProductWindowConfig {
  if (!windowCfg.pctOfNormal) {
    return windowCfg;
  }
  if (windowCfg.direction === 'AMBOS') {
    throw new EngineRuleError(
      'CONFIG_INVALIDA',
      'Tabela em % da normal ainda não suporta janelas AMBOS: use uma janela por direcção.',
      'R26',
    );
  }

  const normal = parseStrictDecimal(normalMm, 'normalMm', 'R26', 'CONFIG_INVALIDA');
  if (normal.lte(ZERO)) {
    throw new EngineRuleError(
      'CONFIG_INVALIDA',
      `Normal da janela ${windowCfg.windowId} inválida (${normalMm} mm): tem de ser positiva.`,
      'R26',
    );
  }

  const tiers = windowCfg.pctOfNormal.tiers ?? [];
  if (tiers.length === 0) {
    throw new EngineRuleError(
      'CONFIG_INVALIDA',
      `Janela ${windowCfg.windowId} sem escalões em % da normal.`,
      'R28',
    );
  }

  const isDrought = windowCfg.direction === 'SECA';
  const parsed = tiers.map((t, i) => ({
    limit: parseStrictDecimal(t.limitPct, `pctOfNormal.tiers[${i}].limitPct`, 'R28', 'CONFIG_INVALIDA'),
    payout: parseStrictDecimal(t.payoutPct, `pctOfNormal.tiers[${i}].payoutPct`, 'R28', 'CONFIG_INVALIDA'),
    severity: t.severity,
  }));

  for (let i = 0; i < parsed.length; i += 1) {
    const t = parsed[i];
    if (t.limit.lte(ZERO) || t.payout.lte(ZERO) || t.payout.gt(HUNDRED)) {
      throw new EngineRuleError(
        'CONFIG_INVALIDA',
        `Escalão ${i} inválido: limite > 0 e pagamento em ]0, 100].`,
        'R28',
      );
    }
    if (i > 0) {
      const prev = parsed[i - 1];
      const limitOrdered = isDrought ? t.limit.lt(prev.limit) : t.limit.gt(prev.limit);
      if (!limitOrdered || !t.payout.gt(prev.payout)) {
        throw new EngineRuleError(
          'CONFIG_INVALIDA',
          isDrought
            ? 'Escalões de seca: limites estritamente decrescentes e pagamentos crescentes (ex.: 75/60/45 → 25/50/100).'
            : 'Escalões de excesso: limites estritamente crescentes e pagamentos crescentes (ex.: 140/160/180 → 25/50/100).',
          'R28',
        );
      }
    }
  }

  const breakpoints: CurveBreakpoint[] = parsed.map((t) => ({
    rainfallMm: limitMm(normal, t.limit),
    payoutPct: t.payout.toString(),
    severity: t.severity,
  }));

  return {
    ...windowCfg,
    triggerT: breakpoints[0].rainfallMm,
    exitE: breakpoints[breakpoints.length - 1].rainfallMm,
    excessTriggerT: undefined,
    excessExitE: undefined,
    curveMode: 'ESCALOES',
    strictBoundaries: true,
    breakpoints,
    normalMm: normal.toString(),
  };
}

/** Uma janela ainda com os marcadores de `POR_LOCALIZACAO` (não convertida em mm). */
export function isUnresolvedPctWindow(windowCfg: ProductWindowConfig): boolean {
  return Boolean(windowCfg.pctOfNormal) && windowCfg.triggerT === PCT_OF_NORMAL_PLACEHOLDER;
}

/**
 * Resolve todas as janelas de um produto com as normais da localização (uma por `windowId`).
 * Falha se faltar a normal de alguma janela em % da normal: nunca se tarifa nem se decide
 * com limites por converter.
 */
export function resolveConfigForNormals(
  config: ProductSchemaConfig,
  normalsByWindowId: Record<string, string>,
): ProductSchemaConfig {
  return {
    ...config,
    windows: config.windows.map((w) => {
      if (!w.pctOfNormal) {
        return w;
      }
      const normal = Object.prototype.hasOwnProperty.call(normalsByWindowId, w.windowId)
        ? normalsByWindowId[w.windowId]
        : undefined;
      if (!normal) {
        throw new EngineRuleError(
          'NORMAL_INDISPONIVEL',
          `Sem normal histórica para a janela ${w.windowId} nesta localização de referência.`,
          'R26',
        );
      }
      return resolveWindowForNormal(w, normal);
    }),
  };
}
