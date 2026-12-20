"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.payoutPctAtLimits = payoutPctAtLimits;
exports.basisRiskQuadrant = basisRiskQuadrant;
exports.classifyBasisRisk = classifyBasisRisk;
const decimal_js_1 = __importDefault(require("decimal.js"));
const types_1 = require("./types");
function dec(value, field) {
    try {
        const d = new decimal_js_1.default(value);
        if (!d.isFinite())
            throw new Error('not finite');
        return d;
    }
    catch {
        throw new types_1.EngineRuleError('VALOR_INVALIDO', `Valor inválido em ${field}: ${value}.`, 'RN-88');
    }
}
function payoutPctAtLimits(rainfallMm, limits) {
    const r = dec(rainfallMm, 'rainfallMm');
    let best = new decimal_js_1.default(0);
    for (const t of limits.tiers) {
        const limit = dec(t.limitMm, 'limitMm');
        const hit = limits.direction === 'SECA' ? r.lt(limit) : r.gt(limit);
        const pct = dec(t.payoutPct, 'payoutPct');
        if (hit && pct.gt(best))
            best = pct;
    }
    return best.toString();
}
function basisRiskQuadrant(referencePayoutPct, neighbourPayoutPct) {
    const ref = dec(referencePayoutPct, 'referencePayoutPct').gt(0);
    const nb = dec(neighbourPayoutPct, 'neighbourPayoutPct').gt(0);
    if (ref && nb)
        return 'Q1';
    if (!ref && nb)
        return 'Q2';
    if (ref && !nb)
        return 'Q3';
    return 'Q4';
}
function ratePct(num, den) {
    if (den === 0)
        return null;
    return new decimal_js_1.default(num).mul(100).div(den).toDecimalPlaces(1, decimal_js_1.default.ROUND_HALF_EVEN).toFixed(1);
}
function classifyBasisRisk(seasons, referenceLimits, neighbourLimits) {
    const quadrants = { Q1: 0, Q2: 0, Q3: 0, Q4: 0 };
    const seasonsByQuadrant = { Q1: [], Q2: [], Q3: [], Q4: [] };
    const excludedSeasons = [];
    const results = [];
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
//# sourceMappingURL=basis-risk.js.map