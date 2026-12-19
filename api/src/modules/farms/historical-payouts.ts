import { ProductSchemaConfig, evaluateWindow, isSatelliteSeries } from '@shared/engine';
import Decimal from 'decimal.js';
import { QuoteSeriesResult } from './angola-climate-data.service';

/**
 * Anexo A.2 (burning cost): r(ano) de cada época histórica, ponderado pelas janelas do produto.
 * `config` tem de vir já resolvida (limites em mm da localização: resolveProductConfig).
 */
export function historicalPayoutPcts(
  config: ProductSchemaConfig,
  series: QuoteSeriesResult,
): string[] {
  return series.seasons.map((seasonObs) => {
    let weightedPct = new Decimal(0);
    for (const win of config.windows) {
      const evalRes = evaluateWindow(
        win,
        [{ valueMm: seasonObs.rainfallByWindowId?.[win.windowId] ?? seasonObs.rainfallMm, valid: true }],
        '100000',
        '0',
        undefined,
        {
          settlementModel: config.settlementModel,
          deductiblePct: config.deductiblePct,
        },
      );
      weightedPct = weightedPct.plus(new Decimal(evalRes.payoutPct).mul(new Decimal(win.weightPct).div(100)));
    }
    return weightedPct.toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN).toFixed(2);
  });
}

/** Anexo A.3: λ agravado se a série for de estação virtual ou de satélite. */
export function seriesFilledBySatellite(series: QuoteSeriesResult): boolean {
  return series.seriesFilledBySatellite ?? isSatelliteSeries(series.sourceCode);
}
