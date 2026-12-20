import { AuditLog } from '@prisma/client';
import { RuleException } from '../filters/rule-exception';
import { PrismaService } from '../prisma/prisma.service';
import { AUDIT_GENESIS_HASH, canonicalSerialize } from './audit-hash.util';
import { AuditService } from './audit.service';

describe('AuditService (RN-52)', () => {
  let rows: AuditLog[];
  let nextId: bigint;
  let prismaMock: {
    $transaction: jest.Mock;
    $executeRaw: jest.Mock;
    auditLog: {
      findFirst: jest.Mock;
      create: jest.Mock;
      findMany: jest.Mock;
    };
  };
  let auditService: AuditService;

  beforeEach(() => {
    rows = [];
    nextId = 1n;

    const txClient = {
      $executeRaw: jest.fn(async () => 1),
      auditLog: {
        findFirst: jest.fn(async () => {
          if (rows.length === 0) {
            return null;
          }
          return rows[rows.length - 1];
        }),
        create: jest.fn(async ({ data }) => {
          // Simulate PostgreSQL jsonb normalization (re-parse JSON, losing key insertion order)
          const jsonbRoundTrip = JSON.parse(JSON.stringify(data.payloadJson));
          const created: AuditLog = {
            id: nextId++,
            actorId: data.actorId ?? null,
            actorRole: data.actorRole,
            action: data.action,
            entityType: data.entityType,
            entityId: data.entityId,
            ruleCode: data.ruleCode ?? null,
            payloadJson: jsonbRoundTrip,
            prevHash: data.prevHash,
            entryHash: data.entryHash,
            createdAt: new Date(`2026-10-15T10:00:0${rows.length}.000Z`),
          };
          rows.push(created);
          return created;
        }),
      },
    };

    prismaMock = {
      $transaction: jest.fn(async (cb) => cb(txClient)),
      $executeRaw: txClient.$executeRaw,
      auditLog: {
        findFirst: txClient.auditLog.findFirst,
        create: txClient.auditLog.create,
        findMany: jest.fn(async ({ where } = {}) => {
          let result = [...rows];
          if (where?.entityType?.contains) {
            const needle = String(where.entityType.contains).toLowerCase();
            result = result.filter((r) => r.entityType.toLowerCase().includes(needle));
          }
          if (where?.createdAt?.gte) {
            const gteMs = Date.parse(where.createdAt.gte);
            result = result.filter((r) => r.createdAt.getTime() >= gteMs);
          }
          if (where?.createdAt?.lte) {
            const lteMs = Date.parse(where.createdAt.lte);
            result = result.filter((r) => r.createdAt.getTime() <= lteMs);
          }
          return result;
        }),
      },
    };

    auditService = new AuditService(prismaMock as unknown as PrismaService);
  });

  it('returns { valid: true, totalEntries: 0 } when AuditLog is empty', async () => {
    const result = await auditService.verifyChain();
    expect(result).toEqual({ valid: true, totalEntries: 0 });
  });

  it('inserts 3 sequential entries linked from genesis hash and verifies valid chain', async () => {
    const e1 = await auditService.record(null, {
      actorId: 'user-1',
      actorRole: 'MANAGER',
      action: 'CREATE_PRODUCT',
      entityType: 'Product',
      entityId: 'prod-1',
      ruleCode: 'RN-08',
      payloadJson: { code: 'CS-MILHO' },
    });
    const e2 = await auditService.record(null, {
      actorId: 'user-2',
      actorRole: 'CLIENT',
      action: 'CREATE_FARM',
      entityType: 'Farm',
      entityId: 'farm-1',
      ruleCode: 'RN-02',
      payloadJson: { province: 'Cuanza Sul', municipality: 'Cela' },
    });
    const e3 = await auditService.record(null, {
      actorId: 'user-2',
      actorRole: 'CLIENT',
      action: 'CREATE_QUOTE',
      entityType: 'Quote',
      entityId: 'quote-1',
      ruleCode: 'RN-10',
      payloadJson: { capitalKz: 100000 },
    });

    expect(e1.id).toBe('1');
    expect(e2.id).toBe('2');
    expect(e3.id).toBe('3');
    expect(e1.prevHash).toBe(AUDIT_GENESIS_HASH);
    expect(e2.prevHash).toBe(e1.entryHash);
    expect(e3.prevHash).toBe(e2.entryHash);

    const verify = await auditService.verifyChain();
    expect(verify).toEqual({ valid: true, totalEntries: 3 });
  });

  it('detects payload tampering on row 2 and returns { valid: false, brokenAtId: "2" }', async () => {
    await auditService.record(null, {
      actorRole: 'SYSTEM',
      action: 'SEED_INIT',
      entityType: 'System',
      entityId: 'seed-v1',
      payloadJson: { step: 1 },
    });
    await auditService.record(null, {
      actorRole: 'CLIENT',
      action: 'CREATE_CLAIM',
      entityType: 'Claim',
      entityId: 'claim-1',
      ruleCode: 'RN-51',
      payloadJson: { netPayableKz: 91760 },
    });
    await auditService.record(null, {
      actorRole: 'MANAGER',
      action: 'PAY_CLAIM',
      entityType: 'PaymentOrder',
      entityId: 'pay-1',
      ruleCode: 'RN-70',
      payloadJson: { amountKz: 91760 },
    });

    rows[1].payloadJson = { netPayableKz: 999999 };

    const verify = await auditService.verifyChain();
    expect(verify).toEqual({
      valid: false,
      totalEntries: 3,
      brokenAtId: '2',
    });
  });

  it('detects prevHash tampering on row 2 and returns { valid: false, brokenAtId: "2" }', async () => {
    await auditService.record(null, {
      actorRole: 'SYSTEM',
      action: 'A1',
      entityType: 'System',
      entityId: '1',
      payloadJson: { ok: true },
    });
    await auditService.record(null, {
      actorRole: 'SYSTEM',
      action: 'A2',
      entityType: 'System',
      entityId: '2',
      payloadJson: { ok: true },
    });

    rows[1].prevHash = 'f'.repeat(64);

    const verify = await auditService.verifyChain();
    expect(verify).toEqual({
      valid: false,
      totalEntries: 2,
      brokenAtId: '2',
    });
  });

  it('canonicalizes unordered keys, Date, BigInt, and undefined consistently', async () => {
    const dt = new Date('2026-10-15T12:00:00.000Z');
    const s1 = canonicalSerialize({
      b: 2,
      a: { y: dt, x: 10n, skip: undefined },
      list: [1, undefined, 'x'],
    });
    const s2 = canonicalSerialize({
      list: [1, undefined, 'x'],
      a: { x: 10n, y: '2026-10-15T12:00:00.000Z' },
      b: 2,
    });
    expect(s1).toBe(s2);

    await auditService.record(null, {
      actorRole: 'MANAGER',
      action: 'COMPLEX_PAYLOAD',
      entityType: 'Policy',
      entityId: 'pol-1',
      payloadJson: {
        z: 1,
        a: { d: dt, c: 42n, omit: undefined },
      },
    });

    // Simulate jsonb key permutation upon read-back
    rows[0].payloadJson = {
      a: { c: '42', d: '2026-10-15T12:00:00.000Z' },
      z: 1,
    };

    const verify = await auditService.verifyChain();
    expect(verify).toEqual({ valid: true, totalEntries: 1 });
  });

  it('redacts sensitive password, secret, token, and otp fields before persisting', async () => {
    const entry = await auditService.record(null, {
      actorRole: 'MANAGER',
      action: 'AUTH_LOGIN',
      entityType: 'User',
      entityId: 'u-1',
      payloadJson: {
        email: 'gestor@nossa.ao',
        password: 'senha-ficticia-teste-unitario',
        nested: {
          passwordHash: 'argon2-hash',
          accessToken: 'jwt-abc',
          otp: '123456',
          jwtSecret: 'super-secret',
          safeField: 'kept',
        },
      },
    });

    const serialized = JSON.stringify(entry);
    expect(serialized).not.toContain('senha-ficticia-teste-unitario');
    expect(serialized).not.toContain('argon2-hash');
    expect(serialized).not.toContain('jwt-abc');
    expect(serialized).not.toContain('123456');
    expect(serialized).not.toContain('super-secret');
    expect(serialized).toContain('[REDACTED]');
    expect(serialized).toContain('kept');

    const verify = await auditService.verifyChain();
    expect(verify).toEqual({ valid: true, totalEntries: 1 });
  });

  it('filters entries via findAll and rejects invalid date bounds with RN-52', async () => {
    await auditService.record(null, {
      actorRole: 'CLIENT',
      action: 'CREATE_FARM',
      entityType: 'Farm',
      entityId: 'f-1',
      payloadJson: { name: 'Lavra 1' },
    });
    await auditService.record(null, {
      actorRole: 'CLIENT',
      action: 'CREATE_QUOTE',
      entityType: 'Quote',
      entityId: 'q-1',
      payloadJson: { capitalKz: 50000 },
    });

    const farms = await auditService.findAll({ entity: 'farm' });
    expect(farms).toHaveLength(1);
    expect(farms[0].entityType).toBe('Farm');

    await expect(auditService.findAll({ from: 'bad-date' })).rejects.toThrow(
      RuleException,
    );
    await expect(auditService.findAll({ from: '2026-02-31' })).rejects.toThrow(
      RuleException,
    );
    await expect(auditService.findAll({ to: '2026-02-29' })).rejects.toThrow(
      RuleException,
    );
  });

  it('detects entryHash tampering, middle-row deletion, and first-row deletion', async () => {
    for (let i = 1; i <= 3; i += 1) {
      await auditService.record(null, {
        actorRole: 'SYSTEM',
        action: `ACT_${i}`,
        entityType: 'System',
        entityId: `id-${i}`,
        payloadJson: { seq: i },
      });
    }

    const originalHash = rows[1].entryHash;
    rows[1].entryHash = 'a'.repeat(64);
    expect(await auditService.verifyChain()).toEqual({
      valid: false,
      totalEntries: 3,
      brokenAtId: '2',
    });
    rows[1].entryHash = originalHash;

    const afterMiddleDelete = [...rows];
    afterMiddleDelete.splice(1, 1);
    prismaMock.auditLog.findMany.mockResolvedValueOnce(afterMiddleDelete);
    expect(await auditService.verifyChain()).toEqual({
      valid: false,
      totalEntries: 2,
      brokenAtId: '3',
    });

    const afterFirstDelete = [...rows];
    afterFirstDelete.shift();
    prismaMock.auditLog.findMany.mockResolvedValueOnce(afterFirstDelete);
    expect(await auditService.verifyChain()).toEqual({
      valid: false,
      totalEntries: 2,
      brokenAtId: '2',
    });
  });

  it('serializes 10 concurrent Promise.all record() calls via advisory lock and keeps chain valid', async () => {
    let lockQueue = Promise.resolve();
    prismaMock.$transaction.mockImplementation(async (cb: (tx: any) => Promise<any>) => {
      const run = lockQueue.then(() =>
        cb({
          $executeRaw: prismaMock.$executeRaw,
          auditLog: {
            findFirst: prismaMock.auditLog.findFirst,
            create: prismaMock.auditLog.create,
          },
        }),
      );
      lockQueue = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    });

    await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        auditService.record(null, {
          actorRole: 'MANAGER',
          action: 'CONCURRENT_ACT',
          entityType: 'Claim',
          entityId: `c-${idx}`,
          ruleCode: 'RN-52',
          payloadJson: { idx },
        }),
      ),
    );

    expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(10);
    expect(await auditService.verifyChain()).toEqual({
      valid: true,
      totalEntries: 10,
    });
  });
});
