"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.calculatePremium = calculatePremium;
const decimal_js_1 = __importDefault(require("decimal.js"));
const curve_1 = require("./curve");
const types_1 = require("./types");
const ZERO = new decimal_js_1.default(0);
const HUNDRED = new decimal_js_1.default(100);
function calculatePremium(config, historicalPayoutPcts, capitalKz, subsidyPct) {
    const capital = (0, curve_1.parseStrictDecimal)(capitalKz, 'capitalKz', 'RN-07', 'CAPITAL_INVALIDO');
    const minCapital = (0, curve_1.parseStrictDecimal)(config.minCapitalKz, 'minCapitalKz', 'RN-07', 'CONFIG_INVALIDA');
    const maxCapital = (0, curve_1.parseStrictDecimal)(config.maxCapitalKz, 'maxCapitalKz', 'RN-07', 'CONFIG_INVALIDA');
    if (capital.lte(ZERO) || capital.lt(minCapital) || capital.gt(maxCapital)) {
        throw new types_1.EngineRuleError('CAPITAL_FORA_LIMITES', `Capital seguro (${capital.toFixed(0)} Kz) deve estar entre ${minCapital.toFixed(0)} e ${maxCapital.toFixed(0)} Kz.`, 'RN-07');
    }
    if (!Array.isArray(historicalPayoutPcts) || historicalPayoutPcts.length === 0) {
        throw new types_1.EngineRuleError('HISTORICO_INSUFICIENTE', 'Série histórica de pagamentos vazia para cálculo de tarifa.', 'RN-60');
    }
    const parsedPayouts = [];
    let sumPayouts = ZERO;
    let historicalTriggerCount = 0;
    let worstYearPayout = ZERO;
    for (let i = 0; i < historicalPayoutPcts.length; i += 1) {
        const pct = (0, curve_1.parseStrictDecimal)(historicalPayoutPcts[i], `historicalPayoutPcts[${i}]`, 'RN-60', 'VALOR_INVALIDO');
        if (pct.lt(ZERO) || pct.gt(HUNDRED)) {
            throw new types_1.EngineRuleError('VALOR_INVALIDO', `Percentagem histórica fora de [0, 100] no índice ${i}.`, 'RN-60');
        }
        parsedPayouts.push(pct);
        sumPayouts = sumPayouts.plus(pct);
        if (pct.gt(ZERO)) {
            historicalTriggerCount += 1;
        }
        if (pct.gt(worstYearPayout)) {
            worstYearPayout = pct;
        }
    }
    const totalYears = parsedPayouts.length;
    const pureRateExact = sumPayouts.div(totalYears);
    const loadingPct = (0, curve_1.parseStrictDecimal)(config.loadingPct, 'loadingPct', 'RN-62', 'CONFIG_INVALIDA');
    const ensoLoadingPct = config.ensoLoadingPct
        ? (0, curve_1.parseStrictDecimal)(config.ensoLoadingPct, 'ensoLoadingPct', 'RN-61', 'CONFIG_INVALIDA')
        : ZERO;
    const totalLoadingMultiplier = decimal_js_1.default.max(ZERO, new decimal_js_1.default(1).plus(loadingPct.plus(ensoLoadingPct).div(HUNDRED)));
    const commercialRateExact = pureRateExact.mul(totalLoadingMultiplier);
    const minRate = (0, curve_1.parseStrictDecimal)(config.minRatePct, 'minRatePct', 'RN-62', 'CONFIG_INVALIDA');
    const maxRate = (0, curve_1.parseStrictDecimal)(config.maxRatePct, 'maxRatePct', 'RN-62', 'CONFIG_INVALIDA');
    const clampedRate = decimal_js_1.default.min(maxRate, decimal_js_1.default.max(minRate, commercialRateExact));
    const finalRateRounded = clampedRate.toDecimalPlaces(2, decimal_js_1.default.ROUND_HALF_EVEN);
    const effectiveSubsidy = (0, curve_1.parseStrictDecimal)(subsidyPct ?? config.defaultSubsidyPct, 'subsidyPct', 'RN-62', 'VALOR_INVALIDO');
    if (effectiveSubsidy.lt(ZERO) || effectiveSubsidy.gt(HUNDRED)) {
        throw new types_1.EngineRuleError('VALOR_INVALIDO', 'Percentagem de subsídio deve estar entre 0 e 100.', 'RN-62');
    }
    const totalPremium = capital
        .mul(finalRateRounded)
        .div(HUNDRED)
        .toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN);
    const sponsorShare = totalPremium
        .mul(effectiveSubsidy)
        .div(HUNDRED)
        .toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN);
    const farmerShare = totalPremium.minus(sponsorShare);
    const worstYearLoss = capital
        .mul(worstYearPayout)
        .div(HUNDRED)
        .toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN);
    const expectedLossKz = capital.mul(pureRateExact).div(HUNDRED);
    const lossRatioWithoutSubsidyPct = totalPremium.gt(ZERO)
        ? expectedLossKz
            .div(totalPremium)
            .mul(HUNDRED)
            .toDecimalPlaces(2, decimal_js_1.default.ROUND_HALF_EVEN)
            .toFixed(2)
        : '0.00';
    const lossRatioWithSubsidyPct = farmerShare.gt(ZERO)
        ? expectedLossKz
            .div(farmerShare)
            .mul(HUNDRED)
            .toDecimalPlaces(2, decimal_js_1.default.ROUND_HALF_EVEN)
            .toFixed(2)
        : '0.00';
    const severityTable = [];
    for (const win of config.windows) {
        const weight = (0, curve_1.parseStrictDecimal)(win.weightPct, 'weightPct', 'RN-56', 'CONFIG_INVALIDA');
        const weightedCap = capital.mul(weight).div(HUNDRED);
        for (const bp of win.breakpoints) {
            if (bp.severity === 'SEM_EVENTO') {
                continue;
            }
            const bpPct = (0, curve_1.parseStrictDecimal)(bp.payoutPct, 'bp.payoutPct', 'RN-14', 'CONFIG_INVALIDA');
            const bpIndemnity = weightedCap
                .mul(bpPct)
                .div(HUNDRED)
                .toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN);
            const directionSide = bp.directionSide ?? (win.direction === 'EXCESSO' ? 'EXCESSO' : 'SECA');
            severityTable.push({
                windowId: win.windowId,
                directionSide,
                severity: bp.severity,
                rainfallMm: bp.rainfallMm,
                payoutPct: bp.payoutPct,
                indemnityKz: bpIndemnity.toFixed(0),
            });
        }
    }
    return {
        capitalKz: capital.toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN).toFixed(0),
        pureRatePct: pureRateExact.toDecimalPlaces(2, decimal_js_1.default.ROUND_HALF_EVEN).toFixed(2),
        commercialRatePct: commercialRateExact.toDecimalPlaces(2, decimal_js_1.default.ROUND_HALF_EVEN).toFixed(2),
        finalRatePct: finalRateRounded.toFixed(2),
        totalPremiumKz: totalPremium.toFixed(0),
        subsidyPct: effectiveSubsidy.toDecimalPlaces(2, decimal_js_1.default.ROUND_HALF_EVEN).toFixed(2),
        sponsorShareKz: sponsorShare.toFixed(0),
        farmerShareKz: farmerShare.toFixed(0),
        historicalTriggerCount,
        historicalTotalYears: totalYears,
        worstYearPayoutPct: worstYearPayout.toString(),
        worstYearLossKz: worstYearLoss.toFixed(0),
        expectedLossRatioPct: lossRatioWithoutSubsidyPct,
        lossRatioWithoutSubsidyPct,
        lossRatioWithSubsidyPct,
        severityTable,
    };
}
//# sourceMappingURL=pricing.js.map