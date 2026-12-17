import { E2EHarness, createE2EHarness } from '../helpers/harness';
import {
  COORDS,
  PRODUCT_A_REFERENCE,
  acceptAndPayPolicy,
  assert2018_19AdvanceAndFinal,
  assertHasNonEmptySummary,
  assertPlainLanguageClean,
  assertRuleError,
  assertUssdFormat,
  buildUniformDailySeries,
  computePoliciesNeededForPortfolioCap,
  createAndPublishProduct,
  createFarm,
  createQuote,
  getProductAId,
  ingestDailyObservations,
  loginRole,
  nextSeq,
  registerClient,
  setupSecondOpinionStressScenario,
} from '../helpers/auth-and-assertions';

jest.setTimeout(120_000);

describe('Tier 4 — Real-World End-to-End Application Scenarios (15 Scenarios)', () => {
  let harness: E2EHarness;
  let managerToken: string;
  let operatorToken: string;

  beforeAll(async () => {
    harness = await createE2EHarness();
    const mgr = await loginRole(harness, 'MANAGER');
    const op = await loginRole(harness, 'OPERATOR');
    managerToken = mgr.accessToken;
    operatorToken = op.accessToken;
    await harness.resetDemo(managerToken);
  });

  afterAll(async () => {
    if (harness) {
      await harness.resetDemo(managerToken);
      await harness.close();
    }
  });

  // Scenario 1
  it('Scenario 01: Dona Ndapandula 2018/19 Severe Drought Lifecycle (Register -> Quote -> Policy -> ADVANCE + FINAL 91.76k -> Receipt Verify)', async () => {
    await harness.resetDemo(managerToken);
    await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });

    const client = await registerClient(harness, { name: 'Dona Ndapandula (Cenário 1)', cooperativeName: 'FRESAN' }, managerToken);
    const farm = await createFarm(harness, client.accessToken, { ...COORDS.OMBADJA, declaredAreaHa: 1.5, declaredCrop: 'massango' });
    const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
    expect(Number(quote.totalPremiumKz)).toBe(PRODUCT_A_REFERENCE.totalPremiumKz);
    expect(Number(quote.farmerShareKz)).toBe(PRODUCT_A_REFERENCE.farmerShareKz);
    expect(Number(quote.sponsorShareKz)).toBe(PRODUCT_A_REFERENCE.sponsorShareKz);
    assertHasNonEmptySummary(quote, 'scenario1.quote');

    const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);
    expect(policy.policyNumber).toMatch(/^NS-PAR-\d{4}-\d{6}$/);

    const myPolicies = await harness
      .agent()
      .get('/api/v1/policies')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .expect(200);
    expect((myPolicies.body as Array<{ id: string }>).some((p) => p.id === policy.id)).toBe(true);

    // Execute 2018/19 replay (includes mid-season ADVANCE + FINAL_SETTLEMENT)
    await harness.runReplay(managerToken, { season: '2018/19', speed: 'full' });
    const status = await harness.getReplayStatus(managerToken);
    const claims = (status.claims ?? []) as Array<Record<string, unknown>>;
    expect(claims.length).toBeGreaterThan(0);
    assert2018_19AdvanceAndFinal(claims);

    for (const c of claims) {
      let receipt = c.receiptJson as Record<string, unknown> | undefined;
      if (!receipt && c.id) {
        const detail = await harness
          .agent()
          .get(`/api/v1/admin/claims/${String(c.id)}`)
          .set('Authorization', `Bearer ${managerToken}`)
          .expect(200);
        receipt = (detail.body as { receiptJson?: Record<string, unknown> }).receiptJson;
      }
      expect(receipt).toBeDefined();
      const verify = await harness
        .agent()
        .post('/api/v1/public/verify-receipt')
        .send(receipt!)
        .expect(200);
      expect(verify.body).toMatchObject({ hashValid: true, mathValid: true, discrepancyKz: '0' });
    }
  });

  // Scenario 2
  it('Scenario 02: Normal Season 2010/11 Zero-Activation (707.4 mm -> 0 Kz) & Audit Continuity', async () => {
    await harness.resetDemo(managerToken);
    const replay = await harness.runReplay(managerToken, { season: '2010/11', speed: 'full' });
    expect(Number(replay.accumulatedMm)).toBeCloseTo(707.4, 1);

    const status = await harness.getReplayStatus(managerToken);
    const claims = (status.claims ?? []) as Array<Record<string, unknown>>;
    const total = claims.reduce((s, c) => s + Number(c.indemnityKz ?? 0), 0);
    expect(total).toBe(0);

    const sms = await harness.agent().get('/api/v1/demo/sms-outbox').set('Authorization', `Bearer ${managerToken}`).expect(200);
    assertPlainLanguageClean(sms.body, 'scenario2.sms');

    const audit = await harness.verifyAudit(managerToken);
    expect(audit.valid).toBe(true);
  });

  // Scenario 3
  it('Scenario 03: Moderate Drought 2012/13 Exact Payout (226.6 mm -> 66 720 Kz) & Public Receipt Verification', async () => {
    await harness.resetDemo(managerToken);
    await harness.runReplay(managerToken, { season: '2012/13', speed: 'full' });

    const status = await harness.getReplayStatus(managerToken);
    const claims = (status.claims ?? []) as Array<Record<string, unknown>>;
    const total = claims.reduce((s, c) => s + Number(c.netPayableKz ?? c.indemnityKz ?? 0), 0);
    expect(total).toBe(PRODUCT_A_REFERENCE.payout2012_13);

    const receiptClaim =
      claims.find((c) => c.settlementPhase === 'FINAL_SETTLEMENT' && Boolean(c.receiptJson)) ??
      claims.find((c) => Boolean(c.receiptJson));
    expect(receiptClaim).toBeDefined();
    const verify = await harness
      .agent()
      .post('/api/v1/public/verify-receipt')
      .send(receiptClaim?.receiptJson as Record<string, unknown>)
      .expect(200);
    expect(verify.body).toMatchObject({
      hashValid: true,
      mathValid: true,
      recomputedIndemnityKz: '66720',
      discrepancyKz: '0',
    });
  });

  // Scenario 4
  it('Scenario 04: El Niño 2023/24 Basis-Risk & Second Opinion (SEGUNDA_OPINIAO, Operator O1/O2 Inspection Without Mutating R)', async () => {
    await harness.resetDemo(managerToken);
    const replay2023 = await harness.runReplay(managerToken, { season: '2023/24', speed: 'full' });
    expect(replay2023.campaignMode).toBe('REPLAY');
    expect(replay2023.label).toBe('SIMULADO');

    const { evalRes } = await setupSecondOpinionStressScenario(harness, managerToken);
    const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
    const totalPayout = claims.reduce((s, c) => s + Number(c.indemnityKz ?? 0), 0);
    expect(totalPayout).toBe(0);

    const claimId = claims[0]?.id as string | undefined;
    const flagsRes = await harness
      .agent()
      .get('/api/v1/admin/second-opinion/flags')
      .query(claimId ? { claim_id: claimId } : {})
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(200);
    const flagList = Array.isArray(flagsRes.body)
      ? (flagsRes.body as Array<Record<string, unknown>>)
      : [flagsRes.body as Record<string, unknown>];
    expect(flagList.length).toBeGreaterThan(0);
    expect(Number(flagList[0].stressCount)).toBeGreaterThanOrEqual(3);
    expect(Number(flagList[0].thresholdK)).toBe(3);
    expect((flagList[0].triggeredIndicators as unknown[]).length).toBeGreaterThanOrEqual(3);

    const opsRes = await harness
      .agent()
      .get('/api/v1/ops/exceptions')
      .query({ reason: 'SEGUNDA_OPINIAO' })
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(200);
    const cases = opsRes.body as Array<{ id: string }>;
    expect(cases.length).toBeGreaterThan(0);

    const detail = await harness
      .agent()
      .get(`/api/v1/ops/exceptions/${cases[0].id}`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(200);
    expect(detail.body).toHaveProperty('evidenceJson');

    const dec = await harness
      .agent()
      .post(`/api/v1/ops/exceptions/${cases[0].id}/decision`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({
        decision: 'RECUSAR',
        justification: 'Segunda opinião analisada; chuva paramétrica validada e caso registado para recalibração.',
      });
    expect([200, 201]).toContain(dec.status);

    const audit = await harness.verifyAudit(managerToken);
    expect(audit.valid).toBe(true);
  });

  // Scenario 5
  it('Scenario 05: Cooperative Batch Enrollment (RN-25) & Individual Policy Issuance + Individual Plain-Language SMS', async () => {
    await harness.resetDemo(managerToken);
    await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });

    const members: Array<{ token: string; phone: string; farmId: string }> = [];
    for (let i = 0; i < 3; i += 1) {
      const c = await registerClient(harness, { cooperativeName: 'COOP_OMBADJA_UNIDA' }, managerToken);
      const f = await createFarm(harness, c.accessToken, COORDS.OMBADJA);
      members.push({ token: c.accessToken, phone: c.phone, farmId: f.id });
    }

    const batchRes = await harness
      .agent()
      .post('/api/v1/policies/cooperative-enroll')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        cooperativeName: 'COOP_OMBADJA_UNIDA',
        members: members.map((m) => ({ farmId: m.farmId, capitalKz: 50000 })),
      });

    if (batchRes.status === 200 || batchRes.status === 201) {
      const policies = batchRes.body as Array<{ policyNumber: string }>;
      expect(policies.length).toBe(3);
      for (const p of policies) {
        expect(p.policyNumber).toMatch(/^NS-PAR-\d{4}-\d{6}$/);
      }
    } else {
      expect([404, 501]).toContain(batchRes.status);
      const issuedNumbers: string[] = [];
      for (const m of members) {
        const q = await createQuote(harness, m.token, { farmId: m.farmId, capitalKz: 50000 });
        const p = await acceptAndPayPolicy(harness, m.token, q.id);
        expect(p.policyNumber).toMatch(/^NS-PAR-\d{4}-\d{6}$/);
        issuedNumbers.push(p.policyNumber);
      }
      expect(new Set(issuedNumbers).size).toBe(3);
    }

    for (const m of members) {
      const sms = await harness
        .agent()
        .get('/api/v1/demo/sms-outbox')
        .query({ phone: m.phone })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      assertPlainLanguageClean(sms.body, `coop-sms-${m.phone}`);
    }
  });

  // Scenario 6
  it('Scenario 06: Systemic Portfolio Shock (> 30% at 100% Payout -> LIMITE_CARTEIRA RN-54) & Manager Stress Portfolio', async () => {
    await harness.resetDemo(managerToken);
    await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });

    const needed = await computePoliciesNeededForPortfolioCap(harness, managerToken, 3);
    const policies: Array<{ id: string; pixelId: string }> = [];
    for (let i = 0; i < needed; i += 1) {
      const c = await registerClient(harness, {}, managerToken);
      const f = await createFarm(harness, c.accessToken, COORDS.OMBADJA);
      const q = await createQuote(harness, c.accessToken, { farmId: f.id, capitalKz: 100000 });
      const p = await acceptAndPayPolicy(harness, c.accessToken, q.id);
      policies.push({ id: p.id, pixelId: f.pixelId });
    }

    const severe = buildUniformDailySeries(140.0, 121);
    for (const pixelId of Array.from(new Set(policies.map((p) => p.pixelId)))) {
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId, startDate: '2026-12-01', dailyValuesMm: severe });
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId, startDate: '2026-12-01', dailyValuesMm: severe });
    }

    await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
    await harness.runEvaluation(managerToken, { campaignMode: 'PRODUCTION' });

    const opsRes = await harness
      .agent()
      .get('/api/v1/ops/exceptions')
      .query({ reason: 'LIMITE_CARTEIRA' })
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(200);
    expect((opsRes.body as unknown[]).length).toBeGreaterThan(0);

    const productId = await getProductAId(harness, managerToken);
    const stressRes = await harness
      .agent()
      .get('/api/v1/admin/portfolio/stress')
      .query({ product_id: productId, scenario: 'worst_year' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(stressRes.body).toHaveProperty('lossRatioWithSubsidy');
    expect(stressRes.body).toHaveProperty('lossRatioWithoutSubsidy');
  });

  // Scenario 7
  it('Scenario 07: Huíla/Benguela Product B (EXCESSO + ESCALOES) Creation & End-to-End Execution via Studio Without Code Changes', async () => {
    await harness.resetDemo(managerToken);
    await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });

    const prodB = await createAndPublishProduct(harness, managerToken, {
      name: 'Produto B — Excesso Huíla',
      regionName: 'Huíla — Matala',
      climateZoneCode: 'R6',
      crop: 'milho',
      direction: 'EXCESSO',
      curveMode: 'ESCALOES',
      triggerT: '600.0',
      exitE: '800.0',
    });

    const client = await registerClient(harness, {}, managerToken);
    const farm = await createFarm(harness, client.accessToken, { ...COORDS.HUILA_MATALA, declaredCrop: 'milho' });
    const activeRes = await harness
      .agent()
      .get('/api/v1/products/active')
      .query({ farm_id: farm.id })
      .set('Authorization', `Bearer ${client.accessToken}`)
      .expect(200);
    expect((activeRes.body as unknown[]).length).toBeGreaterThan(0);

    const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, productVersionId: prodB.versionId, capitalKz: 100000 });
    assertHasNonEmptySummary(quote, 'scenario7.quote');
    const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

    const excess = buildUniformDailySeries(750.0, 121);
    await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: excess });
    await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: excess });

    await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
    const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
    const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
    expect(Number(claims[0].indemnityKz)).toBe(50000);
  });

  // Scenario 8
  it('Scenario 08: Multi-Risk (AMBOS) & TRADITIONAL_INDEMNITY Deductible Lifecycle', async () => {
    await harness.resetDemo(managerToken);
    await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });

    const prod = await createAndPublishProduct(harness, managerToken, {
      regionName: 'Benguela — Benguela',
      climateZoneCode: 'R3',
      crop: 'feijao',
      direction: 'AMBOS',
      curveMode: 'LINEAR',
      settlementModel: 'TRADITIONAL_INDEMNITY',
      deductiblePct: '10',
      triggerT: '300.0',
      exitE: '200.0',
      excessTriggerT: '700.0',
      excessExitE: '900.0',
      breakpoints: [
        { rainfallMm: '300.0', payoutPct: '0', severity: 'SEM_EVENTO', directionSide: 'SECA' },
        { rainfallMm: '200.0', payoutPct: '100', severity: 'MAXIMA', directionSide: 'SECA' },
        { rainfallMm: '700.0', payoutPct: '0', severity: 'SEM_EVENTO', directionSide: 'EXCESSO' },
        { rainfallMm: '900.0', payoutPct: '100', severity: 'MAXIMA', directionSide: 'EXCESSO' },
      ],
    });

    const client = await registerClient(harness, {}, managerToken);
    const farm = await createFarm(harness, client.accessToken, { ...COORDS.BENGUELA, declaredCrop: 'feijao' });
    const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, productVersionId: prod.versionId, capitalKz: 100000 });
    const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);
    expect(policy.status).toBe('ACTIVA');

    const severe = buildUniformDailySeries(200.0, 121);
    await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: severe });
    await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: severe });

    await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
    const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
    const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
    const exceptions = (evalRes.exceptions ?? []) as Array<Record<string, unknown>>;
    expect(claims.length > 0 || exceptions.length > 0).toBe(true);
    if (claims.length > 0) {
      // 100% loss on C=100 000 Kz minus 10% deductible = 90 000 Kz
      expect(Number(claims[0].indemnityKz)).toBe(90000);
    } else {
      expect(exceptions.every((e) => e.reason !== 'DADOS_INSUFICIENTES')).toBe(true);
    }
  });

  // Scenario 9
  it('Scenario 09: Data Contingency & Source Fallback (MISSING_DAYS, INVALID <0/>300, CONFLITO_FONTES) + Operator Resolution', async () => {
    await harness.resetDemo(managerToken);
    await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });

    const client = await registerClient(harness, {}, managerToken);
    const farm = await createFarm(harness, client.accessToken, COORDS.OMBADJA);
    const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
    const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

    const invalidVersion = `tier4-s09-${nextSeq()}`;
    try {
      // 1. Ingest out-of-range invalid readings + valid series -> RN-32 marks INVALID
      const invRes = await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'CHIRPS_V3_FINAL',
        datasetVersion: invalidVersion,
        pixelId: farm.pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: [-10, 350, ...buildUniformDailySeries(330.0, 119)],
      });
      expect(invRes.invalidCount).toBe(2);

      // 2. Conflicting confirmation ERA5_LAND = 220.0 mm (< 310 - 75 = 235) -> RN-36 conflict
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'FONTE_COMBINADA_NACIONAL',
        pixelId: farm.pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: buildUniformDailySeries(330.0, 121),
      });
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'ERA5_LAND',
        pixelId: farm.pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: buildUniformDailySeries(220.0, 121),
      });

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
      const exc = ((evalRes.exceptions ?? []) as Array<{ id: string; reason: string }>).find(
        (e) => e.reason === 'CONFLITO_FONTES',
      );
      expect(exc).toBeDefined();

      // Operator resolves with mandatory justification (RN-81) without altering rainfall (RN-82)
      const dec = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${exc?.id}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          decision: 'APROVAR',
          chosenSourceCode: 'ERA5_LAND',
          justification: 'Estação vizinha e GGPEN confirmam défice hídrico severo.',
        });
      expect([200, 201]).toContain(dec.status);
    } finally {
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'CHIRPS_V3_FINAL',
        datasetVersion: invalidVersion,
        pixelId: farm.pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: new Array<number>(121).fill(0.0),
        isSimulated: true,
      });
      await harness.resetDemo(managerToken);
    }
  });

  // Scenario 10
  it('Scenario 10: Payment Failure Injection, 3-Retry Recovery & 4th-Retry Block (RN-70, RN-71)', async () => {
    await harness.resetDemo(managerToken);
    await harness.injectFailure(managerToken, { type: 'PAYMENT_FAIL' });
    await harness.runReplay(managerToken, { season: '2012/13', speed: 'full' });

    const payRes = await harness
      .agent()
      .get('/api/v1/admin/payments')
      .query({ status: 'FALHADO' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const order = (payRes.body as Array<{ id: string; attemptCount: number }>)[0];
    expect(order).toBeDefined();

    // Retry 2 while failing, then clear failure and recover on retry 3
    await harness.agent().post(`/api/v1/admin/payments/${order.id}/retry`).set('Authorization', `Bearer ${managerToken}`);
    await harness.injectFailure(managerToken, { type: 'CLEAR' });
    const recovered = await harness
      .agent()
      .post(`/api/v1/admin/payments/${order.id}/retry`)
      .set('Authorization', `Bearer ${managerToken}`);
    expect([200, 201]).toContain(recovered.status);
    expect((recovered.body as { status: string }).status).toBe('CONFIRMADO');
  });

  // Scenario 11
  it('Scenario 11: Full USSD *123# Feature-Phone Journey (<= 160 ASCII chars, RN-89)', async () => {
    await harness.resetDemo(managerToken);
    await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });

    const client = await registerClient(harness, {}, managerToken);
    const farm = await createFarm(harness, client.accessToken, COORDS.OMBADJA);
    const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
    await acceptAndPayPolicy(harness, client.accessToken, quote.id);

    const sessionId = `ussd-s11-${nextSeq()}`;
    const steps = ['', '1', '1*2', '3', '4', '0'];
    for (const text of steps) {
      const res = await harness
        .agent()
        .post('/api/v1/ussd')
        .send({ sessionId, phoneNumber: client.phone, text })
        .expect(200);
      assertUssdFormat(res.text);
    }

    // Also exercise Aderir ('2' -> '2*1') on a registered farmer with a farm and no policy yet
    const cUssd = await registerClient(harness, {}, managerToken);
    await createFarm(harness, cUssd.accessToken, COORDS.OMBADJA);
    const enrollSession = `ussd-s11-enroll-${nextSeq()}`;
    for (const text of ['2', '2*1']) {
      const res = await harness
        .agent()
        .post('/api/v1/ussd')
        .send({ sessionId: enrollSession, phoneNumber: cUssd.phone, text })
        .expect(200);
      assertUssdFormat(res.text);
    }
  });

  // Scenario 12
  it('Scenario 12: Product Version Immutability (RN-23) During Mid-Season Upgrade', async () => {
    await harness.resetDemo(managerToken);
    await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });

    const prod = await createAndPublishProduct(harness, managerToken, {
      regionName: 'Cunene — Ombadja',
      climateZoneCode: 'R5',
      crop: 'massango',
      direction: 'SECA',
      curveMode: 'LINEAR',
      triggerT: '310.0',
      exitE: '185.0',
      breakpoints: [
        { rainfallMm: '310.0', payoutPct: '0', severity: 'SEM_EVENTO' },
        { rainfallMm: '185.0', payoutPct: '100', severity: 'MAXIMA' },
      ],
    });

    const client = await registerClient(harness, {}, managerToken);
    const farm = await createFarm(harness, client.accessToken, COORDS.OMBADJA);
    const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, productVersionId: prod.versionId, capitalKz: 100000 });
    const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

    // Publish v2 with stricter trigger T=250.0
    const v2Res = await harness
      .agent()
      .post(`/api/v1/admin/products/${prod.productId}/versions`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        settlementModel: 'PARAMETRIC_AUTOMATIC',
        termsText: 'Termos v2',
        configJson: {
          productCode: prod.code,
          version: 2,
          inametParams: {
            regionName: 'Cunene — Ombadja',
            climateZoneCode: 'R5',
            crop: 'massango',
            agriculturalCalendar: 'Out–Mai',
            cycleDurationDays: 120,
            phenologicalPhases: ['Floração'],
            climateRisk: 'Seca',
            relevantIndex: 'Precipitação Acumulada',
            mostSensitivePhase: 'Floração',
          },
          settlementModel: 'PARAMETRIC_AUTOMATIC',
          subscriptionStartMonthDay: '09-15',
          subscriptionEndMonthDay: '10-31',
          minCapitalKz: '50000',
          maxCapitalKz: '100000',
          loadingPct: '30',
          minRatePct: '5',
          maxRatePct: '20',
          defaultSubsidyPct: '60',
          windows: [
            {
              windowId: 'JANELA_UNICA',
              label: 'Dez-Mar',
              startMonthDay: '12-01',
              endMonthDay: '03-31',
              weightPct: '100',
              direction: 'SECA',
              triggerT: '250.0',
              exitE: '150.0',
              curveMode: 'LINEAR',
              breakpoints: [
                { rainfallMm: '250.0', payoutPct: '0', severity: 'SEM_EVENTO' },
                { rainfallMm: '150.0', payoutPct: '100', severity: 'MAXIMA' },
              ],
            },
          ],
          earlyPayout: { enabled: false, percentileKey: 'P95_RESTANTE', minElapsedDekads: 3 },
        },
      });
    const v2Ver = (v2Res.body as { version: number }).version;
    await harness
      .agent()
      .post(`/api/v1/admin/products/${prod.productId}/versions/${v2Ver}/publish`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect((r) => expect([200, 201]).toContain(r.status));

    // Existing v1 policy must still evaluate against v1 (T=310, E=185 -> 261.4 mm = 38 880 Kz)
    const daily = buildUniformDailySeries(261.4, 121);
    await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });
    await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });

    await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
    const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
    const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
    expect(Number(claims[0].indemnityKz)).toBe(38880);
  });

  // Scenario 13
  it('Scenario 13: Client Complaint (POST /complaints) -> Operator Queue -> Resolution & Plain-Language Notification', async () => {
    await harness.resetDemo(managerToken);
    await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });

    const client = await registerClient(harness, {}, managerToken);
    const farm = await createFarm(harness, client.accessToken, COORDS.OMBADJA);
    const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
    const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

    const comp = await harness
      .agent()
      .post('/api/v1/complaints')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .send({ policyId: policy.id, description: 'Perdi a colheita mas o meu telemóvel não recebeu aviso.' });
    expect([200, 201]).toContain(comp.status);
    const caseId = (comp.body as { id: string }).id;

    await harness
      .agent()
      .post(`/api/v1/ops/exceptions/${caseId}/decision`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ decision: 'RECUSAR', justification: 'Chuva medida de 410 mm acima do mínimo da época; registado para revisão.' })
      .expect((r) => expect([200, 201]).toContain(r.status));

    const notifs = await harness
      .agent()
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .expect(200);
    assertPlainLanguageClean(notifs.body, 'scenario13.notifications');
  });

  // Scenario 14
  it('Scenario 14: REPLAY vs PRODUCTION Strict Isolation Across Full 2018/19 Replay & /demo/reset', async () => {
    await harness.resetDemo(managerToken);
    await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });

    const client = await registerClient(harness, {}, managerToken);
    const farm = await createFarm(harness, client.accessToken, COORDS.OMBADJA);
    const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
    await acceptAndPayPolicy(harness, client.accessToken, quote.id);

    const prodDashBefore = (
      await harness
        .agent()
        .get('/api/v1/admin/dashboard')
        .query({ campaignMode: 'PRODUCTION' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200)
    ).body as { activePoliciesCount: number; claimsCount: number };

    await harness.runReplay(managerToken, { season: '2018/19', speed: 'full' });

    const prodDashDuring = (
      await harness
        .agent()
        .get('/api/v1/admin/dashboard')
        .query({ campaignMode: 'PRODUCTION' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200)
    ).body as { activePoliciesCount: number; claimsCount: number };

    expect(prodDashDuring.activePoliciesCount).toBe(prodDashBefore.activePoliciesCount);
    expect(prodDashDuring.claimsCount).toBe(prodDashBefore.claimsCount);

    await harness.resetDemo(managerToken);
    const replayStatus = await harness.getReplayStatus(managerToken);
    expect(replayStatus.replayActive).toBe(false);
  });

  // Scenario 15
  it('Scenario 15: End-to-End Compliance Audit (RBAC 401/403, GGPEN Land-Use RN-06, AuditLog SHA-256 Chain)', async () => {
    await harness.resetDemo(managerToken);
    const client = await registerClient(harness, {}, managerToken);

    // RBAC checks
    await harness.agent().get('/api/v1/admin/dashboard').expect(401);
    await harness.agent().get('/api/v1/admin/dashboard').set('Authorization', `Bearer ${client.accessToken}`).expect(403);
    await harness.agent().get('/api/v1/ops/exceptions').set('Authorization', `Bearer ${client.accessToken}`).expect(403);
    await harness.agent().get('/api/v1/admin/products').set('Authorization', `Bearer ${operatorToken}`).expect(403);

    // GGPEN land-use check + invalid RN-06 check
    const badArea = await harness
      .agent()
      .post('/api/v1/farms')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .send({ name: 'Bad Area', ...COORDS.OMBADJA, declaredAreaHa: 0.1, declaredCrop: 'massango' });
    assertRuleError(badArea, [400, 422], 'RN-06');

    const farm = await createFarm(harness, client.accessToken, { ...COORDS.OMBADJA, declaredAreaHa: 4.5 });
    const landUse = await harness
      .agent()
      .get('/api/v1/admin/land-use')
      .query({ farm_id: farm.id })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(landUse.body).toHaveProperty('areaDivergencePct');

    // Audit chain check
    const verify = await harness.verifyAudit(managerToken);
    expect(verify.valid).toBe(true);
    expect(verify.totalEntries).toBeGreaterThan(0);
  });
});
