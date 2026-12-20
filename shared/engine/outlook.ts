import Decimal from 'decimal.js';
import { evaluateCurveAtRainfall, parseStrictDecimal } from './curve';
import { indexPctOfNormal } from './normal';
import { EngineRuleError, ProductWindowConfig, SeverityLabel } from './types';

/**
 * Chuva esperada até ao fim da janela (projecção informativa, RN-85).
 *
 * projecção = chuva medida até `observedThroughDate` + chuva esperada pelo modelo nos dias que faltam.
 * A chuva esperada de cada mês é rateada pelos dias que faltam nesse mês e corrigida pelo factor de
 * viés da janela (normal INAMET ÷ soma do modelo nos meses da janela), para o modelo não puxar a
 * projecção para cima ou para baixo da normal da estação.
 *
 * O resultado NUNCA decide pagamentos: usa a mesma curva do contrato só para dizer em que escalão a
 * janela fica se o resto da época for normal. A liquidação continua a ser a de `evaluateWindow`.
 *
 * Pura: sem relógio, sem I/O. As datas são AAAA-MM-DD em UTC.
 */
export interface RainOutlookInput {
  /** Janela já resolvida em mm (com `normalMm`, `triggerT`, `exitE`). */
  windowCfg: ProductWindowConfig;
  windowFromDate: string;
  windowToDate: string;
  /** Data do relógio (ClockService), só para o estado da janela. */
  asOfDate: string;
  /** Último dia com chuva medida (inclusive). `null` quando ainda não há leituras. */
  observedThroughDate: string | null;
  accumulatedMm: string;
  /** Chuva esperada por mês de calendário, chaves '1'..'12'. */
  monthlyExpectedMm: Record<string, string>;
  capitalKz: string;
}

export interface RainOutlookMonth {
  month: string;
  daysRemaining: number;
  daysInMonth: number;
  modelMonthMm: string;
  expectedMm: string;
}

export interface RainOutlookResult {
  observedMm: string;
  expectedRemainingMm: string;
  projectedMm: string;
  normalMm: string;
  biasFactor: string;
  projectedIndexPct: string;
  projectedPayoutPct: string;
  projectedSeverity: SeverityLabel;
  projectedKz: string;
  /** Chuva que ainda tem de cair para não haver pagamento (0 se já chegou). */
  rainStillNeededMm: string;
  status: 'ANTES_DA_JANELA' | 'EM_CURSO' | 'JANELA_TERMINADA';
  months: RainOutlookMonth[];
}

