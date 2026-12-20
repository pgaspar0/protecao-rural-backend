import Decimal from 'decimal.js';
import {
  AdvanceEvaluationResult,
  CurveBreakpoint,
  CurveMode,
  DailyObsInput,
  EngineRuleError,
  EvaluateWindowOptions,
  ProductWindowConfig,
  SeverityLabel,
  WindowEvaluationResult,
} from './types';
import { computeIndexPct, evaluateIndexTier } from './annex-a5';

const ZERO = new Decimal(0);
const HUNDRED = new Decimal(100);
const DAILY_MAX_MM = new Decimal(300);
const MIN_COVERAGE_RATIO = new Decimal('0.90');

interface ParsedBreakpoint {
  rainfallMm: Decimal;
  payoutPct: Decimal;
  severity: SeverityLabel;
  directionSide?: 'SECA' | 'EXCESSO';
}

interface CurveSideOutcome {
  payoutPct: Decimal;
  severityLabel: SeverityLabel;
}

export function parseStrictDecimal(
  value: string,
  fieldName: string,
  rule = 'RN-57',
  code = 'VALOR_INVALIDO',
): Decimal {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new EngineRuleError(code, `Campo numérico obrigatório inválido: ${fieldName}.`, rule);
  }
  try {
    const dec = new Decimal(value.trim());
    if (!dec.isFinite()) {
      throw new EngineRuleError(code, `Valor não finito em ${fieldName}.`, rule);
    }
    return dec;
  } catch (err) {
    if (err instanceof EngineRuleError) {
      throw err;
    }
    throw new EngineRuleError(code, `Valor decimal inválido em ${fieldName}: ${value}.`, rule);
  }
}

function tryParseObservationDecimal(value: string): Decimal | null {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null;
  }
  try {
    const dec = new Decimal(value.trim());
    return dec.isFinite() ? dec : null;
  } catch {
    return null;
  }
}

function parseBreakpoints(breakpoints: CurveBreakpoint[]): ParsedBreakpoint[] {
  return breakpoints.map((bp, index) => {
    const rainfallMm = parseStrictDecimal(
      bp.rainfallMm,
      `breakpoints[${index}].rainfallMm`,
      'RN-56',
      'CONFIG_INVALIDA',
    );
    const payoutPct = parseStrictDecimal(
      bp.payoutPct,
      `breakpoints[${index}].payoutPct`,
      'RN-56',
      'CONFIG_INVALIDA',
    );
    if (payoutPct.lt(ZERO) || payoutPct.gt(HUNDRED)) {
      throw new EngineRuleError(
        'CONFIG_INVALIDA',
        `Percentagem de pagamento fora de [0, 100] em breakpoints[${index}].`,
        'RN-56',
      );
    }
    return {
      rainfallMm,
      payoutPct,
      severity: bp.severity,
      directionSide: bp.directionSide,
    };
  });
}

function deriveLinearSeverity(payoutPct: Decimal, sortedBps: ParsedBreakpoint[]): SeverityLabel {
  if (payoutPct.lte(ZERO)) {
    return 'SEM_EVENTO';
  }
  if (payoutPct.gte(HUNDRED)) {
    return 'MAXIMA';
  }
  const leveBp = sortedBps.find((bp) => bp.severity === 'LEVE');
  const moderadaBp = sortedBps.find((bp) => bp.severity === 'MODERADA');

  const leveUpper = leveBp ? leveBp.payoutPct : new Decimal(25);
  const moderadaUpper = moderadaBp ? moderadaBp.payoutPct : new Decimal(50);

  if (payoutPct.lte(leveUpper)) {
    return 'LEVE';
  }
  if (payoutPct.lte(moderadaUpper)) {
    return 'MODERADA';
  }
  return 'SEVERA';
}

