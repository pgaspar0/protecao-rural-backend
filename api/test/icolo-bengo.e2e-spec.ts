import { E2EHarness, createE2EHarness } from './helpers/harness';
import {
  IB_COORDS,
  IB_REFERENCE,
  acceptAndPayPolicy,
  assertPlainLanguageClean,
  assertRuleError,
  createFarm,
  createQuote,
  getProductIdByCode,
  ingestFloodSeason,
  loginRole,
  registerClient,
} from './helpers/auth-and-assertions';

/**
 * Icolo e Bengo — seguro de cheias (excesso de chuva) para mandioca, banana e citrinos.
 * Processo ponta a ponta: lavra → estação INAMET de referência → cotação → apólice →
 * chuva medida → decisão no fim + 10 dias → pagamento, com limites em % da normal (Anexo A.5).
 */
describe('Icolo e Bengo — Seguro de Cheias (IB-MANDIOCA, IB-BANANA, IB-CITRINOS)', () => {
  let harness: E2EHarness;
  let managerToken: string;

  beforeAll(async () => {
    harness = await createE2EHarness();
    managerToken = (await loginRole(harness, 'MANAGER')).accessToken;
    await harness.resetDemo(managerToken);
  });

  afterAll(async () => {
    if (harness) {
      await harness.resetDemo(managerToken);
      await harness.close();
    }
  });

  async function quoteFor(
    coords: (typeof IB_COORDS)[keyof typeof IB_COORDS],
    code: string,
    crop: string,
    capitalKz = 100000,
  ) {
    await harness.setClock(managerToken, { isoDate: IB_REFERENCE.subscriptionClockIso, mode: 'SIMULATED' });
    const client = await registerClient(harness, {}, managerToken);
    const farm = await createFarm(harness, client.accessToken, {
      name: `Lavra ${crop}`,
      ...coords,
      declaredCrop: crop,
    });
    const productId = await getProductIdByCode(harness, managerToken, code);
    const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, productId, capitalKz });
    return { client, farm, quote };
  }

  it('IB-01 publishes the three flood products for Icolo e Bengo in the public catalogue', async () => {
    const res = await harness.agent().get('/api/v1/catalog/products').expect(200);
    const codes = (res.body as Array<{ code: string }>).map((p) => p.code);
    for (const code of IB_REFERENCE.codes) {
      expect(codes).toContain(code);
    }
  });

  it('IB-02 resolves a Catete farm to the Quiminha INAMET station (R1) within 20 km', async () => {
    const client = await registerClient(harness, {}, managerToken);
    const farm = await createFarm(harness, client.accessToken, { ...IB_COORDS.QUIMINHA, declaredCrop: 'Mandioca' });
    expect(farm.province).toBe('Icolo e Bengo');
    expect(farm.climateZone).toBe('R1');
    expect(farm.pixelId).toBe(IB_REFERENCE.quiminha.pixelId);

    const zango = await createFarm(harness, client.accessToken, { ...IB_COORDS.ZANGO, declaredCrop: 'Banana' });
    expect(zango.pixelId).toBe(IB_REFERENCE.zango.pixelId);
  });

  it('IB-03 quotes IB-MANDIOCA at Quiminha with limits at 140% / 180% of the station normal (Anexo A.5)', async () => {
    const { quote } = await quoteFor(IB_COORDS.QUIMINHA, 'IB-MANDIOCA', 'Mandioca');
    expect(String(quote.triggerT)).toBe(IB_REFERENCE.quiminha.limit140Mm);
    expect(String(quote.exitE)).toBe(IB_REFERENCE.quiminha.limit180Mm);
    expect(Number(quote.finalRatePct)).toBeLessThanOrEqual(12);
    expect(Number.isInteger(Number(quote.totalPremiumKz))).toBe(true);
    expect(Number(quote.farmerShareKz) + Number(quote.sponsorShareKz)).toBe(Number(quote.totalPremiumKz));
    const table = (quote.severityTable ?? quote.severityTableJson ?? []) as Array<Record<string, unknown>>;
    expect(table.map((r) => String(r.payoutPct))).toEqual(['25', '50', '100']);
    assertPlainLanguageClean(quote, 'ib.quote');
  });

  it('IB-04 uses each station own normal: Zango limits differ from Quiminha (risco de base controlado)', async () => {
    const { quote } = await quoteFor(IB_COORDS.ZANGO, 'IB-BANANA', 'Banana');
    expect(String(quote.triggerT)).toBe(IB_REFERENCE.zango.limit140Mm);
    expect(String(quote.exitE)).toBe(IB_REFERENCE.zango.limit180Mm);
  });

  it('IB-05 refuses an Icolo e Bengo farm with no INAMET station within 20 km (RN-02)', async () => {
    const client = await registerClient(harness, {}, managerToken);
    const res = await harness
      .agent()
      .post('/api/v1/farms')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .send({ name: 'Lavra Cabiri', ...IB_COORDS.FAR_EAST, declaredAreaHa: 1.5, declaredCrop: 'Mandioca' });
    if (res.status === 201) {
      const productId = await getProductIdByCode(harness, managerToken, 'IB-MANDIOCA');
      const quote = await harness
        .agent()
        .post('/api/v1/quotes')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ farmId: (res.body as { id: string }).id, productId, capitalKz: 100000 });
      assertRuleError(quote, [400, 422], 'RN-02');
    } else {
      assertRuleError(res, [400, 422], 'RN-02');
    }
  });

  it('IB-06 normal flood season (300 mm = 103.56%) pays 0 Kz after 30/04 + 10 days', async () => {
    await harness.resetDemo(managerToken);
    const { client, farm, quote } = await quoteFor(IB_COORDS.QUIMINHA, 'IB-MANDIOCA', 'Mandioca');
    const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);
    await ingestFloodSeason(harness, managerToken, farm.pixelId, 300.0);
    await harness.setClock(managerToken, { isoDate: IB_REFERENCE.evaluationIso, mode: 'SIMULATED' });
    const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id, settlementPhase: 'FINAL_SETTLEMENT' });
    const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
    expect(claims.reduce((s, c) => s + Number(c.indemnityKz ?? 0), 0)).toBe(0);
  });

  it('IB-07 strict limit: 405.5 mm (139.97%) pays 0, 405.6 mm (140.01%) pays 25% = 25 000 Kz', async () => {
    await harness.resetDemo(managerToken);
    const below = await quoteFor(IB_COORDS.QUIMINHA, 'IB-CITRINOS', 'Citrinos');
    const belowPolicy = await acceptAndPayPolicy(harness, below.client.accessToken, below.quote.id);
    await ingestFloodSeason(harness, managerToken, below.farm.pixelId, 405.5);
    await harness.setClock(managerToken, { isoDate: IB_REFERENCE.evaluationIso, mode: 'SIMULATED' });
    const belowEval = await harness.runEvaluation(managerToken, { policyId: belowPolicy.id, settlementPhase: 'FINAL_SETTLEMENT' });
    const belowClaims = (belowEval.claims ?? []) as Array<Record<string, unknown>>;
    expect(belowClaims.reduce((s, c) => s + Number(c.indemnityKz ?? 0), 0)).toBe(0);

    await harness.resetDemo(managerToken);
    const above = await quoteFor(IB_COORDS.QUIMINHA, 'IB-CITRINOS', 'Citrinos');
    const abovePolicy = await acceptAndPayPolicy(harness, above.client.accessToken, above.quote.id);
    await ingestFloodSeason(harness, managerToken, above.farm.pixelId, 405.6);
    await harness.setClock(managerToken, { isoDate: IB_REFERENCE.evaluationIso, mode: 'SIMULATED' });
    const aboveEval = await harness.runEvaluation(managerToken, { policyId: abovePolicy.id, settlementPhase: 'FINAL_SETTLEMENT' });
    const aboveClaims = (aboveEval.claims ?? []) as Array<Record<string, unknown>>;
    expect(aboveClaims).toHaveLength(1);
    expect(Number(aboveClaims[0].indemnityKz)).toBe(25000);
    expect(aboveClaims[0].severityLabel).toBe('LEVE');
  });

  it('IB-08 severe flood (530 mm = 182.95% > 180%) pays 100% of capital, receipt verifiable (RN-96)', async () => {
    await harness.resetDemo(managerToken);
    const { client, farm, quote } = await quoteFor(IB_COORDS.QUIMINHA, 'IB-BANANA', 'Banana');
    const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);
    await ingestFloodSeason(harness, managerToken, farm.pixelId, 530.0);
    await harness.setClock(managerToken, { isoDate: IB_REFERENCE.evaluationIso, mode: 'SIMULATED' });
    const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id, settlementPhase: 'FINAL_SETTLEMENT' });
    const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
    expect(claims).toHaveLength(1);
    expect(Number(claims[0].indemnityKz)).toBe(100000);
    expect(claims[0].severityLabel).toBe('SEVERA');

    const verify = await harness
      .agent()
      .post('/api/v1/public/verify-receipt')
      .send(claims[0].receiptJson as Record<string, unknown>)
      .expect(200);
    expect(verify.body).toMatchObject({ hashValid: true, mathValid: true, recomputedIndemnityKz: '100000', discrepancyKz: '0' });

    const clientClaims = await harness
      .agent()
      .get(`/api/v1/policies/${policy.id}/claims`)
      .set('Authorization', `Bearer ${client.accessToken}`)
      .expect(200);
    assertPlainLanguageClean(clientClaims.body, 'ib.policy.claims');
  });

  it('IB-09 does not decide a flood before the window ends + 10 days (Anexo A: decisão no fim)', async () => {
    await harness.resetDemo(managerToken);
    const { client, farm, quote } = await quoteFor(IB_COORDS.QUIMINHA, 'IB-MANDIOCA', 'Mandioca');
    const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);
    await ingestFloodSeason(harness, managerToken, farm.pixelId, 530.0);
    await harness.setClock(managerToken, { isoDate: '2027-04-15T10:00:00Z', mode: 'SIMULATED' });
    const res = await harness
      .agent()
      .post('/api/v1/admin/evaluations/run')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ policyId: policy.id, settlementPhase: 'FINAL_SETTLEMENT' });
    const claims = ((res.body as Record<string, unknown>).claims ?? []) as Array<Record<string, unknown>>;
    expect(claims.filter((c) => Number(c.indemnityKz ?? 0) > 0)).toHaveLength(0);
  });
});
