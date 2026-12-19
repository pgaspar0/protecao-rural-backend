"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.canonicalJson = canonicalJson;
exports.createVerificationReceipt = createVerificationReceipt;
exports.verifyVerificationReceipt = verifyVerificationReceipt;
const crypto_1 = require("crypto");
const decimal_js_1 = __importDefault(require("decimal.js"));
const curve_1 = require("./curve");
function canonicalJson(value) {
    if (value === null) {
        return 'null';
    }
    if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return '[' + value.map((item) => (item === undefined ? 'null' : canonicalJson(item))).join(',') + ']';
    }
    if (typeof value === 'object') {
        const obj = value;
        const keys = Object.keys(obj).sort();
        const parts = [];
        for (const key of keys) {
            const val = obj[key];
            if (val !== undefined) {
                parts.push(`${JSON.stringify(key)}:${canonicalJson(val)}`);
            }
        }
        return '{' + parts.join(',') + '}';
    }
    return JSON.stringify(value);
}
function sha256Hex(payload) {
    return (0, crypto_1.createHash)('sha256').update(payload, 'utf8').digest('hex');
}
function createVerificationReceipt(input) {
    let indemnityPct;
    let indemnityKz;
    let netPayableKz;
    let validDays;
    let totalDays;
    let observedRainfallMm;
    let resolvedAccumulatedMm = input.accumulatedMm;
    if (input.settlementPhase === 'ADVANCE') {
        if (!input.dekadKey || input.p95RemainingMm === undefined) {
            throw new Error('ADVANCE receipt requires dekadKey and p95RemainingMm.');
        }
        if (resolvedAccumulatedMm === undefined) {
            let sum = new decimal_js_1.default(0);
            for (const obs of input.observations) {
                if (obs.valid !== false && obs.qualityFlag !== 'INVALID') {
                    sum = sum.plus(new decimal_js_1.default(obs.valueMm));
                }
            }
            resolvedAccumulatedMm = sum.toDecimalPlaces(1, decimal_js_1.default.ROUND_HALF_EVEN).toFixed(1);
        }
        const adv = (0, curve_1.evaluateEarlyAdvance)(input.windowConfig, resolvedAccumulatedMm, input.p95RemainingMm, input.capitalKz, input.alreadyPaidKz, input.dekadKey);
        indemnityPct = adv.guaranteedPct;
        indemnityKz = adv.grossGuaranteedKz;
        netPayableKz = adv.advancePayableKz;
        validDays = input.observations.filter((o) => o.valid !== false && o.qualityFlag !== 'INVALID').length;
        totalDays = input.expectedDays ?? input.observations.length;
        observedRainfallMm = adv.accumulatedMm;
    }
    else {
        const evalRes = (0, curve_1.evaluateWindow)(input.windowConfig, input.observations, input.capitalKz, input.alreadyPaidKz, input.expectedDays, {
            settlementModel: input.settlementModel,
            deductiblePct: input.deductiblePct,
            evaluatedLossKz: input.evaluatedLossKz,
        });
        indemnityPct = evalRes.payoutPct;
        indemnityKz = evalRes.indemnityKz;
        netPayableKz = evalRes.netPayableKz;
        validDays = evalRes.validDays;
        totalDays = evalRes.totalDays;
        observedRainfallMm = evalRes.observedRainfallMm;
    }
    const payloadWithoutHash = {
        receiptVersion: input.receiptVersion ?? '1.0',
        policyNumber: input.policyNumber,
        productCode: input.productCode,
        productVersion: input.productVersion,
        capitalKz: input.capitalKz,
        windowConfig: input.windowConfig,
        settlementPhase: input.settlementPhase,
        alreadyPaidKz: input.alreadyPaidKz,
        observations: input.observations,
        ...(input.expectedDays !== undefined ? { expectedDays: input.expectedDays } : {}),
        ...(input.dekadKey !== undefined ? { dekadKey: input.dekadKey } : {}),
        ...(resolvedAccumulatedMm !== undefined ? { accumulatedMm: resolvedAccumulatedMm } : {}),
        ...(input.p95RemainingMm !== undefined ? { p95RemainingMm: input.p95RemainingMm } : {}),
        ...(input.evaluatedLossKz !== undefined ? { evaluatedLossKz: input.evaluatedLossKz } : {}),
        ...(input.settlementModel !== undefined ? { settlementModel: input.settlementModel } : {}),
        ...(input.deductiblePct !== undefined ? { deductiblePct: input.deductiblePct } : {}),
        observationsSummary: {
            sourceCode: input.sourceCode,
            datasetVersion: input.datasetVersion,
            rawFileSha256: input.rawFileSha256,
            validDays,
            totalDays,
            observedRainfallMm,
        },
        ruleCodesApplied: [...input.ruleCodesApplied],
        indemnityPct,
        indemnityKz,
        netPayableKz,
    };
    const receiptHash = sha256Hex(canonicalJson(payloadWithoutHash));
    return {
        ...payloadWithoutHash,
        receiptHash,
    };
}
function verifyVerificationReceipt(receipt) {
    try {
        if (!receipt || typeof receipt !== 'object') {
            return {
                hashValid: false,
                mathValid: false,
                recomputedIndemnityKz: '0',
                discrepancyKz: '0',
            };
        }
        const { receiptHash, ...payloadWithoutHash } = receipt;
        const expectedHash = sha256Hex(canonicalJson(payloadWithoutHash));
        const hashValid = typeof receiptHash === 'string' &&
            receiptHash.length === 64 &&
            expectedHash === receiptHash;
        let recomputedIndemnityKz = '0';
        let recomputedNetPayableKz = '0';
        let recomputedPct = '0';
        if (receipt.settlementPhase === 'ADVANCE') {
            if (!receipt.dekadKey || receipt.p95RemainingMm === undefined) {
                return {
                    hashValid,
                    mathValid: false,
                    recomputedIndemnityKz: '0',
                    discrepancyKz: '0',
                };
            }
            const accMm = receipt.accumulatedMm ?? receipt.observationsSummary?.observedRainfallMm ?? '0';
            const adv = (0, curve_1.evaluateEarlyAdvance)(receipt.windowConfig, accMm, receipt.p95RemainingMm, receipt.capitalKz, receipt.alreadyPaidKz ?? '0', receipt.dekadKey);
            recomputedIndemnityKz = adv.grossGuaranteedKz;
            recomputedNetPayableKz = adv.advancePayableKz;
            recomputedPct = adv.guaranteedPct;
        }
        else {
            const obsInput = Array.isArray(receipt.observations) && receipt.observations.length > 0
                ? receipt.observations
                : receipt.observationsSummary?.observedRainfallMm !== undefined
                    ? [{ valueMm: receipt.observationsSummary.observedRainfallMm, valid: true }]
                    : [];
            const evalRes = (0, curve_1.evaluateWindow)(receipt.windowConfig, obsInput, receipt.capitalKz, receipt.alreadyPaidKz ?? '0', receipt.expectedDays, {
                settlementModel: receipt.settlementModel,
                deductiblePct: receipt.deductiblePct,
                evaluatedLossKz: receipt.evaluatedLossKz,
            });
            recomputedIndemnityKz = evalRes.indemnityKz;
            recomputedNetPayableKz = evalRes.netPayableKz;
            recomputedPct = evalRes.payoutPct;
        }
        const claimedIndemnity = new decimal_js_1.default(receipt.indemnityKz);
        const recomputedIndemnity = new decimal_js_1.default(recomputedIndemnityKz);
        const claimedNet = new decimal_js_1.default(receipt.netPayableKz);
        const recomputedNet = new decimal_js_1.default(recomputedNetPayableKz);
        const claimedPct = new decimal_js_1.default(receipt.indemnityPct);
        const recomputedPctDec = new decimal_js_1.default(recomputedPct);
        const grossDiscrepancy = recomputedIndemnity.minus(claimedIndemnity).abs();
        const netDiscrepancy = recomputedNet.minus(claimedNet).abs();
        const discrepancy = grossDiscrepancy.gt(0) ? grossDiscrepancy : netDiscrepancy;
        const mathValid = recomputedIndemnity.eq(claimedIndemnity) &&
            recomputedNet.eq(claimedNet) &&
            recomputedPctDec.eq(claimedPct);
        return {
            hashValid,
            mathValid,
            recomputedIndemnityKz,
            discrepancyKz: discrepancy.toFixed(0),
        };
    }
    catch {
        return {
            hashValid: false,
            mathValid: false,
            recomputedIndemnityKz: '0',
            discrepancyKz: '0',
        };
    }
}
//# sourceMappingURL=receipt.js.map