function evaluateDirectionalSide(
  r: Decimal,
  side: 'SECA' | 'EXCESSO',
  triggerT: Decimal,
  exitE: Decimal,
  curveMode: CurveMode,
  rawBreakpoints: ParsedBreakpoint[],
  strictBoundaries = false,
): CurveSideOutcome {
  if (side === 'SECA') {
    if (exitE.gte(triggerT)) {
      throw new EngineRuleError(
        'CONFIG_INVALIDA',
        'Para direcção SECA, exitE deve ser estritamente inferior a triggerT.',
        'RN-86',
      );
    }

    const sortedDesc = [...rawBreakpoints].sort((a, b) => b.rainfallMm.cmp(a.rainfallMm));

    if (curveMode === 'ESCALOES') {
      let matched: ParsedBreakpoint | null = null;
      for (const bp of sortedDesc) {
        // Anexo A.5: "de 60% a menos de 75%" → o limite de 75% ainda não paga (strict).
        if (strictBoundaries ? r.lt(bp.rainfallMm) : r.lte(bp.rainfallMm)) {
          matched = bp;
        }
      }
      if (!matched || matched.payoutPct.lte(ZERO)) {
        return { payoutPct: ZERO, severityLabel: 'SEM_EVENTO' };
      }
      return {
        payoutPct: matched.payoutPct,
        severityLabel: matched.severity === 'SEM_EVENTO' ? 'LEVE' : matched.severity,
      };
    }

    // LINEAR SECA
    if (r.gte(triggerT)) {
      return { payoutPct: ZERO, severityLabel: 'SEM_EVENTO' };
    }
    if (r.lte(exitE)) {
      return { payoutPct: HUNDRED, severityLabel: 'MAXIMA' };
    }

    const points: ParsedBreakpoint[] = sortedDesc.filter(
      (bp) => bp.rainfallMm.lte(triggerT) && bp.rainfallMm.gte(exitE),
    );
    if (points.length === 0 || points[0].rainfallMm.lt(triggerT)) {
      points.unshift({ rainfallMm: triggerT, payoutPct: ZERO, severity: 'SEM_EVENTO' });
    }
    if (points[points.length - 1].rainfallMm.gt(exitE)) {
      points.push({ rainfallMm: exitE, payoutPct: HUNDRED, severity: 'MAXIMA' });
    }

    for (let i = 0; i < points.length - 1; i += 1) {
      const p1 = points[i];
      const p2 = points[i + 1];
      if (r.lte(p1.rainfallMm) && r.gte(p2.rainfallMm)) {
        const span = p1.rainfallMm.minus(p2.rainfallMm);
        if (span.eq(ZERO)) {
          return {
            payoutPct: p2.payoutPct,
            severityLabel: deriveLinearSeverity(p2.payoutPct, points),
          };
        }
        const pct = p1.payoutPct.plus(
          p2.payoutPct.minus(p1.payoutPct).mul(p1.rainfallMm.minus(r)).div(span),
        );
        return {
          payoutPct: pct,
          severityLabel: deriveLinearSeverity(pct, points),
        };
      }
    }

    const fallbackPct = HUNDRED.mul(triggerT.minus(r)).div(triggerT.minus(exitE));
    return {
      payoutPct: fallbackPct,
      severityLabel: deriveLinearSeverity(fallbackPct, points),
    };
  }

  // EXCESSO
  if (exitE.lte(triggerT)) {
    throw new EngineRuleError(
      'CONFIG_INVALIDA',
      'Para direcção EXCESSO, exitE deve ser estritamente superior a triggerT.',
      'RN-86',
    );
  }

  const sortedAsc = [...rawBreakpoints].sort((a, b) => a.rainfallMm.cmp(b.rainfallMm));

  if (curveMode === 'ESCALOES') {
    let matched: ParsedBreakpoint | null = null;
    for (const bp of sortedAsc) {
      // Anexo A.5: "mais de 140% até 160%" → o limite de 140% ainda não paga (strict).
      if (strictBoundaries ? r.gt(bp.rainfallMm) : r.gte(bp.rainfallMm)) {
        matched = bp;
      }
    }
    if (!matched || matched.payoutPct.lte(ZERO)) {
      return { payoutPct: ZERO, severityLabel: 'SEM_EVENTO' };
    }
    return {
      payoutPct: matched.payoutPct,
      severityLabel: matched.severity === 'SEM_EVENTO' ? 'LEVE' : matched.severity,
    };
  }

  // LINEAR EXCESSO
  if (r.lte(triggerT)) {
    return { payoutPct: ZERO, severityLabel: 'SEM_EVENTO' };
  }
  if (r.gte(exitE)) {
    return { payoutPct: HUNDRED, severityLabel: 'MAXIMA' };
  }

  const points: ParsedBreakpoint[] = sortedAsc.filter(
    (bp) => bp.rainfallMm.gte(triggerT) && bp.rainfallMm.lte(exitE),
  );
  if (points.length === 0 || points[0].rainfallMm.gt(triggerT)) {
    points.unshift({ rainfallMm: triggerT, payoutPct: ZERO, severity: 'SEM_EVENTO' });
  }
  if (points[points.length - 1].rainfallMm.lt(exitE)) {
    points.push({ rainfallMm: exitE, payoutPct: HUNDRED, severity: 'MAXIMA' });
  }

  for (let i = 0; i < points.length - 1; i += 1) {
    const p1 = points[i];
    const p2 = points[i + 1];
    if (r.gte(p1.rainfallMm) && r.lte(p2.rainfallMm)) {
      const span = p2.rainfallMm.minus(p1.rainfallMm);
      if (span.eq(ZERO)) {
        return {
          payoutPct: p2.payoutPct,
          severityLabel: deriveLinearSeverity(p2.payoutPct, points),
        };
      }
      const pct = p1.payoutPct.plus(
        p2.payoutPct.minus(p1.payoutPct).mul(r.minus(p1.rainfallMm)).div(span),
      );
      return {
        payoutPct: pct,
        severityLabel: deriveLinearSeverity(pct, points),
      };
    }
  }

  const fallbackPct = HUNDRED.mul(r.minus(triggerT)).div(exitE.minus(triggerT));
  return {
    payoutPct: fallbackPct,
    severityLabel: deriveLinearSeverity(fallbackPct, points),
  };
}

