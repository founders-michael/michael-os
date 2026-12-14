import "server-only";

import { z } from "zod";
import { Prisma, type AdminAuditResult } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { isSerializationConflict, SERIALIZABLE_OPTIONS } from "@/lib/serializable-transaction";
import { findChainBreak } from "@/lib/admin/audit-chain";
import { AUDIT_CATEGORIES, lockAuditChain, writeAudit, type AuditEntry } from "@/lib/admin/audit-write";

/**
 * The only writer of `AdminAuditLog`. Rows are append-only (a trigger refuses
 * UPDATE, DELETE and TRUNCATE) and hash-chained: writers take turns
 * (`lockAuditChain`), each reads the newest hash and links to it, and
 * `prevHash` is unique, so two can never claim the same predecessor.
 */

export { AUDIT_CATEGORIES, writeAudit, writeAuditMany, type AuditActor, type AuditCategory, type AuditDetails, type AuditEntry } from "@/lib/admin/audit-write";

/** A lost race on the chain: a serialization conflict, or another writer took the same `prevHash`. */
function isChainConflict(error: unknown) {
  if (isSerializationConflict(error)) return true;
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return JSON.stringify(error.meta ?? {}).includes("prevHash");
  return false;
}

/**
 * Every admin mutation runs here: Serializable (rule 4), with its audit row in
 * the same transaction, so the change and its record commit together or not at
 * all. Admin mutations run one after another, so several admins (or a burst of
 * refusals) wait for each other instead of failing; the timeout covers the
 * wait. A conflict with the app's own writes is retried, three attempts in all.
 */
export async function adminTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => { await lockAuditChain(tx); return work(tx); }, { ...SERIALIZABLE_OPTIONS, timeout: 20_000 });
    } catch (error) {
      if (!isChainConflict(error) || attempt >= 3) throw error;
    }
  }
}

/** A record with nothing else to commit: a refusal, a failure, a read of something sensitive. */
export async function recordAudit(entry: AuditEntry) {
  try {
    await adminTransaction((tx) => writeAudit(tx, entry));
  } catch {
    console.error("[admin-audit] Could not write an audit record.");
  }
}

const MAX_RANGE_DAYS = 366;
const DAY_MS = 86_400_000;

export const auditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  category: z.enum(AUDIT_CATEGORIES).optional(),
  result: z.enum(["SUCCESS", "DENIED", "FAILED"]).optional(),
  actorId: z.string().min(1).max(64).optional(),
  targetType: z.string().min(1).max(40).optional(),
  targetId: z.string().min(1).max(120).optional(),
  action: z.string().min(1).max(80).optional(),
}).strict();
export type AuditQuery = z.infer<typeof auditQuerySchema>;

/** Every read is bounded by a date range (rule 3): the last 30 days by default, at most a year. */
export function auditRange(query: Pick<AuditQuery, "from" | "to">, now = new Date()) {
  const to = query.to ?? now;
  const from = query.from ?? new Date(to.getTime() - 30 * DAY_MS);
  if (from > to) return { from: to, to };
  if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY_MS) return { from: new Date(to.getTime() - MAX_RANGE_DAYS * DAY_MS), to };
  return { from, to };
}

export type AuditRow = {
  id: string; occurredAt: string; actorId: string | null; actorEmail: string | null; actorRole: string | null;
  action: string; category: string; targetType: string | null; targetId: string | null; result: AdminAuditResult;
  reason: string | null; details: unknown; ipAddress: string | null; userAgent: string | null; hash: string;
};

export async function listAuditLog(query: AuditQuery) {
  const range = auditRange(query);
  const where: Prisma.AdminAuditLogWhereInput = {
    occurredAt: { gte: range.from, lte: range.to },
    ...(query.category ? { category: query.category } : {}),
    ...(query.result ? { result: query.result } : {}),
    ...(query.actorId ? { actorId: query.actorId } : {}),
    ...(query.targetType ? { targetType: query.targetType } : {}),
    ...(query.targetId ? { targetId: query.targetId } : {}),
    ...(query.action ? { action: query.action } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.adminAuditLog.findMany({ where, orderBy: { id: "desc" }, skip: (query.page - 1) * query.limit, take: query.limit }),
    prisma.adminAuditLog.count({ where }),
  ]);
  return {
    range: { from: range.from.toISOString(), to: range.to.toISOString() },
    page: query.page, limit: query.limit, total,
    rows: rows.map((row): AuditRow => ({ ...row, id: row.id.toString(), occurredAt: row.occurredAt.toISOString() })),
  };
}

const VERIFY_MAX_ROWS = 5_000;

/** Re-hashes the newest rows (at most 5,000) and checks each link, including the link into the run. */
export async function verifyAuditChain() {
  const newest = await prisma.adminAuditLog.findMany({ orderBy: { id: "desc" }, take: VERIFY_MAX_ROWS });
  const rows = newest.reverse();
  if (rows.length === 0) return { checked: 0, intact: true, brokenAt: null as string | null, reason: null as string | null };
  const first = rows[0]!;
  const before = await prisma.adminAuditLog.findFirst({ where: { id: { lt: first.id } }, orderBy: { id: "desc" }, select: { hash: true } });
  if ((before?.hash ?? null) !== first.prevHash) return { checked: rows.length, intact: false, brokenAt: first.id.toString(), reason: "link" };
  const broken = findChainBreak(rows, first.prevHash);
  return { checked: rows.length, intact: broken === null, brokenAt: broken?.id ?? null, reason: broken?.reason ?? null };
}
