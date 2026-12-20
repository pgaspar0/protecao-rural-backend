"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.payoutPctAtLimits = exports.classifyBasisRisk = exports.basisRiskQuadrant = exports.projectRainOutlook = exports.verifyVerificationReceipt = exports.createVerificationReceipt = exports.canonicalJson = exports.buildExplanation = exports.assertPlainLanguage = exports.FORBIDDEN_CLIENT_TERMS = exports.resolveWindowForNormal = exports.resolveConfigForNormals = exports.isUnresolvedPctWindow = exports.indexPctOfNormal = exports.isSatelliteSeries = exports.calculatePremium = exports.tierLimitsInMm = exports.evaluateIndexTier = exports.detectIndexConflictPp = exports.computeIndexPct = exports.ANNEX_SOURCE_CONFLICT_PP = exports.ANNEX_A5_EXCESS_TIERS = exports.ANNEX_A5_DROUGHT_TIERS = exports.evaluatePercentOfNormalWindow = exports.evaluateEarlyAdvance = exports.evaluateWindow = exports.evaluateTraditionalIndemnity = exports.evaluateCurveAtRainfall = exports.parseStrictDecimal = void 0;
__exportStar(require("./types"), exports);
var curve_1 = require("./curve");
Object.defineProperty(exports, "parseStrictDecimal", { enumerable: true, get: function () { return curve_1.parseStrictDecimal; } });
Object.defineProperty(exports, "evaluateCurveAtRainfall", { enumerable: true, get: function () { return curve_1.evaluateCurveAtRainfall; } });
Object.defineProperty(exports, "evaluateTraditionalIndemnity", { enumerable: true, get: function () { return curve_1.evaluateTraditionalIndemnity; } });
Object.defineProperty(exports, "evaluateWindow", { enumerable: true, get: function () { return curve_1.evaluateWindow; } });
Object.defineProperty(exports, "evaluateEarlyAdvance", { enumerable: true, get: function () { return curve_1.evaluateEarlyAdvance; } });
Object.defineProperty(exports, "evaluatePercentOfNormalWindow", { enumerable: true, get: function () { return curve_1.evaluatePercentOfNormalWindow; } });
var annex_a5_1 = require("./annex-a5");
Object.defineProperty(exports, "ANNEX_A5_DROUGHT_TIERS", { enumerable: true, get: function () { return annex_a5_1.ANNEX_A5_DROUGHT_TIERS; } });
Object.defineProperty(exports, "ANNEX_A5_EXCESS_TIERS", { enumerable: true, get: function () { return annex_a5_1.ANNEX_A5_EXCESS_TIERS; } });
Object.defineProperty(exports, "ANNEX_SOURCE_CONFLICT_PP", { enumerable: true, get: function () { return annex_a5_1.ANNEX_SOURCE_CONFLICT_PP; } });
Object.defineProperty(exports, "computeIndexPct", { enumerable: true, get: function () { return annex_a5_1.computeIndexPct; } });
Object.defineProperty(exports, "detectIndexConflictPp", { enumerable: true, get: function () { return annex_a5_1.detectIndexConflictPp; } });
Object.defineProperty(exports, "evaluateIndexTier", { enumerable: true, get: function () { return annex_a5_1.evaluateIndexTier; } });
Object.defineProperty(exports, "tierLimitsInMm", { enumerable: true, get: function () { return annex_a5_1.tierLimitsInMm; } });
var pricing_1 = require("./pricing");
Object.defineProperty(exports, "calculatePremium", { enumerable: true, get: function () { return pricing_1.calculatePremium; } });
Object.defineProperty(exports, "isSatelliteSeries", { enumerable: true, get: function () { return pricing_1.isSatelliteSeries; } });
var normal_1 = require("./normal");
Object.defineProperty(exports, "indexPctOfNormal", { enumerable: true, get: function () { return normal_1.indexPctOfNormal; } });
Object.defineProperty(exports, "isUnresolvedPctWindow", { enumerable: true, get: function () { return normal_1.isUnresolvedPctWindow; } });
Object.defineProperty(exports, "resolveConfigForNormals", { enumerable: true, get: function () { return normal_1.resolveConfigForNormals; } });
Object.defineProperty(exports, "resolveWindowForNormal", { enumerable: true, get: function () { return normal_1.resolveWindowForNormal; } });
var explanation_1 = require("./explanation");
Object.defineProperty(exports, "FORBIDDEN_CLIENT_TERMS", { enumerable: true, get: function () { return explanation_1.FORBIDDEN_CLIENT_TERMS; } });
Object.defineProperty(exports, "assertPlainLanguage", { enumerable: true, get: function () { return explanation_1.assertPlainLanguage; } });
Object.defineProperty(exports, "buildExplanation", { enumerable: true, get: function () { return explanation_1.buildExplanation; } });
var receipt_1 = require("./receipt");
Object.defineProperty(exports, "canonicalJson", { enumerable: true, get: function () { return receipt_1.canonicalJson; } });
Object.defineProperty(exports, "createVerificationReceipt", { enumerable: true, get: function () { return receipt_1.createVerificationReceipt; } });
Object.defineProperty(exports, "verifyVerificationReceipt", { enumerable: true, get: function () { return receipt_1.verifyVerificationReceipt; } });
var outlook_1 = require("./outlook");
Object.defineProperty(exports, "projectRainOutlook", { enumerable: true, get: function () { return outlook_1.projectRainOutlook; } });
var basis_risk_1 = require("./basis-risk");
Object.defineProperty(exports, "basisRiskQuadrant", { enumerable: true, get: function () { return basis_risk_1.basisRiskQuadrant; } });
Object.defineProperty(exports, "classifyBasisRisk", { enumerable: true, get: function () { return basis_risk_1.classifyBasisRisk; } });
Object.defineProperty(exports, "payoutPctAtLimits", { enumerable: true, get: function () { return basis_risk_1.payoutPctAtLimits; } });
//# sourceMappingURL=index.js.map