import Decimal from 'decimal.js';
import {
  EngineRuleError,
  ExplanationInput,
  ExplanationMode,
  TwoLayerExplanation,
} from './types';

export const FORBIDDEN_CLIENT_TERMS = ['limiar', 'indicador', 'sinistro', 'evento'] as const;

export function assertPlainLanguage(text: string): void {
  const normalized = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  for (const term of FORBIDDEN_CLIENT_TERMS) {
    if (normalized.includes(term)) {
      throw new EngineRuleError(
        'PLAIN_LANGUAGE_VIOLATION',
        `Texto para o cliente contém termo técnico proibido ("${term}").`,
        'RN-89',
      );
    }
  }
}

/** «552,8» / «310»: vírgula decimal, sem casas inúteis (texto para o agricultor). */
function mmText(v: string | undefined): string {
  const d = new Decimal(v ?? '0');
  return (d.isInteger() ? d.toFixed(0) : d.toDecimalPlaces(1).toFixed(1)).replace('.', ',');
}

/** «100 000»: milhares com espaço, Kz inteiros por defeito (RN-57). */
function kzText(v: string | number | Decimal | undefined): string {
  return new Decimal(v ?? 0)
    .toDecimalPlaces(0, Decimal.ROUND_DOWN)
    .toFixed(0)
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/**
 * Camada 1 (RN-89), reescrita a 20/12: frases curtas, com «limite» e sem «chuva mínima», «chuva medida» nem
 * «chuva de referência», que confundiam o agricultor. O lado («abaixo»/«acima») sai sempre da direcção do risco.
 */
function buildDefaultSummary(input: ExplanationInput, mode: ExplanationMode): string {
  const indemnity = new Decimal(input.indemnityKz);
  const netPayable = input.netPayableKz !== undefined ? new Decimal(input.netPayableKz) : indemnity;
  const excess = input.direction === 'EXCESSO';
  const riskPhrase =
    input.direction === 'EXCESSO'
      ? 'a chuva a mais'
      : input.direction === 'AMBOS'
        ? 'a seca e a chuva a mais'
        : 'a seca';
  const T = mmText(input.triggerMm);

  if (mode === 'QUOTE') {
    const histPart =
      input.historicalTriggerCount !== undefined && input.historicalTotalYears !== undefined
        ? ` Em ${input.historicalTriggerCount} dos últimos ${input.historicalTotalYears} anos este seguro teria pago.`
        : '';
    const premiumPart =
      input.farmerShareKz !== undefined ? ` A sua parte do prémio é de ${kzText(input.farmerShareKz)} Kz.` : '';
    const when =
      input.direction === 'EXCESSO'
        ? `se na época chover mais de ${T} mm`
        : input.direction === 'AMBOS'
          ? `se na época chover menos de ${T} mm ou mais de ${mmText(input.excessTriggerMm ?? input.exitMm)} mm`
          : `se na época chover menos de ${T} mm`;
    return (
      `Protecção para a sua lavra de ${input.crop} contra ${riskPhrase}: ${when}, recebe dinheiro. ` +
      `Capital seguro de ${kzText(input.capitalKz)} Kz.` +
      premiumPart +
      histPart
    );
  }

  if (mode === 'ADVANCE') {
    return (
      `Adiantamento garantido para a sua lavra de ${input.crop}: até agora choveu ${mmText(input.accumulatedMm)} mm e, ` +
      `mesmo com o máximo provável até ao fim da época, não passa de ${mmText(input.maxPossibleMm)} mm, ` +
      `abaixo do limite de ${T} mm. Adiantamento aprovado de ${kzText(netPayable)} Kz.`
    );
  }

  if (mode === 'MONITORING') {
    return `Até hoje choveu ${mmText(input.observedMm ?? input.accumulatedMm)} mm na sua zona; o limite é ${T} mm.`;
  }

  // FINAL_SETTLEMENT
  const rain = mmText(input.observedMm);
  if (indemnity.gt(0)) {
    const advanceNote =
      input.alreadyPaidKz !== undefined && new Decimal(input.alreadyPaidKz).gt(0)
        ? ` Como já recebeu ${kzText(input.alreadyPaidKz)} Kz de adiantamento, falta pagar ${kzText(netPayable)} Kz.`
        : ` Vai receber ${kzText(netPayable)} Kz.`;
    const what = excess ? 'Houve chuva a mais' : input.direction === 'AMBOS' ? 'Houve um problema de chuva' : 'Houve seca';
    return (
      `${what} na sua lavra de ${input.crop}: choveu ${rain} mm, ${excess ? 'acima' : 'abaixo'} do limite de ${T} mm.` +
      advanceNote
    );
  }

  return (
    `Na época que acabou choveu ${rain} mm na sua lavra de ${input.crop}, ` +
    `${excess ? 'abaixo' : 'acima'} do limite de ${T} mm. Não há pagamento.`
  );
}

function buildDefaultFormula(input: ExplanationInput, mode: ExplanationMode): string {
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

export function buildExplanation(input: ExplanationInput): TwoLayerExplanation {
  const mode: ExplanationMode = input.mode ?? 'FINAL_SETTLEMENT';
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