/**
 * Anexo A.5: janela com limites em % da chuva normal. Devolve também I (em %), para a explicação
 * e o recibo. Uma janela destas cobre um só lado (SECA ou EXCESSO): AMBOS faz-se com duas janelas.
 */
export function evaluatePercentOfNormalWindow(
  windowCfg: ProductWindowConfig,
  r: Decimal,
): CurveSideOutcome & { indexPct: string } {
  if (windowCfg.direction === 'AMBOS') {
    throw new EngineRuleError(
      'CONFIG_INVALIDA',
      'Janela em % da normal cobre só SECA ou só EXCESSO; para os dois riscos usar duas janelas.',
      'R28',
    );
  }
  if (!windowCfg.normalMm || !windowCfg.indexTiers || windowCfg.indexTiers.length === 0) {
    throw new EngineRuleError(
      'CONFIG_INVALIDA',
      'Janela em % da normal requer normalMm e indexTiers (Anexo A.5).',
      'R28',
    );
  }
  const indexPct = computeIndexPct(r.toFixed(1), windowCfg.normalMm);
  const tier = evaluateIndexTier(indexPct, windowCfg.direction, windowCfg.indexTiers);
  return {
    payoutPct: new Decimal(tier.payoutPct),
    severityLabel: tier.severityLabel,
    indexPct: tier.indexPct,
  };
}

