import { E2EHarness, createE2EHarness } from './helpers/harness';
import { assertRuleError, loginRole } from './helpers/auth-and-assertions';

type Claim = {
  id: string;
  settlementPhase: string;
  status: string;
  netPayableKz: number;
  ruleCode: string;
  neighbourStationId: string | null;
  neighbourPayoutPct: string | null;
  basisRiskQuadrant: string | null;
};
type Exc = { id: string; reason: string; status: string; claimId: string | null; evidenceJson: Record<string, unknown> };

/**
 * Demonstração G9: as falhas injectadas valem também nas réplicas (RN-93), e o risco de base com a estação
 * vizinha (RN-88) leva ao Operador a época em que a referência não paga e a vizinha pagaria.
 */
describe('Réplicas com falhas injectadas e risco de base (G9)', () => {
  let harness: E2EHarness;
  let managerToken: string;
  let operatorToken: string;

  const finalClaim = async (): Promise<Claim | undefined> => {
    const status = await harness.getReplayStatus(managerToken);
    return ((status.claims ?? []) as Claim[]).find((c) => c.settlementPhase === 'FINAL_SETTLEMENT');
  };
  const openExceptions = async (reason: string): Promise<Exc[]> => {
    const res = await harness
      .agent()
      .get('/api/v1/ops/exceptions')
      .query({ reason })
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(200);
    return (res.body as Exc[]).filter((e) => e.status === 'ABERTA');
  };

  beforeAll(async () => {
    harness = await createE2EHarness();
    managerToken = (await loginRole(harness, 'MANAGER')).accessToken;
    operatorToken = (await loginRole(harness, 'OPERATOR')).accessToken;
  });

  afterAll(async () => {
    if (harness) {
      await harness.resetDemo(managerToken);
      await harness.close();
    }
  });

  it('G9-01 reset → CONFLITO_FONTES → réplica 2016/17 → avaliação: nada pago, caso ao Operador; aprovar paga 25 000 Kz', async () => {
    await harness.resetDemo(managerToken);
    await harness.injectFailure(managerToken, { type: 'CONFLITO_FONTES' });
    await harness.runReplay(managerToken, { season: '2016/17', speed: 'full' });
    await harness.runEvaluation(managerToken, { season: '2016/17' });

    const claim = await finalClaim();
    expect(claim).toMatchObject({ status: 'EM_ANALISE', ruleCode: 'RN-36' });

    const payments = await harness
      .agent()
      .get('/api/v1/admin/payments')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const list = (Array.isArray(payments.body) ? payments.body : payments.body.items ?? []) as Array<{ claimId: string }>;
    expect(list.some((p) => p.claimId === claim?.id)).toBe(false);

    const exc = (await openExceptions('CONFLITO_FONTES')).find((e) => e.claimId === claim?.id);
    expect(exc).toBeDefined();
    expect(exc?.evidenceJson).toMatchObject({ syntheticConflict: true, simulated: true, decisionRainfallMm: '445.1' });

    // O Operador escolhe a fonte de decisão (RN-80/RN-82: não muda valores) → pagamento do contrato.
    const dec = await harness
      .agent()
      .post(`/api/v1/ops/exceptions/${exc?.id}/decision`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({
        decision: 'APROVAR',
        chosenSourceCode: 'REPLAY_SOURCE',
        justification: 'Conflito simulado: a série da estação INAMET de referência está completa e válida.',
      });
    expect([200, 201]).toContain(dec.status);
    const after = await finalClaim();
    expect(after?.netPayableKz).toBe(25000);
    expect(['APROVADO', 'PAGO']).toContain(after?.status);
  });

  it('G9-02 DIAS_EM_FALTA e FONTE_INDISPONIVEL: sem pagamento calculado, excepção certa', async () => {
    await harness.resetDemo(managerToken);
    await harness.injectFailure(managerToken, { type: 'DIAS_EM_FALTA' });
    await harness.runReplay(managerToken, { season: '2016/17', speed: 'full' });
    expect(await finalClaim()).toBeUndefined();
    expect((await openExceptions('DADOS_INSUFICIENTES')).length).toBeGreaterThan(0);

    await harness.resetDemo(managerToken);
    await harness.injectFailure(managerToken, { type: 'FONTE_INDISPONIVEL' });
    await harness.runReplay(managerToken, { season: '2016/17', speed: 'full' });
    expect(await finalClaim()).toBeUndefined();
    expect((await openExceptions('FONTE_INDISPONIVEL')).length).toBeGreaterThan(0);
  });

  it('G9-03 2013/14 (risco de base): Cela EEAC não paga, Cela Bambuca pagaria 25% → Q2, caso RISCO_DE_BASE; resposta obrigatória', async () => {
    await harness.resetDemo(managerToken);
    await harness.runReplay(managerToken, { season: '2013/14', speed: 'full' });
    const claim = await finalClaim();
    expect(claim).toMatchObject({
      status: 'APROVADO',
      netPayableKz: 0,
      neighbourStationId: 'AO-CSU-CELA-BAMBUCA',
      basisRiskQuadrant: 'Q2',
    });
    expect(Number(claim?.neighbourPayoutPct)).toBe(25);

    const exc = (await openExceptions('RISCO_DE_BASE')).find((e) => e.claimId === claim?.id);
    expect(exc?.evidenceJson).toMatchObject({ quadrant: 'Q2', neighbourStationName: 'Cela Bambuca' });

    const noReply = await harness
      .agent()
      .post(`/api/v1/ops/exceptions/${exc?.id}/decision`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ decision: 'RECUSAR', justification: 'A estação de referência ficou acima do limite.' });
    assertRuleError(noReply, 422, 'RN-83');

    const ok = await harness
      .agent()
      .post(`/api/v1/ops/exceptions/${exc?.id}/decision`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({
        decision: 'RECUSAR',
        justification: 'A estação de referência ficou acima do limite; o contrato não paga (RN-82).',
        clientReply:
          'Na estação da sua zona choveu acima do limite, por isso não há pagamento. Pode enviar fotografias da lavra para análise.',
      });
    expect([200, 201]).toContain(ok.status);
    const after = await finalClaim();
    expect(after?.netPayableKz).toBe(0);
  });

  it('G9-04 2016/17 sem falhas: Q1 (as duas estações pagam), sem caso de risco de base', async () => {
    await harness.resetDemo(managerToken);
    await harness.runReplay(managerToken, { season: '2016/17', speed: 'full' });
    const claim = await finalClaim();
    expect(claim).toMatchObject({ status: 'PAGO', basisRiskQuadrant: 'Q1' });
    expect((await openExceptions('RISCO_DE_BASE')).filter((e) => e.claimId === claim?.id)).toHaveLength(0);
  });

  it('G9-05 GET /admin/quadrants: Cela EEAC × Cela Bambuca 4/1/0/27; Quiminha × Zango 3/2/0/30', async () => {
    const res = await harness
      .agent()
      .get('/api/v1/admin/quadrants')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(res.body).toMatchObject({
      status: 'CALCULADO',
      method: { code: 'ESTACAO_VIZINHA' },
      reference: { pixelId: 'AO-CSU-CELA-EEAC' },
      neighbour: { pixelId: 'AO-CSU-CELA-BAMBUCA', distanceKm: '18.5' },
      totalSeasons: 32,
      quadrants: { Q1: 4, Q2: 1, Q3: 0, Q4: 27 },
      seasonsByQuadrant: { Q2: ['2013/14'] },
      missedLossRatePct: '20.0',
    });
    const ib = (res.body.pairs as Array<Record<string, any>>).find(
      (p) => p.reference.pixelId === 'AO-ICB-QUIMINHA' && p.windowId === 'CHEIAS_MAR_ABR',
    );
    expect(ib).toMatchObject({ totalSeasons: 35, quadrants: { Q1: 3, Q2: 2, Q3: 0, Q4: 30 } });
    expect(ib?.seasonsByQuadrant.Q2).toEqual(['2001/02', '2007/08']);
  });
});
