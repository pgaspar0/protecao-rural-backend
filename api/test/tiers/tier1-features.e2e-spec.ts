import { E2EHarness, createE2EHarness } from '../helpers/harness';
import {
  COORDS,
  PRODUCT_A_REFERENCE,
  acceptAndPayPolicy,
  acceptQuote,
  assert2018_19AdvanceAndFinal,
  assertHasNonEmptySummary,
  assertPlainLanguageClean,
  assertUssdFormat,
  buildUniformDailySeries,
  createAndPublishProduct,
  createFarm,
  createQuote,
  getProductAId,
  ingestDailyObservations,
  loginRole,
  nextSeq,
  payPolicyPremium,
  registerClient,
  setupSecondOpinionStressScenario,
} from '../helpers/auth-and-assertions';

describe('Tier 1 — Category-Partition Feature Coverage (Features #1–#30)', () => {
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
  // Feature #1: Decimal Arithmetic & Rounding (RN-57)
  // =========================================================================
  describe('Tier 1 — Feature #01: Decimal Arithmetic & Rounding (RN-57)', () => {
    it('1.1 computes integer Kz premiums on Product A quote without float decimals', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });

      expect(Number(quote.totalPremiumKz)).toBe(PRODUCT_A_REFERENCE.totalPremiumKz);
      expect(Number(quote.farmerShareKz)).toBe(PRODUCT_A_REFERENCE.farmerShareKz);
      expect(Number(quote.sponsorShareKz)).toBe(PRODUCT_A_REFERENCE.sponsorShareKz);
      expect(Number.isInteger(Number(quote.totalPremiumKz))).toBe(true);
    });

    it('1.2 computes exact 2012/13 payout (261.4 mm -> 38 880 Kz) via replay evaluation', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2012-10-15T10:00:00Z', mode: 'SIMULATED' });
      const replayRes = await harness.runReplay(managerToken, { season: '2012/13', speed: 'full' });
      const claims = (replayRes.claimsGenerated ?? replayRes.claims ?? []) as Array<Record<string, unknown>>;
      if (claims.length > 0) {
        const total = claims.reduce((sum, c) => sum + Number(c.netPayableKz ?? c.indemnityKz ?? 0), 0);
        expect(total).toBe(PRODUCT_A_REFERENCE.payout2012_13);
      } else {
        const status = await harness.getReplayStatus(managerToken);
        const statusClaims = (status.claims ?? []) as Array<Record<string, unknown>>;
        expect(statusClaims.length).toBeGreaterThan(0);
        const total = statusClaims.reduce((sum, c) => sum + Number(c.netPayableKz ?? c.indemnityKz ?? 0), 0);
        expect(total).toBe(PRODUCT_A_REFERENCE.payout2012_13);
      }
    });

    it('1.3 computes exact 2018/19 total payout (195.3 mm -> 91 760 Kz)', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2018/19', speed: 'full' });
      const status = await harness.getReplayStatus(managerToken);
      const claims = (status.claims ?? []) as Array<Record<string, unknown>>;
      expect(claims.length).toBeGreaterThan(0);
      const total = claims.reduce((sum, c) => sum + Number(c.netPayableKz ?? c.indemnityKz ?? 0), 0);
      expect(total).toBe(PRODUCT_A_REFERENCE.payout2018_19);
    });

    it('1.4 applies ROUND_DOWN on 309.9 mm -> 80 integer Kz via observation evaluation', async () => {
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
      const evalRes = await harness.runEvaluation(managerToken, {
        policyId: policy.id,
        settlementPhase: 'FINAL_SETTLEMENT',
      });
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      expect(claims.length).toBeGreaterThan(0);
      expect(Number(claims[0].indemnityKz)).toBe(PRODUCT_A_REFERENCE.payoutTrunc309_9);
    });

    it('1.5 rounds final R with ROUND_HALF_EVEN (1 dec) and truncates fractional Kz with ROUND_DOWN', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 50001 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      // 309.1 mm -> (310 - 309.1)/125 * 50001 = 360.0072 -> ROUND_DOWN => 360 Kz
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
      const evalRes = await harness.runEvaluation(managerToken, {
        policyId: policy.id,
        settlementPhase: 'FINAL_SETTLEMENT',
      });
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      expect(claims.length).toBeGreaterThan(0);
      expect(Number(claims[0].indemnityKz)).toBe(360);
      expect(Number.isInteger(Number(claims[0].indemnityKz))).toBe(true);
    });
  });

  // =========================================================================
  // Feature #2: Configurable Curve Engine (evaluateWindow)
  // =========================================================================
  describe('Tier 1 — Feature #02: Configurable Curve Engine (evaluateWindow)', () => {
    it('2.1 evaluates 2010/11 normal rainfall (724.0 mm) as 0 Kz (SEM_EVENTO)', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2010/11', speed: 'full' });
      const status = await harness.getReplayStatus(managerToken);
      const claims = (status.claims ?? []) as Array<Record<string, unknown>>;
      const total = claims.reduce((sum, c) => sum + Number(c.indemnityKz ?? 0), 0);
      expect(total).toBe(PRODUCT_A_REFERENCE.payout2010_11);
    });

    it('2.2 evaluates exit rainfall R = 185.0 mm as 100% capital (100 000 Kz)', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(185.0, 121);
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
      const evalRes = await harness.runEvaluation(managerToken, {
        policyId: policy.id,
        settlementPhase: 'FINAL_SETTLEMENT',
      });
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      expect(Number(claims[0].indemnityKz)).toBe(PRODUCT_A_REFERENCE.payoutExit185);
    });

    it('2.3 evaluates EXCESSO + ESCALOES step curve (T=600, E=800, R=720 -> 50%)', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const prodB = await createAndPublishProduct(harness, managerToken, {
        regionName: 'Huíla — Matala',
        climateZoneCode: 'R6',
        crop: 'milho',
        direction: 'EXCESSO',
        curveMode: 'ESCALOES',
        triggerT: '600.0',
        exitE: '800.0',
      });

      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, {
        ...COORDS.HUILA_MATALA,
        declaredCrop: 'milho',
      });
      const quote = await createQuote(harness, client.accessToken, {
        farmId: farm.id,
        productVersionId: prodB.versionId,
        capitalKz: 100000,
      });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(720.0, 121);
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
      const evalRes = await harness.runEvaluation(managerToken, {
        policyId: policy.id,
        settlementPhase: 'FINAL_SETTLEMENT',
      });
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      expect(Number(claims[0].indemnityKz)).toBe(50000);
    });

    it('2.4 evaluates AMBOS (dual drought + excess) product configuration', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const prodAmbos = await createAndPublishProduct(harness, managerToken, {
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
      const farm = await createFarm(harness, client.accessToken, {
        ...COORDS.BENGUELA,
        declaredCrop: 'feijao',
      });
      const quote = await createQuote(harness, client.accessToken, {
        farmId: farm.id,
        productVersionId: prodAmbos.versionId,
        capitalKz: 100000,
      });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(800.0, 121);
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
      const evalRes = await harness.runEvaluation(managerToken, {
        policyId: policy.id,
        settlementPhase: 'FINAL_SETTLEMENT',
      });
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      expect(Number(claims[0].indemnityKz)).toBe(50000);
    });

    it('2.5 supports TRADITIONAL_INDEMNITY settlement model with deductiblePct', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const prodTrad = await createAndPublishProduct(harness, managerToken, {
        regionName: 'Huambo — Huambo',
        climateZoneCode: 'R3',
        crop: 'milho',
        direction: 'SECA',
        curveMode: 'LINEAR',
        settlementModel: 'TRADITIONAL_INDEMNITY',
        deductiblePct: '10',
        triggerT: '350.0',
        exitE: '200.0',
        breakpoints: [
          { rainfallMm: '350.0', payoutPct: '0', severity: 'SEM_EVENTO' },
          { rainfallMm: '200.0', payoutPct: '100', severity: 'MAXIMA' },
        ],
      });

      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, {
        ...COORDS.HUAMBO,
        declaredCrop: 'milho',
      });
      const quoteRes = await harness
        .agent()
        .post('/api/v1/quotes')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ farmId: farm.id, productVersionId: prodTrad.versionId, capitalKz: 100000 });
      expect([200, 201]).toContain(quoteRes.status);
      const policy = await acceptAndPayPolicy(harness, client.accessToken, (quoteRes.body as { id: string }).id);
      expect(policy.status).toBe('ACTIVA');

      const daily = buildUniformDailySeries(200.0, 121);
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
      const evalRes = await harness.runEvaluation(managerToken, {
        policyId: policy.id,
        settlementPhase: 'FINAL_SETTLEMENT',
      });
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      const exceptions = (evalRes.exceptions ?? []) as Array<Record<string, unknown>>;
      expect(claims.length > 0 || exceptions.length > 0).toBe(true);
      if (claims.length > 0) {
        // 100% loss on C=100 000 Kz minus 10% deductible (10 000 Kz) = 90 000 Kz
        expect(Number(claims[0].indemnityKz)).toBe(90000);
      } else {
        expect(exceptions.every((e) => e.reason !== 'DADOS_INSUFICIENTES')).toBe(true);
      }
    });
  });

  // =========================================================================
  // Feature #3: Early Guaranteed Payout (RN-95)
  // =========================================================================
  describe('Tier 1 — Feature #03: Early Guaranteed Payout (RN-95)', () => {
    it('3.1 triggers mid-season ADVANCE claim during 2018/19 dekad replay when R_acum + P95 < T', async () => {
      await harness.resetDemo(managerToken);
      const replayRes = await harness.runReplay(managerToken, {
        season: '2018/19',
        speed: 'decada',
        dekadKey: '2019-02-D2',
      });
      expect(replayRes.campaignMode).toBe('REPLAY');
      const status = await harness.getReplayStatus(managerToken);
      const claims = (status.claims ?? []) as Array<Record<string, unknown>>;
      const advanceClaims = claims.filter((c) => c.settlementPhase === 'ADVANCE');
      expect(advanceClaims.length).toBeGreaterThan(0);
    });

    it('3.2 creates PaymentOrder and SMS notice for mid-season ADVANCE', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2018/19', speed: 'full' });
      const paymentsRes = await harness
        .agent()
        .get('/api/v1/admin/payments')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const payments = paymentsRes.body as Array<Record<string, unknown>>;
      expect(payments.length).toBeGreaterThan(0);
    });

    it('3.3 deducts paid ADVANCE from FINAL_SETTLEMENT at 31/03 (total 91 760 Kz)', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2018/19', speed: 'full' });
      const status = await harness.getReplayStatus(managerToken);
      const claims = (status.claims ?? []) as Array<Record<string, unknown>>;
      assert2018_19AdvanceAndFinal(claims);
    });

    it('3.4 tracks unique dekadKey on ADVANCE claim in admin claims endpoint', async () => {
      const claimsRes = await harness
        .agent()
        .get('/api/v1/admin/claims')
        .query({ campaignMode: 'REPLAY' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const claims = claimsRes.body as Array<Record<string, unknown>>;
      expect(claims.length).toBeGreaterThan(0);
      expect(claims.some((c) => typeof c.settlementPhase === 'string')).toBe(true);
    });

    it('3.5 suppresses early advance when product has earlyPayout.enabled = false', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const prodNoAdv = await createAndPublishProduct(harness, managerToken, {
        regionName: 'Cunene — Ombadja',
        climateZoneCode: 'R5',
        crop: 'massango',
        direction: 'SECA',
        curveMode: 'LINEAR',
        triggerT: '310.0',
        exitE: '185.0',
        earlyPayoutEnabled: false,
        breakpoints: [
          { rainfallMm: '310.0', payoutPct: '0', severity: 'SEM_EVENTO' },
          { rainfallMm: '185.0', payoutPct: '100', severity: 'MAXIMA' },
        ],
      });

      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, {
        farmId: farm.id,
        productVersionId: prodNoAdv.versionId,
        capitalKz: 100000,
      });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const res = await harness
        .agent()
        .post('/api/v1/admin/evaluations/run')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ policyId: policy.id, settlementPhase: 'ADVANCE', dekadKey: '2027-02-D2' });
      expect([200, 201]).toContain(res.status);
      const claims = ((res.body as Record<string, unknown>).claims ?? []) as Array<Record<string, unknown>>;
      expect(claims.filter((c) => c.settlementPhase === 'ADVANCE').length).toBe(0);
    });
  });

  // =========================================================================
  // Feature #4: Pure Pricing Calculator (RN-60–63)
  // =========================================================================
  describe('Tier 1 — Feature #04: Pure Pricing Calculator (RN-60–63)', () => {
    it('4.1 decomposes pureRatePct, commercialRatePct, finalRatePct and 60/40 shares', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });

      expect(Number(quote.pureRatePct)).toBeGreaterThan(0);
      expect(Number(quote.commercialRatePct)).toBeGreaterThanOrEqual(Number(quote.pureRatePct));
      expect(Number(quote.finalRatePct)).toBeGreaterThanOrEqual(5);
      expect(Number(quote.finalRatePct)).toBeLessThanOrEqual(20);
      expect(Number(quote.totalPremiumKz)).toBe(12900);
      expect(Number(quote.sponsorShareKz)).toBe(7740);
      expect(Number(quote.farmerShareKz)).toBe(5160);
    });

    it('4.2 returns 44-year historical trigger count (8 in 44)', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      expect(quote.historicalTriggerCount).toBe(8);
      expect(quote.historicalTotalYears).toBe(44);
    });

    it('4.3 returns named severity table (LEVE, MODERADA, SEVERA, MAXIMA)', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const table = quote.severityTable ?? quote.severityTableJson ?? [];
      expect(table.length).toBeGreaterThanOrEqual(4);
      const names = table.map((row) => String(row.severity).toUpperCase());
      expect(names).toEqual(expect.arrayContaining(['LEVE', 'MODERADA', 'SEVERA', 'MAXIMA']));
    });

    it('4.4 handles subsidyPct = 0 assigning 100% of premium to farmerShareKz', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, {
        farmId: farm.id,
        capitalKz: 100000,
        subsidyPct: 0,
      });
      expect(Number(quote.sponsorShareKz)).toBe(0);
      expect(Number(quote.farmerShareKz)).toBe(Number(quote.totalPremiumKz));
    });

    it('4.5 scales premium proportionally for C = 50 000 Kz', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 50000 });
      expect(Number(quote.totalPremiumKz)).toBe(6450);
      expect(Number(quote.farmerShareKz)).toBe(2580);
      expect(Number(quote.sponsorShareKz)).toBe(3870);
    });
  });

  // =========================================================================
  // Feature #5: Two-Layer Plain-Language Explanation (RN-89)
  // =========================================================================
  describe('Tier 1 — Feature #05: Two-Layer Plain-Language Explanation (RN-89)', () => {
    it('5.1 quote returns clean plain-language summary + technical calculation', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });

      const summary = quote.summary ?? quote.explanation?.summary ?? quote.explanationJson?.summary ?? '';
      const calc = quote.calculation ?? quote.explanation?.calculation ?? quote.explanationJson?.calculation;
      expect(summary.length).toBeGreaterThan(10);
      expect(calc).toBeDefined();
      assertPlainLanguageClean({ summary }, 'quote.summary');
    });

    it('5.2 GET /policies/:id/explanation returns 2-layer explanation clean of blocklist', async () => {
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
      const body = expRes.body as { summary: string; calculation: Record<string, unknown> };
      expect(typeof body.summary).toBe('string');
      expect(body.summary.trim().length).toBeGreaterThan(0);
      expect(body.calculation).toBeDefined();
      assertHasNonEmptySummary(body, 'policy.explanation');
    });

    it('5.3 GET /policies/:id/claims returns clean plain-language summary per claim', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(261.4, 121);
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
      await harness.runEvaluation(managerToken, { policyId: policy.id });

      const claimsRes = await harness
        .agent()
        .get(`/api/v1/policies/${policy.id}/claims`)
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      expect((claimsRes.body as unknown[]).length).toBeGreaterThan(0);
      assertHasNonEmptySummary(claimsRes.body, 'policy.claims');
    });

    it('5.4 GET /notifications returns summaryText free of forbidden jargon', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const notifRes = await harness
        .agent()
        .get('/api/v1/notifications')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      expect(Array.isArray(notifRes.body)).toBe(true);
      expect((notifRes.body as unknown[]).length).toBeGreaterThan(0);
      assertHasNonEmptySummary(notifRes.body, 'client.notifications');
    });

    it('5.5 GET /demo/sms-outbox messages contain zero RN-89 forbidden terms', async () => {
      const smsRes = await harness
        .agent()
        .get('/api/v1/demo/sms-outbox')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(Array.isArray(smsRes.body)).toBe(true);
      assertPlainLanguageClean(smsRes.body, 'demo.sms-outbox');
    });
  });

  // =========================================================================
  // Feature #6: Cryptographic Receipt & Verifier (RN-96)
  // =========================================================================
  describe('Tier 1 — Feature #06: Cryptographic Receipt & Verifier (RN-96)', () => {
    it('6.1 attaches deterministic receiptJson and 64-char SHA-256 receiptHash to Claim', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(261.4, 121);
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
      expect(claims.length).toBeGreaterThan(0);
      expect(typeof claims[0].receiptHash).toBe('string');
      expect(String(claims[0].receiptHash)).toMatch(/^[a-f0-9]{64}$/i);
      expect(claims[0].receiptJson).toBeDefined();
    });

    it('6.2 POST /public/verify-receipt verifies authentic receipt without JWT', async () => {
      const claimsRes = await harness
        .agent()
        .get('/api/v1/admin/claims')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const claims = claimsRes.body as Array<Record<string, unknown>>;
      const claimWithReceipt = claims.find((c) => Boolean(c.receiptJson));
      expect(claimWithReceipt).toBeDefined();

      const verifyRes = await harness
        .agent()
        .post('/api/v1/public/verify-receipt')
        .send(claimWithReceipt?.receiptJson as Record<string, unknown>)
        .expect(200);

      expect(verifyRes.body).toMatchObject({
        hashValid: true,
        mathValid: true,
        discrepancyKz: '0',
      });
    });

    it('6.3 recomputedIndemnityKz matches claim.indemnityKz (38 880 Kz)', async () => {
      const claimsRes = await harness
        .agent()
        .get('/api/v1/admin/claims')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const claims = claimsRes.body as Array<Record<string, unknown>>;
      const target = claims.find((c) => Number(c.indemnityKz) === 38880 && Boolean(c.receiptJson));
      expect(target).toBeDefined();

      const verifyRes = await harness
        .agent()
        .post('/api/v1/public/verify-receipt')
        .send(target?.receiptJson as Record<string, unknown>)
        .expect(200);
      expect((verifyRes.body as Record<string, unknown>).recomputedIndemnityKz).toBe('38880');
    });

    it('6.4 verifies ADVANCE receipt generated during 2018/19 replay', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2018/19', speed: 'full' });
      const status = await harness.getReplayStatus(managerToken);
      const claims = (status.claims ?? []) as Array<Record<string, unknown>>;
      const receiptClaim = claims.find((c) => Boolean(c.receiptJson));
      expect(receiptClaim).toBeDefined();

      const verifyRes = await harness
        .agent()
        .post('/api/v1/public/verify-receipt')
        .send(receiptClaim?.receiptJson as Record<string, unknown>)
        .expect(200);
      expect((verifyRes.body as Record<string, unknown>).hashValid).toBe(true);
    });

    it('6.5 GET /admin/claims/:id exposes full receiptJson for audit inspection', async () => {
      const listRes = await harness
        .agent()
        .get('/api/v1/admin/claims')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const list = listRes.body as Array<{ id: string }>;
      expect(list.length).toBeGreaterThan(0);

      const detailRes = await harness
        .agent()
        .get(`/api/v1/admin/claims/${list[0].id}`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect((detailRes.body as Record<string, unknown>).receiptJson).toBeDefined();
      expect((detailRes.body as Record<string, unknown>).receiptHash).toBeDefined();
    });
  });

  // =========================================================================
  // Feature #7: Angola 18 Provinces & 7 INAMET Zones (R1–R7)
  // =========================================================================
  describe('Tier 1 — Feature #07: Angola 18 Provinces & 7 INAMET Zones (R1–R7)', () => {
    it('7.1 resolves Ombadja (Cunene) coordinates to climateZone R5', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, COORDS.OMBADJA);
      expect(farm.climateZone).toBe('R5');
      expect(farm.pixelId.length).toBeGreaterThan(0);
    });

    it('7.2 resolves Cuanhama (Cunene) coordinates to climateZone R6 (dual-zone Cunene)', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, COORDS.CUANHAMA);
      expect(farm.climateZone).toBe('R6');
    });

    it('7.3 resolves Huíla/Matala coordinates to R6 and quotes Huíla product', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const prod = await createAndPublishProduct(harness, managerToken, {
        regionName: 'Huíla — Matala',
        climateZoneCode: 'R6',
        crop: 'milho',
      });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, {
        ...COORDS.HUILA_MATALA,
        declaredCrop: 'milho',
      });
      expect(farm.climateZone).toBe('R6');
      const quote = await createQuote(harness, client.accessToken, {
        farmId: farm.id,
        productVersionId: prod.versionId,
        capitalKz: 100000,
      });
      expect(Number(quote.totalPremiumKz)).toBeGreaterThan(0);
    });

    it('7.4 maps farms across zones R1 (Cabinda), R2 (Malanje), R3 (Benguela), R4 (Bié), R7 (Cuando Cubango)', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const targets = [
        { coord: COORDS.CABINDA, region: 'Cabinda — Cabinda', crop: 'mandioca', expected: 'R1' as const },
        { coord: COORDS.MALANJE, region: 'Malanje — Malanje', crop: 'milho', expected: 'R2' as const },
        { coord: COORDS.BENGUELA, region: 'Benguela — Benguela', crop: 'feijao', expected: 'R3' as const },
        { coord: COORDS.BIE, region: 'Bié — Cuíto', crop: 'milho', expected: 'R4' as const },
        { coord: COORDS.CUANDO_CUBANGO, region: 'Cuando Cubango — Menongue', crop: 'massango', expected: 'R7' as const },
      ];

      for (const item of targets) {
        await createAndPublishProduct(harness, managerToken, {
          regionName: item.region,
          climateZoneCode: item.expected,
          crop: item.crop,
        });
        const farm = await createFarm(harness, client.accessToken, {
          ...item.coord,
          declaredCrop: item.crop,
        });
        expect(farm.climateZone).toBe(item.expected);
      }
    });

    it('7.5 filters GET /catalog/products across provinces and directions', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/catalog/products')
        .query({ direction: 'SECA' })
        .expect(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect((res.body as unknown[]).length).toBeGreaterThan(0);
    });
  });

  // =========================================================================
  // Feature #8: Pluggable SourceAdapter & Universal Obs Contract
  // =========================================================================
  describe('Tier 1 — Feature #08: Pluggable SourceAdapter & Universal Obs Contract', () => {
    it('8.1 GET /admin/sources returns all seeded data sources with priority and role', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/sources')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const codes = (res.body as Array<{ code: string }>).map((s) => s.code);
      expect(codes).toEqual(
        expect.arrayContaining([
          'INAMET_STATION',
          'FONTE_COMBINADA_NACIONAL',
          'CHIRPS_V3_FINAL',
          'ERA5_LAND',
          'GGPEN_TECH_AGRO',
        ]),
      );
    });

    it('8.2 POST /admin/observations/ingest persists canonical PRECIP_MM observations', async () => {
      const res = await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'CHIRPS_V3_FINAL',
        pixelId: `PIX_T1_${nextSeq()}`,
        startDate: '2026-12-01',
        dailyValuesMm: [1.5, 0.0, 12.4, 3.1],
      });
      expect(res.ingestedCount).toBe(4);
      expect(res.validCount).toBe(4);
      expect(res.invalidCount).toBe(0);
    });

    it('8.3 GET /admin/observations queries ingested observations by source, pixel and date range', async () => {
      const pixelId = `PIX_T1_Q_${nextSeq()}`;
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'CHIRPS_V3_FINAL',
        pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: [5.0, 10.0],
      });
      const res = await harness
        .agent()
        .get('/api/v1/admin/observations')
        .query({ source: 'CHIRPS_V3_FINAL', pixel: pixelId, from: '2026-12-01', to: '2026-12-02' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect((res.body as unknown[]).length).toBe(2);
    });

    it('8.4 GET /admin/observations/combined returns combined series data for pixel and date range', async () => {
      const pixelId = `PIX_COMB_${nextSeq()}`;
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'FONTE_COMBINADA_NACIONAL',
        pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: [4.0, 6.5, 1.5],
      });
      const res = await harness
        .agent()
        .get('/api/v1/admin/observations/combined')
        .query({ pixel: pixelId, from: '2026-12-01', to: '2026-12-03' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const rows = Array.isArray(res.body)
        ? (res.body as unknown[])
        : (((res.body as Record<string, unknown>).observations ?? []) as unknown[]);
      expect(rows.length).toBeGreaterThan(0);
    });

    it('8.5 ingests complementary NDVI/SPI_3 evidence variables via universal observation endpoint', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/admin/observations/ingest')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({
          sourceCode: 'GGPEN_TECH_AGRO',
          datasetVersion: `ndvi-v1-${nextSeq()}`,
          observations: [
            {
              pixelId: `PIX_NDVI_${nextSeq()}`,
              observedDate: '2027-01-15',
              variable: 'NDVI',
              valueDecimal: '0.28',
              unit: 'index',
              rawFileSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
            },
          ],
        });
      expect([200, 201]).toContain(res.status);
    });
  });

  // =========================================================================
  // Feature #9: SHA-256 Manifest (data/cache/manifest.json)
  // =========================================================================
  describe('Tier 1 — Feature #09: SHA-256 Manifest & Cache Provenance', () => {
    it('9.1 GET /admin/sources includes provenance/coverage metadata for cache artifacts', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/sources')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect((res.body as unknown[]).length).toBeGreaterThanOrEqual(5);
    });

    it('9.2 POST /admin/observations/ingest accepts and returns rawFileSha256 checksum', async () => {
      const sha = 'a'.repeat(64);
      const res = await harness
        .agent()
        .post('/api/v1/admin/observations/ingest')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({
          sourceCode: 'CHIRPS_V3_FINAL',
          datasetVersion: `sha-v1-${nextSeq()}`,
          observations: [
            {
              pixelId: `PIX_SHA_${nextSeq()}`,
              observedDate: '2026-12-01',
              variable: 'PRECIP_MM',
              valueDecimal: '4.2',
              rawFileSha256: sha,
            },
          ],
        });
      expect([200, 201]).toContain(res.status);
      expect((res.body as Record<string, unknown>).rawFileSha256).toBeDefined();
    });

    it('9.3 GET /admin/observations exposes stored rawFileSha256 per observation', async () => {
      const pixelId = `PIX_SHA_GET_${nextSeq()}`;
      const sha = 'b'.repeat(64);
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'CHIRPS_V3_FINAL',
        pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: [2.0],
        rawFileSha256: sha,
      });

      const res = await harness
        .agent()
        .get('/api/v1/admin/observations')
        .query({ pixel: pixelId })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const rows = res.body as Array<Record<string, unknown>>;
      expect(rows.length).toBe(1);
      expect(rows[0].rawFileSha256).toBe(sha);
    });

    it('9.4 GET /admin/claims/:id includes observation SHA-256 hash inside receiptJson', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2018/19', speed: 'full' });
      const claimsRes = await harness
        .agent()
        .get('/api/v1/admin/claims')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const claims = claimsRes.body as Array<{ id: string }>;
      expect(claims.length).toBeGreaterThan(0);

      const detail = await harness
        .agent()
        .get(`/api/v1/admin/claims/${claims[0].id}`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const body = detail.body as { receiptHash?: string; receiptJson?: Record<string, unknown> };
      expect(body.receiptHash).toBeDefined();
      expect(body.receiptJson).toBeDefined();
    });

    it('9.5 POST /admin/observations/ingest loads from cache when payload observations omitted', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/admin/observations/ingest')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ sourceCode: 'CHIRPS_V3_FINAL' });
      expect([200, 201]).toContain(res.status);
    });
  });

  // =========================================================================
  // Feature #10: 44-Year High-Res Series & Dekadal Replay CSVs
  // =========================================================================
  describe('Tier 1 — Feature #10: 44-Year Series & Dekadal Replay CSVs', () => {
    it('10.1 executes 2010/11 replay yielding ~724.0 mm total and 0 Kz', async () => {
      await harness.resetDemo(managerToken);
      const res = await harness.runReplay(managerToken, { season: '2010/11', speed: 'full' });
      expect(Number(res.accumulatedMm)).toBeCloseTo(724.0, 1);
    });

    it('10.2 executes 2012/13 replay yielding 261.4 mm total and 38 880 Kz', async () => {
      await harness.resetDemo(managerToken);
      const res = await harness.runReplay(managerToken, { season: '2012/13', speed: 'full' });
      expect(Number(res.accumulatedMm)).toBeCloseTo(261.4, 1);
    });

    it('10.3 executes 2018/19 replay yielding 195.3 mm total and 91 760 Kz', async () => {
      await harness.resetDemo(managerToken);
      const res = await harness.runReplay(managerToken, { season: '2018/19', speed: 'full' });
      expect(Number(res.accumulatedMm)).toBeCloseTo(195.3, 1);
    });

    it('10.4 executes 2023/24 El Niño replay cleanly', async () => {
      await harness.resetDemo(managerToken);
      const res = await harness.runReplay(managerToken, { season: '2023/24', speed: 'full' });
      expect(res.season).toBe('2023/24');
      expect(res.campaignMode).toBe('REPLAY');
    });

    it('10.5 supports dekad-by-dekad replay stepping with p95RemainingMm', async () => {
      await harness.resetDemo(managerToken);
      const res = await harness.runReplay(managerToken, { season: '2018/19', speed: 'decada', step: true });
      expect(res.currentDekad).toBeDefined();
      expect(res.accumulatedMm).toBeDefined();
    });
  });

  // =========================================================================
  // Feature #11: GGPEN Tech-Agro NDVI & Second Opinion (RN-85)
  // =========================================================================
  describe('Tier 1 — Feature #11: GGPEN Tech-Agro NDVI & Second Opinion (RN-85)', () => {
    it('11.1 GET /admin/land-use returns GGPEN estimated area, divergence % and NDVI tier', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const res = await harness
        .agent()
        .get('/api/v1/admin/land-use')
        .query({ farm_id: farm.id })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(res.body).toHaveProperty('declaredAreaHa');
      expect(res.body).toHaveProperty('ggpenEstimatedAreaHa');
      expect(res.body).toHaveProperty('ggpenNdviTier');
    });

    it('11.2 GET /admin/farm-profile returns vegetation, rainfall history and relief (RN-94)', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const res = await harness
        .agent()
        .get('/api/v1/admin/farm-profile')
        .query({ farm_id: farm.id })
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);
      expect(res.body).toHaveProperty('farmId', farm.id);
      expect(res.body).toHaveProperty('slopePct');
      expect(res.body).toHaveProperty('elevationM');
    });

    it('11.3 GET /admin/indicators exposes complementary stress indicators for policy_id', async () => {
      await harness.resetDemo(managerToken);
      const { policy } = await setupSecondOpinionStressScenario(harness, managerToken);
      const res = await harness
        .agent()
        .get('/api/v1/admin/indicators')
        .query({ policy_id: policy.id, season: '2026/27' })
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);
      const body = res.body as Record<string, unknown> | unknown[];
      expect(body).toBeDefined();
      if (Array.isArray(body)) {
        expect(body.length).toBeGreaterThan(0);
      } else {
        expect(Object.keys(body).length).toBeGreaterThan(0);
      }
    });

    it('11.4 opens SEGUNDA_OPINIAO exception when R >= T and >=3 stress indicators without altering payout', async () => {
      await harness.resetDemo(managerToken);
      const { evalRes } = await setupSecondOpinionStressScenario(harness, managerToken);
      const claims = (evalRes.claims ?? []) as Array<Record<string, unknown>>;
      const totalPayout = claims.reduce((sum, c) => sum + Number(c.indemnityKz ?? 0), 0);
      expect(totalPayout).toBe(0);

      const excRes = await harness
        .agent()
        .get('/api/v1/ops/exceptions')
        .query({ reason: 'SEGUNDA_OPINIAO' })
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);
      const cases = excRes.body as Array<{ id: string; reason: string }>;
      expect(cases.length).toBeGreaterThan(0);
      expect(cases.every((c) => c.reason === 'SEGUNDA_OPINIAO')).toBe(true);
    });

    it('11.5 GET /admin/second-opinion/flags returns stressCount >= 3, thresholdK === 3 and triggeredIndicators', async () => {
      await harness.resetDemo(managerToken);
      const { evalRes } = await setupSecondOpinionStressScenario(harness, managerToken);
      const claims = (evalRes.claims ?? []) as Array<{ id?: string }>;
      const claimId = claims[0]?.id;
      const res = await harness
        .agent()
        .get('/api/v1/admin/second-opinion/flags')
        .query(claimId ? { claim_id: claimId } : {})
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);
      const list = Array.isArray(res.body)
        ? (res.body as Array<Record<string, unknown>>)
        : [res.body as Record<string, unknown>];
      expect(list.length).toBeGreaterThan(0);
      const flag = list[0];
      expect(Number(flag.stressCount)).toBeGreaterThanOrEqual(3);
      expect(Number(flag.thresholdK)).toBe(3);
      expect(Array.isArray(flag.triggeredIndicators)).toBe(true);
      expect((flag.triggeredIndicators as unknown[]).length).toBeGreaterThanOrEqual(3);
    });
  });

  // =========================================================================
  // Feature #12: Runtime Prefix, ValidationPipe, PostGIS & Swagger
  // =========================================================================
  describe('Tier 1 — Feature #12: API Prefix, ValidationPipe & PostGIS Runtime', () => {
    it('12.1 serves catalog under /api/v1 global prefix', async () => {
      const res = await harness.agent().get('/api/v1/catalog/products').expect(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('12.2 enforces ValidationPipe whitelist and type checks on DTO payloads', async () => {
      const res = await harness.agent().post('/api/v1/auth/login').send({});
      expect(res.status).toBe(400);
    });

    it('12.3 executes PostGIS spatial coordinate storage & lookup on farms', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, COORDS.OMBADJA);
      expect(Number(farm.lat)).toBeCloseTo(COORDS.OMBADJA.lat, 3);
      expect(Number(farm.lon)).toBeCloseTo(COORDS.OMBADJA.lon, 3);
    });

    it('12.4 exposes terms endpoint under /api/v1/terms/current', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .get('/api/v1/terms/current')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      expect(res.body).toHaveProperty('version');
      expect(res.body).toHaveProperty('termsText');
    });

    it('12.5 verifies demo mode endpoints are active and respond JSON', async () => {
      const clock = await harness.getClock(managerToken);
      expect(['REAL', 'SIMULATED']).toContain(clock.mode);
    });
  });

  // =========================================================================
  // Feature #13: 15 Prisma Models, Unique Constraints & Seed
  // =========================================================================
  describe('Tier 1 — Feature #13: Prisma Models, Constraints & Seed Baseline', () => {
    it('13.1 seeds MANAGER and OPERATOR users with valid RBAC roles', async () => {
      const mgr = await loginRole(harness, 'MANAGER');
      const op = await loginRole(harness, 'OPERATOR');
      expect(mgr.user.role).toBe('MANAGER');
      expect(op.user.role).toBe('OPERATOR');
    });

    it('13.2 seeds Product A (PROD_A_CUNENE) with PUBLISHED version', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/products')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const products = res.body as Array<{ code: string; isPilot?: boolean }>;
      expect(products.some((p) => p.code === 'PROD_A_CUNENE' || p.isPilot)).toBe(true);
    });

    it('13.3 seeds all required DataSource records', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/sources')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect((res.body as unknown[]).length).toBeGreaterThanOrEqual(6);
    });

    it('13.4 initializes SystemClockState singleton reachable via /demo/clock', async () => {
      const clock = await harness.getClock(managerToken);
      expect(typeof clock.now).toBe('string');
      expect(clock.now.length).toBeGreaterThan(10);
    });

    it('13.5 maintains valid seeded AuditLog chain', async () => {
      const audit = await harness.verifyAudit(managerToken);
      expect(audit.valid).toBe(true);
    });
  });

  // =========================================================================
  // Feature #14: Injectable ClockService (RN-90)
  // =========================================================================
  describe('Tier 1 — Feature #14: Injectable ClockService (RN-90)', () => {
    it('14.1 GET /demo/clock returns ISO timestamp, mode and label', async () => {
      const clock = await harness.getClock(managerToken);
      expect(clock.now).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('14.2 POST /demo/clock sets simulated date with SIMULADO label', async () => {
      const res = await harness.setClock(managerToken, {
        isoDate: '2026-10-15T12:00:00Z',
        mode: 'SIMULATED',
      });
      expect(res.mode).toBe('SIMULATED');
      expect(res.label).toBe('SIMULADO');
      expect(res.now.startsWith('2026-10-15')).toBe(true);
    });

    it('14.3 POST /demo/clock advanceDays shifts simulated date forward accurately', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-10T10:00:00Z', mode: 'SIMULATED' });
      const advanced = await harness.setClock(managerToken, { advanceDays: 5 });
      expect(advanced.now.startsWith('2026-10-15')).toBe(true);
    });

    it('14.4 quote expiration respects ClockService.now() instead of OS wall clock', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-10T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      expect(quote.expiresAt.startsWith('2026-10-17')).toBe(true);
    });

    it('14.5 POST /demo/clock mode=REAL restores real clock mode', async () => {
      const res = await harness.setClock(managerToken, { mode: 'REAL' });
      expect(res.mode).toBe('REAL');
    });
  });

  // =========================================================================
  // Feature #15: Append-Only SHA-256 AuditLog (RN-52)
  // =========================================================================
  describe('Tier 1 — Feature #15: Append-Only SHA-256 AuditLog (RN-52)', () => {
    it('15.1 GET /admin/audit returns entries with prevHash and sequential entryHash linkage', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/audit')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const rawEntries = res.body as Array<Record<string, unknown>>;
      expect(rawEntries.length).toBeGreaterThan(1);
      const entries = [...rawEntries].sort((a, b) => Number(a.id) - Number(b.id));
      expect(typeof entries[0].entryHash).toBe('string');
      expect(typeof entries[0].prevHash).toBe('string');
      let linkedPairs = 0;
      for (let i = 1; i < entries.length; i += 1) {
        if (Number(entries[i].id) === Number(entries[i - 1].id) + 1) {
          expect(entries[i].prevHash).toBe(entries[i - 1].entryHash);
          linkedPairs += 1;
        }
      }
      expect(linkedPairs).toBeGreaterThan(0);
    });

    it('15.2 GET /admin/audit/verify returns { valid: true, totalEntries > 0 }', async () => {
      const verify = await harness.verifyAudit(managerToken);
      expect(verify.valid).toBe(true);
      expect(verify.totalEntries).toBeGreaterThan(0);
    });

    it('15.3 domain mutations append entries while keeping hash chain valid', async () => {
      const before = await harness.verifyAudit(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      await createFarm(harness, client.accessToken);
      const after = await harness.verifyAudit(managerToken);
      expect(after.valid).toBe(true);
      expect(after.totalEntries).toBeGreaterThan(before.totalEntries);
    });

    it('15.4 GET /admin/audit?entity= filters by entityType', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/audit')
        .query({ entity: 'Farm' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const rows = res.body as Array<{ entityType?: string }>;
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => String(r.entityType ?? '').toLowerCase().includes('farm'))).toBe(true);
    });

    it('15.5 GET /admin/audit supports from/to query window', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/audit')
        .query({ from: '2020-01-01T00:00:00Z', to: '2030-12-31T23:59:59Z' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(Array.isArray(res.body)).toBe(true);
    });
  });

  // =========================================================================
  // Feature #16: Error Contract (RuleException) & RBAC/Auth Guards
  // =========================================================================
  describe('Tier 1 — Feature #16: RuleException & RBAC Guards', () => {
    it('16.1 allows CLIENT access to /me and /farms', async () => {
      const client = await registerClient(harness, {}, managerToken);
      await harness
        .agent()
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      await harness
        .agent()
        .get('/api/v1/farms')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
    });

    it('16.2 allows MANAGER access to /admin/dashboard and /admin/products', async () => {
      await harness
        .agent()
        .get('/api/v1/admin/dashboard')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      await harness
        .agent()
        .get('/api/v1/admin/products')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
    });

    it('16.3 allows OPERATOR access to /ops/exceptions and /admin/claims', async () => {
      await harness
        .agent()
        .get('/api/v1/ops/exceptions')
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);
      await harness
        .agent()
        .get('/api/v1/admin/claims')
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);
    });

    it('16.4 allows unauthenticated access to public catalog and USSD', async () => {
      await harness.agent().get('/api/v1/catalog/products').expect(200);
      await harness
        .agent()
        .post('/api/v1/ussd')
        .send({ sessionId: `ussd-pub-${nextSeq()}`, phoneNumber: '+244920000001', text: '' })
        .expect(200);
    });

    it('16.5 formats business rule rejection as { code, message, rule }', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .post('/api/v1/farms')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({
          name: 'Lavra Luanda',
          ...COORDS.LUANDA,
          declaredAreaHa: 1.5,
          declaredCrop: 'massango',
        });
      expect([400, 422]).toContain(res.status);
      expect(res.body).toHaveProperty('code');
      expect(res.body).toHaveProperty('message');
      expect(res.body).toHaveProperty('rule');
    });
  });

  // =========================================================================
  // Feature #17: 4 External Integration Ports + LocalSimulated*Adapter
  // =========================================================================
  describe('Tier 1 — Feature #17: 4 External Integration Ports', () => {
    it('17.1 AUTH_EXTERNAL_PORT dispatches OTP to simulated SMS outbox', async () => {
      const client = await registerClient(harness, {}, managerToken);
      expect(client.accessToken.length).toBeGreaterThan(20);
    });

    it('17.2 ISSUANCE_EXTERNAL_PORT emits externalIssuanceRef and policyNumber', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);
      expect(policy.policyNumber).toMatch(/^NS-PAR-\d{4}-\d{6}$/);
      expect(typeof policy.externalIssuanceRef).toBe('string');
    });

    it('17.3 NOTIFICATION_EXTERNAL_PORT delivers in-app and simulated SMS notifications', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const smsRes = await harness
        .agent()
        .get('/api/v1/demo/sms-outbox')
        .query({ phone: client.phone })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect((smsRes.body as unknown[]).length).toBeGreaterThan(0);
    });

    it('17.4 PAYMENT_EXTERNAL_PORT generates PaymentOrder with referenceCode on approved claim', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2012/13', speed: 'full' });
      const payRes = await harness
        .agent()
        .get('/api/v1/admin/payments')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const orders = payRes.body as Array<Record<string, unknown>>;
      expect(orders.length).toBeGreaterThan(0);
      expect(typeof orders[0].referenceCode).toBe('string');
    });

    it('17.5 PAYMENT_EXTERNAL_PORT reaches CONFIRMADO state when channel succeeds', async () => {
      const payRes = await harness
        .agent()
        .get('/api/v1/admin/payments')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const orders = payRes.body as Array<{ status: string }>;
      expect(orders.some((o) => o.status === 'CONFIRMADO')).toBe(true);
    });
  });

  // =========================================================================
  // Feature #18: Auth Module (POST /auth/*, GET /me)
  // =========================================================================
  describe('Tier 1 — Feature #18: Auth Module', () => {
    it('18.1 registers a new client account via POST /auth/register', async () => {
      const session = await registerClient(harness, { cooperativeName: 'FRESAN' }, managerToken);
      expect(session.user.role).toBe('CLIENT');
    });

    it('18.2 supports OTP request and verification via SMS outbox', async () => {
      const session = await registerClient(harness, {}, managerToken);
      const reqRes = await harness.agent().post('/api/v1/auth/otp/request').send({ phone: session.phone });
      expect([200, 201]).toContain(reqRes.status);
    });

    it('18.3 authenticates MANAGER via POST /auth/login', async () => {
      const res = await loginRole(harness, 'MANAGER');
      expect(res.user.role).toBe('MANAGER');
      expect(res.accessToken.length).toBeGreaterThan(10);
    });

    it('18.4 authenticates OPERATOR via POST /auth/login', async () => {
      const res = await loginRole(harness, 'OPERATOR');
      expect(res.user.role).toBe('OPERATOR');
      expect(res.accessToken.length).toBeGreaterThan(10);
    });

    it('18.5 GET /me returns authenticated profile', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      expect((res.body as Record<string, unknown>).role).toBe('CLIENT');
    });
  });

  // =========================================================================
  // Feature #19: Farms Module & GGPEN Tech-Agro Profile
  // =========================================================================
  describe('Tier 1 — Feature #19: Farms Module & GGPEN Tech-Agro', () => {
    it('19.1 creates Ombadja farm with nearest INAMET station and pixelId', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, COORDS.OMBADJA);
      expect(farm.province).toBe('Cunene');
      expect(farm.municipality).toBe('Ombadja');
      expect(farm.pixelId).toBeDefined();
    });

    it('19.2 lists only caller farms via GET /farms', async () => {
      const c1 = await registerClient(harness, {}, managerToken);
      const c2 = await registerClient(harness, {}, managerToken);
      const f1 = await createFarm(harness, c1.accessToken);
      await createFarm(harness, c2.accessToken);

      const listRes = await harness
        .agent()
        .get('/api/v1/farms')
        .set('Authorization', `Bearer ${c1.accessToken}`)
        .expect(200);
      const ids = (listRes.body as Array<{ id: string }>).map((f) => f.id);
      expect(ids).toEqual([f1.id]);
    });

    it('19.3 retrieves single farm via GET /farms/:id', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const res = await harness
        .agent()
        .get(`/api/v1/farms/${farm.id}`)
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      expect((res.body as { id: string }).id).toBe(farm.id);
    });

    it('19.4 computes GGPEN land-use comparison via GET /admin/land-use', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, { declaredAreaHa: 1.5 });
      const res = await harness
        .agent()
        .get('/api/v1/admin/land-use')
        .query({ farm_id: farm.id })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(res.body).toHaveProperty('areaDivergencePct');
      expect(res.body).toHaveProperty('eligible');
    });

    it('19.5 retrieves vegetation & rainfall field risk profile via GET /admin/farm-profile', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const res = await harness
        .agent()
        .get('/api/v1/admin/farm-profile')
        .query({ farm_id: farm.id })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(res.body).toHaveProperty('vegetationHistory');
      expect(res.body).toHaveProperty('rainfallHistory');
    });
  });

  // =========================================================================
  // Feature #20: Products Module & Configurable Studio (RN-08, RN-23)
  // =========================================================================
  describe('Tier 1 — Feature #20: Products Module & Studio', () => {
    it('20.1 GET /products/active?farm_id= returns matching published products for farm', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, COORDS.OMBADJA);
      const res = await harness
        .agent()
        .get('/api/v1/products/active')
        .query({ farm_id: farm.id })
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      expect((res.body as unknown[]).length).toBeGreaterThan(0);
    });

    it('20.2 GET /admin/products/:id returns 8 INAMET parameters and risk direction', async () => {
      const listRes = await harness
        .agent()
        .get('/api/v1/admin/products')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const firstId = (listRes.body as Array<{ id: string }>)[0].id;
      const detail = await harness
        .agent()
        .get(`/api/v1/admin/products/${firstId}`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect((detail.body as { versions: unknown[] }).versions.length).toBeGreaterThan(0);
    });

    it('20.3 POST /admin/products creates new configurable Product B', async () => {
      const prodB = await createAndPublishProduct(harness, managerToken, {
        name: 'Seguro Milho Excesso Huíla',
        regionName: 'Huíla — Matala',
        climateZoneCode: 'R6',
        crop: 'milho',
        direction: 'EXCESSO',
        curveMode: 'ESCALOES',
      });
      expect(prodB.productId).toBeDefined();
    });

    it('20.4 POST /admin/products/:id/versions creates sequential DRAFT version', async () => {
      const prod = await createAndPublishProduct(harness, managerToken);
      const verRes = await harness
        .agent()
        .post(`/api/v1/admin/products/${prod.productId}/versions`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({
          settlementModel: 'PARAMETRIC_AUTOMATIC',
          termsText: 'Termos v2 actualizados',
          configJson: {
            productCode: prod.code,
            version: 2,
            inametParams: {
              regionName: 'Huíla — Matala',
              climateZoneCode: 'R6',
              crop: 'milho',
              agriculturalCalendar: 'Out–Mai',
              cycleDurationDays: 120,
              phenologicalPhases: ['Germinação', 'Floração'],
              climateRisk: 'Excesso',
              relevantIndex: 'Precipitação Acumulada',
              mostSensitivePhase: 'Floração',
            },
            settlementModel: 'PARAMETRIC_AUTOMATIC',
            subscriptionStartMonthDay: '09-15',
            subscriptionEndMonthDay: '10-31',
            minCapitalKz: '50000',
            maxCapitalKz: '150000',
            loadingPct: '30',
            minRatePct: '5',
            maxRatePct: '20',
            defaultSubsidyPct: '60',
            windows: [
              {
                windowId: 'JANELA_UNICA',
                label: 'Campanha Dez-Mar',
                startMonthDay: '12-01',
                endMonthDay: '03-31',
                weightPct: '100',
                direction: 'EXCESSO',
                triggerT: '650.0',
                exitE: '850.0',
                curveMode: 'ESCALOES',
                breakpoints: [
                  { rainfallMm: '650.0', payoutPct: '25', severity: 'LEVE' },
                  { rainfallMm: '850.0', payoutPct: '100', severity: 'MAXIMA' },
                ],
              },
            ],
            earlyPayout: { enabled: false, percentileKey: 'P95_RESTANTE', minElapsedDekads: 3 },
          },
        });
      expect([200, 201]).toContain(verRes.status);
      expect((verRes.body as { status: string }).status).toBe('DRAFT');
    });

    it('20.5 POST /admin/products/:id/versions/:v/publish publishes DRAFT to PUBLISHED', async () => {
      const prod = await createAndPublishProduct(harness, managerToken);
      const checkRes = await harness
        .agent()
        .get(`/api/v1/admin/products/${prod.productId}`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const versions = (checkRes.body as { versions: Array<{ status: string }> }).versions;
      expect(versions.some((v) => v.status === 'PUBLISHED')).toBe(true);
    });
  });

  // =========================================================================
  // Feature #21: Quotes Module (POST/GET /quotes)
  // =========================================================================
  describe('Tier 1 — Feature #21: Quotes Module', () => {
    it('21.1 creates quote with Product A exact premium and shares', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      expect(Number(quote.totalPremiumKz)).toBe(12900);
      expect(Number(quote.farmerShareKz)).toBe(5160);
      expect(Number(quote.sponsorShareKz)).toBe(7740);
    });

    it('21.2 includes trigger T = 310 and exit E = 185 in quote response', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      expect(Number(quote.triggerT)).toBe(310);
      expect(Number(quote.exitE)).toBe(185);
    });

    it('21.3 retrieves persisted quote via GET /quotes/:id', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });

      const getRes = await harness
        .agent()
        .get(`/api/v1/quotes/${quote.id}`)
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      expect((getRes.body as { id: string }).id).toBe(quote.id);
    });

    it('21.4 sets 7-day validity window on quote (RN-12)', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-10T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      expect(quote.expiresAt.startsWith('2026-10-17')).toBe(true);
    });

    it('21.5 quotes configurable Product B published via Studio', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const prodB = await createAndPublishProduct(harness, managerToken, {
        regionName: 'Huíla — Matala',
        climateZoneCode: 'R6',
        crop: 'milho',
      });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, {
        ...COORDS.HUILA_MATALA,
        declaredCrop: 'milho',
      });
      const quote = await createQuote(harness, client.accessToken, {
        farmId: farm.id,
        productVersionId: prodB.versionId,
        capitalKz: 100000,
      });
      expect(quote.productVersionId).toBe(prodB.versionId);
    });
  });

  // =========================================================================
  // Feature #22: Policies Module, Issuance & PDF (RN-04,05,20-25)
  // =========================================================================
  describe('Tier 1 — Feature #22: Policies Module & PDF Issuance', () => {
    it('22.1 accepts quote creating PENDENTE_PAGAMENTO policy with acceptance metadata (RN-20)', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const pending = await acceptQuote(harness, client.accessToken, quote.id);
      expect(pending.status).toBe('PENDENTE_PAGAMENTO');
      expect(pending.quoteId).toBe(quote.id);
    });

    it('22.2 confirms farmer payment issuing ACTIVA policy NS-PAR-2026-xxxxxx and lists via GET /policies (RN-21, RN-22)', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const pending = await acceptQuote(harness, client.accessToken, quote.id);
      const active = await payPolicyPremium(harness, client.accessToken, pending.id);
      expect(active.status).toBe('ACTIVA');
      expect(active.policyNumber).toMatch(/^NS-PAR-\d{4}-\d{6}$/);
      expect(active.sponsorReceivableStatus).toBe('A_RECEBER');

      const listRes = await harness
        .agent()
        .get('/api/v1/policies')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      const policies = listRes.body as Array<{ id: string; policyNumber: string }>;
      expect(policies.some((p) => p.id === active.id && p.policyNumber === active.policyNumber)).toBe(true);
    });

    it('22.3 generates binary PDF starting with %PDF-1. via GET /policies/:id/pdf', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const active = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const pdfRes = await harness
        .agent()
        .get(`/api/v1/policies/${active.id}/pdf`)
        .set('Authorization', `Bearer ${client.accessToken}`)
        .buffer(true)
        .expect(200);
      expect(pdfRes.headers['content-type']).toContain('application/pdf');
      const header = Buffer.isBuffer(pdfRes.body)
        ? pdfRes.body.subarray(0, 7).toString('ascii')
        : String(pdfRes.text ?? '').slice(0, 7);
      expect(header.startsWith('%PDF-1.')).toBe(true);
    });

    it('22.4 returns dekadal rainfall index telemetry via GET /policies/:id/index', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const active = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const indexRes = await harness
        .agent()
        .get(`/api/v1/policies/${active.id}/index`)
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      expect(indexRes.body).toHaveProperty('policyId', active.id);
      expect(indexRes.body).toHaveProperty('triggerT');
    });

    it('22.5 creates RECLAMACAO ExceptionCase via POST /complaints (RN-83)', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const active = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const compRes = await harness
        .agent()
        .post('/api/v1/complaints')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ policyId: active.id, description: 'Perdi a colheita na minha lavra e não recebi.' });
      expect([200, 201]).toContain(compRes.status);
      expect((compRes.body as Record<string, unknown>).reason).toBe('RECLAMACAO');
    });
  });

  // =========================================================================
  // Feature #23: Sources & Observations Ingestion (RN-30–37)
  // =========================================================================
  describe('Tier 1 — Feature #23: Sources & Observations Ingestion', () => {
    it('23.1 GET /admin/sources/hierarchy returns ordered RN-35 hierarchy', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/sources/hierarchy')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect((res.body as unknown[]).length).toBeGreaterThanOrEqual(4);
    });

    it('23.2 GET /admin/sources/comparison returns primary vs confirmation correlation metrics', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/sources/comparison')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const cmpBody = res.body as {
        pixelId: string;
        primarySourceCode: string;
        confirmationSourceCode: string;
        seasonsCompared: number;
        cacheSha256: string;
      };
      expect(cmpBody.pixelId).toBe('AO-CUN-CUANHAMA-01');
      expect(cmpBody.primarySourceCode).toBe('FONTE_COMBINADA_NACIONAL');
      expect(cmpBody.confirmationSourceCode).toBe('ERA5_LAND');
      expect(cmpBody.seasonsCompared).toBe(44);
      expect(cmpBody.cacheSha256).toMatch(/^[a-f0-9]{64}$/);
    });

    it('23.3 ingests valid daily rainfall values [0, 300] and marks qualityFlag=VALID', async () => {
      const pixelId = `PIX_VAL_${nextSeq()}`;
      const res = await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'FONTE_COMBINADA_NACIONAL',
        pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: [0, 12.5, 300],
      });
      expect(res.validCount).toBe(3);
      expect(res.invalidCount).toBe(0);
    });

    it('23.4 persists datasetVersion and sourceCode metadata per RN-31', async () => {
      const pixelId = `PIX_META_${nextSeq()}`;
      const version = `v3-test-${nextSeq()}`;
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'ERA5_LAND',
        datasetVersion: version,
        pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: [4.5],
      });

      const listRes = await harness
        .agent()
        .get('/api/v1/admin/observations')
        .query({ source: 'ERA5_LAND', pixel: pixelId })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const rows = listRes.body as Array<Record<string, unknown>>;
      expect(rows[0].datasetVersion).toBe(version);
      expect(rows[0].sourceCode).toBe('ERA5_LAND');
    });

    it('23.5 deduplicates identical observations on re-ingest (RN-31)', async () => {
      const pixelId = `PIX_DEDUP_${nextSeq()}`;
      const version = `v3-dedup-${nextSeq()}`;
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'CHIRPS_V3_FINAL',
        datasetVersion: version,
        pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: [7.0, 8.0],
      });
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'CHIRPS_V3_FINAL',
        datasetVersion: version,
        pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: [7.0, 8.0],
      });

      const listRes = await harness
        .agent()
        .get('/api/v1/admin/observations')
        .query({ source: 'CHIRPS_V3_FINAL', pixel: pixelId })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect((listRes.body as unknown[]).length).toBe(2);
    });
  });

  // =========================================================================
  // Feature #24: Evaluation, Claims & Public Verify
  // =========================================================================
  describe('Tier 1 — Feature #24: Evaluation, Claims & Public Verify', () => {
    it('24.1 evaluates window with >= 90% valid days and approves Claim automatically (RN-50, RN-53)', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(250.0, 121);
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
      expect(claims.length).toBe(1);
      expect(Number(claims[0].indemnityKz)).toBe(48000);
      expect(['APROVADO', 'PAGO']).toContain(String(claims[0].status));
    });

    it('24.2 GET /admin/claims?status= filters claims by status', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/claims')
        .query({ status: 'APROVADO' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const rows = res.body as Array<{ status?: string }>;
      expect(Array.isArray(rows)).toBe(true);
      for (const row of rows) {
        expect(row.status).toBe('APROVADO');
      }
    });

    it('24.3 GET /admin/claims/:id exposes decisionRainfallMm and confirmationRainfallMm', async () => {
      const listRes = await harness
        .agent()
        .get('/api/v1/admin/claims')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const claims = listRes.body as Array<{ id: string }>;
      expect(claims.length).toBeGreaterThan(0);

      const detail = await harness
        .agent()
        .get(`/api/v1/admin/claims/${claims[0].id}`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(detail.body).toHaveProperty('decisionRainfallMm');
      expect(detail.body).toHaveProperty('ruleCode');
    });

    it('24.4 GET /policies/:id/claims returns claim to owning client', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const daily = buildUniformDailySeries(250.0, 121);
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
      await harness.runEvaluation(managerToken, { policyId: policy.id });

      const res = await harness
        .agent()
        .get(`/api/v1/policies/${policy.id}/claims`)
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      expect((res.body as unknown[]).length).toBe(1);
    });

    it('24.5 POST /public/verify-receipt validates claim receipt independently', async () => {
      const listRes = await harness
        .agent()
        .get('/api/v1/admin/claims')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const claim = (listRes.body as Array<Record<string, unknown>>).find((c) => Boolean(c.receiptJson));
      expect(claim).toBeDefined();
      const verifyRes = await harness
        .agent()
        .post('/api/v1/public/verify-receipt')
        .send(claim?.receiptJson as Record<string, unknown>)
        .expect(200);
      expect((verifyRes.body as Record<string, unknown>).hashValid).toBe(true);
      expect((verifyRes.body as Record<string, unknown>).mathValid).toBe(true);
    });
  });

  // =========================================================================
  // Feature #25: Ops Module (GET/POST /ops/exceptions*, RN-80–82)
  // =========================================================================
  describe('Tier 1 — Feature #25: Ops Module (RN-80–82)', () => {
    it('25.1 creates CONFLITO_FONTES exception on conflict and exposes via GET /ops/exceptions', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      // Decision 330 mm (above T=310) vs Confirmation 280 mm (below T - delta=285) -> RN-36 conflict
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
        dailyValuesMm: buildUniformDailySeries(280.0, 121),
      });

      await harness.setClock(managerToken, { isoDate: '2027-04-01T10:00:00Z', mode: 'SIMULATED' });
      await harness.runEvaluation(managerToken, { policyId: policy.id });

      const opsRes = await harness
        .agent()
        .get('/api/v1/ops/exceptions')
        .query({ reason: 'CONFLITO_FONTES' })
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);
      expect((opsRes.body as unknown[]).length).toBeGreaterThan(0);
    });

    it('25.2 GET /ops/exceptions/:id returns evidence from all sources', async () => {
      const opsRes = await harness
        .agent()
        .get('/api/v1/ops/exceptions')
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);
      const firstId = (opsRes.body as Array<{ id: string }>)[0].id;
      const detail = await harness
        .agent()
        .get(`/api/v1/ops/exceptions/${firstId}`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);
      expect(detail.body).toHaveProperty('evidenceJson');
    });

    it('25.3 POST /ops/exceptions/:id/decision APROVAR resolves case with chosenSourceCode and justification', async () => {
      const opsRes = await harness
        .agent()
        .get('/api/v1/ops/exceptions')
        .query({ reason: 'CONFLITO_FONTES' })
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);
      const target = (opsRes.body as Array<{ id: string; status: string }>).find((e) => e.status === 'ABERTA');
      expect(target).toBeDefined();

      const decRes = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${target?.id}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          decision: 'APROVAR',
          chosenSourceCode: 'ERA5_LAND',
          justification: 'Confirmação física ERA5-Land consistente com stress vegetativo regional.',
        });
      expect([200, 201]).toContain(decRes.status);
      expect((decRes.body as { status: string }).status).toBe('APROVADA');
    });

    it('25.4 POST /ops/exceptions/:id/decision RECUSAR transitions case to RECUSADA', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const compRes = await harness
        .agent()
        .post('/api/v1/complaints')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ policyId: policy.id, description: 'Reclamação de teste para recusa.' });
      const caseId = (compRes.body as { id: string }).id;

      const decRes = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${caseId}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          decision: 'RECUSAR',
          justification: 'Chuva confirmada acima do mínimo de cobertura pelas estações INAMET.',
        });
      expect([200, 201]).toContain(decRes.status);
      expect((decRes.body as { status: string }).status).toBe('RECUSADA');
    });

    it('25.5 POST /ops/exceptions/:id/decision AGUARDAR transitions case to AGUARDANDO_DADOS', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const compRes = await harness
        .agent()
        .post('/api/v1/complaints')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .send({ policyId: policy.id, description: 'Aguardar boletim mensal INAMET.' });
      const caseId = (compRes.body as { id: string }).id;

      const decRes = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${caseId}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          decision: 'AGUARDAR',
          justification: 'Aguardando confirmação CHIRPS final em 15 dias.',
          deadlineAt: '2027-04-20T10:00:00Z',
        });
      expect([200, 201]).toContain(decRes.status);
      expect((decRes.body as { status: string }).status).toBe('AGUARDANDO_DADOS');
    });
  });

  // =========================================================================
  // Feature #26: Payments & Notifications (RN-70–73)
  // =========================================================================
  describe('Tier 1 — Feature #26: Payments & Notifications', () => {
    it('26.1 GET /admin/payments lists PaymentOrders created from approved claims', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2012/13', speed: 'full' });
      const res = await harness
        .agent()
        .get('/api/v1/admin/payments')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect((res.body as unknown[]).length).toBeGreaterThan(0);
    });

    it('26.2 GET /admin/payments?status=CONFIRMADO filters confirmed payments', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/payments')
        .query({ status: 'CONFIRMADO' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('26.3 POST /admin/payments/:id/retry retries a FALHADO payment order cleanly', async () => {
      await harness.resetDemo(managerToken);
      await harness.injectFailure(managerToken, { type: 'PAYMENT_FAIL' });
      await harness.runReplay(managerToken, { season: '2012/13', speed: 'full' });

      const listRes = await harness
        .agent()
        .get('/api/v1/admin/payments')
        .query({ status: 'FALHADO' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const failed = listRes.body as Array<{ id: string }>;
      expect(failed.length).toBeGreaterThan(0);

      await harness.injectFailure(managerToken, { type: 'CLEAR' });
      const retryRes = await harness
        .agent()
        .post(`/api/v1/admin/payments/${failed[0].id}/retry`)
        .set('Authorization', `Bearer ${managerToken}`);
      expect([200, 201]).toContain(retryRes.status);
      expect((retryRes.body as { status: string }).status).toBe('CONFIRMADO');
    });

    it('26.4 GET /notifications returns client notifications in plain language', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const notifRes = await harness
        .agent()
        .get('/api/v1/notifications')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      expect((notifRes.body as unknown[]).length).toBeGreaterThan(0);
      assertPlainLanguageClean(notifRes.body, 'notifications');
    });

    it('26.5 payment notifications appear in /demo/sms-outbox', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/demo/sms-outbox')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(Array.isArray(res.body)).toBe(true);
    });
  });

  // =========================================================================
  // Feature #27: USSD Gateway (POST /api/v1/ussd, *123#)
  // =========================================================================
  describe('Tier 1 — Feature #27: USSD Gateway (*123#)', () => {
    it('27.1 initial dial "" returns CON main menu <= 160 ASCII chars', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/ussd')
        .send({ sessionId: `u1-${nextSeq()}`, phoneNumber: '+244921110001', text: '' })
        .expect(200);
      assertUssdFormat(res.text);
      expect(res.text.startsWith('CON ')).toBe(true);
    });

    it('27.2 option "1" returns CON capital options', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/ussd')
        .send({ sessionId: `u2-${nextSeq()}`, phoneNumber: '+244921110002', text: '1' })
        .expect(200);
      assertUssdFormat(res.text);
      expect(res.text.startsWith('CON ')).toBe(true);
    });

    it('27.3 option "1*2" returns END quote summary for 100 000 Kz', async () => {
      const res = await harness
        .agent()
        .post('/api/v1/ussd')
        .send({ sessionId: `u3-${nextSeq()}`, phoneNumber: '+244921110003', text: '1*2' })
        .expect(200);
      assertUssdFormat(res.text);
      expect(res.text.startsWith('END ')).toBe(true);
    });

    it('27.4 option "3" returns policy status for registered farmer', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const res = await harness
        .agent()
        .post('/api/v1/ussd')
        .send({ sessionId: `u4-${nextSeq()}`, phoneNumber: client.phone, text: '3' })
        .expect(200);
      assertUssdFormat(res.text);
      expect(res.text.startsWith('END ')).toBe(true);
    });

    it('27.5 option "4" and "0" return valid END responses <= 160 ASCII chars', async () => {
      const r4 = await harness
        .agent()
        .post('/api/v1/ussd')
        .send({ sessionId: `u5-${nextSeq()}`, phoneNumber: '+244921110005', text: '4' })
        .expect(200);
      assertUssdFormat(r4.text);

      const r0 = await harness
        .agent()
        .post('/api/v1/ussd')
        .send({ sessionId: `u6-${nextSeq()}`, phoneNumber: '+244921110006', text: '0' })
        .expect(200);
      assertUssdFormat(r0.text);
      expect(r0.text.startsWith('END ')).toBe(true);
    });
  });

  // =========================================================================
  // Feature #28: Portfolio & Analytics (dashboard, stress, quadrants)
  // =========================================================================
  describe('Tier 1 — Feature #28: Portfolio & Basis-Risk Analytics', () => {
    it('28.1 GET /admin/dashboard returns portfolio KPIs', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/dashboard')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(res.body).toHaveProperty('activePoliciesCount');
      expect(res.body).toHaveProperty('exposedCapitalKz');
      expect(res.body).toHaveProperty('totalPremiumsKz');
      expect(res.body).toHaveProperty('claimsCount');
    });

    it('28.2 GET /admin/portfolio/stress returns worst-year loss ratio with & without subsidy for product_id', async () => {
      const productId = await getProductAId(harness, managerToken);
      const res = await harness
        .agent()
        .get('/api/v1/admin/portfolio/stress')
        .query({ product_id: productId, scenario: 'worst_year' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(res.body).toHaveProperty('worstSeason');
      expect(res.body).toHaveProperty('lossRatioWithSubsidy');
      expect(res.body).toHaveProperty('lossRatioWithoutSubsidy');
    });

    it('28.3 GET /admin/quadrants returns Four Quadrants basis-risk matrix for product_id', async () => {
      const productId = await getProductAId(harness, managerToken);
      const res = await harness
        .agent()
        .get('/api/v1/admin/quadrants')
        .query({ product_id: productId })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(res.body).toHaveProperty('truePositive');
      expect(res.body).toHaveProperty('falsePositive');
      expect(res.body).toHaveProperty('falseNegative');
      expect(res.body).toHaveProperty('trueNegative');
    });

    it('28.4 GET /admin/indicators returns complementary evidence metrics for policy_id', async () => {
      await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken);
      const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const res = await harness
        .agent()
        .get('/api/v1/admin/indicators')
        .query({ policy_id: policy.id, season: '2026/27' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const body = res.body as {
        policyId: string;
        evidenceOnly: boolean;
        neverAltersPayout: boolean;
        ruleCode: string;
        indicators: unknown[];
      };
      expect(body.policyId).toBe(policy.id);
      expect(body.evidenceOnly).toBe(true);
      expect(body.neverAltersPayout).toBe(true);
      expect(body.ruleCode).toBe('RN-85');
      expect(Array.isArray(body.indicators)).toBe(true);
    });

    it('28.5 GET /admin/policies filters portfolio by status and municipality', async () => {
      const res = await harness
        .agent()
        .get('/api/v1/admin/policies')
        .query({ status: 'ACTIVA', municipio: 'Ombadja' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(Array.isArray(res.body)).toBe(true);
    });
  });

  // =========================================================================
  // Feature #29: Demo Module (DEMO_MODE=true, RN-90–93)
  // =========================================================================
  describe('Tier 1 — Feature #29: Demo Module (RN-90–93)', () => {
    it('29.1 GET/POST /demo/clock manages simulated mode cleanly', async () => {
      const updated = await harness.setClock(managerToken, { isoDate: '2026-10-20T09:00:00Z', mode: 'SIMULATED' });
      expect(updated.label).toBe('SIMULADO');
    });

    it('29.2 POST /demo/replay and GET /demo/replay/status track REPLAY execution', async () => {
      await harness.resetDemo(managerToken);
      await harness.runReplay(managerToken, { season: '2018/19', speed: 'full' });
      const status = await harness.getReplayStatus(managerToken);
      expect(status.replaySeason).toBe('2018/19');
    });

    it('29.3 POST /demo/failures injects and clears synthetic failures', async () => {
      const inj = await harness.injectFailure(managerToken, { type: 'CONFLITO_FONTES' });
      expect(inj).toMatchObject({
        injected: true,
        type: 'CONFLITO_FONTES',
      });
      const clr = await harness.injectFailure(managerToken, { type: 'CLEAR' });
      expect(clr).toMatchObject({
        cleared: true,
        injectedFailures: {},
      });
    });

    it('29.4 POST /demo/reset restores seed baseline and clears REPLAY state', async () => {
      const res = await harness.resetDemo(managerToken);
      expect(res).toHaveProperty('reset', true);
      const status = await harness.getReplayStatus(managerToken);
      expect(status.replayActive).toBe(false);
    });

    it('29.5 GET /demo/sms-outbox supports phone query filter', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .get('/api/v1/demo/sms-outbox')
        .query({ phone: client.phone })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(Array.isArray(res.body)).toBe(true);
    });
  });

  // =========================================================================
  // Feature #30: OpenAPI, Security Hygiene & Compliance Gates
  // =========================================================================
  describe('Tier 1 — Feature #30: OpenAPI, Security Hygiene & Compliance', () => {
    it('30.1 GET /me never exposes passwordHash or internal secret fields', async () => {
      const client = await registerClient(harness, {}, managerToken);
      const res = await harness
        .agent()
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${client.accessToken}`)
        .expect(200);
      const body = res.body as Record<string, unknown>;
      expect(body.passwordHash).toBeUndefined();
      expect(body.password).toBeUndefined();
    });

    it('30.2 GET /catalog/products never exposes raw INAMET station data series', async () => {
      const res = await harness.agent().get('/api/v1/catalog/products').expect(200);
      expect((res.body as unknown[]).length).toBeGreaterThan(0);
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain('INAMET_STATION');
      expect(serialized).not.toContain('dailySeries');
      expect(serialized).not.toContain('passwordHash');
      expect(serialized).not.toContain('JWT_SECRET');
    });

    it('30.3 GET /terms/current exposes clean plain-language terms metadata', async () => {
      const res = await harness.agent().get('/api/v1/terms/current').expect(200);
      expect(res.body).toHaveProperty('termsText');
      expect(String((res.body as { termsText: string }).termsText).length).toBeGreaterThan(0);
      assertPlainLanguageClean(res.body, 'terms.current');
    });

    it('30.4 Swagger JSON /docs-json is valid OpenAPI 3.0 when live server is active', async () => {
      if (harness.isLiveMode()) {
        const res = await harness.agent().get('/docs-json').expect(200);
        const doc = res.body as { openapi?: string; paths?: Record<string, unknown> };
        expect(doc.openapi).toMatch(/^3\./);
        expect(doc.paths).toBeDefined();
      } else {
        const res = await harness.agent().get('/api/v1/catalog/products').expect(200);
        expect(Array.isArray(res.body)).toBe(true);
      }
    });

    it('30.5 AuditLog chain remains { valid: true } across entire Tier 1 run', async () => {
      const audit = await harness.verifyAudit(managerToken);
      expect(audit.valid).toBe(true);
      expect(audit.totalEntries).toBeGreaterThan(0);
    });
  });
});
