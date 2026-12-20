import { E2EHarness, createE2EHarness } from './helpers/harness';
import {
  ADVANCE_PRODUCT,
  COORDS,
  CS_MILHO_EVALUATION_ISO,
  CS_MILHO_REFERENCE,
  CS_MILHO_WINDOW_START_2026,
  acceptAndPayPolicy,
  acceptQuote,
  assertAdvanceAndFinal,
  assertHasNonEmptySummary,
  assertPlainLanguageClean,
  assertRuleError,
  assertUssdFormat,
  buildUniformDailySeries,
  createAndPublishProduct,
  createFarm,
  createQuote,
  getPilotProductId,
  getPolicyClaims,
  ingestDailyObservations,
  loginRole,
  nextSeq,
  payPolicyPremium,
  registerClient,
  runAdvanceScenario,
  setupSecondOpinionStressScenario,
} from './helpers/auth-and-assertions';

describe('NOSSA Seguros Protecção Rural — 10 Mandatory Demos, T10–T24 & D01–D05 E2E Suite', () => {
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

  // =========================================================================
  // PART A: 10 MANDATORY HACKATHON DEMONSTRATIONS (Demos 1–10)
  // =========================================================================
  describe('Part A — Mandatory 10 Hackathon Demonstrations (SKILL.md)', () => {
    let demoClientToken: string;
    let demoClientPhone: string;
    let demoFarmId: string;
    let demoQuoteId: string;
    let demoPolicyId: string;

    it('Demo 1 (C1, C2): Register fictional client + OTP + Farm in Cela (Cuanza Sul) + GGPEN land-use (RN-02, RN-06)', async () => {
      await harness.resetDemo(managerToken);
      const client = await registerClient(
        harness,
        { name: 'Dona Esperança Demo', cooperativeName: 'Cooperativa da Cela' },
        managerToken,
      );
      demoClientToken = client.accessToken;
      demoClientPhone = client.phone;

      // Outside covered polygon -> RN-02
      const outsideRes = await harness
        .agent()
        .post('/api/v1/farms')
        .set('Authorization', `Bearer ${demoClientToken}`)
        .send({
          name: 'Lavra Fora Cobertura',
          ...COORDS.LUANDA,
          declaredAreaHa: 1.5,
          declaredCrop: CS_MILHO_REFERENCE.crop,
        });
      assertRuleError(outsideRes, [400, 422], 'RN-02');

      // Cuanza Sul sem estação INAMET a menos de 20 km (Sumbe): o piloto CS-MILHO nunca a cobre (RN-02).
      // A lavra pode ser aceite se houver um produto do Estúdio em mm para a província (pixel provincial).
      const noStationRes = await harness
        .agent()
        .post('/api/v1/farms')
        .set('Authorization', `Bearer ${demoClientToken}`)
        .send({ name: 'Lavra Sumbe', ...COORDS.SUMBE, declaredAreaHa: 1.5, declaredCrop: CS_MILHO_REFERENCE.crop });
      if (noStationRes.status === 201) {
        // Pixel provincial (AO-CSU-01), nunca uma estação INAMET (AO-CSU-<ESTAÇÃO>)
        expect((noStationRes.body as { pixelId: string }).pixelId).toMatch(/^AO-CSU-\d+$/);
        const pilotId = await getPilotProductId(harness, managerToken);
        const pilotQuote = await harness
          .agent()
          .post('/api/v1/quotes')
          .set('Authorization', `Bearer ${demoClientToken}`)
          .send({ farmId: (noStationRes.body as { id: string }).id, productId: pilotId, capitalKz: 100000 });
        assertRuleError(pilotQuote, [400, 422], 'RN-02');
      } else {
        assertRuleError(noStationRes, [400, 422], 'RN-02');
      }

      // Cela, a menos de 20 km da estação INAMET Cela EEAC -> 201
      const farm = await createFarm(harness, demoClientToken, {
        name: 'Lavra Cela Piloto',
        ...COORDS.CELA_EEAC,
        declaredAreaHa: 1.5,
        declaredCrop: CS_MILHO_REFERENCE.crop,
      });
      demoFarmId = farm.id;
      expect(farm.climateZone).toBe('R3');
      expect(farm.pixelId).toBe(CS_MILHO_REFERENCE.pixelId);

      const landUseRes = await harness
        .agent()
        .get('/api/v1/admin/land-use')
        .query({ farm_id: demoFarmId })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(landUseRes.body).toHaveProperty('ggpenEstimatedAreaHa');
      expect(landUseRes.body).toHaveProperty('ggpenNdviTier');
    });

    it('Demo 2 (C3): Quote simulation with severity table, 4 em 34, two-layer RN-89 clean summary', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });

      const activeProds = await harness
        .agent()
        .get('/api/v1/products/active')
        .query({ farm_id: demoFarmId })
        .set('Authorization', `Bearer ${demoClientToken}`)
        .expect(200);
      expect((activeProds.body as unknown[]).length).toBeGreaterThan(0);

      const quote = await createQuote(harness, demoClientToken, {
        farmId: demoFarmId,
        capitalKz: CS_MILHO_REFERENCE.capitalKz,
      });
      demoQuoteId = quote.id;

      expect(Number(quote.totalPremiumKz)).toBe(CS_MILHO_REFERENCE.totalPremiumKz);
      expect(Number(quote.farmerShareKz)).toBe(CS_MILHO_REFERENCE.farmerShareKz);
      expect(Number(quote.sponsorShareKz)).toBe(CS_MILHO_REFERENCE.sponsorShareKz);
      // Anexo A.5: limites em mm da estação de referência com 2 casas (75% e 45% de 737,0 mm).
      expect(String(quote.triggerT)).toBe(CS_MILHO_REFERENCE.limit75Mm);
      expect(String(quote.exitE)).toBe(CS_MILHO_REFERENCE.limit45Mm);
      expect(quote.historicalTriggerCount).toBe(CS_MILHO_REFERENCE.historicalTriggers);
      expect(quote.historicalTotalYears).toBe(CS_MILHO_REFERENCE.historicalYears);

      const sevTable = quote.severityTable ?? quote.severityTableJson ?? [];
      const sevNames = sevTable.map((r) => String(r.severity).toUpperCase());
      expect(sevNames).toEqual(['LEVE', 'MODERADA', 'SEVERA']);
      assertHasNonEmptySummary(quote, 'Demo2.quote');
    });

    it('Demo 3 (C4): Accept terms & pay farmer premium -> ACTIVA NS-PAR-2026-xxxxxx (RN-04, RN-22)', async () => {
      const termsRes = await harness
        .agent()
        .get('/api/v1/terms/current')
        .set('Authorization', `Bearer ${demoClientToken}`)
        .expect(200);
      const termsVer = String((termsRes.body as { version: string | number }).version);

      const pending = await acceptQuote(harness, demoClientToken, demoQuoteId, termsVer);
      expect(pending.status).toBe('PENDENTE_PAGAMENTO');

      const active = await payPolicyPremium(harness, demoClientToken, pending.id);
      demoPolicyId = active.id;
      expect(active.status).toBe('ACTIVA');
      expect(active.policyNumber).toMatch(/^NS-PAR-2026-\d{6}$/);
      expect(active.sponsorReceivableStatus).toBe('A_RECEBER');
    });

    it('Demo 4 (C5, G4): Consult digital policy, two-layer explanation & binary PDF (%PDF-1.)', async () => {
      const listRes = await harness
        .agent()
        .get('/api/v1/policies')
        .set('Authorization', `Bearer ${demoClientToken}`)
        .expect(200);
      expect((listRes.body as Array<{ id: string }>).some((p) => p.id === demoPolicyId)).toBe(true);

      const polRes = await harness
        .agent()
        .get(`/api/v1/policies/${demoPolicyId}`)
        .set('Authorization', `Bearer ${demoClientToken}`)
        .expect(200);
      expect((polRes.body as { id: string }).id).toBe(demoPolicyId);

      const expRes = await harness
        .agent()
        .get(`/api/v1/policies/${demoPolicyId}/explanation`)
        .set('Authorization', `Bearer ${demoClientToken}`)
        .expect(200);
      assertHasNonEmptySummary(expRes.body, 'Demo4.explanation');
      expect((expRes.body as { calculation: unknown }).calculation).toBeDefined();

      const pdfRes = await harness
        .agent()
        .get(`/api/v1/policies/${demoPolicyId}/pdf`)
        .set('Authorization', `Bearer ${demoClientToken}`)
        .buffer(true)
        .expect(200);
      expect(pdfRes.headers['content-type']).toContain('application/pdf');
      const header = Buffer.isBuffer(pdfRes.body)
        ? pdfRes.body.subarray(0, 7).toString('ascii')
        : String(pdfRes.text ?? '').slice(0, 7);
      expect(header.startsWith('%PDF-1.')).toBe(true);
    });

    it('Demo 5 (G7, G9): Ingest & simulate climate data with source hierarchy and SHA-256 hash', async () => {
      const ingestRes = await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'CHIRPS_V3_FINAL',
        pixelId: `DEMO5_${nextSeq()}`,
        startDate: CS_MILHO_WINDOW_START_2026,
        dailyValuesMm: [4.5, 0.0, 12.2],
      });
      expect(ingestRes.ingestedCount).toBe(3);

      const hierarchyRes = await harness
        .agent()
        .get('/api/v1/admin/sources/hierarchy')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect((hierarchyRes.body as unknown[]).length).toBeGreaterThanOrEqual(4);

      const obsRes = await harness
        .agent()
        .get('/api/v1/admin/observations')
        .query({ source: 'CHIRPS_V3_FINAL' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const rows = obsRes.body as Array<Record<string, unknown>>;
      expect(rows.length).toBeGreaterThan(0);
      expect(rows[0].rawFileSha256).toBeDefined();
    });

    it('Demo 6 (G9, G5, G3): No-activation (1999/00 = 0 Kz), Activation (2016/17 = 25 000 Kz), RN-95 advance & Product B', async () => {
      // 1999/00 em Cela EEAC: 743,4 mm (100,87% da normal) -> 0 Kz
      await harness.resetDemo(managerToken);
      const rNormal = await harness.runReplay(managerToken, { season: '1999/00', speed: 'full' });
      expect(String(rNormal.accumulatedMm)).toBe(CS_MILHO_REFERENCE.rainfall1999_00);
      const sNormal = await harness.getReplayStatus(managerToken);
      const cNormal = (sNormal.claims ?? []) as Array<Record<string, unknown>>;
      expect(cNormal.reduce((sum, c) => sum + Number(c.indemnityKz ?? 0), 0)).toBe(0);

      // 2016/17 em Cela EEAC: 445,1 mm (60,39% < 75%) -> escalão de 25% = 25 000 Kz, decidido só no fim
      await harness.resetDemo(managerToken);
      const rDrought = await harness.runReplay(managerToken, { season: '2016/17', speed: 'full' });
      expect(String(rDrought.accumulatedMm)).toBe(CS_MILHO_REFERENCE.rainfall2016_17);
      const sDrought = await harness.getReplayStatus(managerToken);
      const cDrought = (sDrought.claims ?? []) as Array<Record<string, unknown>>;
      expect(cDrought.filter((c) => c.settlementPhase === 'ADVANCE')).toHaveLength(0);
      const finDrought = cDrought.find((c) => c.settlementPhase === 'FINAL_SETTLEMENT');
      expect(Number(finDrought?.indemnityKz)).toBe(CS_MILHO_REFERENCE.payout2016_17);
      expect(String(finDrought?.payoutPct)).toBe('25');

      // RN-95: adiantamento garantido num produto do Estúdio com adiantamento ligado
      await harness.resetDemo(managerToken);
      const adv = await runAdvanceScenario(harness, managerToken);
      assertAdvanceAndFinal(await getPolicyClaims(harness, managerToken, adv.policy.id), ADVANCE_PRODUCT.seasonTotalKz);

      // Product B in G3 (EXCESSO + ESCALOES in Huíla) without code change (RN-08, RN-87)
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const prodB = await createAndPublishProduct(harness, managerToken, {
        name: 'Produto B Demo 6',
        regionName: 'Huíla — Matala',
        climateZoneCode: 'R6',
        crop: 'milho',
        direction: 'EXCESSO',
        curveMode: 'ESCALOES',
        triggerT: '600.0',
        exitE: '800.0',
      });
      const clientB = await registerClient(harness, {}, managerToken);
      const farmB = await createFarm(harness, clientB.accessToken, {
        ...COORDS.HUILA_MATALA,
        declaredCrop: 'milho',
      });
      const quoteB = await createQuote(harness, clientB.accessToken, {
        farmId: farmB.id,
        productVersionId: prodB.versionId,
        capitalKz: 100000,
      });
      expect(quoteB.productVersionId).toBe(prodB.versionId);

      const pilotId = await getPilotProductId(harness, managerToken);
      await harness
        .agent()
        .get('/api/v1/admin/quadrants')
        .query({ product_id: pilotId })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
    });

    it('Demo 7 (G5, RN-96): Automatic indemnity evaluation & public VerificationReceipt check + tamper detection', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2016/17', speed: 'full' });
      const status = await harness.getReplayStatus(managerToken);
      const claims = (status.claims ?? []) as Array<Record<string, unknown>>;
      expect(claims.length).toBeGreaterThan(0);

      const finalClaim =
        claims.find((c) => c.settlementPhase === 'FINAL_SETTLEMENT') ?? claims[0];
      const claimId = String(finalClaim.id);
      const detailRes = await harness
        .agent()
        .get(`/api/v1/admin/claims/${claimId}`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const detail = detailRes.body as { receiptJson: Record<string, unknown>; indemnityKz: string | number };
      expect(Number(detail.indemnityKz)).toBe(CS_MILHO_REFERENCE.payout2016_17);

      // Valid receipt
      const validVerify = await harness
        .agent()
        .post('/api/v1/public/verify-receipt')
        .send(detail.receiptJson)
        .expect(200);
      expect(validVerify.body).toMatchObject({
        hashValid: true,
        mathValid: true,
        recomputedIndemnityKz: String(CS_MILHO_REFERENCE.payout2016_17),
        discrepancyKz: '0',
      });

      // Tampered receipt
      const tampered = { ...detail.receiptJson, indemnityKz: '88888' };
      const tamperedVerify = await harness
        .agent()
        .post('/api/v1/public/verify-receipt')
        .send(tampered)
        .expect(200);
      expect((tamperedVerify.body as { hashValid: boolean }).hashValid).toBe(false);
    });

    it('Demo 8 (G6, C7, USSD): Payout simulation CONFIRMADO, SMS outbox & USSD *123# (<=160 ASCII, RN-89)', async () => {
      const payRes = await harness
        .agent()
        .get('/api/v1/admin/payments')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const orders = payRes.body as Array<{ status: string }>;
      expect(orders.some((o) => o.status === 'CONFIRMADO')).toBe(true);

      const smsRes = await harness
        .agent()
        .get('/api/v1/demo/sms-outbox')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      assertPlainLanguageClean(smsRes.body, 'Demo8.sms-outbox');

      const sessionId = `demo8-ussd-${nextSeq()}`;
      for (const text of ['', '1', '1*2', '3', '4', '0']) {
        const res = await harness
          .agent()
          .post('/api/v1/ussd')
          .send({ sessionId, phoneNumber: demoClientPhone || '+244920000888', text })
          .expect(200);
        assertUssdFormat(res.text);
      }
    });

    it('Demo 9 (G2, G5, G10): Dashboard & Stress Portfolio worst-year loss ratio with & without subsidy', async () => {
      const dashRes = await harness
        .agent()
        .get('/api/v1/admin/dashboard')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(dashRes.body).toHaveProperty('activePoliciesCount');
      expect(dashRes.body).toHaveProperty('exposedCapitalKz');

      const pilotId = await getPilotProductId(harness, managerToken);
      const stressRes = await harness
        .agent()
        .get('/api/v1/admin/portfolio/stress')
        .query({ product_id: pilotId, scenario: 'worst_year' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(stressRes.body).toHaveProperty('worstSeason');
      expect(stressRes.body).toHaveProperty('lossRatioWithSubsidy');
      expect(stressRes.body).toHaveProperty('lossRatioWithoutSubsidy');
    });

    it('Demo 10 (G9, O1, O2, G8): Failure injection, duplicate rejection (RN-51), Operator justification (RN-81/82) & Audit verify', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });

      // 0. Synthetic failure injection via POST /api/v1/demo/failures
      const cFail = await registerClient(harness, {}, managerToken);
      const fFail = await createFarm(harness, cFail.accessToken, COORDS.CELA_EEAC);
      const qFail = await createQuote(harness, cFail.accessToken, { farmId: fFail.id, capitalKz: 100000 });
      const pFail = await acceptAndPayPolicy(harness, cFail.accessToken, qFail.id);
      await harness.injectFailure(managerToken, {
        type: 'FONTE_INDISPONIVEL',
        sourceCode: 'FONTE_COMBINADA_NACIONAL',
      });
      await harness.setClock(managerToken, { isoDate: CS_MILHO_EVALUATION_ISO, mode: 'SIMULATED' });
      const failEval = await harness.runEvaluation(managerToken, { policyId: pFail.id });
      expect(((failEval.exceptions ?? []) as unknown[]).length).toBeGreaterThan(0);
      await harness.injectFailure(managerToken, { type: 'CLEAR' });

      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, COORDS.CELA_EEAC);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      // 1. Conflicting observation sources -> CONFLITO_FONTES
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'FONTE_COMBINADA_NACIONAL',
        pixelId: farm.pixelId,
        startDate: CS_MILHO_WINDOW_START_2026,
        dailyValuesMm: buildUniformDailySeries(600.0, CS_MILHO_REFERENCE.windowDays),
      });
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'ERA5_LAND',
        pixelId: farm.pixelId,
        startDate: CS_MILHO_WINDOW_START_2026,
        dailyValuesMm: buildUniformDailySeries(400.0, CS_MILHO_REFERENCE.windowDays),
      });

      await harness.setClock(managerToken, { isoDate: CS_MILHO_EVALUATION_ISO, mode: 'SIMULATED' });
      await harness.runEvaluation(managerToken, { policyId: policy.id });

      // 2. Duplicate evaluation on another valid policy -> RN-51 "duplicado rejeitado"
      const c2 = await registerClient(harness, {}, managerToken);
      const f2 = await createFarm(harness, c2.accessToken, COORDS.CELA_EEAC);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const q2 = await createQuote(harness, c2.accessToken, { farmId: f2.id, capitalKz: 100000 });
      const p2 = await acceptAndPayPolicy(harness, c2.accessToken, q2.id);

      const rainPayout = buildUniformDailySeries(500.0, CS_MILHO_REFERENCE.windowDays); // 67,84% -> 25%
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: f2.pixelId, startDate: CS_MILHO_WINDOW_START_2026, dailyValuesMm: rainPayout });
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: f2.pixelId, startDate: CS_MILHO_WINDOW_START_2026, dailyValuesMm: rainPayout });
      await harness.setClock(managerToken, { isoDate: CS_MILHO_EVALUATION_ISO, mode: 'SIMULATED' });
      await harness.runEvaluation(managerToken, { policyId: p2.id });
      const dupEval = await harness.runEvaluation(managerToken, { policyId: p2.id });
      expect(Number(dupEval.duplicatesRejected ?? 0)).toBeGreaterThanOrEqual(1);

      // 3. Operator queue + RN-81 empty justification rejected + RN-82 no override + valid decision
      const opsRes = await harness
        .agent()
        .get('/api/v1/ops/exceptions')
        .query({ reason: 'CONFLITO_FONTES' })
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);
      const exc = (opsRes.body as Array<{ id: string; status: string }>).find((e) => e.status === 'ABERTA');
      expect(exc).toBeDefined();

      const emptyJust = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${exc?.id}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ decision: 'APROVAR', chosenSourceCode: 'ERA5_LAND', justification: '' });
      assertRuleError(emptyJust, [400, 422], 'RN-81');

      const overrideAttempt = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${exc?.id}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          decision: 'APROVAR',
          chosenSourceCode: 'ERA5_LAND',
          justification: 'Teste override',
          overrideIndemnityKz: 999999,
        });
      assertRuleError(overrideAttempt, [400, 403, 422], 'RN-82');

      const validDec = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${exc?.id}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          decision: 'APROVAR',
          chosenSourceCode: 'ERA5_LAND',
          justification: 'ERA5-Land validado com evidência NDVI Tech-Agro em stress.',
        });
      expect([200, 201]).toContain(validDec.status);

      // 4. AuditLog SHA-256 chain verify
      const auditVerify = await harness.verifyAudit(managerToken);
      expect(auditVerify.valid).toBe(true);
      expect(auditVerify.totalEntries).toBeGreaterThan(0);
    });
  });

  // =========================================================================
  // PART B: MATRIX TESTS T10–T24 (docs/06)
  // =========================================================================
  describe('Part B — Verification Matrix T10–T24 (docs/06)', () => {
    it('T10–T12: Register, OTP, Farm inside/outside region (RN-02) & GGPEN area validation (RN-06)', async () => {
      await harness.resetDemo(managerToken);
      const client = await registerClient(harness, {}, managerToken);

      const badArea = await harness
        .agent()
        .post('/api/v1/farms')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ name: 'Small', ...COORDS.CELA_EEAC, declaredAreaHa: 0.1, declaredCrop: CS_MILHO_REFERENCE.crop });
      assertRuleError(badArea, [400, 422], 'RN-06');

      const outside = await harness
        .agent()
        .post('/api/v1/farms')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ name: 'Luanda', ...COORDS.LUANDA, declaredAreaHa: 1.5, declaredCrop: CS_MILHO_REFERENCE.crop });
      assertRuleError(outside, [400, 422], 'RN-02');

      const validFarm = await createFarm(harness, client.accessToken, COORDS.GABELA);
      expect(validFarm.climateZone).toBe('R3');
      expect(validFarm.pixelId).toBe('AO-CSU-GABELA');
    });

    it('T13–T14: Anti-selection RN-04 (Dec 5 vs Oct 15), duplicate RN-05, PDF %PDF-1. & ProductVersion freeze RN-23', async () => {
      await harness.resetDemo(managerToken);
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, COORDS.CELA_EEAC);

      // Dec 5 -> RN-04 anti-selection rejection
      await harness.setClock(managerToken, { isoDate: '2026-12-05T10:00:00Z', mode: 'SIMULATED' });
      const decQuoteRes = await harness
        .agent()
        .post('/api/v1/quotes')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ farmId: farm.id, capitalKz: 100000 });
      if (decQuoteRes.status === 200 || decQuoteRes.status === 201) {
        const decAcc = await harness
          .agent()
          .post(`/api/v1/quotes/${(decQuoteRes.body as { id: string }).id}/accept`)
          .set('Authorization', `Bearer ${client.accessToken}`)
          .send({ acceptedTermsVersion: 'v1.0', acceptBasisRisk: true });
        assertRuleError(decAcc, [400, 422], 'RN-04');
      } else {
        assertRuleError(decQuoteRes, [400, 422], 'RN-04');
      }

      // Oct 15 -> valid issuance NS-PAR-2026-xxxxxx
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const q1 = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const p1 = await acceptAndPayPolicy(harness, client.accessToken, q1.id);
      expect(p1.policyNumber).toMatch(/^NS-PAR-2026-\d{6}$/);

      // Duplicate active policy -> RN-05
      const q2 = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const dupRes = await harness
        .agent()
        .post(`/api/v1/quotes/${q2.id}/accept`)
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ acceptedTermsVersion: 'v1.0', acceptBasisRisk: true });
      assertRuleError(dupRes, [400, 409, 422], 'RN-05');

      // PDF header
      const pdf = await harness
        .agent()
        .get(`/api/v1/policies/${p1.id}/pdf`)
        .set('Authorization', `Bearer ${client.accessToken}`)
        .buffer(true)
        .expect(200);
      const header = Buffer.isBuffer(pdf.body)
        ? pdf.body.subarray(0, 7).toString('ascii')
        : String(pdf.text ?? '').slice(0, 7);
      expect(header.startsWith('%PDF-1.')).toBe(true);

      // RN-23: ProductVersion immutability after PUBLISHED
      const prodV = await createAndPublishProduct(harness, managerToken, {
        regionName: 'Cuanza Sul',
        climateZoneCode: 'R3',
        crop: CS_MILHO_REFERENCE.crop,
        direction: 'SECA',
        curveMode: 'LINEAR',
        triggerT: ADVANCE_PRODUCT.triggerT,
        exitE: ADVANCE_PRODUCT.exitE,
        breakpoints: [
          { rainfallMm: ADVANCE_PRODUCT.triggerT, payoutPct: '0', severity: 'SEM_EVENTO' },
          { rainfallMm: ADVANCE_PRODUCT.exitE, payoutPct: '100', severity: 'MAXIMA' },
        ],
      });
      const repubRes = await harness
        .agent()
        .post(`/api/v1/admin/products/${prodV.productId}/versions/${prodV.versionNumber}/publish`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({});
      assertRuleError(repubRes, [400, 409, 422], 'RN-23');
    });

    it('T15–T16: Invalid daily rainfall RN-32 (<0/>300) & <90% coverage opens DADOS_INSUFICIENTES RN-33', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, COORDS.CELA_EEAC);
      const q = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const p = await acceptAndPayPolicy(harness, client.accessToken, q.id);

      const invalidVersion = `ten-demos-t15-${nextSeq()}`;
      try {
        const ingest = await ingestDailyObservations(harness, managerToken, {
          sourceCode: 'FONTE_COMBINADA_NACIONAL',
          datasetVersion: invalidVersion,
          pixelId: farm.pixelId,
          startDate: CS_MILHO_WINDOW_START_2026,
          dailyValuesMm: [-5, 350, ...buildUniformDailySeries(400.0, 100)], // 100 dias válidos de 151 < 90%
        });
        expect(ingest.invalidCount).toBe(2);

        await harness.setClock(managerToken, { isoDate: CS_MILHO_EVALUATION_ISO, mode: 'SIMULATED' });
        const evalRes = await harness.runEvaluation(managerToken, { policyId: p.id });
        const exceptions = (evalRes.exceptions ?? []) as Array<{ reason: string }>;
        expect(exceptions.some((e) => e.reason === 'DADOS_INSUFICIENTES')).toBe(true);
      } finally {
        await ingestDailyObservations(harness, managerToken, {
          sourceCode: 'FONTE_COMBINADA_NACIONAL',
          datasetVersion: invalidVersion,
          pixelId: farm.pixelId,
          startDate: CS_MILHO_WINDOW_START_2026,
          dailyValuesMm: [0.0, 0.0],
          isSimulated: true,
        });
        await harness.resetDemo(managerToken);
      }
    });

    it('T17–T18: Idempotent Claim (RN-51 "duplicado rejeitado") & single PaymentOrder per claimId (RN-70)', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, COORDS.CELA_EEAC);
      const q = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const p = await acceptAndPayPolicy(harness, client.accessToken, q.id);

      const daily = buildUniformDailySeries(300.0, CS_MILHO_REFERENCE.windowDays); // 40,7% < 45% -> 100%
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: farm.pixelId, startDate: CS_MILHO_WINDOW_START_2026, dailyValuesMm: daily });
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: farm.pixelId, startDate: CS_MILHO_WINDOW_START_2026, dailyValuesMm: daily });

      await harness.setClock(managerToken, { isoDate: CS_MILHO_EVALUATION_ISO, mode: 'SIMULATED' });
      await harness.runEvaluation(managerToken, { policyId: p.id });
      const paymentsBefore = ((await harness.agent().get('/api/v1/admin/payments').set('Authorization', `Bearer ${managerToken}`).expect(200)).body as unknown[]).length;

      const second = await harness.runEvaluation(managerToken, { policyId: p.id });
      expect(Number(second.duplicatesRejected ?? 0)).toBeGreaterThanOrEqual(1);
      const paymentsAfter = ((await harness.agent().get('/api/v1/admin/payments').set('Authorization', `Bearer ${managerToken}`).expect(200)).body as unknown[]).length;
      expect(paymentsAfter).toBe(paymentsBefore);

      const audit = await harness.agent().get('/api/v1/admin/audit').set('Authorization', `Bearer ${managerToken}`).expect(200);
      expect(JSON.stringify(audit.body).toLowerCase()).toContain('duplicado rejeitado');
    });

    it('T19–T20: Source conflict (RN-36), Second Opinion (RN-85) & Operator justification/immutability (RN-81/82)', async () => {
      await harness.resetDemo(managerToken);

      // 1. Source conflict (RN-36)
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const cConflict = await registerClient(harness, {}, managerToken);
      const fConflict = await createFarm(harness, cConflict.accessToken, COORDS.CELA_EEAC);
      const qConflict = await createQuote(harness, cConflict.accessToken, { farmId: fConflict.id, capitalKz: 100000 });
      const pConflict = await acceptAndPayPolicy(harness, cConflict.accessToken, qConflict.id);
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'FONTE_COMBINADA_NACIONAL',
        pixelId: fConflict.pixelId,
        startDate: CS_MILHO_WINDOW_START_2026,
        dailyValuesMm: buildUniformDailySeries(600.0, CS_MILHO_REFERENCE.windowDays),
      });
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'ERA5_LAND',
        pixelId: fConflict.pixelId,
        startDate: CS_MILHO_WINDOW_START_2026,
        dailyValuesMm: buildUniformDailySeries(400.0, CS_MILHO_REFERENCE.windowDays),
      });
      await harness.setClock(managerToken, { isoDate: CS_MILHO_EVALUATION_ISO, mode: 'SIMULATED' });
      const conflictEval = await harness.runEvaluation(managerToken, { policyId: pConflict.id });
      const conflictCases = ((conflictEval.exceptions ?? []) as Array<{ id: string; reason: string }>).filter(
        (e) => e.reason === 'CONFLITO_FONTES',
      );
      expect(conflictCases.length).toBeGreaterThan(0);

      // 2. Second Opinion (RN-85) when R >= T and >= 3 stress indicators
      const { evalRes } = await setupSecondOpinionStressScenario(harness, managerToken);
      const soClaims = (evalRes.claims ?? []) as Array<{ id?: string }>;
      const flags = await harness
        .agent()
        .get('/api/v1/admin/second-opinion/flags')
        .query(soClaims[0]?.id ? { claim_id: soClaims[0].id } : {})
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);
      const flagList = Array.isArray(flags.body)
        ? (flags.body as Array<Record<string, unknown>>)
        : [flags.body as Record<string, unknown>];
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

      // 3. Operator mandatory justification (RN-81) & no value override (RN-82)
      const empty = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${cases[0].id}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ decision: 'RECUSAR', justification: '' });
      assertRuleError(empty, [400, 422], 'RN-81');

      const overrideAttempt = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${cases[0].id}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          decision: 'RECUSAR',
          justification: 'Teste imutabilidade RN-82',
          overrideIndemnityKz: 55555,
          overrideRainfallMm: 150,
        });
      assertRuleError(overrideAttempt, [400, 403, 422], 'RN-82');
    });

    it('T21–T22: Payment 3-retry limit (RN-71), SMS outbox & USSD <= 160 ASCII chars (RN-89)', async () => {
      await harness.resetDemo(managerToken);
      await harness.injectFailure(managerToken, { type: 'PAYMENT_FAIL' });
      await harness.runReplay(managerToken, { season: '2016/17', speed: 'full' });

      const orders = (await harness.agent().get('/api/v1/admin/payments').query({ status: 'FALHADO' }).set('Authorization', `Bearer ${managerToken}`).expect(200)).body as Array<{ id: string; attemptCount: number }>;
      expect(orders.length).toBeGreaterThan(0);

      let attempts = orders[0].attemptCount ?? 1;
      while (attempts < 3) {
        await harness.agent().post(`/api/v1/admin/payments/${orders[0].id}/retry`).set('Authorization', `Bearer ${managerToken}`);
        attempts += 1;
      }
      const fourth = await harness.agent().post(`/api/v1/admin/payments/${orders[0].id}/retry`).set('Authorization', `Bearer ${managerToken}`);
      assertRuleError(fourth, [400, 409, 422], 'RN-71');
      await harness.injectFailure(managerToken, { type: 'CLEAR' });

      const ussd = await harness.agent().post('/api/v1/ussd').send({ sessionId: `t22-${nextSeq()}`, phoneNumber: '+244920000122', text: '' }).expect(200);
      assertUssdFormat(ussd.text);
    });

    it('T23–T24: RBAC enforcement (401/403) & AuditLog SHA-256 chain verify { valid: true }', async () => {
      const client = await registerClient(harness, {}, managerToken);

      await harness.agent().get('/api/v1/admin/dashboard').expect(401);
      await harness.agent().get('/api/v1/admin/dashboard').set('Authorization', `Bearer ${client.accessToken}`).expect(403);
      await harness.agent().get('/api/v1/ops/exceptions').set('Authorization', `Bearer ${client.accessToken}`).expect(403);
      await harness.agent().get('/api/v1/demo/clock').set('Authorization', `Bearer ${client.accessToken}`).expect(403);
      await harness.agent().get('/api/v1/admin/products').set('Authorization', `Bearer ${operatorToken}`).expect(403);

      const verify = await harness.verifyAudit(managerToken);
      expect(verify.valid).toBe(true);
      expect(verify.totalEntries).toBeGreaterThan(0);
    });
  });

  // =========================================================================
  // PART C: REPLAY & ISOLATION SUITE D01–D05 (docs/06, RN-90–93)
  // =========================================================================
  describe('Part C — Historical Replay & Isolation Suite D01–D05', () => {
    it('D01: 1999/00 normal season replay -> 743.4 mm -> 0 Kz (SEM_EVENTO)', async () => {
      await harness.resetDemo(managerToken);
      const res = await harness.runReplay(managerToken, { season: '1999/00', speed: 'full' });
      expect(String(res.accumulatedMm)).toBe(CS_MILHO_REFERENCE.rainfall1999_00);
      const status = await harness.getReplayStatus(managerToken);
      const claims = (status.claims ?? []) as Array<Record<string, unknown>>;
      expect(claims.reduce((s, c) => s + Number(c.indemnityKz ?? 0), 0)).toBe(0);
      expect(claims.every((c) => c.severityLabel === 'SEM_EVENTO')).toBe(true);
    });

    it('D02: RN-95 guaranteed advance (Studio product, Cela EEAC) -> ADVANCE + FINAL = capital, never paid twice', async () => {
      await harness.resetDemo(managerToken);
      const adv = await runAdvanceScenario(harness, managerToken);
      const claims = await getPolicyClaims(harness, managerToken, adv.policy.id);
      assertAdvanceAndFinal(claims, ADVANCE_PRODUCT.seasonTotalKz);
      const advance = claims.find((c) => c.settlementPhase === 'ADVANCE');
      expect(advance?.dekadKey).toBe(ADVANCE_PRODUCT.advanceDekadKey);
    });

    it('D03: 2016/17 drought replay -> 445.1 mm (60.39%) -> 25 000 Kz + RN-96 receipt valid', async () => {
      await harness.resetDemo(managerToken);
      const res = await harness.runReplay(managerToken, { season: '2016/17', speed: 'full' });
      expect(String(res.accumulatedMm)).toBe(CS_MILHO_REFERENCE.rainfall2016_17);
      const status = await harness.getReplayStatus(managerToken);
      const claims = (status.claims ?? []) as Array<Record<string, unknown>>;
      expect(claims.length).toBeGreaterThan(0);
      const total = claims.reduce((s, c) => s + Number(c.netPayableKz ?? c.indemnityKz ?? 0), 0);
      expect(total).toBe(CS_MILHO_REFERENCE.payout2016_17);

      const finalClaim = claims.find((c) => c.settlementPhase === 'FINAL_SETTLEMENT') ?? claims[0];
      let receipt = finalClaim.receiptJson as Record<string, unknown> | undefined;
      if (!receipt && finalClaim.id) {
        const detailRes = await harness
          .agent()
          .get(`/api/v1/admin/claims/${String(finalClaim.id)}`)
          .set('Authorization', `Bearer ${managerToken}`)
          .expect(200);
        receipt = (detailRes.body as { receiptJson?: Record<string, unknown> }).receiptJson;
      }
      expect(receipt).toBeDefined();
      const verify = await harness
        .agent()
        .post('/api/v1/public/verify-receipt')
        .send(receipt!)
        .expect(200);
      expect(verify.body).toMatchObject({
        hashValid: true,
        mathValid: true,
        recomputedIndemnityKz: String(CS_MILHO_REFERENCE.payout2016_17),
        discrepancyKz: '0',
      });
    });

    it('D04: replay is labelled SIMULADO + Second Opinion flags when the season pays 0 Kz (RN-85)', async () => {
      await harness.resetDemo(managerToken);
      const res = await harness.runReplay(managerToken, { season: '1999/00', speed: 'full' });
      expect(res.campaignMode).toBe('REPLAY');
      expect(res.label).toBe('SIMULADO');

      const { evalRes } = await setupSecondOpinionStressScenario(harness, managerToken);
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      expect(claims.reduce((s, c) => s + Number(c.indemnityKz ?? 0), 0)).toBe(0);

      const opsRes = await harness
        .agent()
        .get('/api/v1/ops/exceptions')
        .query({ reason: 'SEGUNDA_OPINIAO' })
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);
      const cases = opsRes.body as Array<{ id: string }>;
      expect(cases.length).toBeGreaterThan(0);

      const flagsRes = await harness
        .agent()
        .get('/api/v1/admin/second-opinion/flags')
        .query(claims[0]?.id ? { claim_id: String(claims[0].id) } : {})
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);
      const flagList = Array.isArray(flagsRes.body)
        ? (flagsRes.body as Array<Record<string, unknown>>)
        : [flagsRes.body as Record<string, unknown>];
      expect(flagList.length).toBeGreaterThan(0);
      expect(Number(flagList[0].stressCount)).toBeGreaterThanOrEqual(3);
      expect(Number(flagList[0].thresholdK)).toBe(3);
      expect((flagList[0].triggeredIndicators as unknown[]).length).toBeGreaterThanOrEqual(3);
    });

    it('D05: Strict REPLAY vs PRODUCTION isolation & /demo/reset restores clean baseline (RN-92, RN-93)', async () => {
      await harness.resetDemo(managerToken);
      const prodBefore = (
        await harness
          .agent()
          .get('/api/v1/admin/dashboard')
          .query({ campaignMode: 'PRODUCTION' })
          .set('Authorization', `Bearer ${managerToken}`)
          .expect(200)
      ).body as { activePoliciesCount: number; claimsCount: number };

      await harness.runReplay(managerToken, { season: '2016/17', speed: 'full' });

      const prodDuring = (
        await harness
          .agent()
          .get('/api/v1/admin/dashboard')
          .query({ campaignMode: 'PRODUCTION' })
          .set('Authorization', `Bearer ${managerToken}`)
          .expect(200)
      ).body as { activePoliciesCount: number; claimsCount: number };

      expect(prodDuring.activePoliciesCount).toBe(prodBefore.activePoliciesCount);
      expect(prodDuring.claimsCount).toBe(prodBefore.claimsCount);

      await harness.resetDemo(managerToken);
      const verify = await harness.verifyAudit(managerToken);
      expect(verify.valid).toBe(true);
    });
  });
});
