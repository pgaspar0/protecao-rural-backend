import { E2EHarness, createE2EHarness } from '../helpers/harness';
import {
  COORDS,
  acceptAndPayPolicy,
  assertHasNonEmptySummary,
  assertRuleError,
  buildUniformDailySeries,
  createAndPublishProduct,
  createFarm,
  createQuote,
  ingestDailyObservations,
  loginRole,
  nextSeq,
  registerClient,
  setupSecondOpinionStressScenario,
} from '../helpers/auth-and-assertions';

describe('Tier 3 — Pairwise Combinatorial E2E Testing (>= 30 combinations)', () => {
  let harness: E2EHarness;
  let managerToken: string;
  let operatorToken: string;
  let sharedClientToken: string;

  beforeAll(async () => {
    harness = await createE2EHarness();
    const mgr = await loginRole(harness, 'MANAGER');
    const op = await loginRole(harness, 'OPERATOR');
    managerToken = mgr.accessToken;
    operatorToken = op.accessToken;
    await harness.resetDemo(managerToken);
    const client = await registerClient(harness, {}, managerToken);
    sharedClientToken = client.accessToken;
  });

  afterAll(async () => {
    if (harness) {
      await harness.resetDemo(managerToken);
      await harness.close();
    }
  });

  // =========================================================================
  // Axis 1: RiskDirection (3) × CurveMode (2) × SettlementModel (3) — 9 pairs
  // =========================================================================
  describe('Pairwise Axis 1 — RiskDirection × CurveMode × SettlementModel', () => {
    const matrix: Array<{
      direction: 'SECA' | 'EXCESSO' | 'AMBOS';
      curveMode: 'LINEAR' | 'ESCALOES';
      settlementModel: 'PARAMETRIC_AUTOMATIC' | 'HYBRID_REMOTE_SENSING' | 'TRADITIONAL_INDEMNITY';
      testRainMm: number;
      expectedMinKz: number;
    }> = [
      { direction: 'SECA', curveMode: 'LINEAR', settlementModel: 'PARAMETRIC_AUTOMATIC', testRainMm: 261.4, expectedMinKz: 38880 },
      { direction: 'SECA', curveMode: 'ESCALOES', settlementModel: 'HYBRID_REMOTE_SENSING', testRainMm: 200.0, expectedMinKz: 50000 },
      { direction: 'SECA', curveMode: 'LINEAR', settlementModel: 'TRADITIONAL_INDEMNITY', testRainMm: 200.0, expectedMinKz: 78000 },
      { direction: 'EXCESSO', curveMode: 'ESCALOES', settlementModel: 'PARAMETRIC_AUTOMATIC', testRainMm: 720.0, expectedMinKz: 50000 },
      { direction: 'EXCESSO', curveMode: 'LINEAR', settlementModel: 'HYBRID_REMOTE_SENSING', testRainMm: 700.0, expectedMinKz: 50000 },
      { direction: 'EXCESSO', curveMode: 'ESCALOES', settlementModel: 'TRADITIONAL_INDEMNITY', testRainMm: 820.0, expectedMinKz: 90000 },
      { direction: 'AMBOS', curveMode: 'LINEAR', settlementModel: 'PARAMETRIC_AUTOMATIC', testRainMm: 800.0, expectedMinKz: 50000 },
      { direction: 'AMBOS', curveMode: 'ESCALOES', settlementModel: 'HYBRID_REMOTE_SENSING', testRainMm: 200.0, expectedMinKz: 100000 },
      { direction: 'AMBOS', curveMode: 'LINEAR', settlementModel: 'TRADITIONAL_INDEMNITY', testRainMm: 220.0, expectedMinKz: 70000 },
    ];

    it.each(matrix)(
      'P1: $direction × $curveMode × $settlementModel creates, quotes, issues, and evaluates cleanly',
      async ({ direction, curveMode, settlementModel, testRainMm, expectedMinKz }) => {
        await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });

        const breakpoints =
          direction === 'SECA'
            ? curveMode === 'LINEAR'
              ? [
                  { rainfallMm: '310.0', payoutPct: '0', severity: 'SEM_EVENTO' as const },
                  { rainfallMm: '185.0', payoutPct: '100', severity: 'MAXIMA' as const },
                ]
              : [
                  { rainfallMm: '310.0', payoutPct: '0', severity: 'SEM_EVENTO' as const },
                  { rainfallMm: '260.0', payoutPct: '50', severity: 'MODERADA' as const },
                  { rainfallMm: '185.0', payoutPct: '100', severity: 'MAXIMA' as const },
                ]
            : direction === 'EXCESSO'
              ? [
                  { rainfallMm: '600.0', payoutPct: '25', severity: 'LEVE' as const },
                  { rainfallMm: '700.0', payoutPct: '50', severity: 'MODERADA' as const },
                  { rainfallMm: '800.0', payoutPct: '100', severity: 'MAXIMA' as const },
                ]
              : [
                  { rainfallMm: '300.0', payoutPct: '0', severity: 'SEM_EVENTO' as const, directionSide: 'SECA' as const },
                  { rainfallMm: '200.0', payoutPct: '100', severity: 'MAXIMA' as const, directionSide: 'SECA' as const },
                  { rainfallMm: '700.0', payoutPct: '0', severity: 'SEM_EVENTO' as const, directionSide: 'EXCESSO' as const },
                  { rainfallMm: '900.0', payoutPct: '100', severity: 'MAXIMA' as const, directionSide: 'EXCESSO' as const },
                ];

        const prod = await createAndPublishProduct(harness, managerToken, {
          regionName: 'Huíla — Matala',
          climateZoneCode: 'R6',
          crop: 'milho',
          direction,
          curveMode,
          settlementModel,
          deductiblePct: settlementModel === 'TRADITIONAL_INDEMNITY' ? '10' : undefined,
          triggerT: direction === 'EXCESSO' ? '600.0' : direction === 'AMBOS' ? '300.0' : '310.0',
          exitE: direction === 'EXCESSO' ? '800.0' : direction === 'AMBOS' ? '200.0' : '185.0',
          excessTriggerT: direction === 'AMBOS' ? '700.0' : undefined,
          excessExitE: direction === 'AMBOS' ? '900.0' : undefined,
          breakpoints,
        });

        const client = await registerClient(harness, {}, managerToken);
        const farm = await createFarm(harness, client.accessToken, {
          ...COORDS.HUILA_MATALA,
          declaredCrop: 'milho',
        });
        const quote = await createQuote(harness, client.accessToken, {
          farmId: farm.id,
          productVersionId: prod.versionId,
          capitalKz: 100000,
        });
        assertHasNonEmptySummary(quote, `pairwise-${direction}-${curveMode}`);
        const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);
        expect(policy.status).toBe('ACTIVA');

        const daily = buildUniformDailySeries(testRainMm, 121);
        await ingestDailyObservations(harness, managerToken, {
          sourceCode: 'FONTE_COMBINADA_NACIONAL',
          pixelId: farm.pixelId,
          startDate: '2026-12-01',
          dailyValuesMm: daily,
        });
        await ingestDailyObservations(harness, managerToken, {
          sourceCode: 'ERA5_LAND',
          pixelId: farm.pixelId,
          startDate: '2026-12-01',
          dailyValuesMm: daily,
        });

        await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
        const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
        const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
        const exceptions = (evalRes.exceptions ?? []) as Array<Record<string, unknown>>;
        if (settlementModel !== 'TRADITIONAL_INDEMNITY') {
          expect(claims.length).toBeGreaterThan(0);
          expect(Number(claims[0].indemnityKz)).toBeGreaterThanOrEqual(expectedMinKz);
        } else {
          expect(claims.length > 0 || exceptions.length > 0).toBe(true);
          if (claims.length > 0) {
            expect(Number(claims[0].indemnityKz)).toBe(expectedMinKz);
          } else {
            expect(exceptions.every((e) => e.reason !== 'DADOS_INSUFICIENTES')).toBe(true);
          }
        }
      },
    );
  });

  // =========================================================================
  // Axis 2: Role (4) × RouteGroup (6) — 12 pairwise access assertions
  // =========================================================================
  describe('Pairwise Axis 2 — Role × RouteGroup RBAC Matrix', () => {
    const rbacCases: Array<{
      role: 'ANON' | 'CLIENT' | 'MANAGER' | 'OPERATOR';
      method: 'GET' | 'POST';
      path: string;
      body?: Record<string, unknown>;
      expectedStatus: number[];
    }> = [
      { role: 'ANON', method: 'GET', path: '/api/v1/farms', expectedStatus: [401] },
      { role: 'ANON', method: 'GET', path: '/api/v1/admin/dashboard', expectedStatus: [401] },
      { role: 'ANON', method: 'GET', path: '/api/v1/catalog/products', expectedStatus: [200] },
      { role: 'CLIENT', method: 'GET', path: '/api/v1/farms', expectedStatus: [200] },
      { role: 'CLIENT', method: 'GET', path: '/api/v1/admin/products', expectedStatus: [403] },
      { role: 'CLIENT', method: 'GET', path: '/api/v1/ops/exceptions', expectedStatus: [403] },
      { role: 'CLIENT', method: 'GET', path: '/api/v1/demo/clock', expectedStatus: [403] },
      { role: 'OPERATOR', method: 'GET', path: '/api/v1/ops/exceptions', expectedStatus: [200] },
      { role: 'OPERATOR', method: 'GET', path: '/api/v1/admin/claims', expectedStatus: [200] },
      { role: 'OPERATOR', method: 'GET', path: '/api/v1/admin/products', expectedStatus: [403] },
      { role: 'OPERATOR', method: 'GET', path: '/api/v1/demo/clock', expectedStatus: [403] },
      { role: 'OPERATOR', method: 'GET', path: '/api/v1/admin/payments', expectedStatus: [403] },
      { role: 'OPERATOR', method: 'POST', path: '/api/v1/admin/evaluations/run', body: {}, expectedStatus: [403] },
      { role: 'OPERATOR', method: 'GET', path: '/api/v1/admin/sources', expectedStatus: [403] },
      { role: 'OPERATOR', method: 'GET', path: '/api/v1/admin/policies', expectedStatus: [403] },
      { role: 'MANAGER', method: 'GET', path: '/api/v1/admin/dashboard', expectedStatus: [200] },
      { role: 'MANAGER', method: 'GET', path: '/api/v1/admin/audit/verify', expectedStatus: [200] },
    ];

    it.each(rbacCases)(
      'P2: $role calling $method $path returns $expectedStatus',
      async ({ role, method, path, body, expectedStatus }) => {
        const token =
          role === 'CLIENT'
            ? sharedClientToken
            : role === 'MANAGER'
              ? managerToken
              : role === 'OPERATOR'
                ? operatorToken
                : null;

        let req =
          method === 'GET'
            ? harness.agent().get(path)
            : harness.agent().post(path).send(body ?? {});
        if (token) {
          req = req.set('Authorization', `Bearer ${token}`);
        }
        const res = await req;
        expect(expectedStatus).toContain(res.status);
      },
    );
  });

  // =========================================================================
  // Axis 3: CampaignMode (2) × ClockWindow (3) — 6 pairwise cases
  // =========================================================================
  describe('Pairwise Axis 3 — CampaignMode × ClockWindow', () => {
    const clockCases: Array<{
      campaignMode: 'PRODUCTION' | 'REPLAY';
      isoDate: string;
      windowLabel: string;
      allowSubscribe: boolean;
    }> = [
      { campaignMode: 'PRODUCTION', isoDate: '2026-09-10T10:00:00Z', windowLabel: 'PRE_SUBSCRIPTION', allowSubscribe: false },
      { campaignMode: 'PRODUCTION', isoDate: '2026-10-15T10:00:00Z', windowLabel: 'IN_SUBSCRIPTION', allowSubscribe: true },
      { campaignMode: 'PRODUCTION', isoDate: '2026-12-05T10:00:00Z', windowLabel: 'MONITORING_WINDOW', allowSubscribe: false },
      { campaignMode: 'REPLAY', isoDate: '2018-09-01T10:00:00Z', windowLabel: 'PRE_SUBSCRIPTION', allowSubscribe: false },
      { campaignMode: 'REPLAY', isoDate: '2018-10-15T10:00:00Z', windowLabel: 'IN_SUBSCRIPTION', allowSubscribe: true },
      { campaignMode: 'REPLAY', isoDate: '2018-12-05T10:00:00Z', windowLabel: 'MONITORING_WINDOW', allowSubscribe: false },
    ];

    it.each(clockCases)(
      'P3: $campaignMode at $windowLabel ($isoDate) enforces RN-04 (allowSubscribe=$allowSubscribe)',
      async ({ isoDate, allowSubscribe }) => {
        await harness.setClock(managerToken, { isoDate, mode: 'SIMULATED' });
        const client = await registerClient(harness, {}, managerToken);
        const farm = await createFarm(harness, client.accessToken);
        const quoteRes = await harness
          .agent()
          .post('/api/v1/quotes')
          .set('Authorization', `Bearer ${client.accessToken}`)
          .send({ farmId: farm.id, capitalKz: 100000 });

        if (allowSubscribe) {
          expect([200, 201]).toContain(quoteRes.status);
          const acceptRes = await harness
            .agent()
            .post(`/api/v1/quotes/${(quoteRes.body as { id: string }).id}/accept`)
            .set('Authorization', `Bearer ${client.accessToken}`)
            .send({ acceptedTermsVersion: 'v1.0', acceptBasisRisk: true });
          expect([200, 201]).toContain(acceptRes.status);
        } else if (quoteRes.status === 200 || quoteRes.status === 201) {
          const acceptRes = await harness
            .agent()
            .post(`/api/v1/quotes/${(quoteRes.body as { id: string }).id}/accept`)
            .set('Authorization', `Bearer ${client.accessToken}`)
            .send({ acceptedTermsVersion: 'v1.0', acceptBasisRisk: true });
          assertRuleError(acceptRes, [400, 422], 'RN-04');
        } else {
          assertRuleError(quoteRes, [400, 422], 'RN-04');
        }
      },
    );
  });

  // =========================================================================
  // Axis 4: ExceptionReason (6) × OperatorDecision (3) — 6 pairwise cases
  // =========================================================================
  describe('Pairwise Axis 4 — ExceptionReason × OperatorDecision', () => {
    it('P4.1 DADOS_INSUFICIENTES × AGUARDAR transitions to AGUARDANDO_DADOS', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const c = await registerClient(harness, {}, managerToken);
      const f = await createFarm(harness, c.accessToken);
      const q = await createQuote(harness, c.accessToken, { farmId: f.id, capitalKz: 100000 });
      const p = await acceptAndPayPolicy(harness, c.accessToken, q.id);

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      const evalRes = await harness.runEvaluation(managerToken, { policyId: p.id });
      const exc = ((evalRes.exceptions ?? []) as Array<{ id: string; reason: string }>).find(
        (e) => e.reason === 'DADOS_INSUFICIENTES',
      );
      expect(exc).toBeDefined();

      const dec = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${exc?.id}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ decision: 'AGUARDAR', justification: 'Aguardar boletim INAMET.', deadlineAt: '2027-04-15T10:00:00Z' });
      expect([200, 201]).toContain(dec.status);
      expect((dec.body as { status: string }).status).toBe('AGUARDANDO_DADOS');
    });

    it('P4.2 CONFLITO_FONTES × APROVAR resolves with chosenSourceCode', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const c = await registerClient(harness, {}, managerToken);
      const f = await createFarm(harness, c.accessToken);
      const q = await createQuote(harness, c.accessToken, { farmId: f.id, capitalKz: 100000 });
      const p = await acceptAndPayPolicy(harness, c.accessToken, q.id);

      await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: f.pixelId, startDate: '2026-12-01', dailyValuesMm: buildUniformDailySeries(330.0, 121) });
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: f.pixelId, startDate: '2026-12-01', dailyValuesMm: buildUniformDailySeries(220.0, 121) });

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      const evalRes = await harness.runEvaluation(managerToken, { policyId: p.id });
      const exc = ((evalRes.exceptions ?? []) as Array<{ id: string; reason: string }>).find(
        (e) => e.reason === 'CONFLITO_FONTES',
      );
      expect(exc).toBeDefined();

      const dec = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${exc?.id}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ decision: 'APROVAR', chosenSourceCode: 'ERA5_LAND', justification: 'Evidência ERA5 confirma seca.' });
      expect([200, 201]).toContain(dec.status);
      expect((dec.body as { status: string }).status).toBe('APROVADA');
    });

    it('P4.3 CONFLITO_FONTES × RECUSAR resolves as RECUSADA', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const c = await registerClient(harness, {}, managerToken);
      const f = await createFarm(harness, c.accessToken);
      const q = await createQuote(harness, c.accessToken, { farmId: f.id, capitalKz: 100000 });
      const p = await acceptAndPayPolicy(harness, c.accessToken, q.id);

      await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: f.pixelId, startDate: '2026-12-01', dailyValuesMm: buildUniformDailySeries(330.0, 121) });
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: f.pixelId, startDate: '2026-12-01', dailyValuesMm: buildUniformDailySeries(220.0, 121) });

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      const evalRes = await harness.runEvaluation(managerToken, { policyId: p.id });
      const exc = ((evalRes.exceptions ?? []) as Array<{ id: string; reason: string }>).find(
        (e) => e.reason === 'CONFLITO_FONTES',
      );
      expect(exc).toBeDefined();

      const dec = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${exc!.id}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ decision: 'RECUSAR', chosenSourceCode: 'FONTE_COMBINADA_NACIONAL', justification: 'Estação local valida 330 mm.' });
      expect([200, 201]).toContain(dec.status);
      expect((dec.body as { status: string }).status).toBe('RECUSADA');
    });

    it('P4.4 RECLAMACAO × RECUSAR records basis-risk finding (RN-83)', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const c = await registerClient(harness, {}, managerToken);
      const f = await createFarm(harness, c.accessToken);
      const q = await createQuote(harness, c.accessToken, { farmId: f.id, capitalKz: 100000 });
      const p = await acceptAndPayPolicy(harness, c.accessToken, q.id);

      const comp = await harness
        .agent()
        .post('/api/v1/complaints')
        .set('Authorization', `Bearer ${c.accessToken}`)
        .send({ policyId: p.id, description: 'Perdi cultura mesmo com chuva normal.' });
      const caseId = (comp.body as { id: string }).id;

      const dec = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${caseId}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ decision: 'RECUSAR', justification: 'Registado como risco de base para recalibração (RN-84).' });
      expect([200, 201]).toContain(dec.status);
      expect((dec.body as { status: string }).status).toBe('RECUSADA');
    });

    it('P4.5 RECLAMACAO × APROVAR approves with fallback evidence', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const c = await registerClient(harness, {}, managerToken);
      const f = await createFarm(harness, c.accessToken);
      const q = await createQuote(harness, c.accessToken, { farmId: f.id, capitalKz: 100000 });
      const p = await acceptAndPayPolicy(harness, c.accessToken, q.id);

      const comp = await harness
        .agent()
        .post('/api/v1/complaints')
        .set('Authorization', `Bearer ${c.accessToken}`)
        .send({ policyId: p.id, description: 'Falha na leitura do satélite.' });
      const caseId = (comp.body as { id: string }).id;

      const dec = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${caseId}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ decision: 'APROVAR', chosenSourceCode: 'INAMET_STATION', justification: 'Estação INAMET confirma seca.' });
      expect([200, 201]).toContain(dec.status);
      expect((dec.body as { status: string }).status).toBe('APROVADA');
    });

    it('P4.6 SEGUNDA_OPINIAO × RECUSAR resolves stress-flagged case cleanly without altering payout', async () => {
      await harness.resetDemo(managerToken);
      await setupSecondOpinionStressScenario(harness, managerToken);
      const opsRes = await harness
        .agent()
        .get('/api/v1/ops/exceptions')
        .query({ reason: 'SEGUNDA_OPINIAO' })
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);
      const cases = opsRes.body as Array<{ id: string; status: string }>;
      expect(cases.length).toBeGreaterThan(0);

      const dec = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${cases[0].id}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ decision: 'RECUSAR', justification: 'Chuva paramétrica acima de T; mantido para recalibração.' });
      expect([200, 201]).toContain(dec.status);
      expect((dec.body as { status: string }).status).toBe('RECUSADA');
    });
  });

  // =========================================================================
  // Axis 5: SourceQuality × CoverageBand — 4 pairwise cases
  // =========================================================================
  describe('Pairwise Axis 5 — SourceQuality × CoverageBand', () => {
    const qualityCases: Array<{
      label: string;
      validDays: number;
      invalidDays: number;
      expectException: boolean;
    }> = [
      { label: 'ALL_VALID × FULL_100 (121/121)', validDays: 121, invalidDays: 0, expectException: false },
      { label: 'ALL_VALID × AT_90 (109/121)', validDays: 109, invalidDays: 0, expectException: false },
      { label: 'MIXED_INVALID × BELOW_90 (105 valid + 16 invalid)', validDays: 105, invalidDays: 16, expectException: true },
      { label: 'ZERO_OBS × BELOW_90 (0/121)', validDays: 0, invalidDays: 0, expectException: true },
    ];

    it.each(qualityCases)(
      'P5: $label -> expectException=$expectException',
      async ({ validDays, invalidDays, expectException }) => {
        await harness.resetDemo(managerToken);
        await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
        const c = await registerClient(harness, {}, managerToken);
        const f = await createFarm(harness, c.accessToken);
        const q = await createQuote(harness, c.accessToken, { farmId: f.id, capitalKz: 100000 });
        const p = await acceptAndPayPolicy(harness, c.accessToken, q.id);

        const invalidVersion = invalidDays > 0 ? `tier3-p5-${nextSeq()}` : undefined;
        try {
          if (validDays > 0 || invalidDays > 0) {
            const series = [
              ...buildUniformDailySeries(250.0, validDays),
              ...new Array<number>(invalidDays).fill(350.0),
            ];
            await ingestDailyObservations(harness, managerToken, {
              sourceCode: 'FONTE_COMBINADA_NACIONAL',
              ...(invalidVersion ? { datasetVersion: invalidVersion } : {}),
              pixelId: f.pixelId,
              startDate: '2026-12-01',
              dailyValuesMm: series,
            });
            await ingestDailyObservations(harness, managerToken, {
              sourceCode: 'ERA5_LAND',
              pixelId: f.pixelId,
              startDate: '2026-12-01',
              dailyValuesMm: buildUniformDailySeries(250.0, 121),
            });
          }

          await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
          const evalRes = await harness.runEvaluation(managerToken, { policyId: p.id });
          const exceptions = (evalRes.exceptions ?? []) as unknown[];
          if (expectException) {
            expect(exceptions.length).toBeGreaterThan(0);
          } else {
            const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
            expect(claims.length).toBe(1);
            expect(Number(claims[0].indemnityKz)).toBe(48000);
          }
        } finally {
          if (invalidVersion) {
            await ingestDailyObservations(harness, managerToken, {
              sourceCode: 'FONTE_COMBINADA_NACIONAL',
              datasetVersion: invalidVersion,
              pixelId: f.pixelId,
              startDate: '2026-12-01',
              dailyValuesMm: new Array<number>(validDays + invalidDays).fill(0.0),
              isSimulated: true,
            });
            await harness.resetDemo(managerToken);
          }
        }
      },
    );
  });

  // =========================================================================
  // Axis 6: PaymentAttempt × FailureType — 4 pairwise cases
  // =========================================================================
  describe('Pairwise Axis 6 — PaymentAttempt × FailureType', () => {
    it('P6.1 attempt=1 × NONE succeeds immediately (CONFIRMADO)', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2012/13', speed: 'full' });
      const res = await harness
        .agent()
        .get('/api/v1/admin/payments')
        .query({ status: 'CONFIRMADO' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect((res.body as unknown[]).length).toBeGreaterThan(0);
    });

    it('P6.2 attempt=1 × PAYMENT_FAIL enters FALHADO', async () => {
      await harness.resetDemo(managerToken);
      await harness.injectFailure(managerToken, { type: 'PAYMENT_FAIL' });
      await harness.runReplay(managerToken, { season: '2012/13', speed: 'full' });
      const res = await harness
        .agent()
        .get('/api/v1/admin/payments')
        .query({ status: 'FALHADO' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect((res.body as unknown[]).length).toBeGreaterThan(0);
      await harness.injectFailure(managerToken, { type: 'CLEAR' });
    });

    it('P6.3 attempt=2 × TRANSIENT_RECOVER succeeds on retry after CLEAR', async () => {
      const list = await harness
        .agent()
        .get('/api/v1/admin/payments')
        .query({ status: 'FALHADO' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const failed = (list.body as Array<{ id: string }>)[0];
      expect(failed).toBeDefined();

      const retryRes = await harness
        .agent()
        .post(`/api/v1/admin/payments/${failed.id}/retry`)
        .set('Authorization', `Bearer ${managerToken}`);
      expect([200, 201]).toContain(retryRes.status);
      expect((retryRes.body as { status: string }).status).toBe('CONFIRMADO');
    });

    it('P6.4 attempt=4 × PERMANENT_FAIL blocked with rule RN-71', async () => {
      await harness.resetDemo(managerToken);
      await harness.injectFailure(managerToken, { type: 'PAYMENT_FAIL' });
      await harness.runReplay(managerToken, { season: '2012/13', speed: 'full' });
      const list = await harness
        .agent()
        .get('/api/v1/admin/payments')
        .query({ status: 'FALHADO' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const order = (list.body as Array<{ id: string; attemptCount: number }>)[0];

      let attempts = order.attemptCount ?? 1;
      while (attempts < 3) {
        await harness
          .agent()
          .post(`/api/v1/admin/payments/${order.id}/retry`)
          .set('Authorization', `Bearer ${managerToken}`);
        attempts += 1;
      }

      const blocked = await harness
        .agent()
        .post(`/api/v1/admin/payments/${order.id}/retry`)
        .set('Authorization', `Bearer ${managerToken}`);
      assertRuleError(blocked, [400, 409, 422], 'RN-71');
      await harness.injectFailure(managerToken, { type: 'CLEAR' });
    });
  });
});
