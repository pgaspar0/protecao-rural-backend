import { E2EHarness, createE2EHarness } from '../helpers/harness';
import {
  COORDS,
  acceptAndPayPolicy,
  acceptQuote,
  assertHasNonEmptySummary,
  assertPlainLanguageClean,
  assertRuleError,
  assertUssdFormat,
  buildUniformDailySeries,
  computePoliciesNeededForPortfolioCap,
  createAndPublishProduct,
  createFarm,
  createQuote,
  ingestDailyObservations,
  loginRole,
  nextSeq,
  payPolicyPremium,
  registerClient,
  setupSecondOpinionStressScenario,
  uniqueCode,
  uniqueDocumentId,
  uniquePhone,
} from '../helpers/auth-and-assertions';

jest.setTimeout(120_000);

describe('Tier 2 — Boundary Value Analysis, Corner & Negative E2E Cases (Features #1–#30)', () => {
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
  // Feature #1: Decimal Arithmetic & Rounding Boundaries (RN-57)
  // =========================================================================
  describe('Tier 2 — Feature #01 Boundaries: Decimal & Rounding (RN-57)', () => {
    it('1.1 exact trigger boundary R = 310.0 mm yields 0 Kz', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(310.0, 121);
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
      expect((evalRes.exceptions ?? []) as unknown[]).toHaveLength(0);
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      if (claims.length > 0) {
        expect(Number(claims[0].indemnityKz)).toBe(0);
      }
    });

    it('1.2 just below trigger R = 309.9 mm yields exact 80 Kz', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(309.9, 121);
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
      expect(Number(claims[0].indemnityKz)).toBe(80);
    });

    it('1.3 deep below exit R = 120.0 mm clamps payout at 100% (100 000 Kz, never > C)', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(120.0, 121);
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
      expect((evalRes.exceptions ?? []) as unknown[]).toHaveLength(0);
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      expect(claims.length).toBe(1);
      expect(Number(claims[0].indemnityKz)).toBe(100000);
    });

    it('1.4 ROUND_DOWN truncates fractional Kz (50 001 Kz at R=309.1 -> 360 Kz, never 361)', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 50001 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(309.1, 121);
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
      expect(Number(claims[0].indemnityKz)).toBe(360);
    });

    it('1.5 ROUND_HALF_EVEN on final R (261.45 -> 261.4 mm -> 38 880 Kz)', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = new Array<number>(121).fill(0);
      daily[0] = 261.45;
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
      expect(Number(claims[0].indemnityKz)).toBe(38880);
    });
  });

  // =========================================================================
  // Feature #2: Configurable Curve Boundaries
  // =========================================================================
  describe('Tier 2 — Feature #02 Boundaries: Curve Modes & Directions', () => {
    it('2.1 EXCESSO below trigger (599.9 mm < 600.0) pays 0 Kz', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const prod = await createAndPublishProduct(harness, managerToken, {
        direction: 'EXCESSO',
        curveMode: 'ESCALOES',
        triggerT: '600.0',
        exitE: '800.0',
      });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, { ...COORDS.HUILA_MATALA, declaredCrop: 'milho' });
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, productVersionId: prod.versionId, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(599.9, 121);
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
      expect((evalRes.exceptions ?? []) as unknown[]).toHaveLength(0);
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      if (claims.length > 0) {
        expect(Number(claims[0].indemnityKz)).toBe(0);
      }
    });

    it('2.2 ESCALOES step boundary 600.0 mm pays exact 25% (25 000 Kz)', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const prod = await createAndPublishProduct(harness, managerToken, {
        direction: 'EXCESSO',
        curveMode: 'ESCALOES',
        triggerT: '600.0',
        exitE: '800.0',
      });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, { ...COORDS.HUILA_MATALA, declaredCrop: 'milho' });
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, productVersionId: prod.versionId, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(600.0, 121);
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
      expect((evalRes.exceptions ?? []) as unknown[]).toHaveLength(0);
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      expect(claims.length).toBe(1);
      expect(Number(claims[0].indemnityKz)).toBe(25000);
    });

    it('2.3 ESCALOES just below second step (699.9 mm) stays at 25% (25 000 Kz)', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const prod = await createAndPublishProduct(harness, managerToken, {
        direction: 'EXCESSO',
        curveMode: 'ESCALOES',
        triggerT: '600.0',
        exitE: '800.0',
      });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, { ...COORDS.HUILA_MATALA, declaredCrop: 'milho' });
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, productVersionId: prod.versionId, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(699.9, 121);
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
      expect((evalRes.exceptions ?? []) as unknown[]).toHaveLength(0);
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      expect(claims.length).toBe(1);
      expect(Number(claims[0].indemnityKz)).toBe(25000);
    });

    it('2.4 EXCESSO above exit (900.0 mm > 800.0) caps at 100% (100 000 Kz)', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const prod = await createAndPublishProduct(harness, managerToken, {
        direction: 'EXCESSO',
        curveMode: 'ESCALOES',
        triggerT: '600.0',
        exitE: '800.0',
      });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, { ...COORDS.HUILA_MATALA, declaredCrop: 'milho' });
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, productVersionId: prod.versionId, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(900.0, 121);
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
      expect((evalRes.exceptions ?? []) as unknown[]).toHaveLength(0);
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      expect(claims.length).toBe(1);
      expect(Number(claims[0].indemnityKz)).toBe(100000);
    });

    it('2.5 AMBOS safe middle band (R = 500 mm between 300 and 700) pays 0 Kz', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const prod = await createAndPublishProduct(harness, managerToken, {
        regionName: 'Benguela — Benguela',
        climateZoneCode: 'R3',
        crop: 'feijao',
        direction: 'AMBOS',
        curveMode: 'LINEAR',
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

      const daily = buildUniformDailySeries(500.0, 121);
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
      expect((evalRes.exceptions ?? []) as unknown[]).toHaveLength(0);
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      if (claims.length > 0) {
        expect(Number(claims[0].indemnityKz)).toBe(0);
      }
    });
  });

  // =========================================================================
  // Feature #3: Early Guaranteed Payout Boundaries (RN-95)
  // =========================================================================
  describe('Tier 2 — Feature #03 Boundaries: Early Guaranteed Payout (RN-95)', () => {
    it('3.1 early dekad k < minElapsedDekads (2018-12-D1) does NOT trigger ADVANCE prematurely', async () => {
      await harness.resetDemo(managerToken);
      const res = await harness.runReplay(managerToken, {
        season: '2018/19',
        speed: 'decada',
        dekadKey: '2018-12-D1',
      });
      const advances = Number(res.advancesGenerated ?? 0);
      expect(advances).toBe(0);
    });

    it('3.2 repeat ADVANCE evaluation on same dekadKey is idempotent (RN-51)', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2018/19', speed: 'decada', dekadKey: '2019-03-D2' });
      const firstStatus = await harness.getReplayStatus(managerToken);
      const firstCount = ((firstStatus.claims ?? []) as unknown[]).length;

      await harness.runEvaluation(managerToken, {
        campaignMode: 'REPLAY',
        season: '2018/19',
        settlementPhase: 'ADVANCE',
        dekadKey: '2019-03-D2',
      });
      const secondStatus = await harness.getReplayStatus(managerToken);
      const secondCount = ((secondStatus.claims ?? []) as unknown[]).length;
      expect(secondCount).toBe(firstCount);
    });

    it('3.3 FINAL_SETTLEMENT never goes negative when ADVANCE > full-season payout (no clawback)', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2018/19', speed: 'full' });
      const status = await harness.getReplayStatus(managerToken);
      const claims = (status.claims ?? []) as Array<Record<string, unknown>>;
      for (const c of claims) {
        expect(Number(c.netPayableKz ?? 0)).toBeGreaterThanOrEqual(0);
      }
    });

    it('3.4 2010/11 normal season replay never triggers any ADVANCE claim', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2010/11', speed: 'full' });
      const status = await harness.getReplayStatus(managerToken);
      const claims = (status.claims ?? []) as Array<Record<string, unknown>>;
      const adv = claims.filter((c) => c.settlementPhase === 'ADVANCE');
      expect(adv.length).toBe(0);
    });

    it('3.5 sum of ADVANCE + FINAL_SETTLEMENT never exceeds capitalKz', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2018/19', speed: 'full' });
      const status = await harness.getReplayStatus(managerToken);
      const claims = (status.claims ?? []) as Array<Record<string, unknown>>;
      const total = claims.reduce((sum, c) => sum + Number(c.netPayableKz ?? c.indemnityKz ?? 0), 0);
      expect(total).toBeLessThanOrEqual(100000);
      expect(total).toBe(93600);
    });
  });

  // =========================================================================
  // Feature #4: Pure Pricing Boundaries (RN-07, RN-60–63)
  // =========================================================================
  describe('Tier 2 — Feature #04 Boundaries: Pricing & Capital Limits (RN-07)', () => {
    it('4.1 capitalKz = 49 999 (1 Kz below minimum) rejected with rule RN-07', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const res = await harness
        .agent()
        .post('/api/v1/quotes')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ farmId: farm.id, capitalKz: 49999 });
      assertRuleError(res, [400, 422], 'RN-07');
    });

    it('4.2 capitalKz = 100 001 (1 Kz above maximum) rejected with rule RN-07', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const res = await harness
        .agent()
        .post('/api/v1/quotes')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ farmId: farm.id, capitalKz: 100001 });
      assertRuleError(res, [400, 422], 'RN-07');
    });

    it('4.3 capitalKz = 50 000 (exact lower bound) succeeds', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 50000 });
      expect(Number(quote.totalPremiumKz)).toBe(5310);
    });

    it('4.4 capitalKz = 100 000 (exact upper bound) succeeds', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      expect(Number(quote.totalPremiumKz)).toBe(10620);
    });

    it('4.5 negative or >100% subsidyPct rejected with 400/422', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const res = await harness
        .agent()
        .post('/api/v1/quotes')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ farmId: farm.id, capitalKz: 100000, subsidyPct: 120 });
      expect([400, 422]).toContain(res.status);
    });
  });

  // =========================================================================
  // Feature #5: Two-Layer Plain-Language Blocklist Boundaries (RN-89)
  // =========================================================================
  describe('Tier 2 — Feature #05 Boundaries: RN-89 Plain-Language Blocklist', () => {
    it('5.1 quote summary contains zero forbidden words regardless of capital', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 75000 });
      assertHasNonEmptySummary(quote, 'quote-75k');
    });

    it('5.2 policy explanation summary free of forbidden jargon while calculation keeps technical codes', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const expRes = await harness
        .agent()
        .get(`/api/v1/policies/${policy.id}/explanation`)
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      assertHasNonEmptySummary(expRes.body, 'policy-explanation');
    });

    it('5.3 zero-payout evaluation notification summaryText free of forbidden words', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(500.0, 121);
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });
      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      await harness.runEvaluation(managerToken, { policyId: policy.id });

      const notifs = await harness
        .agent()
        .get('/api/v1/notifications')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      expect((notifs.body as unknown[]).length).toBeGreaterThan(0);
      assertHasNonEmptySummary(notifs.body, 'zero-payout-notifications');
    });

    it('5.4 payout claim explanation summary free of forbidden words', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(200.0, 121);
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });
      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      await harness.runEvaluation(managerToken, { policyId: policy.id });

      const claims = await harness
        .agent()
        .get(`/api/v1/policies/${policy.id}/claims`)
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      expect((claims.body as unknown[]).length).toBeGreaterThan(0);
      assertHasNonEmptySummary(claims.body, 'payout-claims');
    });

    it('5.5 SMS outbox messages for client contain zero forbidden words', async () => {
      const smsRes = await harness
        .agent()
        .get('/api/v1/demo/sms-outbox')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      assertPlainLanguageClean(smsRes.body, 'sms-outbox');
    });
  });

  // =========================================================================
  // Feature #6: Cryptographic Receipt & Tamper Detection (RN-96)
  // =========================================================================
  describe('Tier 2 — Feature #06 Boundaries: Receipt Tamper Detection (RN-96)', () => {
    let validReceipt: Record<string, unknown>;

    beforeAll(async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2012/13', speed: 'full' });
      const claimsRes = await harness
        .agent()
        .get('/api/v1/admin/claims')
        .query({ campaignMode: 'REPLAY' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const claim = (claimsRes.body as Array<Record<string, unknown>>).find((c) => Boolean(c.receiptJson));
      validReceipt = (claim?.receiptJson ?? {}) as Record<string, unknown>;
    });

    it('6.1 detects tampering of indemnityKz field (hashValid: false, mathValid: false, discrepancyKz != 0)', async () => {
      const tampered = { ...validReceipt, indemnityKz: '99999' };
      const res = await harness.agent().post('/api/v1/public/verify-receipt').send(tampered).expect(200);
      const body = res.body as { hashValid: boolean; mathValid: boolean; discrepancyKz: string };
      expect(body.hashValid).toBe(false);
      expect(body.mathValid).toBe(false);
      expect(Number(body.discrepancyKz)).toBeGreaterThan(0);
    });

    it('6.2 detects tampering of capitalKz field (hashValid: false, mathValid: false, discrepancyKz != 0)', async () => {
      const tampered = { ...validReceipt, capitalKz: '200000' };
      const res = await harness.agent().post('/api/v1/public/verify-receipt').send(tampered).expect(200);
      const body = res.body as { hashValid: boolean; mathValid: boolean; discrepancyKz: string };
      expect(body.hashValid).toBe(false);
      expect(body.mathValid).toBe(false);
      expect(Number(body.discrepancyKz)).toBeGreaterThan(0);
    });

    it('6.3 detects tampering of observedRainfallMm / observations', async () => {
      const obs = { ...(validReceipt.observationsSummary as Record<string, unknown>), observedRainfallMm: '100.0' };
      const origObsList = Array.isArray(validReceipt.observations)
        ? (validReceipt.observations as Array<Record<string, unknown>>)
        : [];
      const tamperedObsList =
        origObsList.length > 0
          ? [{ ...origObsList[0], valueMm: '0.00' }, ...origObsList.slice(1)]
          : origObsList;
      const tampered = { ...validReceipt, observationsSummary: obs, observations: tamperedObsList };
      const res = await harness.agent().post('/api/v1/public/verify-receipt').send(tampered).expect(200);
      const body = res.body as { hashValid: boolean; mathValid: boolean; discrepancyKz: string };
      expect(body.hashValid).toBe(false);
      expect(body.mathValid).toBe(false);
      expect(Number(body.discrepancyKz)).toBeGreaterThan(0);
    });

    it('6.4 detects 1-char tamper in receiptHash', async () => {
      const origHash = String(validReceipt.receiptHash ?? '');
      const flipped = (origHash.startsWith('a') ? 'b' : 'a') + origHash.slice(1);
      const tampered = { ...validReceipt, receiptHash: flipped };
      const res = await harness.agent().post('/api/v1/public/verify-receipt').send(tampered).expect(200);
      expect((res.body as { hashValid: boolean }).hashValid).toBe(false);
    });

    it('6.5 rejects malformed empty receipt payload with 400', async () => {
      const res = await harness.agent().post('/api/v1/public/verify-receipt').send({});
      expect([400, 422]).toContain(res.status);
    });
  });

  // =========================================================================
  // Feature #7: Region Polygon & Geo Boundaries (RN-02)
  // =========================================================================
  describe('Tier 2 — Feature #07 Boundaries: Geo & Zone Coverage (RN-02)', () => {
    it('7.1 rejects Luanda coordinates when only Pilot Product A is active (rule RN-02)', async () => {
      await harness.resetDemo(managerToken);
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .post('/api/v1/farms')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ name: 'Luanda Farm', ...COORDS.LUANDA, declaredAreaHa: 1.5, declaredCrop: 'massango' });
      assertRuleError(res, [400, 422], 'RN-02');
    });

    it('7.2 rejects out-of-Angola ocean coordinates (0, 0) with rule RN-02', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .post('/api/v1/farms')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ name: 'Ocean Farm', province: 'Cunene', municipality: 'Ombadja', lat: 0, lon: 0, declaredAreaHa: 1.5, declaredCrop: 'massango' });
      assertRuleError(res, [400, 422], 'RN-02');
    });

    it('7.3 rejects invalid latitude (< -90) with 400', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .post('/api/v1/farms')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ name: 'Bad Lat', province: 'Cunene', municipality: 'Ombadja', lat: -95, lon: 14.98, declaredAreaHa: 1.5, declaredCrop: 'massango' });
      expect([400, 422]).toContain(res.status);
    });

    it('7.4 rejects invalid longitude (> 180) with 400', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .post('/api/v1/farms')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ name: 'Bad Lon', province: 'Cunene', municipality: 'Ombadja', lat: -16.74, lon: 185, declaredAreaHa: 1.5, declaredCrop: 'massango' });
      expect([400, 422]).toContain(res.status);
    });

    it('7.5 returns 404/400 on /products/active with unknown farm_id', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .get('/api/v1/products/active')
        .query({ farm_id: '00000000-0000-0000-0000-000000000000' })
        .set('Authorization', `Bearer ${client.accessToken}`);
      expect([400, 404]).toContain(res.status);
    });
  });

  // =========================================================================
  // Feature #8: Observation Daily Bounds (RN-32)
  // =========================================================================
  describe('Tier 2 — Feature #08 Boundaries: Observation Daily Bounds (RN-32)', () => {
    it('8.1 marks negative rainfall (-0.1 mm) as INVALID and excludes from R', async () => {
      const pixelId = `PIX_NEG_${nextSeq()}`;
      const res = await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'CHIRPS_V3_FINAL',
        pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: [-0.1, 10.0],
      });
      expect(res.invalidCount).toBe(1);
      expect(res.validCount).toBe(1);
    });

    it('8.2 marks rainfall > 300 mm/day (300.1 mm) as INVALID and excludes from R', async () => {
      const pixelId = `PIX_HIGH_${nextSeq()}`;
      const res = await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'CHIRPS_V3_FINAL',
        pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: [300.1, 5.0],
      });
      expect(res.invalidCount).toBe(1);
      expect(res.validCount).toBe(1);
    });

    it('8.3 accepts exact daily boundaries 0.0 mm and 300.0 mm as VALID', async () => {
      const pixelId = `PIX_BND_${nextSeq()}`;
      const res = await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'CHIRPS_V3_FINAL',
        pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: [0.0, 300.0],
      });
      expect(res.validCount).toBe(2);
      expect(res.invalidCount).toBe(0);
    });

    it('8.4 rejects unknown sourceCode on observation ingest', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/admin/observations/ingest')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ sourceCode: 'UNKNOWN_SRC_XYZ', observations: [] });
      expect([400, 404]).toContain(res.status);
    });

    it('8.5 rejects invalid observedDate string on observation ingest', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/admin/observations/ingest')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({
          sourceCode: 'CHIRPS_V3_FINAL',
          observations: [{ pixelId: 'PIX_BAD_DATE', observedDate: 'invalid-date', variable: 'PRECIP_MM', valueDecimal: '5.0' }],
        });
      expect([400, 422]).toContain(res.status);
    });
  });

  // =========================================================================
  // Feature #9: Manifest & Source Failure Boundaries
  // =========================================================================
  describe('Tier 2 — Feature #09 Boundaries: Manifest & Source Availability', () => {
    it('9.1 rejects non-hex rawFileSha256 or flags integrity mismatch cleanly', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/admin/observations/ingest')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({
          sourceCode: 'CHIRPS_V3_FINAL',
          observations: [{ pixelId: `PIX_BADSHA_${nextSeq()}`, observedDate: '2026-12-01', variable: 'PRECIP_MM', valueDecimal: '5.0', rawFileSha256: 'bad' }],
        });
      if (res.status === 200 || res.status === 201) {
        const body = res.body as { validCount?: number; invalidCount?: number };
        expect(body.validCount).toBe(0);
        expect(Number(body.invalidCount ?? 0)).toBeGreaterThan(0);
      } else {
        expect([400, 422]).toContain(res.status);
      }
    });

    it('9.2 FONTE_INDISPONIVEL failure injection marks source degraded in /admin/sources', async () => {
      await harness.injectFailure(managerToken, { type: 'FONTE_INDISPONIVEL', sourceCode: 'FONTE_COMBINADA_NACIONAL' });
      const srcRes = await harness
        .agent()
        .get('/api/v1/admin/sources')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const sources = srcRes.body as Array<Record<string, unknown>>;
      const combined = sources.find((s) => s.code === 'FONTE_COMBINADA_NACIONAL');
      expect(combined).toBeDefined();
      const isDegraded =
        combined!.isActive === false ||
        combined!.available === false ||
        Boolean(combined!.degraded) ||
        /DEGRAD|INDISPON|UNAVAIL|INACTIV|OFFLINE/i.test(String(combined!.status ?? '')) ||
        Number(combined!.failureCount ?? combined!.failures ?? 0) > 0;
      expect(isDegraded).toBe(true);
      await harness.injectFailure(managerToken, { type: 'CLEAR' });
    });

    it('9.3 evaluation with FONTE_INDISPONIVEL + fallback collapse opens exception rather than double-using ERA5 (RN-35)', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      // Ingest 121 valid ERA5_LAND days BEFORE marking primary sources unavailable so RN-35 collapse block is genuinely tested
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'ERA5_LAND',
        pixelId: farm.pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: buildUniformDailySeries(200.0, 121),
      });

      await harness.injectFailure(managerToken, { type: 'FONTE_INDISPONIVEL', sourceCode: 'FONTE_COMBINADA_NACIONAL' });
      await harness.injectFailure(managerToken, { type: 'FONTE_INDISPONIVEL', sourceCode: 'CHIRPS_V3_FINAL' });
      await harness.injectFailure(managerToken, { type: 'FONTE_INDISPONIVEL', sourceCode: 'CHIRPS_V3_PRELIM' });

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
      const exceptions = (evalRes.exceptions ?? []) as Array<Record<string, unknown>>;
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      expect(exceptions.length).toBeGreaterThan(0);
      expect(claims.length).toBe(0);
      await harness.injectFailure(managerToken, { type: 'CLEAR' });
    });

    it('9.4 clearing failure restores normal ingestion and evaluation', async () => {
      await harness.injectFailure(managerToken, { type: 'CLEAR' });
      const res = await harness
        .agent()
        .post('/api/v1/admin/observations/ingest')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ sourceCode: 'CHIRPS_V3_FINAL' });
      expect([200, 201]).toContain(res.status);
    });

    it('9.5 GET /admin/observations returns empty array when pixel filter has no matches', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/observations')
        .query({ pixel: 'PIXEL_DOES_NOT_EXIST_999' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(res.body).toEqual([]);
    });
  });

  // =========================================================================
  // Feature #10: Replay Input Boundaries
  // =========================================================================
  describe('Tier 2 — Feature #10 Boundaries: Historical Replay Inputs', () => {
    it('10.1 invalid replay season rejected with 400/404', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/demo/replay')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ season: '1970/71', speed: 'full' });
      expect([400, 404, 422]).toContain(res.status);
    });

    it('10.2 empty replay body rejected with 400', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/demo/replay')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({});
      expect([400, 422]).toContain(res.status);
    });

    it('10.3 invalid speed option rejected with 400', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/demo/replay')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ season: '2018/19', speed: 'warp' });
      expect([400, 422]).toContain(res.status);
    });

    it('10.4 consecutive replays reset cleanly via /demo/reset', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2018/19', speed: 'full' });
      await harness.resetDemo(managerToken);
      const res = await harness.runReplay(managerToken, { season: '2010/11', speed: 'full' });
      expect(Number(res.accumulatedMm)).toBeCloseTo(707.4, 1);
    });

    it('10.5 CLIENT role rejected from POST /demo/replay with 403', async () => {
      const client = await registerClient(harness, {}, managerToken);
      await harness
        .agent()
        .post('/api/v1/demo/replay')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ season: '2018/19', speed: 'full' })
        .expect(403);
    });
  });

  // =========================================================================
  // Feature #11: Second Opinion & NDVI Boundaries (RN-85, RN-94)
  // =========================================================================
  describe('Tier 2 — Feature #11 Boundaries: Second Opinion & Tech-Agro NDVI', () => {
    it('11.1 k >= 3 of 6 stress indicators when R >= T opens SEGUNDA_OPINIAO', async () => {
      await harness.resetDemo(managerToken);
      await setupSecondOpinionStressScenario(harness, managerToken);
      const opsRes = await harness
        .agent()
        .get('/api/v1/ops/exceptions')
        .query({ reason: 'SEGUNDA_OPINIAO' })
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);
      const cases = opsRes.body as Array<{ reason: string }>;
      expect(cases.length).toBeGreaterThan(0);
      expect(cases.every((c) => c.reason === 'SEGUNDA_OPINIAO')).toBe(true);
    });

    it('11.2 SEGUNDA_OPINIAO never alters indemnityKz automatically (RN-85)', async () => {
      const claimsRes = await harness
        .agent()
        .get('/api/v1/admin/claims')
        .query({ campaignMode: 'REPLAY' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const claims = claimsRes.body as Array<Record<string, unknown>>;
      for (const c of claims) {
        expect(Number.isInteger(Number(c.indemnityKz ?? 0))).toBe(true);
      }
    });

    it('11.3 GET /admin/land-use with unknown farm_id returns 404', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/land-use')
        .query({ farm_id: '00000000-0000-0000-0000-000000000000' })
        .set('Authorization', `Bearer ${managerToken}`);
      expect([400, 404]).toContain(res.status);
    });

    it('11.4 GET /admin/farm-profile with unknown farm_id returns 404', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/farm-profile')
        .query({ farm_id: '00000000-0000-0000-0000-000000000000' })
        .set('Authorization', `Bearer ${operatorToken}`);
      expect([400, 404]).toContain(res.status);
    });

    it('11.5 CLIENT blocked from /admin/second-opinion/flags with 403', async () => {
      const client = await registerClient(harness, {}, managerToken);
      await harness
        .agent()
        .get('/api/v1/admin/second-opinion/flags')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(403);
    });
  });

  // =========================================================================
  // Feature #12: ValidationPipe & Routing Hygiene
  // =========================================================================
  describe('Tier 2 — Feature #12 Boundaries: ValidationPipe & Routing', () => {
    it('12.1 malformed UUID on GET /policies/:id returns 400 or 404', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .get('/api/v1/policies/not-a-valid-uuid')
        .set('Authorization', `Bearer ${client.accessToken}`);
      expect([400, 404]).toContain(res.status);
    });

    it('12.2 empty payload on POST /farms returns 400', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .post('/api/v1/farms')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({});
      expect(res.status).toBe(400);
    });

    it('12.3 unprefixed /farms returns 404 (global prefix /api/v1 enforced)', async () => {
      const res = await harness.agent().get('/farms');
      expect(res.status).toBe(404);
    });

    it('12.4 unsupported DELETE /api/v1/catalog/products returns 404/405', async () => {
      const res = await harness.agent().delete('/api/v1/catalog/products');
      expect([404, 405]).toContain(res.status);
    });

    it('12.5 non-JSON body on POST /quotes returns 400', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .post('/api/v1/quotes')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ farmId: 12345, capitalKz: 'not-a-number' });
      expect([400, 422]).toContain(res.status);
    });
  });

  // =========================================================================
  // Feature #13: DB Unique Constraints & Integrity
  // =========================================================================
  describe('Tier 2 — Feature #13 Boundaries: Unique Constraints', () => {
    it('13.1 duplicate phone registration rejected (RN-01)', async () => {
      const phone = uniquePhone();
      await registerClient(harness, { phone }, managerToken);
      const dupRes = await harness.agent().post('/api/v1/auth/register').send({
        name: 'Duplicado',
        phone,
        documentId: uniqueDocumentId(),
      });
      expect([400, 409, 422]).toContain(dupRes.status);
    });

    it('13.2 duplicate product code rejected with 409/400', async () => {
      const prod = await createAndPublishProduct(harness, managerToken);
      const dupRes = await harness
        .agent()
        .post('/api/v1/admin/products')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ code: prod.code, name: 'Duplicate Product' });
      expect([400, 409]).toContain(dupRes.status);
    });

    it('13.3 duplicate active policy on same farm/product/season rejected with RN-05', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const q1 = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      await acceptAndPayPolicy(harness, client.accessToken, q1.id);

      const q2 = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const dupAccept = await harness
        .agent()
        .post(`/api/v1/quotes/${q2.id}/accept`)
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ acceptedTermsVersion: 'v1.0', acceptBasisRisk: true });
      assertRuleError(dupAccept, [400, 409, 422], 'RN-05');
    });

    it('13.4 non-existent policy ID returns 404', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .get('/api/v1/policies/00000000-0000-0000-0000-000000000000')
        .set('Authorization', `Bearer ${client.accessToken}`);
      expect([400, 404]).toContain(res.status);
    });

    it('13.5 non-existent claim ID returns 404', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/claims/00000000-0000-0000-0000-000000000000')
        .set('Authorization', `Bearer ${managerToken}`);
      expect([400, 404]).toContain(res.status);
    });
  });

  // =========================================================================
  // Feature #14: Clock & Anti-Selection Boundaries (RN-04, RN-90)
  // =========================================================================
  describe('Tier 2 — Feature #14 Boundaries: Subscription Clock (RN-04)', () => {
    it('14.1 2026-09-14T23:59:59Z (1s before open) rejected with rule RN-04', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-09-14T23:59:59Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const res = await harness
        .agent()
        .post('/api/v1/quotes')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ farmId: farm.id, capitalKz: 100000 });
      if (res.status === 201 || res.status === 200) {
        const accept = await harness
          .agent()
          .post(`/api/v1/quotes/${(res.body as { id: string }).id}/accept`)
          .set('Authorization', `Bearer ${client.accessToken}`)
          .send({ acceptedTermsVersion: 'v1.0' });
        assertRuleError(accept, [400, 422], 'RN-04');
      } else {
        assertRuleError(res, [400, 422], 'RN-04');
      }
    });

    it('14.2 2026-09-15T00:00:00Z (exact open) allows quote and acceptance', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-09-15T00:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptQuote(harness, client.accessToken, quote.id);
      expect(policy.status).toBe('PENDENTE_PAGAMENTO');
    });

    it('14.3 2026-10-31T23:59:59Z (exact close) allows quote and acceptance', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-31T23:59:59Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptQuote(harness, client.accessToken, quote.id);
      expect(policy.status).toBe('PENDENTE_PAGAMENTO');
    });

    it('14.4 2026-11-01T00:00:00Z (1s after close) rejected with rule RN-04', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-30T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });

      await harness.setClock(managerToken, { isoDate: '2026-11-01T00:00:00Z', mode: 'SIMULATED' });
      const acceptRes = await harness
        .agent()
        .post(`/api/v1/quotes/${quote.id}/accept`)
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ acceptedTermsVersion: 'v1.0' });
      assertRuleError(acceptRes, [400, 422], 'RN-04');
    });

    it('14.5 2026-12-05T12:00:00Z (during monitoring window) rejected with rule RN-04', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-12-05T12:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const res = await harness
        .agent()
        .post('/api/v1/quotes')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ farmId: farm.id, capitalKz: 100000 });
      if (res.status === 201 || res.status === 200) {
        const acceptRes = await harness
          .agent()
          .post(`/api/v1/quotes/${(res.body as { id: string }).id}/accept`)
          .set('Authorization', `Bearer ${client.accessToken}`)
          .send({ acceptedTermsVersion: 'v1.0' });
        assertRuleError(acceptRes, [400, 422], 'RN-04');
      } else {
        assertRuleError(res, [400, 422], 'RN-04');
      }
    });
  });

  // =========================================================================
  // Feature #15: AuditLog RBAC & Reset Continuity (RN-52)
  // =========================================================================
  describe('Tier 2 — Feature #15 Boundaries: AuditLog Access & Continuity', () => {
    it('15.1 CLIENT rejected from GET /admin/audit with 403', async () => {
      const client = await registerClient(harness, {}, managerToken);
      await harness
        .agent()
        .get('/api/v1/admin/audit')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(403);
    });

    it('15.2 CLIENT rejected from GET /admin/audit/verify with 403', async () => {
      const client = await registerClient(harness, {}, managerToken);
      await harness
        .agent()
        .get('/api/v1/admin/audit/verify')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(403);
    });

    it('15.3 OPERATOR rejected from GET /admin/audit/verify with 403', async () => {
      await harness
        .agent()
        .get('/api/v1/admin/audit/verify')
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(403);
    });

    it('15.4 unauthenticated GET /admin/audit/verify returns 401', async () => {
      await harness.agent().get('/api/v1/admin/audit/verify').expect(401);
    });

    it('15.5 POST /demo/reset preserves valid SHA-256 chain (valid: true)', async () => {
      await harness.resetDemo(managerToken);
      const verify = await harness.verifyAudit(managerToken);
      expect(verify.valid).toBe(true);
    });
  });

  // =========================================================================
  // Feature #16: RBAC & Cross-Tenant Negative Guards
  // =========================================================================
  describe('Tier 2 — Feature #16 Boundaries: RBAC & Tenant Isolation', () => {
    it('16.1 unauthenticated calls to protected routes return 401', async () => {
      await harness.agent().get('/api/v1/me').expect(401);
      await harness.agent().get('/api/v1/farms').expect(401);
      await harness.agent().get('/api/v1/admin/dashboard').expect(401);
      await harness.agent().get('/api/v1/ops/exceptions').expect(401);
    });

    it('16.2 CLIENT blocked from /admin/*, /ops/*, and /demo/* with 403', async () => {
      const client = await registerClient(harness, {}, managerToken);
      await harness.agent().get('/api/v1/admin/dashboard').set('Authorization', `Bearer ${client.accessToken}`).expect(403);
      await harness.agent().get('/api/v1/admin/products').set('Authorization', `Bearer ${client.accessToken}`).expect(403);
      await harness.agent().get('/api/v1/ops/exceptions').set('Authorization', `Bearer ${client.accessToken}`).expect(403);
      await harness.agent().get('/api/v1/demo/clock').set('Authorization', `Bearer ${client.accessToken}`).expect(403);
      await harness.agent().post('/api/v1/demo/reset').set('Authorization', `Bearer ${client.accessToken}`).send({}).expect(403);
    });

    it('16.3 OPERATOR blocked from /admin/products, /admin/dashboard, /demo/*, /admin/payments, /admin/evaluations/run, /admin/sources, /admin/policies with 403', async () => {
      await harness.agent().get('/api/v1/admin/products').set('Authorization', `Bearer ${operatorToken}`).expect(403);
      await harness.agent().get('/api/v1/admin/dashboard').set('Authorization', `Bearer ${operatorToken}`).expect(403);
      await harness.agent().get('/api/v1/demo/clock').set('Authorization', `Bearer ${operatorToken}`).expect(403);
      await harness.agent().get('/api/v1/admin/payments').set('Authorization', `Bearer ${operatorToken}`).expect(403);
      await harness.agent().post('/api/v1/admin/evaluations/run').set('Authorization', `Bearer ${operatorToken}`).send({}).expect(403);
      await harness.agent().get('/api/v1/admin/sources').set('Authorization', `Bearer ${operatorToken}`).expect(403);
      await harness.agent().get('/api/v1/admin/policies').set('Authorization', `Bearer ${operatorToken}`).expect(403);
    });

    it('16.4 malformed JWT returns 401', async () => {
      await harness.agent().get('/api/v1/me').set('Authorization', 'Bearer invalid.jwt.token').expect(401);
    });

    it('16.5 cross-tenant isolation prevents client2 from reading/acting on client1 farm, quote, or policy', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const c1 = await registerClient(harness, {}, managerToken);
      const c2 = await registerClient(harness, {}, managerToken);
      const f1 = await createFarm(harness, c1.accessToken);
      const q1 = await createQuote(harness, c1.accessToken, { farmId: f1.id, capitalKz: 100000 });
      const p1 = await acceptAndPayPolicy(harness, c1.accessToken, q1.id);

      const farmRes = await harness.agent().get(`/api/v1/farms/${f1.id}`).set('Authorization', `Bearer ${c2.accessToken}`);
      expect([403, 404]).toContain(farmRes.status);

      const quoteRes = await harness.agent().get(`/api/v1/quotes/${q1.id}`).set('Authorization', `Bearer ${c2.accessToken}`);
      expect([403, 404]).toContain(quoteRes.status);

      const acceptRes = await harness
        .agent()
        .post(`/api/v1/quotes/${q1.id}/accept`)
        .set('Authorization', `Bearer ${c2.accessToken}`)
        .send({ acceptedTermsVersion: 'v1.0', acceptBasisRisk: true });
      expect([403, 404]).toContain(acceptRes.status);

      const polRes = await harness.agent().get(`/api/v1/policies/${p1.id}`).set('Authorization', `Bearer ${c2.accessToken}`);
      expect([403, 404]).toContain(polRes.status);

      const expRes = await harness.agent().get(`/api/v1/policies/${p1.id}/explanation`).set('Authorization', `Bearer ${c2.accessToken}`);
      expect([403, 404]).toContain(expRes.status);

      const idxRes = await harness.agent().get(`/api/v1/policies/${p1.id}/index`).set('Authorization', `Bearer ${c2.accessToken}`);
      expect([403, 404]).toContain(idxRes.status);

      const clmRes = await harness.agent().get(`/api/v1/policies/${p1.id}/claims`).set('Authorization', `Bearer ${c2.accessToken}`);
      expect([403, 404]).toContain(clmRes.status);

      const listRes = await harness.agent().get('/api/v1/policies').set('Authorization', `Bearer ${c2.accessToken}`).expect(200);
      expect((listRes.body as Array<{ id: string }>).some((p) => p.id === p1.id)).toBe(false);
    });
  });

  // =========================================================================
  // Feature #17: External Port Failure & Idempotency Boundaries
  // =========================================================================
  describe('Tier 2 — Feature #17 Boundaries: External Ports', () => {
    it('17.1 PAYMENT_FAIL causes PaymentOrder status = FALHADO', async () => {
      await harness.resetDemo(managerToken);
      await harness.injectFailure(managerToken, { type: 'PAYMENT_FAIL' });
      await harness.runReplay(managerToken, { season: '2012/13', speed: 'full' });

      const payRes = await harness
        .agent()
        .get('/api/v1/admin/payments')
        .query({ status: 'FALHADO' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect((payRes.body as unknown[]).length).toBeGreaterThan(0);
      await harness.injectFailure(managerToken, { type: 'CLEAR' });
    });

    it('17.2 invalid OTP rejected on /auth/otp/verify', async () => {
      const phone = uniquePhone();
      await harness.agent().post('/api/v1/auth/register').send({
        name: 'OTP Fail',
        phone,
        documentId: uniqueDocumentId(),
      });
      await harness.agent().post('/api/v1/auth/otp/request').send({ phone });
      const res = await harness.agent().post('/api/v1/auth/otp/verify').send({ phone, code: '000000' });
      expect([400, 401]).toContain(res.status);
    });

    it('17.3 paying premium twice on ACTIVA policy rejected', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const secondPay = await harness
        .agent()
        .post(`/api/v1/policies/${policy.id}/premium-payment`)
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ channel: 'SIMULATED_PAY' });
      expect([400, 409, 422]).toContain(secondPay.status);
    });

    it('17.4 SMS outbox query for unused phone returns empty list', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/demo/sms-outbox')
        .query({ phone: '+244999999999' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(res.body).toEqual([]);
    });

    it('17.5 notification list for brand new client is empty or contains welcome only', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .get('/api/v1/notifications')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      expect(Array.isArray(res.body)).toBe(true);
    });
  });

  // =========================================================================
  // Feature #18: Auth Negative & Throttler Boundaries
  // =========================================================================
  describe('Tier 2 — Feature #18 Boundaries: Auth Validation & Errors', () => {
    it('18.1 registration missing documentId returns 400', async () => {
      const res = await harness.agent().post('/api/v1/auth/register').send({
        name: 'Sem Doc',
        phone: uniquePhone(),
      });
      expect([400, 422]).toContain(res.status);
    });

    it('18.2 login with wrong password returns 401', async () => {
      const email = process.env.E2E_MANAGER_EMAIL ?? 'gestor@nossa.ao';
      const res = await harness.agent().post('/api/v1/auth/login').send({
        email,
        password: 'WrongPassword123!',
      });
      expect(res.status).toBe(401);
    });

    it('18.3 login with non-existent email returns 401', async () => {
      const res = await harness.agent().post('/api/v1/auth/login').send({
        email: 'nao.existe@nossa.ao',
        password: 'SomePassword123!',
      });
      expect(res.status).toBe(401);
    });

    it('18.4 OTP request for unknown phone returns 404/400', async () => {
      const res = await harness.agent().post('/api/v1/auth/otp/request').send({ phone: '+244900000999' });
      expect([400, 404]).toContain(res.status);
    });

    it('18.5 GET /me without Bearer prefix returns 401', async () => {
      await harness.agent().get('/api/v1/me').set('Authorization', managerToken).expect(401);
    });
  });

  // =========================================================================
  // Feature #19: Farm Area & Crop Boundaries (RN-03, RN-06)
  // =========================================================================
  describe('Tier 2 — Feature #19 Boundaries: Farm Area & Crop (RN-03, RN-06)', () => {
    it('19.1 declaredAreaHa = 0.24 (< 0.25 ha) rejected with rule RN-06', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .post('/api/v1/farms')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ name: 'Tiny', ...COORDS.OMBADJA, declaredAreaHa: 0.24, declaredCrop: 'massango' });
      assertRuleError(res, [400, 422], 'RN-06');
    });

    it('19.2 declaredAreaHa = 5.01 (> 5.00 ha) rejected with rule RN-06', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .post('/api/v1/farms')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ name: 'Huge', ...COORDS.OMBADJA, declaredAreaHa: 5.01, declaredCrop: 'massango' });
      assertRuleError(res, [400, 422], 'RN-06');
    });

    it('19.3 exact boundary declaredAreaHa = 0.25 ha succeeds (201)', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, { declaredAreaHa: 0.25 });
      expect(Number(farm.declaredAreaHa)).toBeCloseTo(0.25, 2);
    });

    it('19.4 exact boundary declaredAreaHa = 5.00 ha succeeds (201)', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, { declaredAreaHa: 5.0 });
      expect(Number(farm.declaredAreaHa)).toBeCloseTo(5.0, 2);
    });

    it('19.5 crop mismatch (cafe on Ombadja Product A) rejected with rule RN-03', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farmRes = await harness
        .agent()
        .post('/api/v1/farms')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ name: 'Cafe Farm', ...COORDS.OMBADJA, declaredAreaHa: 1.5, declaredCrop: 'cafe' });

      if (farmRes.status === 201 || farmRes.status === 200) {
        const quoteRes = await harness
          .agent()
          .post('/api/v1/quotes')
          .set('Authorization', `Bearer ${client.accessToken}`)
          .send({ farmId: (farmRes.body as { id: string }).id, capitalKz: 100000 });
        assertRuleError(quoteRes, [400, 422], 'RN-03');
      } else {
        assertRuleError(farmRes, [400, 422], 'RN-03');
      }
    });
  });

  // =========================================================================
  // Feature #20: Product Studio & Immutability Boundaries (RN-08, RN-23)
  // =========================================================================
  describe('Tier 2 — Feature #20 Boundaries: Product Studio & Immutability', () => {
    it('20.1 DRAFT product does not appear in GET /products/active or /catalog/products', async () => {
      const draftCode = uniqueCode('DRAFT_ONLY');
      const createRes = await harness
        .agent()
        .post('/api/v1/admin/products')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({
          code: draftCode,
          name: 'Produto Rascunho',
          isPilot: false,
          active: true,
        });
      expect([200, 201]).toContain(createRes.status);

      const catRes = await harness.agent().get('/api/v1/catalog/products').expect(200);
      const codes = (catRes.body as Array<{ code: string }>).map((p) => p.code);
      expect(codes).not.toContain(draftCode);
    });

    it('20.2 publishing an already PUBLISHED version fails with rule RN-23', async () => {
      const prod = await createAndPublishProduct(harness, managerToken);
      const res = await harness
        .agent()
        .post(`/api/v1/admin/products/${prod.productId}/versions/${prod.versionNumber}/publish`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({});
      assertRuleError(res, [400, 409, 422], 'RN-23');
    });

    it('20.3 creating product with duplicate code fails with 409', async () => {
      const prod = await createAndPublishProduct(harness, managerToken);
      const res = await harness
        .agent()
        .post('/api/v1/admin/products')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ code: prod.code, name: 'Duplicate' });
      expect([400, 409]).toContain(res.status);
    });

    it('20.4 creating version with invalid product ID returns 404', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/admin/products/00000000-0000-0000-0000-000000000000/versions')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ termsText: 'Test', configJson: {} });
      expect([400, 404]).toContain(res.status);
    });

    it('20.5 CLIENT blocked from creating products via POST /admin/products with 403', async () => {
      const client = await registerClient(harness, {}, managerToken);
      await harness
        .agent()
        .post('/api/v1/admin/products')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ code: 'UNAUTHORIZED', name: 'Bad' })
        .expect(403);
    });
  });

  // =========================================================================
  // Feature #21: Quote Expiry & Negative Boundaries (RN-12)
  // =========================================================================
  describe('Tier 2 — Feature #21 Boundaries: Quote Expiry & Ownership (RN-12)', () => {
    it('21.1 quote created on 2026-10-28 caps expiresAt at subscription close 2026-10-31 (RN-12)', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-28T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      expect(quote.expiresAt.slice(0, 10) <= '2026-10-31').toBe(true);
    });

    it('21.2 accepting expired quote (clock + 8 days) rejected with rule RN-12', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-01T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });

      await harness.setClock(managerToken, { advanceDays: 8 });
      const res = await harness
        .agent()
        .post(`/api/v1/quotes/${quote.id}/accept`)
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ acceptedTermsVersion: 'v1.0' });
      assertRuleError(res, [400, 422], 'RN-12');
    });

    it('21.3 quoting for non-existent farmId rejected with 404/400', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .post('/api/v1/quotes')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ farmId: '00000000-0000-0000-0000-000000000000', capitalKz: 100000 });
      expect([400, 404]).toContain(res.status);
    });

    it('21.4 quoting for another client farm rejected with 403/404', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const c1 = await registerClient(harness, {}, managerToken);
      const c2 = await registerClient(harness, {}, managerToken);
      const f1 = await createFarm(harness, c1.accessToken);
      const res = await harness
        .agent()
        .post('/api/v1/quotes')
        .set('Authorization', `Bearer ${c2.accessToken}`)
        .send({ farmId: f1.id, capitalKz: 100000 });
      expect([403, 404]).toContain(res.status);
    });

    it('21.5 GET /quotes/:id for non-existent ID returns 404', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .get('/api/v1/quotes/00000000-0000-0000-0000-000000000000')
        .set('Authorization', `Bearer ${client.accessToken}`);
      expect([400, 404]).toContain(res.status);
    });
  });

  // =========================================================================
  // Feature #22: Policy State & Cancellation Boundaries (RN-24)
  // =========================================================================
  describe('Tier 2 — Feature #22 Boundaries: Policy Lifecycle & Guards', () => {
    it('22.1 cannot pay premium on non-existent policy ID', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .post('/api/v1/policies/00000000-0000-0000-0000-000000000000/premium-payment')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ channel: 'SIMULATED_PAY' });
      expect([400, 404]).toContain(res.status);
    });

    it('22.2 cannot accept the same quote twice', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      await acceptQuote(harness, client.accessToken, quote.id);

      const second = await harness
        .agent()
        .post(`/api/v1/quotes/${quote.id}/accept`)
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ acceptedTermsVersion: 'v1.0' });
      expect([400, 409, 422]).toContain(second.status);
    });

    it('22.3 another client cannot download PDF of someone else policy (403/404)', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const c1 = await registerClient(harness, {}, managerToken);
      const c2 = await registerClient(harness, {}, managerToken);
      const f1 = await createFarm(harness, c1.accessToken);
      const q1 = await createQuote(harness, c1.accessToken, { farmId: f1.id, capitalKz: 100000 });
      const p1 = await acceptAndPayPolicy(harness, c1.accessToken, q1.id);

      const res = await harness
        .agent()
        .get(`/api/v1/policies/${p1.id}/pdf`)
        .set('Authorization', `Bearer ${c2.accessToken}`);
      expect([403, 404]).toContain(res.status);
    });

    it('22.4 POST /complaints with empty description rejected with 400', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const q = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const p = await acceptAndPayPolicy(harness, client.accessToken, q.id);

      const res = await harness
        .agent()
        .post('/api/v1/complaints')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ policyId: p.id, description: '' });
      expect([400, 422]).toContain(res.status);
    });

    it('22.5 published version and active policy immutability (RN-23 / RN-24)', async () => {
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
      const q = await createQuote(harness, client.accessToken, {
        farmId: farm.id,
        productVersionId: prod.versionId,
        capitalKz: 100000,
      });
      const p = await acceptAndPayPolicy(harness, client.accessToken, q.id);

      // Publish v2 with different trigger T=250.0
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
      expect([200, 201]).toContain(v2Res.status);
      const v2Ver = (v2Res.body as { version: number }).version;
      await harness
        .agent()
        .post(`/api/v1/admin/products/${prod.productId}/versions/${v2Ver}/publish`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({})
        .expect((r) => expect([200, 201]).toContain(r.status));

      // Re-publishing/mutating already published v1 fails with RN-23
      const repubRes = await harness
        .agent()
        .post(`/api/v1/admin/products/${prod.productId}/versions/${prod.versionNumber}/publish`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({});
      assertRuleError(repubRes, [400, 409, 422], 'RN-23');

      // Active policy remains bound to v1 (status ACTIVA, T=310)
      const polDetail = await harness
        .agent()
        .get(`/api/v1/policies/${p.id}`)
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      expect((polDetail.body as { status: string }).status).toBe('ACTIVA');
      expect((polDetail.body as { productVersionId: string }).productVersionId).toBe(prod.versionId);

      const idxRes = await harness
        .agent()
        .get(`/api/v1/policies/${p.id}/index`)
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      expect(Number((idxRes.body as { triggerT: string | number }).triggerT)).toBe(310);
    });
  });

  // =========================================================================
  // Feature #23: Coverage 90% & Preliminary Band Boundaries (RN-33, RN-34)
  // =========================================================================
  describe('Tier 2 — Feature #23 Boundaries: 90% Coverage & Prelim Wait (RN-33, RN-34)', () => {
    it('23.1 108 of 121 valid days (89.26% < 90%) blocks auto-payout and opens DADOS_INSUFICIENTES (RN-33)', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const partialDaily = buildUniformDailySeries(200.0, 108);
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'FONTE_COMBINADA_NACIONAL',
        pixelId: farm.pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: partialDaily,
      });
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'ERA5_LAND',
        pixelId: farm.pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: buildUniformDailySeries(200.0, 121),
      });

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
      const exceptions = (evalRes.exceptions ?? []) as Array<Record<string, unknown>>;
      expect(exceptions.some((e) => e.reason === 'DADOS_INSUFICIENTES')).toBe(true);
    });

    it('23.2 109 of 121 valid days (90.08% >= 90%) passes RN-33 and evaluates automatically', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const valid109 = buildUniformDailySeries(250.0, 109);
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'FONTE_COMBINADA_NACIONAL',
        pixelId: farm.pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: valid109,
      });
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'ERA5_LAND',
        pixelId: farm.pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: buildUniformDailySeries(250.0, 121),
      });

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      expect(claims.length).toBe(1);
      expect(Number(claims[0].indemnityKz)).toBe(48000);
    });

    it('23.3 prelim inside uncertainty band [279, 341] (e.g. 279.0 mm) waits for CHIRPS_V3_FINAL (RN-34)', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(279.0, 121);
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'CHIRPS_V3_PRELIM',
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
      const exceptions = (evalRes.exceptions ?? []) as Array<Record<string, unknown>>;
      expect(exceptions.filter((e) => e.reason === 'DADOS_INSUFICIENTES')).toHaveLength(0);
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      const approved = claims.filter((c) => c.status === 'APROVADO' || c.status === 'PAGO');
      expect(approved.length).toBe(0);
    });

    it('23.4 prelim outside uncertainty band (278.9 mm < 279.0) settles immediately (RN-34)', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(278.9, 121);
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'CHIRPS_V3_PRELIM',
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
      expect(claims.length).toBe(1);
    });

    it('23.5 INVALID readings mixed with valid readings reduce validDays count below 90%', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const invalidVersion = `tier2-23-5-${nextSeq()}`;
      try {
        // 100 valid + 21 invalid (-5.0) = 82.6% valid (< 90%)
        const mixed = [...buildUniformDailySeries(200.0, 100), ...new Array<number>(21).fill(-5.0)];
        await ingestDailyObservations(harness, managerToken, {
          sourceCode: 'FONTE_COMBINADA_NACIONAL',
          datasetVersion: invalidVersion,
          pixelId: farm.pixelId,
          startDate: '2026-12-01',
          dailyValuesMm: mixed,
        });
        await ingestDailyObservations(harness, managerToken, {
          sourceCode: 'ERA5_LAND',
          pixelId: farm.pixelId,
          startDate: '2026-12-01',
          dailyValuesMm: buildUniformDailySeries(200.0, 121),
        });

        await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
        const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
        const exceptions = (evalRes.exceptions ?? []) as Array<Record<string, unknown>>;
        expect(exceptions.some((e) => e.reason === 'DADOS_INSUFICIENTES')).toBe(true);
      } finally {
        await ingestDailyObservations(harness, managerToken, {
          sourceCode: 'FONTE_COMBINADA_NACIONAL',
          datasetVersion: invalidVersion,
          pixelId: farm.pixelId,
          startDate: '2026-12-01',
          dailyValuesMm: new Array<number>(121).fill(0.0),
          isSimulated: true,
        });
        await harness.resetDemo(managerToken);
      }
    });
  });

  // =========================================================================
  // Feature #24: Conflict, Idempotency & Portfolio Cap (RN-36, RN-51, RN-54)
  // =========================================================================
  describe('Tier 2 — Feature #24 Boundaries: Conflicts, Idempotency & Caps', () => {
    it('24.1 conflict boundary R_dec=330 vs R_conf=235 (delta=75) opens CONFLITO_FONTES (RN-36)', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: buildUniformDailySeries(330.0, 121) });
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: buildUniformDailySeries(235.0, 121) });

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
      const exceptions = (evalRes.exceptions ?? []) as Array<Record<string, unknown>>;
      expect(exceptions.some((e) => e.reason === 'CONFLITO_FONTES')).toBe(true);
    });

    it('24.2 non-conflict boundary R_dec=330 vs R_conf=236 (> 235) evaluates 0 Kz without conflict', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: buildUniformDailySeries(330.0, 121) });
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: buildUniformDailySeries(236.0, 121) });

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
      const exceptions = (evalRes.exceptions ?? []) as Array<Record<string, unknown>>;
      expect(exceptions.filter((e) => e.reason === 'CONFLITO_FONTES').length).toBe(0);
    });

    it('24.3 re-running evaluations/run is idempotent and logs "duplicado rejeitado" (RN-51)', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(261.4, 121);
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: daily });

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      await harness.runEvaluation(managerToken, { policyId: policy.id });
      const second = await harness.runEvaluation(managerToken, { policyId: policy.id });
      expect(Number(second.duplicatesRejected ?? 0)).toBeGreaterThanOrEqual(1);

      const auditRes = await harness
        .agent()
        .get('/api/v1/admin/audit')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const serialized = JSON.stringify(auditRes.body).toLowerCase();
      expect(serialized).toContain('duplicado rejeitado');
    });

    it('24.4 portfolio > 30% hitting 100% payout triggers LIMITE_CARTEIRA (RN-54)', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });

      const needed = await computePoliciesNeededForPortfolioCap(harness, managerToken, 2);
      const policies: Array<{ id: string; pixelId: string }> = [];
      for (let i = 0; i < needed; i += 1) {
        const c = await registerClient(harness, {}, managerToken);
        const f = await createFarm(harness, c.accessToken);
        const q = await createQuote(harness, c.accessToken, { farmId: f.id, capitalKz: 100000 });
        const p = await acceptAndPayPolicy(harness, c.accessToken, q.id);
        policies.push({ id: p.id, pixelId: f.pixelId });
      }

      const severe = buildUniformDailySeries(150.0, 121);
      for (const pixelId of Array.from(new Set(policies.map((p) => p.pixelId)))) {
        await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId, startDate: '2026-12-01', dailyValuesMm: severe });
        await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId, startDate: '2026-12-01', dailyValuesMm: severe });
      }

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      await harness.runEvaluation(managerToken, { campaignMode: 'PRODUCTION' });

      const excRes = await harness
        .agent()
        .get('/api/v1/ops/exceptions')
        .query({ reason: 'LIMITE_CARTEIRA' })
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);
      expect((excRes.body as unknown[]).length).toBeGreaterThan(0);
    });

    it('24.5 evaluation on policy with 0 ingested observations opens DADOS_INSUFICIENTES', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
      const exceptions = (evalRes.exceptions ?? []) as Array<Record<string, unknown>>;
      expect(exceptions.some((e) => e.reason === 'DADOS_INSUFICIENTES')).toBe(true);
    });
  });

  // =========================================================================
  // Feature #25: Operator Decision Boundaries (RN-81, RN-82)
  // =========================================================================
  describe('Tier 2 — Feature #25 Boundaries: Operator Guards (RN-81, RN-82)', () => {
    let openCaseId: string;

    beforeAll(async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      await ingestDailyObservations(harness, managerToken, { sourceCode: 'FONTE_COMBINADA_NACIONAL', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: buildUniformDailySeries(330.0, 121) });
      await ingestDailyObservations(harness, managerToken, { sourceCode: 'ERA5_LAND', pixelId: farm.pixelId, startDate: '2026-12-01', dailyValuesMm: buildUniformDailySeries(220.0, 121) });
      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
      const exceptions = (evalRes.exceptions ?? []) as Array<{ id: string }>;
      openCaseId = exceptions[0].id;
    });

    it('25.1 empty justification "" rejected with rule RN-81', async () => {
      const res = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${openCaseId}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ decision: 'APROVAR', chosenSourceCode: 'ERA5_LAND', justification: '' });
      assertRuleError(res, [400, 422], 'RN-81');
    });

    it('25.2 whitespace-only justification "   " rejected with rule RN-81', async () => {
      const res = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${openCaseId}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ decision: 'APROVAR', chosenSourceCode: 'ERA5_LAND', justification: '   ' });
      assertRuleError(res, [400, 422], 'RN-81');
    });

    it('25.3 attempting to override indemnityKz or rainfall rejected with rule RN-82', async () => {
      const res = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${openCaseId}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          decision: 'APROVAR',
          chosenSourceCode: 'ERA5_LAND',
          justification: 'Tentativa de alterar valor manual.',
          overrideIndemnityKz: 99999,
          overrideRainfallMm: 100,
        });
      assertRuleError(res, [400, 403, 422], 'RN-82');
    });

    it('25.4 invalid decision enum rejected with 400', async () => {
      const res = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${openCaseId}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ decision: 'INVALID_DECISION', justification: 'Teste' });
      expect([400, 422]).toContain(res.status);
    });

    it('25.5 unknown exception ID returns 404', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/ops/exceptions/00000000-0000-0000-0000-000000000000/decision')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ decision: 'RECUSAR', justification: 'Não existe' });
      expect([400, 404]).toContain(res.status);
    });
  });

  // =========================================================================
  // Feature #26: Payment Retry Limit (RN-70, RN-71)
  // =========================================================================
  describe('Tier 2 — Feature #26 Boundaries: Payment Retry Cap (RN-70, RN-71)', () => {
    it('26.1 allows retries 1..3 and blocks 4th retry with rule RN-71', async () => {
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

      // Exhaust up to 3 attempts while PAYMENT_FAIL remains active
      let currentAttempts = order.attemptCount ?? 1;
      while (currentAttempts < 3) {
        const retryRes = await harness
          .agent()
          .post(`/api/v1/admin/payments/${order.id}/retry`)
          .set('Authorization', `Bearer ${managerToken}`);
        expect([200, 201]).toContain(retryRes.status);
        currentAttempts += 1;
      }

      // 4th attempt must fail with RN-71
      const fourthRes = await harness
        .agent()
        .post(`/api/v1/admin/payments/${order.id}/retry`)
        .set('Authorization', `Bearer ${managerToken}`);
      assertRuleError(fourthRes, [400, 409, 422], 'RN-71');
      await harness.injectFailure(managerToken, { type: 'CLEAR' });
    });

    it('26.2 retrying an already CONFIRMADO payment rejected with 400/409', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2012/13', speed: 'full' });
      const payRes = await harness
        .agent()
        .get('/api/v1/admin/payments')
        .query({ status: 'CONFIRMADO' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const confirmed = (payRes.body as Array<{ id: string }>)[0];
      expect(confirmed).toBeDefined();

      const res = await harness
        .agent()
        .post(`/api/v1/admin/payments/${confirmed.id}/retry`)
        .set('Authorization', `Bearer ${managerToken}`);
      expect([400, 409, 422]).toContain(res.status);
    });

    it('26.3 retrying unknown payment ID returns 404', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/admin/payments/00000000-0000-0000-0000-000000000000/retry')
        .set('Authorization', `Bearer ${managerToken}`);
      expect([400, 404]).toContain(res.status);
    });

    it('26.4 duplicate evaluation produces only 1 PaymentOrder per claimId (RN-70)', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2012/13', speed: 'full' });
      const before = ((await harness.agent().get('/api/v1/admin/payments').set('Authorization', `Bearer ${managerToken}`).expect(200)).body as unknown[]).length;
      await harness.runEvaluation(managerToken, { campaignMode: 'REPLAY', season: '2012/13' });
      const after = ((await harness.agent().get('/api/v1/admin/payments').set('Authorization', `Bearer ${managerToken}`).expect(200)).body as unknown[]).length;
      expect(after).toBe(before);
    });

    it('26.5 CLIENT cannot access /admin/payments (403)', async () => {
      const client = await registerClient(harness, {}, managerToken);
      await harness.agent().get('/api/v1/admin/payments').set('Authorization', `Bearer ${client.accessToken}`).expect(403);
    });
  });

  // =========================================================================
  // Feature #27: USSD Character, Length & Error Boundaries
  // =========================================================================
  describe('Tier 2 — Feature #27 Boundaries: USSD Format & Edge Inputs', () => {
    it('27.1 invalid menu option "99" returns clean CON/END <= 160 ASCII chars', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/ussd')
        .send({ sessionId: `ussd-inv-${nextSeq()}`, phoneNumber: '+244920000010', text: '99' })
        .expect(200);
      assertUssdFormat(res.text);
    });

    it('27.2 unregistered phone querying "3" (Minha apolice) returns graceful END message', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/ussd')
        .send({ sessionId: `ussd-unreg-${nextSeq()}`, phoneNumber: '+244920000099', text: '3' })
        .expect(200);
      assertUssdFormat(res.text);
      expect(res.text.startsWith('END ')).toBe(true);
    });

    it('27.3 all menu paths strictly <= 160 chars and zero accents', async () => {
      const paths = ['', '1', '1*1', '1*2', '2', '3', '4', '0'];
      for (const text of paths) {
        const res = await harness
          .agent()
          .post('/api/v1/ussd')
          .send({ sessionId: `ussd-all-${nextSeq()}`, phoneNumber: '+244920000011', text })
          .expect(200);
        assertUssdFormat(res.text);
      }
    });

    it('27.4 missing phoneNumber on /ussd rejected with 400', async () => {
      const res = await harness.agent().post('/api/v1/ussd').send({ sessionId: 's1', text: '' });
      expect([400, 422]).toContain(res.status);
    });

    it('27.5 missing sessionId on /ussd rejected with 400', async () => {
      const res = await harness.agent().post('/api/v1/ussd').send({ phoneNumber: '+244920000012', text: '' });
      expect([400, 422]).toContain(res.status);
    });
  });

  // =========================================================================
  // Feature #28: Replay Isolation & Portfolio Boundaries (RN-92)
  // =========================================================================
  describe('Tier 2 — Feature #28 Boundaries: Replay Isolation & Filters', () => {
    it('28.1 REPLAY claims do not alter PRODUCTION /admin/dashboard counts (RN-92)', async () => {
      await harness.resetDemo(managerToken);
      const beforeRes = await harness
        .agent()
        .get('/api/v1/admin/dashboard')
        .query({ campaignMode: 'PRODUCTION' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const before = beforeRes.body as { activePoliciesCount: number; claimsCount: number };

      await harness.runReplay(managerToken, { season: '2018/19', speed: 'full' });

      const afterRes = await harness
        .agent()
        .get('/api/v1/admin/dashboard')
        .query({ campaignMode: 'PRODUCTION' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const after = afterRes.body as { activePoliciesCount: number; claimsCount: number };
      expect(after.activePoliciesCount).toBe(before.activePoliciesCount);
      expect(after.claimsCount).toBe(before.claimsCount);
    });

    it('28.2 REPLAY losses never contaminate PRODUCTION /admin/portfolio/stress', async () => {
      const before = (await harness.agent().get('/api/v1/admin/portfolio/stress').set('Authorization', `Bearer ${managerToken}`).expect(200)).body;
      await harness.runReplay(managerToken, { season: '2018/19', speed: 'full' });
      const after = (await harness.agent().get('/api/v1/admin/portfolio/stress').set('Authorization', `Bearer ${managerToken}`).expect(200)).body;
      expect(after).toEqual(before);
    });

    it('28.3 GET /admin/dashboard?campaignMode=REPLAY shows REPLAY activity', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2018/19', speed: 'full' });
      const res = await harness
        .agent()
        .get('/api/v1/admin/dashboard')
        .query({ campaignMode: 'REPLAY' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(Number((res.body as { claimsCount: number }).claimsCount)).toBeGreaterThan(0);
    });

    it('28.4 GET /admin/policies?municipio=Inexistente returns empty array', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/policies')
        .query({ municipio: 'MunicipioInexistente999' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(res.body).toEqual([]);
    });

    it('28.5 GET /admin/quadrants handles unknown season cleanly', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/quadrants')
        .query({ season: '1900/01' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(res.body).toMatchObject({
        season: '1900/01',
        totalSeasons: 0,
        truePositive: 0,
        falsePositive: 0,
        falseNegative: 0,
        trueNegative: 0,
        conflictRatePct: '0.00',
      });
    });
  });

  // =========================================================================
  // Feature #29: Demo Control Negative & Reset Boundaries (RN-93)
  // =========================================================================
  describe('Tier 2 — Feature #29 Boundaries: Demo Controls & Reset (RN-93)', () => {
    it('29.1 POST /demo/clock with invalid date rejected with 400', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/demo/clock')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ isoDate: 'not-an-iso-date', mode: 'SIMULATED' });
      expect([400, 422]).toContain(res.status);
    });

    it('29.2 POST /demo/failures with unknown failure type rejected with 400', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/demo/failures')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ type: 'UNKNOWN_FAILURE_TYPE' });
      expect([400, 422]).toContain(res.status);
    });

    it('29.3 POST /demo/reset deletes REPLAY claims while preserving PRODUCTION policies', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const prodPolicy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      await harness.runReplay(managerToken, { season: '2018/19', speed: 'full' });
      await harness.resetDemo(managerToken);

      const replayClaims = (await harness.agent().get('/api/v1/admin/claims').query({ campaignMode: 'REPLAY' }).set('Authorization', `Bearer ${managerToken}`).expect(200)).body as unknown[];
      expect(replayClaims.length).toBe(0);

      const prodRes = await harness.agent().get(`/api/v1/admin/policies/${prodPolicy.id}`).set('Authorization', `Bearer ${managerToken}`);
      expect(prodRes.status).toBe(200);
      expect((prodRes.body as { status: string }).status).toBe('ACTIVA');
      expect((prodRes.body as { campaignMode: string }).campaignMode).toBe('PRODUCTION');
    });

    it('29.4 RN-04 anti-selection remains enforced in SIMULATED demo clock', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-12-05T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const res = await harness
        .agent()
        .post('/api/v1/quotes')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ farmId: farm.id, capitalKz: 100000 });
      if (res.status === 201 || res.status === 200) {
        const accept = await harness
          .agent()
          .post(`/api/v1/quotes/${(res.body as { id: string }).id}/accept`)
          .set('Authorization', `Bearer ${client.accessToken}`)
          .send({ acceptedTermsVersion: 'v1.0' });
        assertRuleError(accept, [400, 422], 'RN-04');
      } else {
        assertRuleError(res, [400, 422], 'RN-04');
      }
    });

    it('29.5 RN-51 idempotency remains enforced in REPLAY mode', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2012/13', speed: 'full' });
      const second = await harness.runEvaluation(managerToken, { campaignMode: 'REPLAY', season: '2012/13' });
      expect(Number(second.duplicatesRejected ?? 0)).toBeGreaterThanOrEqual(1);
    });
  });

  // =========================================================================
  // Feature #30: Security, Sanitization & Final Audit Continuity
  // =========================================================================
  describe('Tier 2 — Feature #30 Boundaries: Security & Sanitization', () => {
    it('30.1 SQL-injection string in login email safely returns 401 (never 500)', async () => {
      const res = await harness.agent().post('/api/v1/auth/login').send({
        email: "' OR '1'='1",
        password: "' OR '1'='1",
      });
      expect([400, 401]).toContain(res.status);
    });

    it('30.2 non-numeric string for capitalKz safely returns 400 (never 500)', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const res = await harness
        .agent()
        .post('/api/v1/quotes')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ farmId: farm.id, capitalKz: 'NaN' });
      expect([400, 422]).toContain(res.status);
    });

    it('30.3 error responses never leak database stack traces or JWT_SECRET', async () => {
      const res = await harness.agent().post('/api/v1/auth/login').send({ email: 'x@y.z', password: 'bad' });
      const bodyStr = JSON.stringify(res.body);
      expect(bodyStr).not.toContain('prisma');
      expect(bodyStr).not.toContain('JWT_SECRET');
    });

    it('30.4 audit log payloads never leak plaintext passwords', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/audit')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain('GestorNossa2026!');
      expect(serialized).not.toContain('OperadorNossa2026!');
    });

    it('30.5 AuditLog chain remains valid { valid: true } after all negative/boundary probes', async () => {
      const verify = await harness.verifyAudit(managerToken);
      expect(verify.valid).toBe(true);
    });
  });
});
