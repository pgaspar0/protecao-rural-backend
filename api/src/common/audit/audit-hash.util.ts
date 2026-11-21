import { createHash } from 'crypto';

export const AUDIT_GENESIS_HASH = '0'.repeat(64);
export const AUDIT_ADVISORY_LOCK_ID = 9052026;

const SENSITIVE_KEY_PATTERN = /^(password|passwordHash|secret|token|otp)$/i;
const SENSITIVE_SUBSTRING_PATTERN = /(password|secret|token|otp)/i;

export interface AuditHashEnvelopeInput {
  actorId?: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  ruleCode?: string | null;
  payloadJson: unknown;
}

export function sanitizeAuditPayload(
  value: unknown,
  seen: WeakSet<object> = new WeakSet<object>(),
): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value !== 'object') {
    return value;
  }

  const maybeJson = value as { toJSON?: unknown };
  if (typeof maybeJson.toJSON === 'function') {
    return sanitizeAuditPayload((maybeJson as { toJSON: () => unknown }).toJSON(), seen);
  }

  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    const out = value.map((item) => sanitizeAuditPayload(item, seen));
    seen.delete(value);
    return out;
  }

  const record = value as Record<string, unknown>;
  const sanitized: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    const rawVal = record[key];
    if (rawVal === undefined) {
      continue;
    }
    if (SENSITIVE_KEY_PATTERN.test(key) || SENSITIVE_SUBSTRING_PATTERN.test(key)) {
      sanitized[key] = '[REDACTED]';
      continue;
    }
    sanitized[key] = sanitizeAuditPayload(rawVal, seen);
  }
  seen.delete(value);
  return sanitized;
}

export function canonicalSerialize(value: unknown): string {
  if (value === null || value === undefined) {
    return 'null';
  }
  if (value instanceof Date) {
    return JSON.stringify(value.toISOString());
  }
  if (typeof value === 'bigint') {
    return JSON.stringify(value.toString());
  }
  if (typeof value === 'object') {
    const maybeJson = value as { toJSON?: unknown };
    if (typeof maybeJson.toJSON === 'function') {
      return canonicalSerialize((maybeJson as { toJSON: () => unknown }).toJSON());
    }
    if (Array.isArray(value)) {
      const items = value.map((item) =>
        item === undefined ? 'null' : canonicalSerialize(item),
      );
      return `[${items.join(',')}]`;
    }
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    const entries: string[] = [];
    for (const key of keys) {
      const prop = obj[key];
      if (prop === undefined) {
        continue;
      }
      entries.push(`${JSON.stringify(key)}:${canonicalSerialize(prop)}`);
    }
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

export function normalizeAuditPayload(payload: unknown): unknown {
  const sanitized = sanitizeAuditPayload(payload ?? {});
  return JSON.parse(canonicalSerialize(sanitized)) as unknown;
}

export function computeAuditEntryHash(
  input: AuditHashEnvelopeInput,
  prevHash: string,
): string {
  const envelope = {
    actorId: input.actorId ?? null,
    actorRole: input.actorRole,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    ruleCode: input.ruleCode ?? null,
    payloadJson: input.payloadJson ?? {},
  };
  const canonicalPayload = canonicalSerialize(envelope);
  return createHash('sha256')
    .update(canonicalPayload + prevHash, 'utf8')
    .digest('hex');
}
