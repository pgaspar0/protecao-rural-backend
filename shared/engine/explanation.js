"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.FORBIDDEN_CLIENT_TERMS = void 0;
exports.assertPlainLanguage = assertPlainLanguage;
exports.buildExplanation = buildExplanation;
const decimal_js_1 = __importDefault(require("decimal.js"));
const types_1 = require("./types");
exports.FORBIDDEN_CLIENT_TERMS = ['limiar', 'indicador', 'sinistro', 'evento'];
function assertPlainLanguage(text) {
    const normalized = text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    for (const term of exports.FORBIDDEN_CLIENT_TERMS) {
        if (normalized.includes(term)) {
            throw new types_1.EngineRuleError('PLAIN_LANGUAGE_VIOLATION', `Texto para o cliente contém termo técnico proibido ("${term}").`, 'RN-89');
        }
    }
}
function buildDefaultSummary(input, mode) {
    const indemnity = new decimal_js_1.default(input.indemnityKz);
    const netPayable = input.netPayableKz !== undefined ? new decimal_js_1.default(input.netPayableKz) : indemnity;
    const riskPhrase = input.direction === 'EXCESSO'
        ? 'chuva em excesso'
        : input.direction === 'AMBOS'
            ? 'seca ou chuva em excesso'
            : 'seca';
    if (mode === 'QUOTE') {
        const histPart = input.historicalTriggerCount !== undefined && input.historicalTotalYears !== undefined
            ? ` Em ${input.historicalTriggerCount} dos últimos ${input.historicalTotalYears} anos este seguro teria pago.`
            : '';
        const premiumPart = input.farmerShareKz !== undefined
            ? ` A sua parte do prémio é de ${input.farmerShareKz} Kz.`
            : '';
        const rulePhrase = input.direction === 'EXCESSO'
            ? `com pagamento quando a chuva ultrapassar ${input.triggerMm} mm`
            : input.direction === 'AMBOS'
                ? `com protecção abaixo de ${input.triggerMm} mm ou acima de ${input.excessTriggerMm ?? input.exitMm} mm`
                : `com chuva mínima para receber abaixo de ${input.triggerMm} mm`;
        return (`Protecção para a sua lavra de ${input.crop} contra ${riskPhrase}, ` +
            `${rulePhrase} e capital seguro de ${input.capitalKz} Kz.` +
            premiumPart +
            histPart);
    }
    if (mode === 'ADVANCE') {
        return (`Adiantamento garantido para a sua lavra de ${input.crop}: a chuva medida até agora (${input.accumulatedMm ?? '0'} mm) ` +
            `mais o máximo provável até ao fim da época (${input.maxPossibleMm ?? '0'} mm) fica abaixo da chuva mínima para receber (${input.triggerMm} mm). ` +
            `Pagamento antecipado aprovado de ${netPayable.toFixed(0)} Kz.`);
    }
    if (mode === 'MONITORING') {
        return (`Acompanhamento da sua lavra de ${input.crop}: a chuva medida até agora é de ${input.observedMm ?? input.accumulatedMm ?? '0'} mm ` +
            `(referência de chuva para a época: ${input.triggerMm} mm).`);
    }
    if (indemnity.gt(0)) {
        const advanceNote = input.alreadyPaidKz !== undefined && new decimal_js_1.default(input.alreadyPaidKz).gt(0)
            ? ` Como já recebeu ${input.alreadyPaidKz} Kz de adiantamento, o pagamento final restante é de ${netPayable.toFixed(0)} Kz.`
            : ` Pagamento aprovado de ${netPayable.toFixed(0)} Kz.`;
        return (`Houve ${riskPhrase} na sua lavra de ${input.crop}: a chuva medida foi de ${input.observedMm ?? '0'} mm, ` +
            `${input.direction === 'EXCESSO' ? 'acima' : 'abaixo'} da chuva de referência (${input.triggerMm} mm).` +
            advanceNote);
    }
    if (input.direction === 'EXCESSO') {
        return (`Na época concluída para a sua lavra de ${input.crop}, a chuva medida foi de ${input.observedMm ?? '0'} mm, ` +
            `ficando dentro do normal até ${input.triggerMm} mm, pelo que não há lugar a pagamento.`);
    }
    return (`Na época concluída para a sua lavra de ${input.crop}, a chuva medida foi de ${input.observedMm ?? '0'} mm, ` +
        `cumprindo a chuva mínima para receber (${input.triggerMm} mm), pelo que não há lugar a pagamento.`);
}
function buildDefaultFormula(input, mode) {
    if (input.formula) {
        return input.formula;
    }
    if (mode === 'ADVANCE') {
        return `R_max_possivel = ${input.accumulatedMm ?? '0'} + ${input.p95RemainingMm ?? '0'} = ${input.maxPossibleMm ?? '0'} mm; T = ${input.triggerMm} mm; E = ${input.exitMm} mm`;
    }
    if (input.direction === 'EXCESSO') {
        return `R = ${input.observedMm ?? '0'} mm; T = ${input.triggerMm} mm; E = ${input.exitMm} mm; C = ${input.capitalKz} Kz -> ${input.indemnityKz} Kz`;
    }
    return `R = ${input.observedMm ?? '0'} mm; T = ${input.triggerMm} mm; E = ${input.exitMm} mm; C = ${input.capitalKz} Kz -> ${input.indemnityKz} Kz`;
}
function buildExplanation(input) {
    const mode = input.mode ?? 'FINAL_SETTLEMENT';
    const summary = input.customSummaryOverride ?? buildDefaultSummary(input, mode);
    assertPlainLanguage(summary);
    return {
        summary,
        calculation: {
            mode,
            formula: buildDefaultFormula(input, mode),
            rules: [...input.ruleCodes],
            ...(input.observedMm !== undefined ? { observedMm: input.observedMm } : {}),
            ...(input.accumulatedMm !== undefined ? { accumulatedMm: input.accumulatedMm } : {}),
            ...(input.p95RemainingMm !== undefined ? { p95RemainingMm: input.p95RemainingMm } : {}),
            ...(input.maxPossibleMm !== undefined ? { maxPossibleMm: input.maxPossibleMm } : {}),
            triggerMm: input.triggerMm,
            exitMm: input.exitMm,
            ...(input.excessTriggerMm !== undefined ? { excessTriggerMm: input.excessTriggerMm } : {}),
            ...(input.excessExitMm !== undefined ? { excessExitMm: input.excessExitMm } : {}),
            capitalKz: input.capitalKz,
            ...(input.payoutPct !== undefined ? { payoutPct: input.payoutPct } : {}),
            indemnityKz: input.indemnityKz,
            ...(input.alreadyPaidKz !== undefined ? { alreadyPaidKz: input.alreadyPaidKz } : {}),
            ...(input.netPayableKz !== undefined ? { netPayableKz: input.netPayableKz } : {}),
            ...(input.severityLabel !== undefined ? { severityLabel: input.severityLabel } : {}),
            sourceCode: input.sourceCode,
            datasetHash: input.datasetHash,
        },
    };
}
//# sourceMappingURL=explanation.js.map