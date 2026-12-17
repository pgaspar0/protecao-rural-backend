import { ValidationPipe } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import request from 'supertest';
import { RuleExceptionFilter } from '../../src/common/filters/rule-exception.filter';
import { AuthController } from '../../src/modules/auth/auth.controller';
import { AuthService } from '../../src/modules/auth/auth.service';
import {
  acceptAndPayPolicy,
  assertPlainLanguageClean,
  assertRuleError,
  assertUssdFormat,
  buildUniformDailySeries,
  COORDS,
  createFarm,
  createQuote,
  ingestDailyObservations,
  loginRole,
  nextSeq,
  PRODUCT_A_REFERENCE,
  registerClient,
  uniqueDocumentId,
  uniqueEmail,
  uniquePhone,
} from '../helpers/auth-and-assertions';
import { createE2EHarness, E2EHarness } from '../helpers/harness';

jest.setTimeout(120_000);

describe('Tier 5 — Adversarial Hardening, Concurrency, Auth/IDOR, USSD, OpenAPI & Ops (M6 Phase 2)', () => {
  let harness: E2EHarness;
  let prisma: PrismaClient;
  let managerToken: string;
  let operatorToken: string;

  beforeAll(async () => {
    harness = await createE2EHarness();
    const dbUrl =
      process.env.DATABASE_URL ||
      'postgresql://nossa:nossa_dev_password@localhost:5433/nossa_rural?schema=public';
    prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    await prisma.$connect();

    const mgr = await loginRole(harness, 'MANAGER');
    managerToken = mgr.accessToken;
    const op = await loginRole(harness, 'OPERATOR');
    operatorToken = op.accessToken;

    await harness.resetDemo(managerToken);
  });

  afterAll(async () => {
    if (harness && managerToken) {
      await harness.resetDemo(managerToken).catch(() => undefined);
    }
    if (prisma) {
      await prisma.$disconnect().catch(() => undefined);
    }
    if (harness) {
      await harness.close();
    }
  });

  // =========================================================================
  // 1. Isolated ThrottlerGuard 429 Suite (without weakening AppModule/harness)
  // =========================================================================
  describe('T5.1 Isolated ThrottlerGuard 429 Enforcement (RN-SECURITY)', () => {
    it('returns 429 RATE_LIMIT_EXCEEDED on the 4th request across all 4 auth endpoints', async () => {
      const mockAuthService = {
        register: jest.fn().mockResolvedValue({ user: { id: 'u-1', role: 'CLIENT' } }),
        requestOtp: jest.fn().mockResolvedValue({ sent: true, expiresAt: '2026-10-15T10:10:00.000Z' }),
        verifyOtp: jest.fn().mockResolvedValue({ accessToken: 'tok', user: { id: 'u-1', role: 'CLIENT' } }),
        login: jest.fn().mockResolvedValue({ accessToken: 'tok', user: { id: 'u-1', role: 'MANAGER' } }),
        getProfile: jest.fn().mockResolvedValue({ id: 'u-1', role: 'CLIENT' }),
      };

      const mod = await Test.createTestingModule({
        imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 3 }])],
        controllers: [AuthController],
        providers: [
          { provide: AuthService, useValue: mockAuthService },
          { provide: APP_FILTER, useClass: RuleExceptionFilter },
        ],
      }).compile();

      const app = mod.createNestApplication();
      app.setGlobalPrefix('api/v1');
      app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
      await app.init();

      try {
        const endpoints: Array<{ path: string; body: Record<string, unknown> }> = [
          {
            path: '/api/v1/auth/register',
            body: { name: 'Throttle User', phone: '+244923111222', documentId: '004500001CN041' },
          },
          {
            path: '/api/v1/auth/otp/request',
            body: { phone: '+244923111222' },
          },
          {
            path: '/api/v1/auth/otp/verify',
            body: { phone: '+244923111222', code: '123456' },
          },
          {
            path: '/api/v1/auth/login',
            body: { email: 'gestor@nossa.ao', password: 'Password123!' },
          },
        ];

        for (const ep of endpoints) {
          const statuses: number[] = [];
          for (let i = 0; i < 4; i += 1) {
            const res = await request(app.getHttpServer()).post(ep.path).send(ep.body);
            statuses.push(res.status);
            if (i < 3) {
              expect(res.status).not.toBe(429);
            } else {
              assertRuleError(res, 429, 'RN-SECURITY');
              expect(res.body.code).toBe('RATE_LIMIT_EXCEEDED');
            }
          }
          expect(statuses[3]).toBe(429);
        }
      } finally {
        await app.close();
      }
    });
  });

  // =========================================================================
  // 2. Invalid JWT Claims & Revoked/Deleted User Guard Hardening
  // =========================================================================
  describe('T5.2 JWT Claims & DB Active-User Guard (RN-AUTH)', () => {
    const jwtSecret =
      process.env.JWT_SECRET || 'dev-only-jwt-secret-change-before-prod';
    const jwt = new JwtService({ secret: jwtSecret });

    it('rejects tampered, expired, missing-sub, and unknown-role SUPERADMIN JWTs with 401 RN-AUTH', async () => {
      const validToken = await jwt.signAsync({ sub: 'some-id', role: 'CLIENT' });
      const tampered = `${validToken.slice(0, -4)}zzzz`;
      const expired = await jwt.signAsync(
        { sub: 'some-id', role: 'CLIENT' },
        { expiresIn: -60 },
      );
      const missingSub = await jwt.signAsync({ role: 'CLIENT' });
      const unknownRole = await jwt.signAsync({ sub: 'some-id', role: 'SUPERADMIN' });

      for (const tok of [tampered, expired, missingSub, unknownRole]) {
        const meRes = await harness
          .agent()
          .get('/api/v1/me')
          .set('Authorization', `Bearer ${tok}`);
        assertRuleError(meRes, 401, 'RN-AUTH');

        const activeRes = await harness
          .agent()
          .get('/api/v1/products/active')
          .set('Authorization', `Bearer ${tok}`);
        assertRuleError(activeRes, 401, 'RN-AUTH');
      }
    });

    it('rejects valid JWTs for deactivated (isActive=false) and deleted users on /me, /products/active, and /admin/dashboard', async () => {
      const tempClient = await registerClient(harness, {}, managerToken);
      const tempClientToken = tempClient.accessToken;

      const meOk = await harness
        .agent()
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${tempClientToken}`);
      expect(meOk.status).toBe(200);

      // Deactivate user in DB
      await prisma.user.update({
        where: { id: tempClient.user.id },
        data: { isActive: false },
      });

      const meDeactivated = await harness
        .agent()
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${tempClientToken}`);
      assertRuleError(meDeactivated, 401, 'RN-AUTH');

      const prodDeactivated = await harness
        .agent()
        .get('/api/v1/products/active')
        .set('Authorization', `Bearer ${tempClientToken}`);
      assertRuleError(prodDeactivated, 401, 'RN-AUTH');

      // Non-existent / deleted MANAGER token must be rejected on /admin/dashboard
      const deletedManagerToken = await jwt.signAsync({
        sub: '00000000-0000-4000-8000-000000009999',
        role: 'MANAGER',
      });
      const dashDeleted = await harness
        .agent()
        .get('/api/v1/admin/dashboard')
        .set('Authorization', `Bearer ${deletedManagerToken}`);
      assertRuleError(dashDeleted, 401, 'RN-AUTH');
    });
  });

  // =========================================================================
  // 3. Exhaustive Cross-Tenant IDOR & /demo/sms-outbox RBAC
  // =========================================================================
  describe('T5.3 Exhaustive Cross-Tenant IDOR & Demo RBAC (RN-AUTH)', () => {
    it('blocks CLIENT B from accessing any CLIENT A farm/quote/policy/complaint and blocks CLIENT on /demo/sms-outbox', async () => {
      await harness.setClock(managerToken, {
        isoDate: '2026-10-15T10:00:00Z',
        mode: 'SIMULATED',
      });

      const clientA = await registerClient(harness, {}, managerToken);
      const clientB = await registerClient(harness, {}, managerToken);

      const farmA = await createFarm(harness, clientA.accessToken);
      const quoteA = await createQuote(harness, clientA.accessToken, {
        farmId: farmA.id,
        capitalKz: PRODUCT_A_REFERENCE.capitalKz,
      });
      const policyA = await acceptAndPayPolicy(harness, clientA.accessToken, quoteA.id);

      const idorChecks: Array<Promise<request.Response>> = [
        harness
          .agent()
          .get(`/api/v1/farms/${farmA.id}`)
          .set('Authorization', `Bearer ${clientB.accessToken}`),
        harness
          .agent()
          .get('/api/v1/products/active')
          .query({ farm_id: farmA.id })
          .set('Authorization', `Bearer ${clientB.accessToken}`),
        harness
          .agent()
          .post('/api/v1/quotes')
          .set('Authorization', `Bearer ${clientB.accessToken}`)
          .send({ farmId: farmA.id, capitalKz: 100000 }),
        harness
          .agent()
          .get(`/api/v1/quotes/${quoteA.id}`)
          .set('Authorization', `Bearer ${clientB.accessToken}`),
        harness
          .agent()
          .post(`/api/v1/quotes/${quoteA.id}/accept`)
          .set('Authorization', `Bearer ${clientB.accessToken}`)
          .send({ acceptedTermsVersion: 'v1.0' }),
        harness
          .agent()
          .post(`/api/v1/policies/${policyA.id}/premium-payment`)
          .set('Authorization', `Bearer ${clientB.accessToken}`)
          .send({ channel: 'SIMULATED_PAY' }),
        harness
          .agent()
          .get(`/api/v1/policies/${policyA.id}`)
          .set('Authorization', `Bearer ${clientB.accessToken}`),
        harness
          .agent()
          .get(`/api/v1/policies/${policyA.id}/pdf`)
          .set('Authorization', `Bearer ${clientB.accessToken}`),
        harness
          .agent()
          .get(`/api/v1/policies/${policyA.id}/index`)
          .set('Authorization', `Bearer ${clientB.accessToken}`),
        harness
          .agent()
          .get(`/api/v1/policies/${policyA.id}/explanation`)
          .set('Authorization', `Bearer ${clientB.accessToken}`),
        harness
          .agent()
          .get(`/api/v1/policies/${policyA.id}/claims`)
          .set('Authorization', `Bearer ${clientB.accessToken}`),
        harness
          .agent()
          .post('/api/v1/complaints')
          .set('Authorization', `Bearer ${clientB.accessToken}`)
          .send({ policyId: policyA.id, description: 'Tentativa IDOR' }),
        harness
          .agent()
          .get('/api/v1/demo/sms-outbox')
          .set('Authorization', `Bearer ${clientB.accessToken}`),
      ];

      const responses = await Promise.all(idorChecks);
      for (const res of responses) {
        assertRuleError(res, 403, 'RN-AUTH');
      }
    });
  });

  // =========================================================================
  // 4. USSD Boundary, RN-89 Sanitization, 180s Expiry & REPLAY Isolation
  // =========================================================================
  describe('T5.4 USSD Session TTL, RN-89 Sanitization & REPLAY Isolation', () => {
    it('sanitizes 200-char non-ASCII + RN-89 farm names on 2*1, rejects expired 180s sessions, and isolates REPLAY in option 4', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, {
        isoDate: '2026-10-15T10:00:00Z',
        mode: 'SIMULATED',
      });

      const client = await registerClient(harness, {}, managerToken);
      const longDirtyName = `Lavra do Limiar São João 🌱 ${'A'.repeat(160)}`;
      await createFarm(harness, client.accessToken, {
        ...COORDS.OMBADJA,
        name: longDirtyName,
      });

      // 2*1 must succeed with clean ASCII <= 160 chars and zero RN-89 words in SMS
      const enrollRes = await harness
        .agent()
        .post('/api/v1/ussd')
        .send({
          sessionId: `ussd-san-${nextSeq()}`,
          phoneNumber: client.phone,
          text: '2*1',
        })
        .expect(200);
      assertUssdFormat(enrollRes.text);

      const smsRes = await harness
        .agent()
        .get('/api/v1/demo/sms-outbox')
        .query({ phone: client.phone })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const smsList = smsRes.body as Array<{ messageType?: string; summaryText?: string }>;
      const ussdSms = smsList.filter((m) => m.messageType === 'USSD_ENROLLMENT_REQUEST');
      expect(ussdSms.length).toBeGreaterThanOrEqual(1);
      assertPlainLanguageClean(ussdSms, 'T5.ussd-sms-outbox');

      // 180s session expiry check
      const ttlSession = `ussd-ttl-${nextSeq()}`;
      const smsCountBefore = ussdSms.length;
      await harness
        .agent()
        .post('/api/v1/ussd')
        .send({ sessionId: ttlSession, phoneNumber: client.phone, text: '1' })
        .expect(200);

      await harness.setClock(managerToken, {
        isoDate: '2026-10-15T10:03:05Z',
        mode: 'SIMULATED',
      });

      const expiredQuoteRes = await harness
        .agent()
        .post('/api/v1/ussd')
        .send({ sessionId: ttlSession, phoneNumber: client.phone, text: '1*1' })
        .expect(200);
      assertUssdFormat(expiredQuoteRes.text);
      expect(expiredQuoteRes.text).toContain('Sessao expirada');

      const ttlEnrollSession = `ussd-ttl-enroll-${nextSeq()}`;
      await harness
        .agent()
        .post('/api/v1/ussd')
        .send({ sessionId: ttlEnrollSession, phoneNumber: client.phone, text: '2' })
        .expect(200);
      await harness.setClock(managerToken, {
        isoDate: '2026-10-15T10:06:10Z',
        mode: 'SIMULATED',
      });
      const expiredEnrollRes = await harness
        .agent()
        .post('/api/v1/ussd')
        .send({ sessionId: ttlEnrollSession, phoneNumber: client.phone, text: '2*1' })
        .expect(200);
      assertUssdFormat(expiredEnrollRes.text);
      expect(expiredEnrollRes.text).toContain('Sessao expirada');

      const smsAfterRes = await harness
        .agent()
        .get('/api/v1/demo/sms-outbox')
        .query({ phone: client.phone })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const ussdSmsAfter = (smsAfterRes.body as Array<{ messageType?: string }>).filter(
        (m) => m.messageType === 'USSD_ENROLLMENT_REQUEST',
      );
      expect(ussdSmsAfter.length).toBe(smsCountBefore);

      // Run REPLAY 2018/19 (193.0 mm) and confirm option 4 does NOT leak 193.0 mm
      // (both for a normal client and for +244900000003 who owns the REPLAY policy)
      await harness.runReplay(managerToken, { season: '2018/19', speed: 'full' });
      for (const testPhone of [client.phone, '+244900000003']) {
        const opt4Res = await harness
          .agent()
          .post('/api/v1/ussd')
          .send({
            sessionId: `ussd-opt4-${nextSeq()}`,
            phoneNumber: testPhone,
            text: '4',
          })
          .expect(200);
        assertUssdFormat(opt4Res.text);
        expect(opt4Res.text).not.toContain('193.0');
      }
    });
  });

  // =========================================================================
  // 5. Prototype Lookup Hardening & ADVANCE 100% INVALID Observations
  // =========================================================================
  describe('T5.5 Prototype Lookup Hardening & ADVANCE RN-33 Guard', () => {
    it('rejects ?pixel=constructor, toString, and __proto__ on /admin/sources/comparison with 404 RN-36', async () => {
      for (const badPixel of ['constructor', 'toString', '__proto__']) {
        const res = await harness
          .agent()
          .get('/api/v1/admin/sources/comparison')
          .query({ pixel: badPixel })
          .set('Authorization', `Bearer ${managerToken}`);
        assertRuleError(res, 404, 'RN-36');
        expect(res.body.code).toBe('PIXEL_NOT_FOUND');
      }
    });

    it('opens DADOS_INSUFICIENTES (RN-33) and pays 0 Kz when ADVANCE observations are 100% INVALID', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, {
        isoDate: '2026-10-15T10:00:00Z',
        mode: 'SIMULATED',
      });

      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, COORDS.OMBADJA);
      const quote = await createQuote(harness, client.accessToken, {
        farmId: farm.id,
        capitalKz: 100000,
      });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      const datasetVersion = `t5-invalid-adv-${nextSeq()}`;
      try {
        // Ingest -5.0 mm (RN-32 marks all INVALID) for 82 days (2026-12-01..2027-02-20)
        const invalidIngest = await ingestDailyObservations(harness, managerToken, {
          sourceCode: 'FONTE_COMBINADA_NACIONAL',
          datasetVersion,
          pixelId: farm.pixelId,
          startDate: '2026-12-01',
          dailyValuesMm: new Array<number>(82).fill(-5.0),
          isSimulated: true,
        });
        expect(invalidIngest.invalidCount).toBe(82);
        expect(invalidIngest.validCount).toBe(0);

        await harness.setClock(managerToken, {
          isoDate: '2027-02-21T10:00:00Z',
          mode: 'SIMULATED',
        });

        const evalRes = await harness.runEvaluation(managerToken, {
          policyId: policy.id,
          settlementPhase: 'ADVANCE',
          dekadKey: '2027-02-D2',
        });
        expect(evalRes.claims).toEqual([]);
        const excs = evalRes.exceptions as Array<{ reason: string }>;
        expect(excs.some((e) => e.reason === 'DADOS_INSUFICIENTES')).toBe(true);

        const paymentsRes = await harness
          .agent()
          .get('/api/v1/admin/payments')
          .query({ policyId: policy.id })
          .set('Authorization', `Bearer ${managerToken}`)
          .expect(200);
        expect(paymentsRes.body).toEqual([]);
      } finally {
        await prisma.observation.deleteMany({ where: { datasetVersion } });
        await harness.resetDemo(managerToken);
      }
    });
  });

  // =========================================================================
  // 6. Concurrent Promise.all Races (RN-05, RN-22, RN-51, RN-70, AuditLog)
  // =========================================================================
  describe('T5.6 Concurrent Promise.all Races & Audit Integrity (RN-05, RN-22, RN-51, RN-70, RN-52)', () => {
    it('handles concurrent quote accept, premium payment, ADVANCE/FINAL evaluations, payment retry, and 8x audit writes without 500s', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, {
        isoDate: '2026-10-15T10:00:00Z',
        mode: 'SIMULATED',
      });

      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, COORDS.OMBADJA);
      const quote = await createQuote(harness, client.accessToken, {
        farmId: farm.id,
        capitalKz: 100000,
      });

      // 6a. Concurrent quote accept -> 1x 201, 1x 409
      const [acc1, acc2] = await Promise.all([
        harness
          .agent()
          .post(`/api/v1/quotes/${quote.id}/accept`)
          .set('Authorization', `Bearer ${client.accessToken}`)
          .send({ acceptedTermsVersion: 'v1.0', acceptBasisRisk: true }),
        harness
          .agent()
          .post(`/api/v1/quotes/${quote.id}/accept`)
          .set('Authorization', `Bearer ${client.accessToken}`)
          .send({ acceptedTermsVersion: 'v1.0', acceptBasisRisk: true }),
      ]);
      const accStatuses = [acc1.status, acc2.status].sort((a, b) => a - b);
      expect(accStatuses).toEqual([201, 409]);
      const policyId = (acc1.status === 201 ? acc1.body.id : acc2.body.id) as string;

      // 6b. Concurrent premium payment -> 1x 200, 1x 409 RN-22
      const [pay1, pay2] = await Promise.all([
        harness
          .agent()
          .post(`/api/v1/policies/${policyId}/premium-payment`)
          .set('Authorization', `Bearer ${client.accessToken}`)
          .send({ channel: 'SIMULATED_PAY' }),
        harness
          .agent()
          .post(`/api/v1/policies/${policyId}/premium-payment`)
          .set('Authorization', `Bearer ${client.accessToken}`)
          .send({ channel: 'SIMULATED_PAY' }),
      ]);
      const payStatuses = [pay1.status, pay2.status].sort((a, b) => a - b);
      expect(payStatuses).toEqual([200, 409]);

      // Ingest severe early drought profile (50.0 mm in first 90 days so 50.0 + 199.1 P95 < 310.0 at 2027-02-D3, 193.0 mm total over 121 days)
      const first90 = buildUniformDailySeries(50.0, 90);
      const rem31 = buildUniformDailySeries(143.0, 31);
      const full121 = [...first90, ...rem31];
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'FONTE_COMBINADA_NACIONAL',
        pixelId: farm.pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: full121,
      });
      await ingestDailyObservations(harness, managerToken, {
        sourceCode: 'ERA5_LAND',
        pixelId: farm.pixelId,
        startDate: '2026-12-01',
        dailyValuesMm: full121,
      });

      // 6c. Concurrent ADVANCE evaluations -> zero 500s, 1 ADVANCE claim, 1 PaymentOrder
      await harness.setClock(managerToken, {
        isoDate: '2027-03-01T10:00:00Z',
        mode: 'SIMULATED',
      });
      const [adv1, adv2] = await Promise.all([
        harness
          .agent()
          .post('/api/v1/admin/evaluations/run')
          .set('Authorization', `Bearer ${managerToken}`)
          .send({ policyId, settlementPhase: 'ADVANCE', dekadKey: '2027-02-D3' }),
        harness
          .agent()
          .post('/api/v1/admin/evaluations/run')
          .set('Authorization', `Bearer ${managerToken}`)
          .send({ policyId, settlementPhase: 'ADVANCE', dekadKey: '2027-02-D3' }),
      ]);
      expect([200, 201]).toContain(adv1.status);
      expect([200, 201]).toContain(adv2.status);

      const advClaimsInDb = await prisma.claim.findMany({
        where: { policyId, settlementPhase: 'ADVANCE' },
      });
      expect(advClaimsInDb).toHaveLength(1);

      // 6d. Inject PAYMENT_FAIL and run concurrent FINAL_SETTLEMENT evaluations -> 1 FINAL claim + 1 FALHADO PaymentOrder
      await harness.injectFailure(managerToken, { type: 'PAYMENT_FAIL' });
      await harness.setClock(managerToken, {
        isoDate: '2027-04-01T10:00:00Z',
        mode: 'SIMULATED',
      });
      const [fin1, fin2] = await Promise.all([
        harness
          .agent()
          .post('/api/v1/admin/evaluations/run')
          .set('Authorization', `Bearer ${managerToken}`)
          .send({ policyId, settlementPhase: 'FINAL_SETTLEMENT' }),
        harness
          .agent()
          .post('/api/v1/admin/evaluations/run')
          .set('Authorization', `Bearer ${managerToken}`)
          .send({ policyId, settlementPhase: 'FINAL_SETTLEMENT' }),
      ]);
      expect([200, 201]).toContain(fin1.status);
      expect([200, 201]).toContain(fin2.status);
      expect(
        Number(fin1.body.duplicatesRejected ?? 0) +
          Number(fin2.body.duplicatesRejected ?? 0),
      ).toBe(1);

      const finalClaims = await prisma.claim.findMany({
        where: { policyId, settlementPhase: 'FINAL_SETTLEMENT' },
      });
      expect(finalClaims).toHaveLength(1);

      const failedPayments = await prisma.paymentOrder.findMany({
        where: { claimId: finalClaims[0].id },
      });
      expect(failedPayments).toHaveLength(1);
      expect(failedPayments[0].status).toBe('FALHADO');

      // 6e. Clear PAYMENT_FAIL and race 2x POST /admin/payments/:id/retry -> 1x 200, 1x 409 RN-70
      await harness.injectFailure(managerToken, { type: 'CLEAR' });
      const [ret1, ret2] = await Promise.all([
        harness
          .agent()
          .post(`/api/v1/admin/payments/${failedPayments[0].id}/retry`)
          .set('Authorization', `Bearer ${managerToken}`)
          .send({}),
        harness
          .agent()
          .post(`/api/v1/admin/payments/${failedPayments[0].id}/retry`)
          .set('Authorization', `Bearer ${managerToken}`)
          .send({}),
      ]);
      const retStatuses = [ret1.status, ret2.status].sort((a, b) => a - b);
      expect(retStatuses).toEqual([200, 409]);
      const conflictRetry = ret1.status === 409 ? ret1 : ret2;
      assertRuleError(conflictRetry, 409, 'RN-70');

      // 6f. 8 concurrent audit-producing requests -> audit chain remains valid
      const auditReqs = Array.from({ length: 8 }, (_, idx) =>
        harness
          .agent()
          .post('/api/v1/auth/register')
          .send({
            name: `Concurrent Audit ${idx} ${nextSeq()}`,
            phone: uniquePhone(),
            documentId: uniqueDocumentId(),
            email: uniqueEmail('audit'),
          }),
      );
      const auditRes = await Promise.all(auditReqs);
      for (const r of auditRes) {
        expect(r.status).toBe(201);
      }

      const verifyRes = await harness.verifyAudit(managerToken);
      expect(verifyRes.valid).toBe(true);
    });
  });

  // =========================================================================
  // 7. Ops Adversarial Validation & Second Opinion REPLAY Isolation
  // =========================================================================
  describe('T5.7 Ops Adversarial Validation & Second Opinion REPLAY Isolation', () => {
    it('enforces Ops deadlineAt, RN-82 override guard, unknown source check, and closed-case 409 conflict', async () => {
      await harness.resetDemo(managerToken);
      await harness.setClock(managerToken, {
        isoDate: '2026-10-15T10:00:00Z',
        mode: 'SIMULATED',
      });

      const client = await registerClient(harness, {}, managerToken);
      const farm = await createFarm(harness, client.accessToken, COORDS.OMBADJA);
      const quote = await createQuote(harness, client.accessToken, {
        farmId: farm.id,
        capitalKz: 100000,
      });
      const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

      // Divergent primary (330 mm >= 310) vs ERA5 (220.0 mm <= 310 - 75 = 235) -> CONFLITO_FONTES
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

      await harness.setClock(managerToken, {
        isoDate: '2027-04-01T10:00:00Z',
        mode: 'SIMULATED',
      });
      const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
      const excs = evalRes.exceptions as Array<{ id: string; reason: string }>;
      const conflictExc = excs.find((e) => e.reason === 'CONFLITO_FONTES');
      expect(conflictExc).toBeDefined();
      const excId = conflictExc!.id;

      // Invalid calendar date
      const badDateRes = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${excId}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          decision: 'AGUARDAR',
          justification: 'Aguardar boletim.',
          deadlineAt: '2026-02-31',
        });
      assertRuleError(badDateRes, 400, 'RN-81');
      expect(badDateRes.body.code).toBe('INVALID_DEADLINE_AT');

      // RN-82 overrideFormula alone
      const overrideRes = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${excId}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          decision: 'APROVAR',
          justification: 'Tentativa fórmula.',
          overrideFormula: 'C * 2',
        });
      assertRuleError(overrideRes, 403, 'RN-82');

      // Unknown chosenSourceCode -> 422 RN-80, claim still EM_ANALISE, 0 PaymentOrders
      const unknownSrcRes = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${excId}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          decision: 'APROVAR',
          chosenSourceCode: 'UNKNOWN_SRC',
          justification: 'Fonte inexistente.',
        });
      assertRuleError(unknownSrcRes, 422, 'RN-80');
      const claimBefore = await prisma.claim.findFirst({ where: { policyId: policy.id } });
      expect(claimBefore?.status).toBe('EM_ANALISE');

      // Valid APROVAR with ERA5_LAND
      const okRes = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${excId}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          decision: 'APROVAR',
          chosenSourceCode: 'ERA5_LAND',
          justification: 'ERA5-Land validado com estação.',
        })
        .expect(200);
      expect(okRes.body.status).toBe('APROVADA');

      // Second decision on closed case -> 409 EXCEPTION_ALREADY_DECIDED
      const redecideRes = await harness
        .agent()
        .post(`/api/v1/ops/exceptions/${excId}/decision`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          decision: 'RECUSAR',
          justification: 'Tentativa após encerramento.',
        });
      assertRuleError(redecideRes, 409, 'RN-80');
      expect(redecideRes.body.code).toBe('EXCEPTION_ALREADY_DECIDED');
    });

    it('isolates GET /admin/second-opinion/flags from REPLAY cases (RN-92)', async () => {
      await harness.resetDemo(managerToken);
      const replayRes = await harness.runReplay(managerToken, {
        season: '2023/24',
        speed: 'full',
      });
      const replayPolicyId = replayRes.policyId as string;
      expect(replayPolicyId).toBeDefined();

      // Create a REPLAY SEGUNDA_OPINIAO case directly for that REPLAY policy if replay didn't open one,
      // then verify GET /admin/second-opinion/flags never returns REPLAY policy cases.
      const replayCase = await prisma.exceptionCase.create({
        data: {
          policyId: replayPolicyId,
          reason: 'SEGUNDA_OPINIAO',
          status: 'ABERTA',
          evidenceJson: { stressCount: 4, thresholdK: 3 },
        },
      });

      const flagsRes = await harness
        .agent()
        .get('/api/v1/admin/second-opinion/flags')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);

      const flags = flagsRes.body as Array<{ id: string; policyId: string }>;
      expect(flags.some((f) => f.id === replayCase.id || f.policyId === replayPolicyId)).toBe(false);
    });
  });

  // =========================================================================
  // 8. OpenAPI Parity, ValidationPipe Round-Trip & Final Audit Verify
  // =========================================================================
  describe('T5.8 OpenAPI Parity, VerifyReceipt Round-Trip & Final Audit Verify', () => {
    it('verifies shared/openapi.json schemas/params, round-trips a real receipt under ValidationPipe, and verifies AuditLog chain', async () => {
      const openapiPath = path.resolve(__dirname, '../../../shared/openapi.json');
      const spec = JSON.parse(fs.readFileSync(openapiPath, 'utf8')) as {
        paths: Record<string, Record<string, any>>;
        components: { schemas: Record<string, any> };
      };

      for (const route of [
        '/api/v1/catalog/products',
        '/api/v1/products/active',
        '/api/v1/terms/current',
      ]) {
        const params = (spec.paths[route]?.get?.parameters ?? []) as Array<{
          name: string;
          required?: boolean;
        }>;
        expect(params.length).toBeGreaterThan(0);
        for (const p of params) {
          expect(p.required).toBe(false);
        }
      }

      expect(
        spec.paths['/api/v1/public/verify-receipt']?.post?.requestBody,
      ).toBeDefined();
      expect(spec.components.schemas.RuleErrorDto).toBeDefined();
      expect(spec.components.schemas.VerifyReceiptDto).toBeDefined();
      expect(spec.components.schemas.ObservationItemDto?.properties?.valueDecimal?.oneOf).toEqual([
        { type: 'string' },
        { type: 'number' },
      ]);

      // Round-trip a real claim receipt through /public/verify-receipt with ValidationPipe({ whitelist: true })
      await harness.resetDemo(managerToken);
      const replayRes = await harness.runReplay(managerToken, {
        season: '2018/19',
        speed: 'full',
      });
      const claims = replayRes.claims as Array<{ receiptJson: Record<string, unknown> }>;
      expect(claims.length).toBeGreaterThan(0);

      const verifyReceiptRes = await harness
        .agent()
        .post('/api/v1/public/verify-receipt')
        .send(claims[0].receiptJson)
        .expect(200);

      expect(verifyReceiptRes.body).toEqual({
        hashValid: true,
        mathValid: true,
        recomputedIndemnityKz: expect.any(String),
        discrepancyKz: '0',
      });

      const finalAudit = await harness.verifyAudit(managerToken);
      expect(finalAudit.valid).toBe(true);
    });
  });
});
