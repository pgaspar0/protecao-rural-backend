import { HttpStatus, Injectable } from '@nestjs/common';
import { AuditLog, Prisma } from '@prisma/client';
import { RuleException } from '../filters/rule-exception';
import { PrismaService } from '../prisma/prisma.service';
import {
  AUDIT_GENESIS_HASH,
  computeAuditEntryHash,
  normalizeAuditPayload,
} from './audit-hash.util';

export type AuditDbClient = PrismaService | Prisma.TransactionClient;

export interface AuditEntryInput {
  actorId?: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  ruleCode?: string | null;
  payloadJson?: unknown;
}

export interface SerializedAuditEntry {
  id: string;
  actorId: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  ruleCode: string | null;
  payloadJson: unknown;
  prevHash: string;
  entryHash: string;
  createdAt: string;
}

export interface AuditQueryFilter {
  entity?: string;
  entityId?: string;
  action?: string;
  ruleCode?: string;
  from?: string;
  to?: string;
}

export interface AuditVerifyResult {
  valid: boolean;
  totalEntries: number;
  brokenAtId?: string;
}

function serializeRow(row: AuditLog): SerializedAuditEntry {
  return {
    id: row.id.toString(),
    actorId: row.actorId,
    actorRole: row.actorRole,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    ruleCode: row.ruleCode,
    payloadJson: row.payloadJson,
    prevHash: row.prevHash,
    entryHash: row.entryHash,
    createdAt:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : String(row.createdAt),
  };
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInCalendarMonth(year: number, month: number): number {
  if (month === 2) {
    return isLeapYear(year) ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function parseAuditIsoBound(raw: string, bound: 'from' | 'to'): string {
  const trimmed = raw.trim();
  const match =
    /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|[+-]\d{2}:\d{2})?)?$/.exec(
      trimmed,
    );
  const code = bound === 'from' ? 'AUDIT_INVALID_FROM_DATE' : 'AUDIT_INVALID_TO_DATE';
  const msg =
    bound === 'from'
      ? 'Parâmetro "from" inválido para consulta de auditoria.'
      : 'Parâmetro "to" inválido para consulta de auditoria.';

  if (!match) {
    throw new RuleException(code, msg, 'RN-52', HttpStatus.BAD_REQUEST);
  }
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);

  if (month < 1 || month > 12 || day < 1 || day > daysInCalendarMonth(year, month)) {
    throw new RuleException(code, msg, 'RN-52', HttpStatus.BAD_REQUEST);
  }

  if (match[4] !== undefined) {
    const hour = Number.parseInt(match[4], 10);
    const min = Number.parseInt(match[5], 10);
    const sec = match[6] !== undefined ? Number.parseInt(match[6], 10) : 0;
    if (hour < 0 || hour > 23 || min < 0 || min > 59 || sec < 0 || sec > 59) {
      throw new RuleException(code, msg, 'RN-52', HttpStatus.BAD_REQUEST);
    }
  }

  const normalized =
    match[4] === undefined
      ? `${match[1]}-${match[2]}-${match[3]}${bound === 'from' ? 'T00:00:00.000Z' : 'T23:59:59.999Z'}`
      : match[8] === undefined
        ? `${trimmed}Z`
        : trimmed;

  if (Number.isNaN(Date.parse(normalized))) {
    throw new RuleException(code, msg, 'RN-52', HttpStatus.BAD_REQUEST);
  }
  return normalized;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    client: AuditDbClient | null | undefined,
    entry: AuditEntryInput,
  ): Promise<SerializedAuditEntry> {
    if (!client || client === this.prisma) {
      return this.prisma.$transaction((tx) => this.appendInTx(tx, entry));
    }
    return this.appendInTx(client, entry);
  }

  private async appendInTx(
    tx: Prisma.TransactionClient,
    entry: AuditEntryInput,
  ): Promise<SerializedAuditEntry> {
    if (typeof (tx as { $executeRaw?: unknown }).$executeRaw === 'function') {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(9052026)`;
    }

    const latest = await tx.auditLog.findFirst({
      orderBy: { id: 'desc' },
      select: { entryHash: true },
    });
    const prevHash = latest?.entryHash ?? AUDIT_GENESIS_HASH;
    const normalizedPayload = normalizeAuditPayload(entry.payloadJson ?? {});

    const entryHash = computeAuditEntryHash(
      {
        actorId: entry.actorId ?? null,
        actorRole: entry.actorRole,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        ruleCode: entry.ruleCode ?? null,
        payloadJson: normalizedPayload,
      },
      prevHash,
    );

    const created = await tx.auditLog.create({
      data: {
        actorId: entry.actorId ?? null,
        actorRole: entry.actorRole,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        ruleCode: entry.ruleCode ?? null,
        payloadJson: normalizedPayload as Prisma.InputJsonValue,
        prevHash,
        entryHash,
      },
    });

    return serializeRow(created);
  }

  async findAll(query: AuditQueryFilter = {}): Promise<SerializedAuditEntry[]> {
    const createdAtFilter: Prisma.DateTimeFilter = {};
    if (query.from) {
      createdAtFilter.gte = parseAuditIsoBound(query.from, 'from');
    }
    if (query.to) {
      createdAtFilter.lte = parseAuditIsoBound(query.to, 'to');
    }

    const where: Prisma.AuditLogWhereInput = {};
    if (query.entity) {
      where.entityType = { contains: query.entity, mode: 'insensitive' };
    }
    if (query.entityId) {
      where.entityId = query.entityId;
    }
    if (query.action) {
      where.action = query.action;
    }
    if (query.ruleCode) {
      where.ruleCode = query.ruleCode;
    }
    if (query.from || query.to) {
      where.createdAt = createdAtFilter;
    }

    const rows = await this.prisma.auditLog.findMany({
      where,
      orderBy: { id: 'asc' },
    });

    return rows.map(serializeRow);
  }

  async verifyChain(): Promise<AuditVerifyResult> {
    const rows = await this.prisma.auditLog.findMany({
      orderBy: { id: 'asc' },
    });

    if (rows.length === 0) {
      return { valid: true, totalEntries: 0 };
    }

    let expectedPrevHash = AUDIT_GENESIS_HASH;
    for (const row of rows) {
      if (row.prevHash !== expectedPrevHash) {
        return {
          valid: false,
          totalEntries: rows.length,
          brokenAtId: row.id.toString(),
        };
      }

      const expectedEntryHash = computeAuditEntryHash(
        {
          actorId: row.actorId,
          actorRole: row.actorRole,
          action: row.action,
          entityType: row.entityType,
          entityId: row.entityId,
          ruleCode: row.ruleCode,
          payloadJson: row.payloadJson,
        },
        row.prevHash,
      );

      if (row.entryHash !== expectedEntryHash) {
        return {
          valid: false,
          totalEntries: rows.length,
          brokenAtId: row.id.toString(),
        };
      }

      expectedPrevHash = row.entryHash;
    }

    return { valid: true, totalEntries: rows.length };
  }
}
