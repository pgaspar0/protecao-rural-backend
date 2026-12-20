import { buildExplanation } from '../explanation';
import type { ExplanationInput } from '../types';

const base: ExplanationInput = {
  crop: 'Milho',
  direction: 'SECA',
  triggerMm: '552.8',
  exitMm: '331.7',
  indemnityKz: '0',
  capitalKz: '100000',
  ruleCodes: ['RN-89'],
  sourceCode: 'FONTE_COMBINADA',
  datasetHash: 'x',
};

describe('resumo em linguagem simples (20/12)', () => {
  it('simulação de seca: limite com vírgula, capital com espaços, sem «chuva mínima»', () => {
    const s = buildExplanation({ ...base, mode: 'QUOTE', farmerShareKz: '2858', historicalTriggerCount: 4, historicalTotalYears: 34 }).summary;
    expect(s).toBe(
      'Protecção para a sua lavra de Milho contra a seca: se na época chover menos de 552,8 mm, recebe dinheiro. ' +
        'Capital seguro de 100 000 Kz. A sua parte do prémio é de 2 858 Kz. Em 4 dos últimos 34 anos este seguro teria pago.',
    );
  });

  it('simulação de chuva a mais', () => {
    const s = buildExplanation({ ...base, mode: 'QUOTE', direction: 'EXCESSO', triggerMm: '980', exitMm: '1260' }).summary;
    expect(s).toContain('contra a chuva a mais: se na época chover mais de 980 mm, recebe dinheiro.');
  });

  it('durante a época', () => {
    expect(buildExplanation({ ...base, mode: 'MONITORING', observedMm: '210.4' }).summary).toBe(
      'Até hoje choveu 210,4 mm na sua zona; o limite é 552,8 mm.',
    );
  });

  it('fim da época com e sem pagamento, nos dois sentidos', () => {
    expect(buildExplanation({ ...base, observedMm: '400', indemnityKz: '50000' }).summary).toBe(
      'Houve seca na sua lavra de Milho: choveu 400 mm, abaixo do limite de 552,8 mm. Vai receber 50 000 Kz.',
    );
    expect(buildExplanation({ ...base, observedMm: '724' }).summary).toBe(
      'Na época que acabou choveu 724 mm na sua lavra de Milho, acima do limite de 552,8 mm. Não há pagamento.',
    );
    const ex = { ...base, direction: 'EXCESSO' as const, triggerMm: '980', exitMm: '1260' };
    expect(buildExplanation({ ...ex, observedMm: '1100', indemnityKz: '25000' }).summary).toContain('Houve chuva a mais');
    expect(buildExplanation({ ...ex, observedMm: '700' }).summary).toContain('abaixo do limite de 980 mm. Não há pagamento.');
  });

  it('nenhum resumo usa as palavras antigas', () => {
    for (const mode of ['QUOTE', 'ADVANCE', 'MONITORING', 'FINAL_SETTLEMENT'] as const) {
      const s = buildExplanation({ ...base, mode, accumulatedMm: '100', maxPossibleMm: '300', indemnityKz: '25000' }).summary.toLowerCase();
      for (const w of ['chuva mínima', 'chuva medida', 'chuva de referência']) expect(s).not.toContain(w);
    }
  });
});
