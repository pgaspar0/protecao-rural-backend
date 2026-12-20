"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.projectRainOutlook = projectRainOutlook;
const decimal_js_1 = __importDefault(require("decimal.js"));
const curve_1 = require("./curve");
const normal_1 = require("./normal");
const types_1 = require("./types");
const RULE = 'RN-85';
const ZERO = new decimal_js_1.default(0);
const HUNDRED = new decimal_js_1.default(100);
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
function parseDate(value, field) {
    const match = DATE_RE.exec(value);
    if (!match) {
        throw new types_1.EngineRuleError('DATA_INVALIDA', `${field} tem de ser AAAA-MM-DD.`, RULE);
    }
    return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}
function daysInMonth(y, m) {
    if (m === 2) {
        return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
    }
    return [4, 6, 9, 11].includes(m) ? 30 : 31;
}
function toUtcMs(p) {
    return Date.UTC(p.y, p.m - 1, p.d);
}
function windowMonths(from, to) {
    const out = [];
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
function monthValue(monthly, m) {
    const raw = Object.prototype.hasOwnProperty.call(monthly, String(m)) ? monthly[String(m)] : undefined;
    if (raw === undefined) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', `Falta a chuva esperada do mês ${m}.`, RULE);
    }
    const value = (0, curve_1.parseStrictDecimal)(raw, `monthlyExpectedMm.${m}`, RULE, 'CONFIG_INVALIDA');
    if (value.lt(ZERO)) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', `Chuva esperada negativa no mês ${m}.`, RULE);
    }
    return value;
}
function projectRainOutlook(input) {
    const { windowCfg } = input;
    if (!windowCfg.normalMm) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'A janela tem de estar resolvida com a normal da estação.', RULE);
    }
    const normal = (0, curve_1.parseStrictDecimal)(windowCfg.normalMm, 'normalMm', RULE, 'CONFIG_INVALIDA');
    if (normal.lte(ZERO)) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'A normal da janela tem de ser positiva.', RULE);
    }
    const accumulated = (0, curve_1.parseStrictDecimal)(input.accumulatedMm, 'accumulatedMm', RULE, 'VALOR_INVALIDO');
    const capital = (0, curve_1.parseStrictDecimal)(input.capitalKz, 'capitalKz', RULE, 'VALOR_INVALIDO');
    if (accumulated.lt(ZERO) || capital.lt(ZERO)) {
        throw new types_1.EngineRuleError('VALOR_INVALIDO', 'Chuva medida e capital não podem ser negativos.', RULE);
    }
    const from = parseDate(input.windowFromDate, 'windowFromDate');
    const to = parseDate(input.windowToDate, 'windowToDate');
    if (toUtcMs(to) < toUtcMs(from)) {
        throw new types_1.EngineRuleError('DATA_INVALIDA', 'O fim da janela é anterior ao início.', RULE);
    }
    const months = windowMonths(from, to);
    let modelWindowSum = ZERO;
    for (const { y, m } of months) {
        const dim = daysInMonth(y, m);
        const firstDay = y === from.y && m === from.m ? from.d : 1;
        const lastDay = y === to.y && m === to.m ? to.d : dim;
        modelWindowSum = modelWindowSum.add(monthValue(input.monthlyExpectedMm, m).mul(lastDay - firstDay + 1).div(dim));
    }
    if (modelWindowSum.lte(ZERO)) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'O modelo não espera chuva nesta janela.', RULE);
    }
    const bias = normal.div(modelWindowSum);
    let startRemainingMs = toUtcMs(from);
    if (input.observedThroughDate) {
        const obs = parseDate(input.observedThroughDate, 'observedThroughDate');
        startRemainingMs = Math.max(startRemainingMs, toUtcMs(obs) + 86_400_000);
    }
    const endMs = toUtcMs(to);
    let expectedRemaining = ZERO;
    const monthRows = [];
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
            expectedMm: expected.toDecimalPlaces(1, decimal_js_1.default.ROUND_HALF_EVEN).toFixed(1),
        });
    }
    const projected = accumulated.add(expectedRemaining).toDecimalPlaces(1, decimal_js_1.default.ROUND_HALF_EVEN);
    const outcome = (0, curve_1.evaluateCurveAtRainfall)(windowCfg, projected);
    const projectedKz = capital.mul(outcome.payoutPct).div(HUNDRED).toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN);
    const trigger = (0, curve_1.parseStrictDecimal)(windowCfg.triggerT, 'triggerT', RULE, 'CONFIG_INVALIDA');
    const stillNeeded = windowCfg.direction === 'EXCESSO' ? ZERO : decimal_js_1.default.max(ZERO, trigger.sub(accumulated));
    const asOfMs = toUtcMs(parseDate(input.asOfDate, 'asOfDate'));
    const status = asOfMs < toUtcMs(from) ? 'ANTES_DA_JANELA' : asOfMs > endMs || startRemainingMs > endMs ? 'JANELA_TERMINADA' : 'EM_CURSO';
    return {
        observedMm: accumulated.toDecimalPlaces(1, decimal_js_1.default.ROUND_HALF_EVEN).toFixed(1),
        expectedRemainingMm: expectedRemaining.toDecimalPlaces(1, decimal_js_1.default.ROUND_HALF_EVEN).toFixed(1),
        projectedMm: projected.toFixed(1),
        normalMm: normal.toFixed(1),
        biasFactor: bias.toDecimalPlaces(4, decimal_js_1.default.ROUND_HALF_EVEN).toFixed(4),
        projectedIndexPct: (0, normal_1.indexPctOfNormal)(projected.toFixed(1), normal.toString()),
        projectedPayoutPct: outcome.payoutPct.toString(),
        projectedSeverity: outcome.severityLabel,
        projectedKz: projectedKz.toFixed(0),
        rainStillNeededMm: stillNeeded.toDecimalPlaces(1, decimal_js_1.default.ROUND_HALF_EVEN).toFixed(1),
        status,
        months: monthRows,
    };
}
//# sourceMappingURL=outlook.js.map