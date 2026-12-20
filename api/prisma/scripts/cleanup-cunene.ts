/**
 * Limpeza do antigo piloto do Cunene (descontinuado a 20/12/2026).
 *
 * Apaga as lavras do Cunene e tudo o que delas depende (cotações, apólices, leituras do índice, pagamentos
 * calculados, excepções, ordens de pagamento e notificações das apólices), mais qualquer cotação ou apólice do
 * produto PROD_A_CUNENE.
 *
 * NÃO apaga utilizadores, produtos, versões de produto, observações climáticas nem a auditoria (só de acrescentar,
 * RN-52). Antes de apagar regista na cadeia de auditoria o evento CUNENE_CLEANUP com as contagens e o SHA-256
 * da cópia de segurança.
 *
 * Uso (na pasta api/, por exemplo no terminal do contentor da API no Coolify):
 *   npx ts-node prisma/scripts/cleanup-cunene.ts                 # só conta (não altera nada)
 *   npx ts-node prisma/scripts/cleanup-cunene.ts --apply         # cópia de segurança + auditoria + apagar
 *   npx ts-node prisma/scripts/cleanup-cunene.ts --apply --backup /caminho/ficheiro.json
 */
import { Prisma, PrismaClient } from '@prisma/client';
import { createHash } from 'crypto';
import { writeFileSync } from 'fs';
import {
  AUDIT_ADVISORY_LOCK_ID,
  AUDIT_GENESIS_HASH,
  computeAuditEntryHash,
  normalizeAuditPayload,
} from '../../src/common/audit/audit-hash.util';

const CUNENE_PRODUCT_CODE = 'PROD_A_CUNENE';

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const prisma = new PrismaClient();
  try {
    const productQuotes = await prisma.quote.findMany({
      where: { productVersion: { product: { code: CUNENE_PRODUCT_CODE } } },
      select: { id: true },
    });
    const farms = await prisma.farm.findMany({
      where: {
        OR: [
          { province: { equals: 'Cunene', mode: 'insensitive' } },
          { pixelId: { startsWith: 'AO-CUN' } },
        ],
      },
      select: { id: true },
    });
    const farmIds = farms.map((f) => f.id);

    const quotes = await prisma.quote.findMany({
      where: { OR: [{ farmId: { in: farmIds } }, { id: { in: productQuotes.map((q) => q.id) } }] },
    });
    const quoteIds = quotes.map((q) => q.id);
    const policies = await prisma.policy.findMany({
      where: {
        OR: [
          { farmId: { in: farmIds } },
          { quoteId: { in: quoteIds } },
          { productVersion: { product: { code: CUNENE_PRODUCT_CODE } } },
        ],
      },
    });
    const policyIds = policies.map((p) => p.id);
    // Uma apólice do produto do Cunene pode ter cotação fora da lista acima: entra também.
    for (const p of policies) if (!quoteIds.includes(p.quoteId)) quoteIds.push(p.quoteId);

    const byPolicy = { policyId: { in: policyIds } };
    const [farmRows, indexReadings, claims, exceptions, paymentOrders, notifications, extraQuotes] =
      await Promise.all([
        prisma.farm.findMany({ where: { id: { in: farmIds } } }),
        prisma.indexReading.findMany({ where: byPolicy }),
        prisma.claim.findMany({ where: byPolicy }),
        prisma.exceptionCase.findMany({ where: byPolicy }),
        prisma.paymentOrder.findMany({ where: byPolicy }),
        prisma.notification.findMany({ where: byPolicy }),
        prisma.quote.findMany({ where: { id: { in: quoteIds.filter((id) => !quotes.some((q) => q.id === id)) } } }),
      ]);
    const allQuotes = [...quotes, ...extraQuotes];

    const counts = {
      farms: farmRows.length,
      quotes: allQuotes.length,
      policies: policies.length,
      indexReadings: indexReadings.length,
      claims: claims.length,
      exceptionCases: exceptions.length,
      paymentOrders: paymentOrders.length,
      notifications: notifications.length,
    };
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    console.log(`Cunene: ${total} linhas afectadas`);
    console.table(counts);

    if (!apply) {
      console.log('Modo de contagem: nada foi alterado. Para apagar, correr de novo com --apply.');
      return;
    }
    if (total === 0) {
      console.log('Nada a apagar.');
      return;
    }

    const backup = {
      generatedAt: new Date().toISOString(), // script operacional, fora da lógica de negócio (RN-90 não se aplica)
      reason: 'Limpeza do antigo piloto do Cunene (descontinuado a 20/12/2026)',
      counts,
      rows: { farms: farmRows, quotes: allQuotes, policies, indexReadings, claims, exceptions, paymentOrders, notifications },
    };
    const json = JSON.stringify(backup, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
    const sha256 = createHash('sha256').update(json).digest('hex');
    const backupPath =
      argValue('--backup') ?? `/tmp/cunene-backup-${backup.generatedAt.replace(/[:.]/g, '-')}.json`;
    writeFileSync(backupPath, json);
    console.log(`Cópia de segurança: ${backupPath} (SHA-256 ${sha256})`);

    await prisma.$transaction(
      async (tx) => {
        // 1) Auditoria primeiro (RN-52): a cadeia guarda o que vai sair e o hash da cópia.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${AUDIT_ADVISORY_LOCK_ID})`;
        const latest = await tx.auditLog.findFirst({ orderBy: { id: 'desc' }, select: { entryHash: true } });
        const prevHash = latest?.entryHash ?? AUDIT_GENESIS_HASH;
        const payloadJson = normalizeAuditPayload({ counts, total, backupSha256: sha256, productCode: CUNENE_PRODUCT_CODE });
        const envelope = {
          actorId: null,
          actorRole: 'SYSTEM',
          action: 'CUNENE_CLEANUP',
          entityType: 'System',
          entityId: 'cunene-cleanup-2026-12-20',
          ruleCode: 'RN-52',
          payloadJson,
        };
        await tx.auditLog.create({
          data: {
            ...envelope,
            payloadJson: payloadJson as Prisma.InputJsonValue,
            prevHash,
            entryHash: computeAuditEntryHash(envelope, prevHash),
          },
        });

        // 2) Apagar, dos dependentes para as lavras.
        await tx.notification.deleteMany({ where: byPolicy });
        await tx.paymentOrder.deleteMany({ where: byPolicy });
        await tx.exceptionCase.deleteMany({ where: byPolicy });
        await tx.claim.deleteMany({ where: byPolicy });
        await tx.indexReading.deleteMany({ where: byPolicy });
        await tx.policy.deleteMany({ where: { id: { in: policyIds } } });
        await tx.quote.deleteMany({ where: { id: { in: quoteIds } } });
        await tx.farm.deleteMany({ where: { id: { in: farmIds } } });
      },
      { timeout: 120_000 },
    );
    console.log(`Apagadas ${total} linhas. Evento CUNENE_CLEANUP registado na auditoria.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