export function evaluateCurveAtRainfall(
  windowCfg: ProductWindowConfig,
  r: Decimal,
): CurveSideOutcome {
  if (windowCfg.indexBasis === 'PERCENT_OF_NORMAL') {
    const { payoutPct, severityLabel } = evaluatePercentOfNormalWindow(windowCfg, r);
    return { payoutPct, severityLabel };
  }

  const allBps = parseBreakpoints(windowCfg.breakpoints);

  if (windowCfg.direction === 'SECA') {
    const triggerT = parseStrictDecimal(windowCfg.triggerT, 'triggerT', 'RN-56', 'CONFIG_INVALIDA');
    const exitE = parseStrictDecimal(windowCfg.exitE, 'exitE', 'RN-56', 'CONFIG_INVALIDA');
    const secaBps = allBps.filter((bp) => bp.directionSide !== 'EXCESSO');
    return evaluateDirectionalSide(r, 'SECA', triggerT, exitE, windowCfg.curveMode, secaBps, windowCfg.strictBoundaries === true);
  }

  if (windowCfg.direction === 'EXCESSO') {
    const triggerT = parseStrictDecimal(windowCfg.triggerT, 'triggerT', 'RN-56', 'CONFIG_INVALIDA');
    const exitE = parseStrictDecimal(windowCfg.exitE, 'exitE', 'RN-56', 'CONFIG_INVALIDA');
    const excessBps = allBps.filter((bp) => bp.directionSide !== 'SECA');
    return evaluateDirectionalSide(r, 'EXCESSO', triggerT, exitE, windowCfg.curveMode, excessBps, windowCfg.strictBoundaries === true);
  }

  // AMBOS
  if (!windowCfg.excessTriggerT || !windowCfg.excessExitE) {
    throw new EngineRuleError(
      'CONFIG_INVALIDA',
      'Janela com direcção AMBOS requer excessTriggerT e excessExitE.',
      'RN-86',
    );
  }
  const dryT = parseStrictDecimal(windowCfg.triggerT, 'triggerT', 'RN-86', 'CONFIG_INVALIDA');
  const dryE = parseStrictDecimal(windowCfg.exitE, 'exitE', 'RN-86', 'CONFIG_INVALIDA');
  const excT = parseStrictDecimal(
    windowCfg.excessTriggerT,
    'excessTriggerT',
    'RN-86',
    'CONFIG_INVALIDA',
  );
  const excE = parseStrictDecimal(
    windowCfg.excessExitE,
    'excessExitE',
    'RN-86',
    'CONFIG_INVALIDA',
  );

  const hasExplicitSides = allBps.some((bp) => bp.directionSide !== undefined);
  const secaBps = hasExplicitSides
    ? allBps.filter((bp) => bp.directionSide === 'SECA')
    : allBps.filter((bp) => bp.rainfallMm.lte(dryT));
  const excessBps = hasExplicitSides
    ? allBps.filter((bp) => bp.directionSide === 'EXCESSO')
    : allBps.filter((bp) => bp.rainfallMm.gte(excT));

  const dryOutcome = evaluateDirectionalSide(
    r,
    'SECA',
    dryT,
    dryE,
    windowCfg.curveMode,
    secaBps,
    windowCfg.strictBoundaries === true,
  );
  const excessOutcome = evaluateDirectionalSide(
    r,
    'EXCESSO',
    excT,
    excE,
    windowCfg.curveMode,
    excessBps,
    windowCfg.strictBoundaries === true,
  );

  if (excessOutcome.payoutPct.gt(dryOutcome.payoutPct)) {
    return excessOutcome;
  }
  return dryOutcome;
}

export function evaluateTraditionalIndemnity(
  capitalKz: string,
  evaluatedLossKz: string,
  deductiblePct: string,
  weightPct = '100',
): string {
  const capital = parseStrictDecimal(capitalKz, 'capitalKz', 'RN-07', 'CAPITAL_INVALIDO');
  const weight = parseStrictDecimal(weightPct, 'weightPct', 'RN-56', 'CONFIG_INVALIDA');
  const loss = parseStrictDecimal(evaluatedLossKz, 'evaluatedLossKz', 'RN-57', 'VALOR_INVALIDO');
  const deductible = parseStrictDecimal(
    deductiblePct,
    'deductiblePct',
    'RN-57',
    'CONFIG_INVALIDA',
  );

  if (capital.lte(ZERO)) {
    throw new EngineRuleError('CAPITAL_INVALIDO', 'Capital seguro deve ser positivo.', 'RN-07');
  }
  if (loss.lt(ZERO) || deductible.lt(ZERO) || deductible.gt(HUNDRED)) {
    throw new EngineRuleError(
      'VALOR_INVALIDO',
      'Perda avaliada e franquia devem ser válidas.',
      'RN-57',
    );
  }

  const weightedCap = capital.mul(weight).div(HUNDRED);
  const deductibleKz = weightedCap.mul(deductible).div(HUNDRED);
  return Decimal.max(ZERO, loss.minus(deductibleKz))
    .toDecimalPlaces(0, Decimal.ROUND_DOWN)
    .toFixed(0);
}

