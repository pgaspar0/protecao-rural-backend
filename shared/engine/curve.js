"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseStrictDecimal = parseStrictDecimal;
exports.evaluatePercentOfNormalWindow = evaluatePercentOfNormalWindow;
exports.evaluateCurveAtRainfall = evaluateCurveAtRainfall;
exports.evaluateTraditionalIndemnity = evaluateTraditionalIndemnity;
exports.evaluateWindow = evaluateWindow;
exports.evaluateEarlyAdvance = evaluateEarlyAdvance;
const decimal_js_1 = __importDefault(require("decimal.js"));
const types_1 = require("./types");
const annex_a5_1 = require("./annex-a5");
const ZERO = new decimal_js_1.default(0);
const HUNDRED = new decimal_js_1.default(100);
const DAILY_MAX_MM = new decimal_js_1.default(300);
const MIN_COVERAGE_RATIO = new decimal_js_1.default('0.90');
function parseStrictDecimal(value, fieldName, rule = 'RN-57', code = 'VALOR_INVALIDO') {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new types_1.EngineRuleError(code, `Campo numérico obrigatório inválido: ${fieldName}.`, rule);
    }
    try {
        const dec = new decimal_js_1.default(value.trim());
        if (!dec.isFinite()) {
            throw new types_1.EngineRuleError(code, `Valor não finito em ${fieldName}.`, rule);
        }
        return dec;
    }
    catch (err) {
        if (err instanceof types_1.EngineRuleError) {
            throw err;
        }
        throw new types_1.EngineRuleError(code, `Valor decimal inválido em ${fieldName}: ${value}.`, rule);
    }
}
function tryParseObservationDecimal(value) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        return null;
    }
    try {
        const dec = new decimal_js_1.default(value.trim());
        return dec.isFinite() ? dec : null;
    }
    catch {
        return null;
    }
}
function parseBreakpoints(breakpoints) {
    return breakpoints.map((bp, index) => {
        const rainfallMm = parseStrictDecimal(bp.rainfallMm, `breakpoints[${index}].rainfallMm`, 'RN-56', 'CONFIG_INVALIDA');
        const payoutPct = parseStrictDecimal(bp.payoutPct, `breakpoints[${index}].payoutPct`, 'RN-56', 'CONFIG_INVALIDA');
        if (payoutPct.lt(ZERO) || payoutPct.gt(HUNDRED)) {
            throw new types_1.EngineRuleError('CONFIG_INVALIDA', `Percentagem de pagamento fora de [0, 100] em breakpoints[${index}].`, 'RN-56');
        }
        return {
            rainfallMm,
            payoutPct,
            severity: bp.severity,
            directionSide: bp.directionSide,
        };
    });
}
function deriveLinearSeverity(payoutPct, sortedBps) {
    if (payoutPct.lte(ZERO)) {
        return 'SEM_EVENTO';
    }
    if (payoutPct.gte(HUNDRED)) {
        return 'MAXIMA';
    }
    const leveBp = sortedBps.find((bp) => bp.severity === 'LEVE');
    const moderadaBp = sortedBps.find((bp) => bp.severity === 'MODERADA');
    const leveUpper = leveBp ? leveBp.payoutPct : new decimal_js_1.default(25);
    const moderadaUpper = moderadaBp ? moderadaBp.payoutPct : new decimal_js_1.default(50);
    if (payoutPct.lte(leveUpper)) {
        return 'LEVE';
    }
    if (payoutPct.lte(moderadaUpper)) {
        return 'MODERADA';
    }
    return 'SEVERA';
}
function evaluateDirectionalSide(r, side, triggerT, exitE, curveMode, rawBreakpoints, strictBoundaries = false) {
    if (side === 'SECA') {
        if (exitE.gte(triggerT)) {
            throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'Para direcção SECA, exitE deve ser estritamente inferior a triggerT.', 'RN-86');
        }
        const sortedDesc = [...rawBreakpoints].sort((a, b) => b.rainfallMm.cmp(a.rainfallMm));
        if (curveMode === 'ESCALOES') {
            let matched = null;
            for (const bp of sortedDesc) {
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
        if (r.gte(triggerT)) {
            return { payoutPct: ZERO, severityLabel: 'SEM_EVENTO' };
        }
        if (r.lte(exitE)) {
            return { payoutPct: HUNDRED, severityLabel: 'MAXIMA' };
        }
        const points = sortedDesc.filter((bp) => bp.rainfallMm.lte(triggerT) && bp.rainfallMm.gte(exitE));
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
                const pct = p1.payoutPct.plus(p2.payoutPct.minus(p1.payoutPct).mul(p1.rainfallMm.minus(r)).div(span));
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
    if (exitE.lte(triggerT)) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'Para direcção EXCESSO, exitE deve ser estritamente superior a triggerT.', 'RN-86');
    }
    const sortedAsc = [...rawBreakpoints].sort((a, b) => a.rainfallMm.cmp(b.rainfallMm));
    if (curveMode === 'ESCALOES') {
        let matched = null;
        for (const bp of sortedAsc) {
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
    if (r.lte(triggerT)) {
        return { payoutPct: ZERO, severityLabel: 'SEM_EVENTO' };
    }
    if (r.gte(exitE)) {
        return { payoutPct: HUNDRED, severityLabel: 'MAXIMA' };
    }
    const points = sortedAsc.filter((bp) => bp.rainfallMm.gte(triggerT) && bp.rainfallMm.lte(exitE));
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
            const pct = p1.payoutPct.plus(p2.payoutPct.minus(p1.payoutPct).mul(r.minus(p1.rainfallMm)).div(span));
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
function evaluatePercentOfNormalWindow(windowCfg, r) {
    if (windowCfg.direction === 'AMBOS') {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'Janela em % da normal cobre só SECA ou só EXCESSO; para os dois riscos usar duas janelas.', 'R28');
    }
    if (!windowCfg.normalMm || !windowCfg.indexTiers || windowCfg.indexTiers.length === 0) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'Janela em % da normal requer normalMm e indexTiers (Anexo A.5).', 'R28');
    }
    const indexPct = (0, annex_a5_1.computeIndexPct)(r.toFixed(1), windowCfg.normalMm);
    const tier = (0, annex_a5_1.evaluateIndexTier)(indexPct, windowCfg.direction, windowCfg.indexTiers);
    return {
        payoutPct: new decimal_js_1.default(tier.payoutPct),
        severityLabel: tier.severityLabel,
        indexPct: tier.indexPct,
    };
}
function evaluateCurveAtRainfall(windowCfg, r) {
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
    if (!windowCfg.excessTriggerT || !windowCfg.excessExitE) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'Janela com direcção AMBOS requer excessTriggerT e excessExitE.', 'RN-86');
    }
    const dryT = parseStrictDecimal(windowCfg.triggerT, 'triggerT', 'RN-86', 'CONFIG_INVALIDA');
    const dryE = parseStrictDecimal(windowCfg.exitE, 'exitE', 'RN-86', 'CONFIG_INVALIDA');
    const excT = parseStrictDecimal(windowCfg.excessTriggerT, 'excessTriggerT', 'RN-86', 'CONFIG_INVALIDA');
    const excE = parseStrictDecimal(windowCfg.excessExitE, 'excessExitE', 'RN-86', 'CONFIG_INVALIDA');
    const hasExplicitSides = allBps.some((bp) => bp.directionSide !== undefined);
    const secaBps = hasExplicitSides
        ? allBps.filter((bp) => bp.directionSide === 'SECA')
        : allBps.filter((bp) => bp.rainfallMm.lte(dryT));
    const excessBps = hasExplicitSides
        ? allBps.filter((bp) => bp.directionSide === 'EXCESSO')
        : allBps.filter((bp) => bp.rainfallMm.gte(excT));
    const dryOutcome = evaluateDirectionalSide(r, 'SECA', dryT, dryE, windowCfg.curveMode, secaBps, windowCfg.strictBoundaries === true);
    const excessOutcome = evaluateDirectionalSide(r, 'EXCESSO', excT, excE, windowCfg.curveMode, excessBps, windowCfg.strictBoundaries === true);
    if (excessOutcome.payoutPct.gt(dryOutcome.payoutPct)) {
        return excessOutcome;
    }
    return dryOutcome;
}
function evaluateTraditionalIndemnity(capitalKz, evaluatedLossKz, deductiblePct, weightPct = '100') {
    const capital = parseStrictDecimal(capitalKz, 'capitalKz', 'RN-07', 'CAPITAL_INVALIDO');
    const weight = parseStrictDecimal(weightPct, 'weightPct', 'RN-56', 'CONFIG_INVALIDA');
    const loss = parseStrictDecimal(evaluatedLossKz, 'evaluatedLossKz', 'RN-57', 'VALOR_INVALIDO');
    const deductible = parseStrictDecimal(deductiblePct, 'deductiblePct', 'RN-57', 'CONFIG_INVALIDA');
    if (capital.lte(ZERO)) {
        throw new types_1.EngineRuleError('CAPITAL_INVALIDO', 'Capital seguro deve ser positivo.', 'RN-07');
    }
    if (loss.lt(ZERO) || deductible.lt(ZERO) || deductible.gt(HUNDRED)) {
        throw new types_1.EngineRuleError('VALOR_INVALIDO', 'Perda avaliada e franquia devem ser válidas.', 'RN-57');
    }
    const weightedCap = capital.mul(weight).div(HUNDRED);
    const deductibleKz = weightedCap.mul(deductible).div(HUNDRED);
    return decimal_js_1.default.max(ZERO, loss.minus(deductibleKz))
        .toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN)
        .toFixed(0);
}
function evaluateWindow(windowCfg, observations, capitalKz, alreadyPaidKz = '0', expectedDays, options) {
    const capital = parseStrictDecimal(capitalKz, 'capitalKz', 'RN-07', 'CAPITAL_INVALIDO');
    if (capital.lte(ZERO)) {
        throw new types_1.EngineRuleError('CAPITAL_INVALIDO', 'Capital seguro deve ser positivo.', 'RN-07');
    }
    const alreadyPaid = parseStrictDecimal(alreadyPaidKz, 'alreadyPaidKz', 'RN-95', 'VALOR_INVALIDO');
    if (alreadyPaid.lt(ZERO)) {
        throw new types_1.EngineRuleError('VALOR_INVALIDO', 'Valor já pago anteriormente não pode ser negativo.', 'RN-95');
    }
    const weight = parseStrictDecimal(windowCfg.weightPct, 'weightPct', 'RN-56', 'CONFIG_INVALIDA');
    if (weight.lte(ZERO) || weight.gt(HUNDRED)) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'Peso da janela deve estar no intervalo (0, 100].', 'RN-56');
    }
    const totalDays = expectedDays !== undefined ? expectedDays : observations.length;
    if (!Number.isInteger(totalDays) || totalDays <= 0) {
        throw new types_1.EngineRuleError('DADOS_INSUFICIENTES', 'Cobertura de dados insuficiente: total de dias inválido.', 'RN-33');
    }
    const isSinglePreAggregated = observations.length === 1 &&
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
    const coverageRatio = new decimal_js_1.default(validDays).div(totalDays);
    const coveragePct = coverageRatio
        .mul(HUNDRED)
        .toDecimalPlaces(2, decimal_js_1.default.ROUND_HALF_EVEN)
        .toFixed(2);
    if (coverageRatio.lt(MIN_COVERAGE_RATIO)) {
        throw new types_1.EngineRuleError('DADOS_INSUFICIENTES', `Cobertura de dados válida (${coveragePct}%) inferior ao mínimo de 90% (RN-33).`, 'RN-33');
    }
    const observedRainfall = rawSum.toDecimalPlaces(1, decimal_js_1.default.ROUND_HALF_EVEN);
    const curveOutcome = evaluateCurveAtRainfall(windowCfg, observedRainfall);
    const weightedCap = capital.mul(weight).div(HUNDRED);
    const effectiveModel = options?.settlementModel ?? windowCfg.settlementModel ?? 'PARAMETRIC_AUTOMATIC';
    let rawIndemnity;
    if (effectiveModel === 'TRADITIONAL_INDEMNITY') {
        const deductiblePctStr = options?.deductiblePct ?? windowCfg.deductiblePct ?? '0';
        const deductiblePct = parseStrictDecimal(deductiblePctStr, 'deductiblePct', 'RN-57', 'CONFIG_INVALIDA');
        if (deductiblePct.lt(ZERO) || deductiblePct.gt(HUNDRED)) {
            throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'Franquia (deductiblePct) deve estar em [0, 100].', 'RN-57');
        }
        const evaluatedLoss = options?.evaluatedLossKz !== undefined
            ? parseStrictDecimal(options.evaluatedLossKz, 'evaluatedLossKz', 'RN-57', 'VALOR_INVALIDO')
            : weightedCap.mul(curveOutcome.payoutPct).div(HUNDRED);
        const deductibleKz = weightedCap.mul(deductiblePct).div(HUNDRED);
        rawIndemnity = decimal_js_1.default.max(ZERO, evaluatedLoss.minus(deductibleKz));
    }
    else {
        rawIndemnity = weightedCap.mul(curveOutcome.payoutPct).div(HUNDRED);
    }
    const indemnity = decimal_js_1.default.max(ZERO, rawIndemnity).toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN);
    const netPayable = decimal_js_1.default.max(ZERO, indemnity.minus(alreadyPaid)).toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN);
    const ruleCodesApplied = ['RN-32', 'RN-33', 'RN-56', 'RN-57'];
    if (alreadyPaid.gt(ZERO)) {
        ruleCodesApplied.push('RN-95');
    }
    const isPercentOfNormal = windowCfg.indexBasis === 'PERCENT_OF_NORMAL';
    if (isPercentOfNormal) {
        ruleCodesApplied.push('R28');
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
        alreadyPaidKz: alreadyPaid.toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN).toFixed(0),
        netPayableKz: netPayable.toFixed(0),
        ruleCodesApplied,
        ...(isPercentOfNormal
            ? { indexPct: (0, annex_a5_1.computeIndexPct)(observedRainfall.toFixed(1), windowCfg.normalMm) }
            : {}),
    };
}
function evaluateEarlyAdvance(windowCfg, accumulatedMm, p95RemainingMm, capitalKz, alreadyPaidKz, dekadKey) {
    const capital = parseStrictDecimal(capitalKz, 'capitalKz', 'RN-07', 'CAPITAL_INVALIDO');
    if (capital.lte(ZERO)) {
        throw new types_1.EngineRuleError('CAPITAL_INVALIDO', 'Capital seguro deve ser positivo.', 'RN-07');
    }
    const acc = parseStrictDecimal(accumulatedMm, 'accumulatedMm', 'RN-95', 'VALOR_INVALIDO');
    const p95 = parseStrictDecimal(p95RemainingMm, 'p95RemainingMm', 'RN-95', 'VALOR_INVALIDO');
    const alreadyPaid = parseStrictDecimal(alreadyPaidKz, 'alreadyPaidKz', 'RN-95', 'VALOR_INVALIDO');
    if (acc.lt(ZERO) || p95.lt(ZERO) || alreadyPaid.lt(ZERO)) {
        throw new types_1.EngineRuleError('VALOR_INVALIDO', 'Valores de chuva acumulada, P95 restante e já pago não podem ser negativos.', 'RN-95');
    }
    const maxPossible = acc.plus(p95).toDecimalPlaces(1, decimal_js_1.default.ROUND_HALF_EVEN);
    const alreadyPaidRounded = alreadyPaid.toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN).toFixed(0);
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
    if (windowCfg.indexBasis === 'PERCENT_OF_NORMAL') {
        const outcome = evaluatePercentOfNormalWindow(windowCfg, maxPossible);
        const weight = parseStrictDecimal(windowCfg.weightPct, 'weightPct', 'RN-56', 'CONFIG_INVALIDA');
        const grossGuaranteed = capital
            .mul(weight)
            .div(HUNDRED)
            .mul(outcome.payoutPct)
            .div(HUNDRED)
            .toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN);
        const advancePayable = decimal_js_1.default.max(ZERO, grossGuaranteed.minus(alreadyPaid)).toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN);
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
    const exitE = parseStrictDecimal(windowCfg.exitE, 'exitE', 'RN-56', 'CONFIG_INVALIDA');
    const allBps = parseBreakpoints(windowCfg.breakpoints);
    const secaBps = windowCfg.direction === 'AMBOS' && allBps.some((bp) => bp.directionSide !== undefined)
        ? allBps.filter((bp) => bp.directionSide === 'SECA')
        : allBps.filter((bp) => bp.directionSide !== 'EXCESSO');
    const outcome = evaluateDirectionalSide(maxPossible, 'SECA', triggerT, exitE, windowCfg.curveMode, secaBps, windowCfg.strictBoundaries === true);
    const weight = parseStrictDecimal(windowCfg.weightPct, 'weightPct', 'RN-56', 'CONFIG_INVALIDA');
    const weightedCap = capital.mul(weight).div(HUNDRED);
    const grossGuaranteed = weightedCap
        .mul(outcome.payoutPct)
        .div(HUNDRED)
        .toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN);
    const advancePayable = decimal_js_1.default.max(ZERO, grossGuaranteed.minus(alreadyPaid)).toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN);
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
//# sourceMappingURL=curve.js.map