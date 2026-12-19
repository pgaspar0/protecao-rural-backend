"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.calculatePremium = calculatePremium;
exports.isSatelliteSeries = isSatelliteSeries;
const decimal_js_1 = __importDefault(require("decimal.js"));
const curve_1 = require("./curve");
const types_1 = require("./types");
const ZERO = new decimal_js_1.default(0);
const ONE = new decimal_js_1.default(1);
const HUNDRED = new decimal_js_1.default(100);
const kz = (v) => decimal_js_1.default.max(ZERO, v).toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN);
const pct2 = (v) => v.toDecimalPlaces(2, decimal_js_1.default.ROUND_HALF_EVEN).toFixed(2);
function calculatePremium(config, historicalPayoutPcts, capitalKz, subsidyPct, options = {}) {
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
    let totalPremium;
    let commercialRateExact;
    let finalRateRounded;
    let breakdown;
    let sellable = true;
    if (config.pricingParams) {
        breakdown = priceAnnexA(config.pricingParams, parsedPayouts, pureRateExact, capital, options.seriesFilledBySatellite === true);
        totalPremium = new decimal_js_1.default(breakdown.totalPremiumKz);
        commercialRateExact = new decimal_js_1.default(breakdown.commercialRatePct);
        finalRateRounded = commercialRateExact;
        sellable = breakdown.sellable;
    }
    else {
        const loadingPct = (0, curve_1.parseStrictDecimal)(config.loadingPct, 'loadingPct', 'RN-62', 'CONFIG_INVALIDA');
        const ensoLoadingPct = config.ensoLoadingPct
            ? (0, curve_1.parseStrictDecimal)(config.ensoLoadingPct, 'ensoLoadingPct', 'RN-61', 'CONFIG_INVALIDA')
            : ZERO;
        const totalLoadingMultiplier = decimal_js_1.default.max(ZERO, ONE.plus(loadingPct.plus(ensoLoadingPct).div(HUNDRED)));
        commercialRateExact = pureRateExact.mul(totalLoadingMultiplier);
        const minRate = (0, curve_1.parseStrictDecimal)(config.minRatePct, 'minRatePct', 'RN-62', 'CONFIG_INVALIDA');
        const maxRate = (0, curve_1.parseStrictDecimal)(config.maxRatePct, 'maxRatePct', 'RN-62', 'CONFIG_INVALIDA');
        const clampedRate = decimal_js_1.default.min(maxRate, decimal_js_1.default.max(minRate, commercialRateExact));
        finalRateRounded = clampedRate.toDecimalPlaces(2, decimal_js_1.default.ROUND_HALF_EVEN);
        totalPremium = kz(capital.mul(finalRateRounded).div(HUNDRED));
    }
    const effectiveSubsidy = (0, curve_1.parseStrictDecimal)(subsidyPct ?? config.defaultSubsidyPct, 'subsidyPct', 'RN-62', 'VALOR_INVALIDO');
    if (effectiveSubsidy.lt(ZERO) || effectiveSubsidy.gt(HUNDRED)) {
        throw new types_1.EngineRuleError('VALOR_INVALIDO', 'Percentagem de subsídio deve estar entre 0 e 100.', 'RN-62');
    }
    const sponsorShare = kz(totalPremium.mul(effectiveSubsidy).div(HUNDRED));
    const farmerShare = totalPremium.minus(sponsorShare);
    const worstYearLoss = kz(capital.mul(worstYearPayout).div(HUNDRED));
    const expectedLossKz = capital.mul(pureRateExact).div(HUNDRED);
    const lossRatioWithoutSubsidyPct = totalPremium.gt(ZERO)
        ? pct2(expectedLossKz.div(totalPremium).mul(HUNDRED))
        : '0.00';
    const lossRatioWithSubsidyPct = farmerShare.gt(ZERO)
        ? pct2(expectedLossKz.div(farmerShare).mul(HUNDRED))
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
            const bpIndemnity = kz(weightedCap.mul(bpPct).div(HUNDRED));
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
        capitalKz: kz(capital).toFixed(0),
        pureRatePct: pct2(pureRateExact),
        commercialRatePct: pct2(commercialRateExact),
        finalRatePct: finalRateRounded.toFixed(2),
        totalPremiumKz: totalPremium.toFixed(0),
        subsidyPct: pct2(effectiveSubsidy),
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
        pricingModel: breakdown ? 'ANEXO_A_4_CAMADAS' : 'CARREGAMENTO_SIMPLES',
        sellable,
        ...(breakdown ? { breakdown } : {}),
    };
}
function isSatelliteSeries(sourceCode) {
    return !(sourceCode ?? '').toUpperCase().startsWith('INAMET');
}
function priceAnnexA(params, payouts, pe, capital, filledBySatellite) {
    const num = (v, field, rule) => (0, curve_1.parseStrictDecimal)(v, `pricingParams.${field}`, rule, 'CONFIG_INVALIDA');
    const lambdaBase = num(params.lambda, 'lambda', 'R15');
    const lambdaUncertain = num(params.lambdaUncertain, 'lambdaUncertain', 'R15');
    const managementPct = num(params.managementPct, 'managementPct', 'R16');
    const distributionPct = num(params.distributionPct, 'distributionPct', 'R16');
    const marginPct = num(params.marginPct, 'marginPct', 'R16');
    const taxesPct = num(params.taxesPct, 'taxesPct', 'R17');
    const minPremium = num(params.minPremiumKz, 'minPremiumKz', 'R19');
    const maxRate = num(params.maxCommercialRatePct, 'maxCommercialRatePct', 'R18');
    const expensesPct = managementPct.plus(distributionPct).plus(marginPct);
    if (lambdaBase.lt(ZERO) ||
        lambdaUncertain.lt(lambdaBase) ||
        managementPct.lt(ZERO) ||
        distributionPct.lt(ZERO) ||
        marginPct.lt(ZERO) ||
        expensesPct.gte(HUNDRED) ||
        taxesPct.lt(ZERO) ||
        minPremium.lt(ZERO) ||
        maxRate.lte(ZERO) ||
        !Number.isInteger(params.minSeriesYears) ||
        !Number.isInteger(params.minYearsForBaseLambda) ||
        params.minSeriesYears < 1 ||
        params.minYearsForBaseLambda < params.minSeriesYears) {
        throw new types_1.EngineRuleError('CONFIG_INVALIDA', 'Parâmetros de tarifação inválidos: λ ≥ 0, λ agravado ≥ λ, encargos em [0, 100), impostos e prémio mínimo ≥ 0, taxa máxima > 0.', 'R20');
    }
    const years = payouts.length;
    if (years < params.minSeriesYears) {
        throw new types_1.EngineRuleError('HISTORICO_INSUFICIENTE', `A série histórica tem ${years} anos; são precisos pelo menos ${params.minSeriesYears}. Complete-a com CHIRPS calibrado antes de tarifar.`, 'R7');
    }
    const variance = payouts
        .reduce((acc, r) => acc.plus(r.minus(pe).pow(2)), ZERO)
        .div(years);
    const sigma = variance.sqrt();
    const uncertain = filledBySatellite || years < params.minYearsForBaseLambda;
    const lambda = uncertain ? lambdaUncertain : lambdaBase;
    const ppExact = capital.mul(pe).div(HUNDRED);
    const prExact = capital.mul(pe.plus(lambda.mul(sigma))).div(HUNDRED);
    const pcExact = prExact.div(ONE.minus(expensesPct.div(HUNDRED)));
    const taxesExact = pcExact.mul(taxesPct).div(HUNDRED);
    const pc = kz(pcExact);
    const taxes = kz(taxesExact);
    let pt = pc.plus(taxes);
    const minPremiumApplied = pt.lt(minPremium);
    if (minPremiumApplied) {
        pt = kz(minPremium);
    }
    const commercialRate = pcExact.div(capital).mul(HUNDRED);
    const sellable = commercialRate.lte(maxRate);
    return {
        pricingModel: 'ANEXO_A_4_CAMADAS',
        pricingParamsVersion: params.version,
        seriesYears: years,
        seriesFilledBySatellite: filledBySatellite,
        expectedLossPct: pct2(pe),
        sigmaPct: pct2(sigma),
        lambda: lambda.toFixed(2),
        expensesPct: pct2(expensesPct),
        taxesPct: pct2(taxesPct),
        purePremiumKz: kz(ppExact).toFixed(0),
        riskPremiumKz: kz(prExact).toFixed(0),
        commercialPremiumKz: pc.toFixed(0),
        taxesKz: taxes.toFixed(0),
        totalPremiumKz: pt.toFixed(0),
        minPremiumApplied,
        commercialRatePct: pct2(commercialRate),
        maxCommercialRatePct: pct2(maxRate),
        sellable,
        ...(sellable
            ? {}
            : {
                blockedReason: `Taxa comercial de ${pct2(commercialRate)}% acima do máximo de ${pct2(maxRate)}%: o produto não se vende nestas condições. Baixe os limites de activação ou reveja o produto.`,
            }),
    };
}
//# sourceMappingURL=pricing.js.map