export function evaluateWindow(
  windowCfg: ProductWindowConfig,
  observations: DailyObsInput[],
  capitalKz: string,
  alreadyPaidKz = '0',
  expectedDays?: number,
  options?: EvaluateWindowOptions,
): WindowEvaluationResult {
  const capital = parseStrictDecimal(capitalKz, 'capitalKz', 'RN-07', 'CAPITAL_INVALIDO');
  if (capital.lte(ZERO)) {
    throw new EngineRuleError('CAPITAL_INVALIDO', 'Capital seguro deve ser positivo.', 'RN-07');
  }

  const alreadyPaid = parseStrictDecimal(
    alreadyPaidKz,
    'alreadyPaidKz',
    'RN-95',
    'VALOR_INVALIDO',
  );
  if (alreadyPaid.lt(ZERO)) {
    throw new EngineRuleError(
      'VALOR_INVALIDO',
      'Valor já pago anteriormente não pode ser negativo.',
      'RN-95',
    );
  }

  const weight = parseStrictDecimal(
    windowCfg.weightPct,
    'weightPct',
    'RN-56',
    'CONFIG_INVALIDA',
  );
  if (weight.lte(ZERO) || weight.gt(HUNDRED)) {
    throw new EngineRuleError(
      'CONFIG_INVALIDA',
      'Peso da janela deve estar no intervalo (0, 100].',
      'RN-56',
    );
  }

  const totalDays = expectedDays !== undefined ? expectedDays : observations.length;
  if (!Number.isInteger(totalDays) || totalDays <= 0) {
    throw new EngineRuleError(
      'DADOS_INSUFICIENTES',
      'Cobertura de dados insuficiente: total de dias inválido.',
      'RN-33',
    );
  }

  const isSinglePreAggregated =
    observations.length === 1 &&
    expectedDays === undefined &&
    !options?.enforceDailyMaxCap &&
    observations[0].isDaily !== true;

  let validDays = 0;
  let excludedInvalidDays = 0;
  let rawSum = ZERO;

  for (const obs of observations) {
    if (obs.valid === false || obs.qualityFlag === 'INVALID') {
      excludedInvalidDays += 1;
      continue;
    }

    const val = tryParseObservationDecimal(obs.valueMm);
    if (val === null || val.lt(ZERO)) {
      excludedInvalidDays += 1;
      continue;
    }

    if (!isSinglePreAggregated && val.gt(DAILY_MAX_MM)) {
      excludedInvalidDays += 1;
      continue;
    }

    rawSum = rawSum.plus(val);
    validDays += 1;
  }

  const coverageRatio = new Decimal(validDays).div(totalDays);
  const coveragePct = coverageRatio
    .mul(HUNDRED)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN)
    .toFixed(2);

  if (coverageRatio.lt(MIN_COVERAGE_RATIO)) {
    throw new EngineRuleError(
      'DADOS_INSUFICIENTES',
      `Cobertura de dados válida (${coveragePct}%) inferior ao mínimo de 90% (RN-33).`,
      'RN-33',
    );
  }

  // RN-57: round ONLY final aggregated R to 1 decimal place using ROUND_HALF_EVEN
  const observedRainfall = rawSum.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN);
  const curveOutcome = evaluateCurveAtRainfall(windowCfg, observedRainfall);

  const weightedCap = capital.mul(weight).div(HUNDRED);
  const effectiveModel = options?.settlementModel ?? windowCfg.settlementModel ?? 'PARAMETRIC_AUTOMATIC';

  let rawIndemnity: Decimal;
  if (effectiveModel === 'TRADITIONAL_INDEMNITY') {
    const deductiblePctStr = options?.deductiblePct ?? windowCfg.deductiblePct ?? '0';
    const deductiblePct = parseStrictDecimal(
      deductiblePctStr,
      'deductiblePct',
      'RN-57',
      'CONFIG_INVALIDA',
    );
    if (deductiblePct.lt(ZERO) || deductiblePct.gt(HUNDRED)) {
      throw new EngineRuleError(
        'CONFIG_INVALIDA',
        'Franquia (deductiblePct) deve estar em [0, 100].',
        'RN-57',
      );
    }
    const evaluatedLoss =
      options?.evaluatedLossKz !== undefined
        ? parseStrictDecimal(options.evaluatedLossKz, 'evaluatedLossKz', 'RN-57', 'VALOR_INVALIDO')
        : weightedCap.mul(curveOutcome.payoutPct).div(HUNDRED);
    const deductibleKz = weightedCap.mul(deductiblePct).div(HUNDRED);
    rawIndemnity = Decimal.max(ZERO, evaluatedLoss.minus(deductibleKz));
  } else {
    rawIndemnity = weightedCap.mul(curveOutcome.payoutPct).div(HUNDRED);
  }

  // RN-57: ROUND_DOWN to integer Kz ONLY at final total
  const indemnity = Decimal.max(ZERO, rawIndemnity).toDecimalPlaces(0, Decimal.ROUND_DOWN);
  const netPayable = Decimal.max(ZERO, indemnity.minus(alreadyPaid)).toDecimalPlaces(
    0,
    Decimal.ROUND_DOWN,
  );

  const ruleCodesApplied = ['RN-32', 'RN-33', 'RN-56', 'RN-57'];
  if (alreadyPaid.gt(ZERO)) {
    ruleCodesApplied.push('RN-95');
  }
  const isPercentOfNormal = windowCfg.indexBasis === 'PERCENT_OF_NORMAL';
  if (isPercentOfNormal) {
    ruleCodesApplied.push('R28');
    // R31: no excesso, se a decisão sobe de nível depois de um pagamento, paga-se só a diferença.
    if (windowCfg.direction === 'EXCESSO' && alreadyPaid.gt(ZERO)) {
      ruleCodesApplied.push('R31');
    }
  }

  return {
    windowId: windowCfg.windowId,
    triggered: indemnity.gt(ZERO),
    validDays,
    totalDays,
    excludedInvalidDays,
    coveragePct,
    observedRainfallMm: observedRainfall.toFixed(1),
    payoutPct: curveOutcome.payoutPct.toString(),
    severityLabel: effectiveModel === 'TRADITIONAL_INDEMNITY' && indemnity.eq(ZERO)
      ? 'SEM_EVENTO'
      : curveOutcome.severityLabel,
    indemnityKz: indemnity.toFixed(0),
    alreadyPaidKz: alreadyPaid.toDecimalPlaces(0, Decimal.ROUND_DOWN).toFixed(0),
    netPayableKz: netPayable.toFixed(0),
    ruleCodesApplied,
    ...(isPercentOfNormal
      ? { indexPct: computeIndexPct(observedRainfall.toFixed(1), windowCfg.normalMm as string) }
      : {}),
  };
}

