import { Prisma, type AdminAuditResult } from "@/generated/prisma/client";
import { auditHash, type AuditChainFields } from "@/lib/admin/audit-chain";
import type { RequestMeta } from "@/lib/admin/request-meta";
import type { AuditCategory } from "@/lib/admin/audit-categories";

/**
 * Appends one row to the admin audit chain inside the caller's transaction.
 * Free of server-only imports so the bootstrap script records its grant the
 * same way the console does. Callers outside scripts use `adminTransaction`.
 */

export { AUDIT_CATEGORIES, type AuditCategory } from "@/lib/admin/audit-categories";

/** Operational facts only: ids, counts, flags, keys. Never user content. */
export type AuditDetails = Record<string, string | number | boolean | null | readonly string[]>;

export type AuditActor = { userId: string; email: string | null; roleKey: string | null };

export type AuditEntry = {
  actor: AuditActor | null;
  action: string;
  category: AuditCategory;
  result: AdminAuditResult;
  targetType?: string | null;
  targetId?: string | null;
  reason?: string | null;
  details?: AuditDetails | null;
  meta: RequestMeta;
};

/**
 * Takes the chain's turn. Run it first in the transaction: a Serializable
 * transaction's view is fixed by its first query, and LOCK TABLE is not one,
 * so a writer that waited here reads the row the one before it committed.
 * (An advisory lock is taken by a SELECT, which fixes the view before the wait;
 * and waiters then lost the race.) Reads of the log are not blocked.
 */
export async function lockAuditChain(tx: Prisma.TransactionClient) {
  await tx.$executeRaw(Prisma.sql`LOCK TABLE "AdminAuditLog" IN SHARE ROW EXCLUSIVE MODE`);
}

export async function writeAudit(tx: Prisma.TransactionClient, entry: AuditEntry) {
  await writeAuditMany(tx, [entry]);
}

/**
 * Several rows, one lock and one insert: a bulk action records one row per
 * target without a query per row. A multi-row INSERT takes its ids in VALUES
 * order, so the chain computed here is the chain in id order.
 */
export async function writeAuditMany(tx: Prisma.TransactionClient, entries: readonly AuditEntry[]) {
  if (entries.length === 0) return;
  await lockAuditChain(tx);
  const previous = await tx.adminAuditLog.findFirst({ orderBy: { id: "desc" }, select: { hash: true } });
  let prevHash = previous?.hash ?? null;
  const occurredAt = new Date();
  const rows = entries.map((entry) => {
    const fields: AuditChainFields = {
      occurredAt,
      actorId: entry.actor?.userId ?? null,
      actorEmail: entry.actor?.email ?? null,
      actorRole: entry.actor?.roleKey ?? null,
      action: entry.action.slice(0, 80),
      category: entry.category,
      targetType: entry.targetType?.slice(0, 40) ?? null,
      targetId: entry.targetId?.slice(0, 120) ?? null,
      result: entry.result,
      reason: entry.reason?.slice(0, 500) ?? null,
      details: entry.details ?? null,
      ipAddress: entry.meta.ipAddress,
      userAgent: entry.meta.userAgent?.slice(0, 400) ?? null,
    };
    const hash = auditHash(prevHash, fields);
    const row = { ...fields, result: entry.result, details: fields.details === null ? Prisma.DbNull : (fields.details as Prisma.InputJsonValue), prevHash, hash };
    prevHash = hash;
    return row;
  });
  await tx.adminAuditLog.createMany({ data: rows });
}
