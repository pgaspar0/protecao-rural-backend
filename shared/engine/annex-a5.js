"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ANNEX_SOURCE_CONFLICT_PP = exports.ANNEX_A5_EXCESS_TIERS = exports.ANNEX_A5_DROUGHT_TIERS = void 0;
exports.computeIndexPct = computeIndexPct;
exports.evaluateIndexTier = evaluateIndexTier;
exports.tierLimitsInMm = tierLimitsInMm;
exports.detectIndexConflictPp = detectIndexConflictPp;
const decimal_js_1 = __importDefault(require("decimal.js"));
const types_1 = require("./types");
const ZERO = new decimal_js_1.default(0);
const HUNDRED = new decimal_js_1.default(100);
exports.ANNEX_A5_DROUGHT_TIERS = Object.freeze([
    { limitPct: '75', payoutPct: '25', severity: 'LEVE' },
    { limitPct: '60', payoutPct: '50', severity: 'MODERADA' },
    { limitPct: '45', payoutPct: '100', severity: 'MAXIMA' },
]);
exports.ANNEX_A5_EXCESS_TIERS = Object.freeze([
    { limitPct: '140', payoutPct: '25', severity: 'LEVE' },
    { limitPct: '160', payoutPct: '50', severity: 'MODERADA' },
    { limitPct: '180', payoutPct: '100', severity: 'MAXIMA' },
]);
exports.ANNEX_SOURCE_CONFLICT_PP = '10';
function dec(value, field, rule) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', `Campo numérico obrigatório inválido: ${field}.`, rule);
    }
    let parsed;
    try {
        parsed = new decimal_js_1.default(value.trim());
    }
    catch {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', `Valor decimal inválido em ${field}: ${value}.`, rule);
    }
    if (!parsed.isFinite()) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', `Valor não finito em ${field}.`, rule);
    }
    return parsed;
}
function computeIndexPct(rainfallMm, normalMm) {
    const r = dec(rainfallMm, 'rainfallMm', 'R28');
    const n = dec(normalMm, 'normalMm', 'R28');
    if (n.lte(ZERO)) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'A chuva normal da janela tem de ser positiva.', 'R28');
    }
    if (r.lt(ZERO)) {
        throw new types_1.EngineRuleError('VALOR_INVALIDO', 'A chuva medida não pode ser negativa.', 'R28');
    }
    return r.mul(HUNDRED).div(n).toDecimalPlaces(1, decimal_js_1.default.ROUND_HALF_EVEN).toFixed(1);
}
function parseTiers(tiers, direction) {
    if (!Array.isArray(tiers) || tiers.length === 0) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'A tabela de escalões (A.5) está vazia.', 'R28');
    }
    const parsed = tiers.map((tier, i) => {
        const limit = dec(tier.limitPct, `indexTiers[${i}].limitPct`, 'R28');
        const payout = dec(tier.payoutPct, `indexTiers[${i}].payoutPct`, 'R28');
        if (limit.lte(ZERO)) {
            throw new types_1.EngineRuleError('CONFIG_INVALIDA', `Limite não positivo em indexTiers[${i}].`, 'R28');
        }
        if (payout.lte(ZERO) || payout.gt(HUNDRED)) {
            throw new types_1.EngineRuleError('CONFIG_INVALIDA', `Pagamento fora de ]0, 100] em indexTiers[${i}].`, 'R28');
        }
        return { limit, payout, tier };
    });
    parsed.sort((a, b) => (direction === 'SECA' ? b.limit.cmp(a.limit) : a.limit.cmp(b.limit)));
    for (let i = 1; i < parsed.length; i += 1) {
        if (parsed[i].limit.eq(parsed[i - 1].limit)) {
            throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'Dois escalões com o mesmo limite.', 'R28');
        }
        if (parsed[i].payout.lte(parsed[i - 1].payout)) {
            throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'O pagamento tem de crescer com a gravidade do escalão.', 'R28');
        }
    }
    if (direction === 'SECA' && parsed[0].limit.gt(HUNDRED)) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'Na seca os limites têm de ficar abaixo de 100% da normal.', 'R28');
    }
    if (direction === 'EXCESSO' && parsed[0].limit.lt(HUNDRED)) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'No excesso os limites têm de ficar acima de 100% da normal.', 'R28');
    }
    return parsed;
}
function evaluateIndexTier(indexPct, direction, tiers) {
    const i = dec(indexPct, 'indexPct', 'R28').toDecimalPlaces(1, decimal_js_1.default.ROUND_HALF_EVEN);
    const sorted = parseTiers(tiers, direction);
    let matched = null;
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
function tierLimitsInMm(normalMm, tiers) {
    const n = dec(normalMm, 'normalMm', 'R28');
    if (n.lte(ZERO)) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'A chuva normal da janela tem de ser positiva.', 'R28');
    }
    return tiers.map((t, i) => ({
        limitPct: dec(t.limitPct, `indexTiers[${i}].limitPct`, 'R28').toString(),
        limitMm: n
            .mul(dec(t.limitPct, `indexTiers[${i}].limitPct`, 'R28'))
            .div(HUNDRED)
            .toDecimalPlaces(1, decimal_js_1.default.ROUND_HALF_EVEN)
            .toFixed(1),
        payoutPct: dec(t.payoutPct, `indexTiers[${i}].payoutPct`, 'R28').toString(),
    }));
}
function detectIndexConflictPp(decisionRainfallMm, confirmationRainfallMm, normalMm, thresholdPp = exports.ANNEX_SOURCE_CONFLICT_PP, options = {}) {
    const threshold = dec(thresholdPp, 'thresholdPp', 'R35');
    if (threshold.lte(ZERO)) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'A tolerância entre fontes tem de ser positiva.', 'R35');
    }
    const iDecision = new decimal_js_1.default(computeIndexPct(decisionRainfallMm, normalMm));
    const iConfirmation = new decimal_js_1.default(computeIndexPct(confirmationRainfallMm, options.confirmationNormalMm ?? normalMm));
    const difference = iDecision.minus(iConfirmation).abs();
    const conflict = difference.gte(threshold);
    const base = {
        conflict,
        decisionIndexPct: iDecision.toFixed(1),
        confirmationIndexPct: iConfirmation.toFixed(1),
        differencePp: difference.toFixed(1),
        thresholdPp: threshold.toString(),
    };
    if (!options.direction || !options.tiers) {
        return { ...base, requiresOperator: conflict };
    }
    const decisionPayoutPct = evaluateIndexTier(base.decisionIndexPct, options.direction, options.tiers).payoutPct;
    const confirmationPayoutPct = evaluateIndexTier(base.confirmationIndexPct, options.direction, options.tiers).payoutPct;
    const somebodyPays = decisionPayoutPct !== '0' || confirmationPayoutPct !== '0';
    return {
        ...base,
        requiresOperator: conflict && somebodyPays,
        decisionPayoutPct,
        confirmationPayoutPct,
    };
}
//# sourceMappingURL=annex-a5.js.map