export function evaluateEarlyAdvance(
  windowCfg: ProductWindowConfig,
  accumulatedMm: string,
  p95RemainingMm: string,
  capitalKz: string,
  alreadyPaidKz: string,
  dekadKey: string,
): AdvanceEvaluationResult {
  const capital = parseStrictDecimal(capitalKz, 'capitalKz', 'RN-07', 'CAPITAL_INVALIDO');
  if (capital.lte(ZERO)) {
    throw new EngineRuleError('CAPITAL_INVALIDO', 'Capital seguro deve ser positivo.', 'RN-07');
  }

  const acc = parseStrictDecimal(accumulatedMm, 'accumulatedMm', 'RN-95', 'VALOR_INVALIDO');
  const p95 = parseStrictDecimal(p95RemainingMm, 'p95RemainingMm', 'RN-95', 'VALOR_INVALIDO');
  const alreadyPaid = parseStrictDecimal(
    alreadyPaidKz,
    'alreadyPaidKz',
    'RN-95',
    'VALOR_INVALIDO',
  );

  if (acc.lt(ZERO) || p95.lt(ZERO) || alreadyPaid.lt(ZERO)) {
    throw new EngineRuleError(
      'VALOR_INVALIDO',
      'Valores de chuva acumulada, P95 restante e já pago não podem ser negativos.',
      'RN-95',
    );
  }

  const maxPossible = acc.plus(p95).toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN);
  const alreadyPaidRounded = alreadyPaid.toDecimalPlaces(0, Decimal.ROUND_DOWN).toFixed(0);

  if (windowCfg.earlyPayout && !windowCfg.earlyPayout.enabled) {
    return {
      windowId: windowCfg.windowId,
      dekadKey,
      triggered: false,
      accumulatedMm: acc.toFixed(1),
      p95RemainingMm: p95.toFixed(1),
      maxPossibleMm: maxPossible.toFixed(1),
      guaranteedPct: '0',
      severityLabel: 'SEM_EVENTO',
      grossGuaranteedKz: '0',
      alreadyPaidKz: alreadyPaidRounded,
      advancePayableKz: '0',
      ruleCode: 'RN-95',
    };
  }

  // For EXCESSO, R_acum + P95_remaining is an upper bound, NOT a guaranteed minimum
  if (windowCfg.direction === 'EXCESSO') {
    return {
      windowId: windowCfg.windowId,
      dekadKey,
      triggered: false,
      accumulatedMm: acc.toFixed(1),
      p95RemainingMm: p95.toFixed(1),
      maxPossibleMm: maxPossible.toFixed(1),
      guaranteedPct: '0',
      severityLabel: 'SEM_EVENTO',
      grossGuaranteedKz: '0',
      alreadyPaidKz: alreadyPaidRounded,
      advancePayableKz: '0',
      ruleCode: 'RN-95',
    };
  }

  // Anexo A.5: janela em % da normal. O garantido é o escalão de I calculado com o máximo possível.
  if (windowCfg.indexBasis === 'PERCENT_OF_NORMAL') {
    const outcome = evaluatePercentOfNormalWindow(windowCfg, maxPossible);
    const weight = parseStrictDecimal(windowCfg.weightPct, 'weightPct', 'RN-56', 'CONFIG_INVALIDA');
    const grossGuaranteed = capital
      .mul(weight)
      .div(HUNDRED)
      .mul(outcome.payoutPct)
      .div(HUNDRED)
      .toDecimalPlaces(0, Decimal.ROUND_DOWN);
    const advancePayable = Decimal.max(ZERO, grossGuaranteed.minus(alreadyPaid)).toDecimalPlaces(
      0,
      Decimal.ROUND_DOWN,
    );
    return {
      windowId: windowCfg.windowId,
      dekadKey,
      triggered: advancePayable.gt(ZERO),
      accumulatedMm: acc.toFixed(1),
      p95RemainingMm: p95.toFixed(1),
      maxPossibleMm: maxPossible.toFixed(1),
      guaranteedPct: outcome.payoutPct.toString(),
      severityLabel: advancePayable.gt(ZERO) ? outcome.severityLabel : 'SEM_EVENTO',
      grossGuaranteedKz: grossGuaranteed.toFixed(0),
      alreadyPaidKz: alreadyPaidRounded,
      advancePayableKz: advancePayable.toFixed(0),
      ruleCode: 'RN-95',
    };
  }

  const triggerT = parseStrictDecimal(windowCfg.triggerT, 'triggerT', 'RN-56', 'CONFIG_INVALIDA');
  if (!maxPossible.lt(triggerT)) {
    return {
      windowId: windowCfg.windowId,
      dekadKey,
      triggered: false,
      accumulatedMm: acc.toFixed(1),
      p95RemainingMm: p95.toFixed(1),
      maxPossibleMm: maxPossible.toFixed(1),
      guaranteedPct: '0',
      severityLabel: 'SEM_EVENTO',
      grossGuaranteedKz: '0',
      alreadyPaidKz: alreadyPaidRounded,
      advancePayableKz: '0',
      ruleCode: 'RN-95',
    };
  }

  // Evaluate SECA side for both SECA and AMBOS (supporting both LINEAR and ESCALOES)
  const exitE = parseStrictDecimal(windowCfg.exitE, 'exitE', 'RN-56', 'CONFIG_INVALIDA');
  const allBps = parseBreakpoints(windowCfg.breakpoints);
  const secaBps =
    windowCfg.direction === 'AMBOS' && allBps.some((bp) => bp.directionSide !== undefined)
      ? allBps.filter((bp) => bp.directionSide === 'SECA')
      : allBps.filter((bp) => bp.directionSide !== 'EXCESSO');

  const outcome = evaluateDirectionalSide(
    maxPossible,
    'SECA',
    triggerT,
    exitE,
    windowCfg.curveMode,
    secaBps,
    windowCfg.strictBoundaries === true,
  );

  const weight = parseStrictDecimal(windowCfg.weightPct, 'weightPct', 'RN-56', 'CONFIG_INVALIDA');
  const weightedCap = capital.mul(weight).div(HUNDRED);
  const grossGuaranteed = weightedCap
    .mul(outcome.payoutPct)
    .div(HUNDRED)
    .toDecimalPlaces(0, Decimal.ROUND_DOWN);
  const advancePayable = Decimal.max(ZERO, grossGuaranteed.minus(alreadyPaid)).toDecimalPlaces(
    0,
    Decimal.ROUND_DOWN,
  );

  return {
    windowId: windowCfg.windowId,
    dekadKey,
    triggered: advancePayable.gt(ZERO),
    accumulatedMm: acc.toFixed(1),
    p95RemainingMm: p95.toFixed(1),
    maxPossibleMm: maxPossible.toFixed(1),
    guaranteedPct: outcome.payoutPct.toString(),
    severityLabel: advancePayable.gt(ZERO) ? outcome.severityLabel : 'SEM_EVENTO',
    grossGuaranteedKz: grossGuaranteed.toFixed(0),
    alreadyPaidKz: alreadyPaidRounded,
    advancePayableKz: advancePayable.toFixed(0),
    ruleCode: 'RN-95',
  };
}
