import { E2EHarness, createE2EHarness } from './helpers/harness';
import {
  CS_MILHO_EVALUATION_ISO,
  acceptAndPayPolicy,
  assertRuleError,
  createFarm,
  createQuote,
  ingestMilhoSeason,
  loginRole,
  registerClient,
} from './helpers/auth-and-assertions';

/**
 * Tarefas automáticas (GET /admin/jobs): o cliente não mede nada. A recolha, a qualidade,
 * a decisão diária (fim + 10 dias), as novas tentativas de pagamento e os avisos correm sozinhos,
 * e cada corrida fica na auditoria (JOB_RUN).
 */
describe('Jobs — tarefas automáticas e o seu estado', () => {
  let harness: E2EHarness;
  let managerToken: string;
  let operatorToken: string;

  const EXPECTED_CODES = [
    'ingest_primary',
    'ingest_confirmation',
    'check_quality',
    'evaluate_windows',
    'retry_payments',
    'rain_alerts',
    'rain_outlook_check',
  ];

  beforeAll(async () => {
    harness = await createE2EHarness();
    managerToken = (await loginRole(harness, 'MANAGER')).accessToken;
    operatorToken = (await loginRole(harness, 'OPERATOR')).accessToken;
    await harness.resetDemo(managerToken);
  });

  afterAll(async () => {
    if (harness) {
      await harness.resetDemo(managerToken);
      await harness.close();
    }
  });

  it('JOB-01 lists every scheduled task with schedule, last status and next run', async () => {
    const res = await harness
      .agent()
      .get('/api/v1/admin/jobs')
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(200);
    const jobs = res.body as Array<Record<string, unknown>>;
    expect(jobs.map((j) => j.code)).toEqual(EXPECTED_CODES);
    for (const job of jobs) {
      expect(typeof job.label).toBe('string');
      expect(typeof job.schedule).toBe('string');
      expect(['OK', 'FALHOU', 'SEM_DADOS', 'NUNCA']).toContain(job.lastStatus);
      expect(Date.parse(job.nextRunAt as string)).not.toBeNaN();
    }
  });

  it('JOB-02 only MANAGER can force a run; clients cannot see the list; unknown code is 404', async () => {
    const client = await registerClient(harness, {}, managerToken);
    await harness.agent().get('/api/v1/admin/jobs').set('Authorization', `Bearer ${client.accessToken}`).expect(403);
    await harness
      .agent()
      .post('/api/v1/admin/jobs/evaluate_windows/run')
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(403);
    const unknown = await harness
      .agent()
      .post('/api/v1/admin/jobs/nao_existe/run')
      .set('Authorization', `Bearer ${managerToken}`);
    assertRuleError(unknown, 404, 'RN-52');
  });

  it('JOB-03 evaluate_windows decides the season by itself at end + 10 days and records JOB_RUN in the audit chain', async () => {
    await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
    const client = await registerClient(harness, {}, managerToken);
    const farm = await createFarm(harness, client.accessToken);
    const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, capitalKz: 100000 });
    const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);
    await ingestMilhoSeason(harness, managerToken, farm.pixelId, 445.1);

    // Antes do fim + 10 dias a tarefa não decide (RN-50).
    await harness.setClock(managerToken, { isoDate: '2027-04-05T10:00:00Z', mode: 'SIMULATED' });
    await harness
      .agent()
      .post('/api/v1/admin/jobs/evaluate_windows/run')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);
    const before = await harness
      .agent()
      .get(`/api/v1/policies/${policy.id}/claims`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(before.body as unknown[]).toHaveLength(0);

    // No dia da decisão, a tarefa decide sozinha: 445,1 mm = 60,39% da normal -> 25 000 Kz.
    await harness.setClock(managerToken, { isoDate: CS_MILHO_EVALUATION_ISO, mode: 'SIMULATED' });
    const run = await harness
      .agent()
      .post('/api/v1/admin/jobs/evaluate_windows/run')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);
    expect(run.body).toMatchObject({ code: 'evaluate_windows', status: 'OK' });
    const after = await harness
      .agent()
      .get(`/api/v1/policies/${policy.id}/claims`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const claims = after.body as Array<Record<string, unknown>>;
    expect(claims).toHaveLength(1);
    expect(Number(claims[0].indemnityKz)).toBe(25000);

    const list = await harness
      .agent()
      .get('/api/v1/admin/jobs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const job = (list.body as Array<Record<string, unknown>>).find((j) => j.code === 'evaluate_windows');
    expect(job?.lastStatus).toBe('OK');
    expect(job?.lastRunAt).not.toBeNull();

    const audit = await harness.verifyAudit(managerToken);
    expect(audit.valid).toBe(true);
  });

  it('JOB-04 data arrival and retry tasks report their state without failing', async () => {
    for (const code of ['ingest_primary', 'ingest_confirmation', 'check_quality', 'retry_payments']) {
      const res = await harness
        .agent()
        .post(`/api/v1/admin/jobs/${code}/run`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(201);
      expect(['OK', 'SEM_DADOS']).toContain(res.body.status);
      expect(typeof res.body.message).toBe('string');
    }
  });
});

describe('AuditLog só de acrescentar na base de dados (RN-52)', () => {
  it('AUDIT-DB-01 the database refuses UPDATE and DELETE on AuditLog', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PrismaClient } = require('@prisma/client') as typeof import('@prisma/client');
    const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL as string } } });
    try {
      await expect(prisma.$executeRawUnsafe('UPDATE "AuditLog" SET "action" = "action" WHERE "id" = (SELECT MIN("id") FROM "AuditLog")')).rejects.toThrow(/RN-52/);
      await expect(prisma.$executeRawUnsafe('DELETE FROM "AuditLog" WHERE "id" = (SELECT MIN("id") FROM "AuditLog")')).rejects.toThrow(/RN-52/);
      await expect(prisma.$executeRawUnsafe('TRUNCATE "AuditLog"')).rejects.toThrow(/RN-52/);
    } finally {
      await prisma.$disconnect();
    }
  });
});
