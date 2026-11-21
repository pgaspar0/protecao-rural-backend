import Decimal from 'decimal.js';
import { parseStrictDecimal } from './curve';
import {
  EngineRuleError,
  ProductSchemaConfig,
  QuotePricingResult,
  SeverityTableRow,
} from './types';

const ZERO = new Decimal(0);
const HUNDRED = new Decimal(100);

export function calculatePremium(
  config: ProductSchemaConfig,
  historicalPayoutPcts: string[],
  capitalKz: string,
  subsidyPct?: string,
): QuotePricingResult {
  const capital = parseStrictDecimal(capitalKz, 'capitalKz', 'RN-07', 'CAPITAL_INVALIDO');
  const minCapital = parseStrictDecimal(
    config.minCapitalKz,
    'minCapitalKz',
    'RN-07',
    'CONFIG_INVALIDA',
  );
  const maxCapital = parseStrictDecimal(
    config.maxCapitalKz,
    'maxCapitalKz',
    'RN-07',
    'CONFIG_INVALIDA',
  );

  if (capital.lte(ZERO) || capital.lt(minCapital) || capital.gt(maxCapital)) {
    throw new EngineRuleError(
      'CAPITAL_FORA_LIMITES',
      `Capital seguro (${capital.toFixed(0)} Kz) deve estar entre ${minCapital.toFixed(0)} e ${maxCapital.toFixed(0)} Kz.`,
      'RN-07',
    );
  }

  if (!Array.isArray(historicalPayoutPcts) || historicalPayoutPcts.length === 0) {
    throw new EngineRuleError(
      'HISTORICO_INSUFICIENTE',
      'Série histórica de pagamentos vazia para cálculo de tarifa.',
      'RN-60',
    );
  }

  const parsedPayouts: Decimal[] = [];
  let sumPayouts = ZERO;
  let historicalTriggerCount = 0;
  let worstYearPayout = ZERO;

  for (let i = 0; i < historicalPayoutPcts.length; i += 1) {
    const pct = parseStrictDecimal(
      historicalPayoutPcts[i],
      `historicalPayoutPcts[${i}]`,
      'RN-60',
      'VALOR_INVALIDO',
    );
    if (pct.lt(ZERO) || pct.gt(HUNDRED)) {
      throw new EngineRuleError(
        'VALOR_INVALIDO',
        `Percentagem histórica fora de [0, 100] no índice ${i}.`,
        'RN-60',
      );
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

  const loadingPct = parseStrictDecimal(
    config.loadingPct,
    'loadingPct',
    'RN-62',
    'CONFIG_INVALIDA',
  );
  const ensoLoadingPct = config.ensoLoadingPct
    ? parseStrictDecimal(config.ensoLoadingPct, 'ensoLoadingPct', 'RN-61', 'CONFIG_INVALIDA')
    : ZERO;

  const totalLoadingMultiplier = Decimal.max(
    ZERO,
    new Decimal(1).plus(loadingPct.plus(ensoLoadingPct).div(HUNDRED)),
  );
  const commercialRateExact = pureRateExact.mul(totalLoadingMultiplier);

  const minRate = parseStrictDecimal(config.minRatePct, 'minRatePct', 'RN-62', 'CONFIG_INVALIDA');
  const maxRate = parseStrictDecimal(config.maxRatePct, 'maxRatePct', 'RN-62', 'CONFIG_INVALIDA');

  const clampedRate = Decimal.min(maxRate, Decimal.max(minRate, commercialRateExact));
  const finalRateRounded = clampedRate.toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN);

  const effectiveSubsidy = parseStrictDecimal(
    subsidyPct ?? config.defaultSubsidyPct,
    'subsidyPct',
    'RN-62',
    'VALOR_INVALIDO',
  );
  if (effectiveSubsidy.lt(ZERO) || effectiveSubsidy.gt(HUNDRED)) {
    throw new EngineRuleError(
      'VALOR_INVALIDO',
      'Percentagem de subsídio deve estar entre 0 e 100.',
      'RN-62',
    );
  }

  const totalPremium = capital
    .mul(finalRateRounded)
    .div(HUNDRED)
    .toDecimalPlaces(0, Decimal.ROUND_DOWN);
  const sponsorShare = totalPremium
    .mul(effectiveSubsidy)
    .div(HUNDRED)
    .toDecimalPlaces(0, Decimal.ROUND_DOWN);
  const farmerShare = totalPremium.minus(sponsorShare);

  const worstYearLoss = capital
    .mul(worstYearPayout)
    .div(HUNDRED)
    .toDecimalPlaces(0, Decimal.ROUND_DOWN);

  const expectedLossKz = capital.mul(pureRateExact).div(HUNDRED);
  const lossRatioWithoutSubsidyPct = totalPremium.gt(ZERO)
    ? expectedLossKz
        .div(totalPremium)
        .mul(HUNDRED)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN)
        .toFixed(2)
    : '0.00';
  const lossRatioWithSubsidyPct = farmerShare.gt(ZERO)
    ? expectedLossKz
        .div(farmerShare)
        .mul(HUNDRED)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN)
        .toFixed(2)
    : '0.00';

  const severityTable: SeverityTableRow[] = [];
  for (const win of config.windows) {
    const weight = parseStrictDecimal(win.weightPct, 'weightPct', 'RN-56', 'CONFIG_INVALIDA');
    const weightedCap = capital.mul(weight).div(HUNDRED);
    for (const bp of win.breakpoints) {
      if (bp.severity === 'SEM_EVENTO') {
        continue;
      }
      const bpPct = parseStrictDecimal(bp.payoutPct, 'bp.payoutPct', 'RN-14', 'CONFIG_INVALIDA');
      const bpIndemnity = weightedCap
        .mul(bpPct)
        .div(HUNDRED)
        .toDecimalPlaces(0, Decimal.ROUND_DOWN);
      const directionSide: 'SECA' | 'EXCESSO' =
        bp.directionSide ?? (win.direction === 'EXCESSO' ? 'EXCESSO' : 'SECA');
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
    capitalKz: capital.toDecimalPlaces(0, Decimal.ROUND_DOWN).toFixed(0),
    pureRatePct: pureRateExact.toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN).toFixed(2),
    commercialRatePct: commercialRateExact.toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN).toFixed(2),
    finalRatePct: finalRateRounded.toFixed(2),
    totalPremiumKz: totalPremium.toFixed(0),
    subsidyPct: effectiveSubsidy.toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN).toFixed(2),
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
