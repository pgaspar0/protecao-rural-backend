"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ANNEX_A5_EXCESS_TIERS = exports.ANNEX_A5_DROUGHT_TIERS = void 0;
exports.indexPctOfNormal = indexPctOfNormal;
exports.resolveWindowForNormal = resolveWindowForNormal;
exports.isUnresolvedPctWindow = isUnresolvedPctWindow;
exports.resolveConfigForNormals = resolveConfigForNormals;
const decimal_js_1 = __importDefault(require("decimal.js"));
const curve_1 = require("./curve");
const types_1 = require("./types");
const ZERO = new decimal_js_1.default(0);
const HUNDRED = new decimal_js_1.default(100);
exports.ANNEX_A5_DROUGHT_TIERS = [
    { limitPct: '75', payoutPct: '25', severity: 'LEVE' },
    { limitPct: '60', payoutPct: '50', severity: 'MODERADA' },
    { limitPct: '45', payoutPct: '100', severity: 'SEVERA' },
];
exports.ANNEX_A5_EXCESS_TIERS = [
    { limitPct: '140', payoutPct: '25', severity: 'LEVE' },
    { limitPct: '160', payoutPct: '50', severity: 'MODERADA' },
    { limitPct: '180', payoutPct: '100', severity: 'SEVERA' },
];
function indexPctOfNormal(rainfallMm, normalMm) {
    const rain = (0, curve_1.parseStrictDecimal)(rainfallMm, 'rainfallMm', 'R26', 'VALOR_INVALIDO');
    const normal = (0, curve_1.parseStrictDecimal)(normalMm, 'normalMm', 'R26', 'CONFIG_INVALIDA');
    if (normal.lte(ZERO)) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'A normal da janela tem de ser positiva.', 'R26');
    }
    return rain.div(normal).mul(HUNDRED).toDecimalPlaces(2, decimal_js_1.default.ROUND_HALF_EVEN).toFixed(2);
}
function limitMm(normal, limitPct) {
    return normal.mul(limitPct).div(HUNDRED).toString();
}
function resolveWindowForNormal(windowCfg, normalMm) {
    if (!windowCfg.pctOfNormal) {
        return windowCfg;
    }
    if (windowCfg.direction === 'AMBOS') {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'Tabela em % da normal ainda não suporta janelas AMBOS: use uma janela por direcção.', 'R26');
    }
    const normal = (0, curve_1.parseStrictDecimal)(normalMm, 'normalMm', 'R26', 'CONFIG_INVALIDA');
    if (normal.lte(ZERO)) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', `Normal da janela ${windowCfg.windowId} inválida (${normalMm} mm): tem de ser positiva.`, 'R26');
    }
    const tiers = windowCfg.pctOfNormal.tiers ?? [];
    if (tiers.length === 0) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', `Janela ${windowCfg.windowId} sem escalões em % da normal.`, 'R28');
    }
    const isDrought = windowCfg.direction === 'SECA';
    const parsed = tiers.map((t, i) => ({
        limit: (0, curve_1.parseStrictDecimal)(t.limitPct, `pctOfNormal.tiers[${i}].limitPct`, 'R28', 'CONFIG_INVALIDA'),
        payout: (0, curve_1.parseStrictDecimal)(t.payoutPct, `pctOfNormal.tiers[${i}].payoutPct`, 'R28', 'CONFIG_INVALIDA'),
        severity: t.severity,
    }));
    for (let i = 0; i < parsed.length; i += 1) {
        const t = parsed[i];
        if (t.limit.lte(ZERO) || t.payout.lte(ZERO) || t.payout.gt(HUNDRED)) {
            throw new types_1.EngineRuleError('CONFIG_INVALIDA', `Escalão ${i} inválido: limite > 0 e pagamento em ]0, 100].`, 'R28');
        }
        if (i > 0) {
            const prev = parsed[i - 1];
            const limitOrdered = isDrought ? t.limit.lt(prev.limit) : t.limit.gt(prev.limit);
            if (!limitOrdered || !t.payout.gt(prev.payout)) {
                throw new types_1.EngineRuleError('CONFIG_INVALIDA', isDrought
                    ? 'Escalões de seca: limites estritamente decrescentes e pagamentos crescentes (ex.: 75/60/45 → 25/50/100).'
                    : 'Escalões de excesso: limites estritamente crescentes e pagamentos crescentes (ex.: 140/160/180 → 25/50/100).', 'R28');
            }
        }
    }
    const breakpoints = parsed.map((t) => ({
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
function isUnresolvedPctWindow(windowCfg) {
    return Boolean(windowCfg.pctOfNormal) && windowCfg.triggerT === types_1.PCT_OF_NORMAL_PLACEHOLDER;
}
function resolveConfigForNormals(config, normalsByWindowId) {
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
                throw new types_1.EngineRuleError('NORMAL_INDISPONIVEL', `Sem normal histórica para a janela ${w.windowId} nesta localização de referência.`, 'R26');
            }
            return resolveWindowForNormal(w, normal);
        }),
    };
}
//# sourceMappingURL=normal.js.map