const RULE = 'RN-85';
const ZERO = new Decimal(0);
const HUNDRED = new Decimal(100);
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDate(value: string, field: string): { y: number; m: number; d: number } {
  const match = DATE_RE.exec(value);
  if (!match) {
    throw new EngineRuleError('DATA_INVALIDA', `${field} tem de ser AAAA-MM-DD.`, RULE);
  }
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

function daysInMonth(y: number, m: number): number {
  if (m === 2) {
    return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

function toUtcMs(p: { y: number; m: number; d: number }): number {
  return Date.UTC(p.y, p.m - 1, p.d);
}

/** Meses de calendário da janela, do mês inicial ao final. */
function windowMonths(from: { y: number; m: number }, to: { y: number; m: number }): Array<{ y: number; m: number }> {
  const out: Array<{ y: number; m: number }> = [];
  let y = from.y;
  let m = from.m;
  while (y < to.y || (y === to.y && m <= to.m)) {
    out.push({ y, m });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

function monthValue(monthly: Record<string, string>, m: number): Decimal {
  const raw = Object.prototype.hasOwnProperty.call(monthly, String(m)) ? monthly[String(m)] : undefined;
  if (raw === undefined) {
    throw new EngineRuleError('CONFIG_INVALIDA', `Falta a chuva esperada do mês ${m}.`, RULE);
  }
  const value = parseStrictDecimal(raw, `monthlyExpectedMm.${m}`, RULE, 'CONFIG_INVALIDA');
  if (value.lt(ZERO)) {
    throw new EngineRuleError('CONFIG_INVALIDA', `Chuva esperada negativa no mês ${m}.`, RULE);
  }
  return value;
}

export function projectRainOutlook(input: RainOutlookInput): RainOutlookResult {
  const { windowCfg } = input;
  if (!windowCfg.normalMm) {
    throw new EngineRuleError('CONFIG_INVALIDA', 'A janela tem de estar resolvida com a normal da estação.', RULE);
  }
  const normal = parseStrictDecimal(windowCfg.normalMm, 'normalMm', RULE, 'CONFIG_INVALIDA');
  if (normal.lte(ZERO)) {
    throw new EngineRuleError('CONFIG_INVALIDA', 'A normal da janela tem de ser positiva.', RULE);
  }
  const accumulated = parseStrictDecimal(input.accumulatedMm, 'accumulatedMm', RULE, 'VALOR_INVALIDO');
  const capital = parseStrictDecimal(input.capitalKz, 'capitalKz', RULE, 'VALOR_INVALIDO');
  if (accumulated.lt(ZERO) || capital.lt(ZERO)) {
    throw new EngineRuleError('VALOR_INVALIDO', 'Chuva medida e capital não podem ser negativos.', RULE);
  }

  const from = parseDate(input.windowFromDate, 'windowFromDate');
  const to = parseDate(input.windowToDate, 'windowToDate');
  if (toUtcMs(to) < toUtcMs(from)) {
    throw new EngineRuleError('DATA_INVALIDA', 'O fim da janela é anterior ao início.', RULE);
  }
  const months = windowMonths(from, to);

  // Factor de viés: normal da estação ÷ soma do modelo nos dias da janela.
  let modelWindowSum = ZERO;
  for (const { y, m } of months) {
    const dim = daysInMonth(y, m);
    const firstDay = y === from.y && m === from.m ? from.d : 1;
    const lastDay = y === to.y && m === to.m ? to.d : dim;
    modelWindowSum = modelWindowSum.add(monthValue(input.monthlyExpectedMm, m).mul(lastDay - firstDay + 1).div(dim));
  }
  if (modelWindowSum.lte(ZERO)) {
    throw new EngineRuleError('CONFIG_INVALIDA', 'O modelo não espera chuva nesta janela.', RULE);
  }
  const bias = normal.div(modelWindowSum);

  // Dias ainda por medir: a partir do dia seguinte ao último medido (ou do início da janela).
  let startRemainingMs = toUtcMs(from);
  if (input.observedThroughDate) {
    const obs = parseDate(input.observedThroughDate, 'observedThroughDate');
    startRemainingMs = Math.max(startRemainingMs, toUtcMs(obs) + 86_400_000);
  }
  const endMs = toUtcMs(to);

  let expectedRemaining = ZERO;
  const monthRows: RainOutlookMonth[] = [];
  for (const { y, m } of months) {
    const dim = daysInMonth(y, m);
    const monthStart = Math.max(Date.UTC(y, m - 1, 1), startRemainingMs);
    const monthEnd = Math.min(Date.UTC(y, m - 1, dim), endMs);
    const days = monthEnd >= monthStart ? Math.round((monthEnd - monthStart) / 86_400_000) + 1 : 0;
    const modelMonth = monthValue(input.monthlyExpectedMm, m);
    const expected = modelMonth.mul(days).div(dim).mul(bias);
    expectedRemaining = expectedRemaining.add(expected);
    monthRows.push({
      month: `${y}-${String(m).padStart(2, '0')}`,
      daysRemaining: days,
      daysInMonth: dim,
      modelMonthMm: modelMonth.toFixed(2),
      expectedMm: expected.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1),
    });
  }

  // RN-57: arredondar só o valor final de R.
  const projected = accumulated.add(expectedRemaining).toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN);
  const outcome = evaluateCurveAtRainfall(windowCfg, projected);
  const projectedKz = capital.mul(outcome.payoutPct).div(HUNDRED).toDecimalPlaces(0, Decimal.ROUND_DOWN);

  const trigger = parseStrictDecimal(windowCfg.triggerT, 'triggerT', RULE, 'CONFIG_INVALIDA');
  const stillNeeded = windowCfg.direction === 'EXCESSO' ? ZERO : Decimal.max(ZERO, trigger.sub(accumulated));

  const asOfMs = toUtcMs(parseDate(input.asOfDate, 'asOfDate'));
  // Terminada quando o relógio passou o fim ou toda a janela já tem chuva medida.
  const status =
    asOfMs < toUtcMs(from) ? 'ANTES_DA_JANELA' : asOfMs > endMs || startRemainingMs > endMs ? 'JANELA_TERMINADA' : 'EM_CURSO';

  return {
    observedMm: accumulated.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1),
    expectedRemainingMm: expectedRemaining.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1),
    projectedMm: projected.toFixed(1),
    normalMm: normal.toFixed(1),
    biasFactor: bias.toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN).toFixed(4),
    projectedIndexPct: indexPctOfNormal(projected.toFixed(1), normal.toString()),
    projectedPayoutPct: outcome.payoutPct.toString(),
    projectedSeverity: outcome.severityLabel,
    projectedKz: projectedKz.toFixed(0),
    rainStillNeededMm: stillNeeded.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1),
    status,
    months: monthRows,
  };
}
