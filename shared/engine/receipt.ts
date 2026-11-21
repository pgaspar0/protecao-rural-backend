import { createHash } from 'crypto';
import Decimal from 'decimal.js';
import { evaluateEarlyAdvance, evaluateWindow } from './curve';
import {
  ReceiptPayloadInput,
  ReceiptVerificationResult,
  VerificationReceipt,
} from './types';

export function canonicalJson(value: unknown): string {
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
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    const parts: string[] = [];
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

function sha256Hex(payload: string): string {
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

export function createVerificationReceipt(input: ReceiptPayloadInput): VerificationReceipt {
  let indemnityPct: string;
  let indemnityKz: string;
  let netPayableKz: string;
  let validDays: number;
  let totalDays: number;
  let observedRainfallMm: string;
  let resolvedAccumulatedMm: string | undefined = input.accumulatedMm;

  if (input.settlementPhase === 'ADVANCE') {
    if (!input.dekadKey || input.p95RemainingMm === undefined) {
      throw new Error('ADVANCE receipt requires dekadKey and p95RemainingMm.');
    }
    if (resolvedAccumulatedMm === undefined) {
      let sum = new Decimal(0);
      for (const obs of input.observations) {
        if (obs.valid !== false && obs.qualityFlag !== 'INVALID') {
          sum = sum.plus(new Decimal(obs.valueMm));
        }
      }
      resolvedAccumulatedMm = sum.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1);
    }

    const adv = evaluateEarlyAdvance(
      input.windowConfig,
      resolvedAccumulatedMm,
      input.p95RemainingMm,
      input.capitalKz,
      input.alreadyPaidKz,
      input.dekadKey,
    );
    indemnityPct = adv.guaranteedPct;
    indemnityKz = adv.grossGuaranteedKz;
    netPayableKz = adv.advancePayableKz;
    validDays = input.observations.filter((o) => o.valid !== false && o.qualityFlag !== 'INVALID').length;
    totalDays = input.expectedDays ?? input.observations.length;
    observedRainfallMm = adv.accumulatedMm;
  } else {
    const evalRes = evaluateWindow(
      input.windowConfig,
      input.observations,
      input.capitalKz,
      input.alreadyPaidKz,
      input.expectedDays,
      {
        settlementModel: input.settlementModel,
        deductiblePct: input.deductiblePct,
        evaluatedLossKz: input.evaluatedLossKz,
      },
    );
    indemnityPct = evalRes.payoutPct;
    indemnityKz = evalRes.indemnityKz;
    netPayableKz = evalRes.netPayableKz;
    validDays = evalRes.validDays;
    totalDays = evalRes.totalDays;
    observedRainfallMm = evalRes.observedRainfallMm;
  }

  const payloadWithoutHash: Omit<VerificationReceipt, 'receiptHash'> = {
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

export function verifyVerificationReceipt(
  receipt: VerificationReceipt,
): ReceiptVerificationResult {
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
    const hashValid =
      typeof receiptHash === 'string' &&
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
      const accMm =
        receipt.accumulatedMm ?? receipt.observationsSummary?.observedRainfallMm ?? '0';
      const adv = evaluateEarlyAdvance(
        receipt.windowConfig,
        accMm,
        receipt.p95RemainingMm,
        receipt.capitalKz,
        receipt.alreadyPaidKz ?? '0',
        receipt.dekadKey,
      );
      recomputedIndemnityKz = adv.grossGuaranteedKz;
      recomputedNetPayableKz = adv.advancePayableKz;
      recomputedPct = adv.guaranteedPct;
    } else {
      const obsInput =
        Array.isArray(receipt.observations) && receipt.observations.length > 0
          ? receipt.observations
          : receipt.observationsSummary?.observedRainfallMm !== undefined
            ? [{ valueMm: receipt.observationsSummary.observedRainfallMm, valid: true }]
            : [];

      const evalRes = evaluateWindow(
        receipt.windowConfig,
        obsInput,
        receipt.capitalKz,
        receipt.alreadyPaidKz ?? '0',
        receipt.expectedDays,
        {
          settlementModel: receipt.settlementModel,
          deductiblePct: receipt.deductiblePct,
          evaluatedLossKz: receipt.evaluatedLossKz,
        },
      );
      recomputedIndemnityKz = evalRes.indemnityKz;
      recomputedNetPayableKz = evalRes.netPayableKz;
      recomputedPct = evalRes.payoutPct;
    }

    const claimedIndemnity = new Decimal(receipt.indemnityKz);
    const recomputedIndemnity = new Decimal(recomputedIndemnityKz);
    const claimedNet = new Decimal(receipt.netPayableKz);
    const recomputedNet = new Decimal(recomputedNetPayableKz);
    const claimedPct = new Decimal(receipt.indemnityPct);
    const recomputedPctDec = new Decimal(recomputedPct);

    const grossDiscrepancy = recomputedIndemnity.minus(claimedIndemnity).abs();
    const netDiscrepancy = recomputedNet.minus(claimedNet).abs();
    const discrepancy = grossDiscrepancy.gt(0) ? grossDiscrepancy : netDiscrepancy;

    const mathValid =
      recomputedIndemnity.eq(claimedIndemnity) &&
      recomputedNet.eq(claimedNet) &&
      recomputedPctDec.eq(claimedPct);

    return {
      hashValid,
      mathValid,
      recomputedIndemnityKz,
      discrepancyKz: discrepancy.toFixed(0),
    };
  } catch {
    return {
      hashValid: false,
      mathValid: false,
      recomputedIndemnityKz: '0',
      discrepancyKz: '0',
    };
  }
}
