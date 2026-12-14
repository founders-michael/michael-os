import { createHash } from "node:crypto";

/**
 * The admin audit log's hash chain. Each row's hash covers the previous row's
 * hash and its own fields in a fixed order, so changing, removing or
 * reordering any row breaks every hash after it. Pure.
 */

export type AuditChainFields = {
  occurredAt: Date;
  actorId: string | null;
  actorEmail: string | null;
  actorRole: string | null;
  action: string;
  category: string;
  targetType: string | null;
  targetId: string | null;
  result: string;
  reason: string | null;
  details: unknown;
  ipAddress: string | null;
  userAgent: string | null;
};

/** JSON with object keys sorted at every depth, so equal values hash equally. */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Hashes exactly the audited fields, named one by one, so a row's id or stored hash never enters its own hash. */
export function auditHash(prevHash: string | null, fields: AuditChainFields) {
  const body = canonicalJson({
    prevHash,
    occurredAt: fields.occurredAt.toISOString(),
    actorId: fields.actorId, actorEmail: fields.actorEmail, actorRole: fields.actorRole,
    action: fields.action, category: fields.category, targetType: fields.targetType, targetId: fields.targetId,
    result: fields.result, reason: fields.reason, details: fields.details ?? null,
    ipAddress: fields.ipAddress, userAgent: fields.userAgent,
  });
  return createHash("sha256").update(body).digest("hex");
}

export type ChainRow = AuditChainFields & { id: bigint | number | string; prevHash: string | null; hash: string };

/**
 * Checks rows in id order. Returns the first row whose link or hash is wrong,
 * or null when the run is intact. `anchor` is the hash before the first row
 * (null when the run starts at the beginning of the log).
 */
export function findChainBreak(rows: readonly ChainRow[], anchor: string | null = rows[0]?.prevHash ?? null) {
  let previous = anchor;
  for (const row of rows) {
    if (row.prevHash !== previous) return { id: String(row.id), reason: "link" as const };
    if (auditHash(row.prevHash, row) !== row.hash) return { id: String(row.id), reason: "hash" as const };
    previous = row.hash;
  }
  return null;
}
