import { Prisma, type AdminAuditResult } from "@/generated/prisma/client";
import { auditHash, type AuditChainFields } from "@/lib/admin/audit-chain";
import type { RequestMeta } from "@/lib/admin/request-meta";

/**
 * Appends one row to the admin audit chain inside the caller's transaction.
 * Free of server-only imports so the bootstrap script records its grant the
 * same way the console does. Callers outside scripts use `adminTransaction`.
 */

export const AUDIT_CATEGORIES = ["access", "users", "features", "config", "ai", "billing", "notifications", "templates", "ops", "security", "privacy", "roles", "support"] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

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

const AUDIT_LOCK = Prisma.sql`SELECT pg_advisory_xact_lock(7321904118)`;

export async function writeAudit(tx: Prisma.TransactionClient, entry: AuditEntry) {
  await tx.$executeRaw(AUDIT_LOCK);
  const previous = await tx.adminAuditLog.findFirst({ orderBy: { id: "desc" }, select: { hash: true } });
  const fields: AuditChainFields = {
    occurredAt: new Date(),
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
    userAgent: entry.meta.userAgent,
  };
  const prevHash = previous?.hash ?? null;
  await tx.adminAuditLog.create({
    data: { ...fields, result: entry.result, details: fields.details === null ? Prisma.DbNull : (fields.details as Prisma.InputJsonValue), prevHash, hash: auditHash(prevHash, fields) },
  });
}

