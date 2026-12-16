import "server-only";

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { adminTransaction, writeAudit } from "@/lib/admin/audit-service";
import { adminRefusal, AdminError } from "@/lib/admin/admin-errors";
import { confirmPhrases, phraseMatches, reasonSchema } from "@/lib/admin/confirmations";
import { getPlatformSettings } from "@/lib/admin/platform-settings";
import { nextDsrStatus, type DsrAction } from "@/lib/admin/dsr-model";
import { APIError } from "better-auth/api";
import { SUBSCRIPTION_BLOCKS_DELETION, assertAccountCanBeDeleted, purgeDeletedAccountCache, removeAuthLeftovers, removeSupportAndFeatureTraces } from "@/lib/account-deletion";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { RequestMeta } from "@/lib/admin/request-meta";

/**
 * Data subject requests under the DPDP Act 2023 and GDPR: export, deletion
 * and rectification. Logged by support or security, verified and approved by
 * a Security Admin (privacy.requests) other than whoever logged it, and for a
 * deletion, carried out only after the grace period. The transitions are the
 * pure rules in dsr-model.ts.
 */

const auditActor = (actor: AdminSessionActor) => ({ userId: actor.userId, email: actor.email, roleKey: actor.roleKey });
const DAY = 86_400_000;

export const dsrQuerySchema = z.object({
  status: z.enum(["open", "RECEIVED", "VERIFIED", "APPROVED", "SCHEDULED", "COMPLETED", "REJECTED"]).default("open"),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export async function listDataRequests(query: z.infer<typeof dsrQuerySchema>) {
  const where = query.status === "open" ? { status: { in: ["RECEIVED" as const, "VERIFIED" as const, "APPROVED" as const, "SCHEDULED" as const] } } : { status: query.status };
  const [rows, total] = await Promise.all([
    prisma.dataSubjectRequest.findMany({
      where, orderBy: { dueAt: "asc" }, skip: (query.page - 1) * query.limit, take: query.limit,
      select: { id: true, kind: true, status: true, source: true, reason: true, requestedAt: true, dueAt: true, verifiedAt: true, approvedAt: true, approvedById: true, scheduledFor: true, completedAt: true, createdById: true, user: { select: { id: true, email: true, name: true } } },
    }),
    prisma.dataSubjectRequest.count({ where }),
  ]);
  return {
    page: query.page, limit: query.limit, total,
    rows: rows.map((row) => ({
      id: row.id, kind: row.kind, status: row.status, source: row.source, reason: row.reason,
      user: row.user ? { id: row.user.id, email: row.user.email, name: row.user.name } : null,
      requestedAt: row.requestedAt.toISOString(), dueAt: row.dueAt.toISOString(), verifiedAt: row.verifiedAt?.toISOString() ?? null,
      approvedAt: row.approvedAt?.toISOString() ?? null, scheduledFor: row.scheduledFor?.toISOString() ?? null, completedAt: row.completedAt?.toISOString() ?? null,
      createdById: row.createdById,
    })),
  };
}

export const dsrCreateSchema = z.object({ email: z.email().max(320), kind: z.enum(["EXPORT", "DELETION", "RECTIFICATION"]), reason: reasonSchema }).strict();

/** Logs a request received from the account holder. Due in 30 days, the response window both laws allow. */
export async function createDataRequest(actor: AdminSessionActor, input: z.infer<typeof dsrCreateSchema>, meta: RequestMeta) {
  return adminTransaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { email: input.email.toLowerCase() }, select: { id: true } });
    if (!user) throw adminRefusal.notFound("An account with that email");
    const open = await tx.dataSubjectRequest.findFirst({ where: { userId: user.id, kind: input.kind, status: { in: ["RECEIVED", "VERIFIED", "APPROVED", "SCHEDULED"] } }, select: { id: true } });
    if (open) throw adminRefusal.conflict("An open request of this kind already exists for this account.");
    const now = new Date();
    const request = await tx.dataSubjectRequest.create({ data: { userId: user.id, kind: input.kind, source: "USER", reason: input.reason, requestedAt: now, dueAt: new Date(now.getTime() + 30 * DAY), createdById: actor.userId }, select: { id: true } });
    await writeAudit(tx, { actor: auditActor(actor), action: "privacy.request.create", category: "privacy", result: "SUCCESS", targetType: "user", targetId: user.id, reason: input.reason, details: { requestId: request.id, kind: input.kind }, meta });
    return request;
  });
}

export const dsrActionSchema = z.object({ action: z.enum(["verify", "approve", "complete", "reject"]), reason: reasonSchema, confirmation: z.string().max(60).default("") }).strict();

/**
 * Moves a request one step. Approval is by a different admin than whoever
 * logged it. Completing a deletion deletes the account through the same path
 * as self-service deletion (organization check, cascade, auth leftovers,
 * cache), only once the grace period has passed, and only with the phrase.
 */
export async function advanceDataRequest(actor: AdminSessionActor, requestId: string, input: z.infer<typeof dsrActionSchema>, meta: RequestMeta, now = new Date()) {
  const settings = await getPlatformSettings();
  const request = await prisma.dataSubjectRequest.findUnique({ where: { id: requestId }, select: { id: true, kind: true, status: true, userId: true, createdById: true, scheduledFor: true, user: { select: { email: true, adminAssignment: { select: { userId: true } } } } } });
  if (!request) throw adminRefusal.notFound("That request");
  const next = nextDsrStatus({ kind: request.kind, status: request.status, scheduledFor: request.scheduledFor }, input.action as DsrAction, now);
  if (!next.ok) throw adminRefusal.conflict(next.message);
  if (input.action === "approve" && request.createdById === actor.userId) throw new AdminError(403, "ADMIN_SECOND_APPROVER", "Another admin must approve a request you logged.");
  const deleting = input.action === "complete" && request.kind === "DELETION";
  if (deleting) {
    if (!phraseMatches(input.confirmation, confirmPhrases.deleteAccount())) throw adminRefusal.invalid(`Type ${confirmPhrases.deleteAccount()} to confirm.`);
    if (!request.userId || !request.user) throw adminRefusal.conflict("The account no longer exists.");
    if (request.user.adminAssignment) throw new AdminError(403, "ADMIN_TARGET_IS_ADMIN", "Remove this person's admin role before deleting the account.");
    try {
      await assertAccountCanBeDeleted(request.userId);
    } catch (error) {
      if (error instanceof APIError && (error.body as { code?: string } | undefined)?.code === SUBSCRIPTION_BLOCKS_DELETION) {
        throw adminRefusal.conflict("The person's subscription could not be stopped at the payment gateway, so the account was not deleted. Try again in a few minutes.");
      }
      throw adminRefusal.conflict("This account belongs to an organization, so it cannot be deleted from the console. Its organization data needs a decision first.");
    }
  }
  const data = {
    status: next.status,
    ...(input.action === "verify" ? { verifiedAt: now } : {}),
    ...(input.action === "approve" ? { approvedById: actor.userId, approvedAt: now, ...(next.status === "SCHEDULED" ? { scheduledFor: new Date(now.getTime() + settings.deletionGraceDays * DAY) } : {}) } : {}),
    ...(input.action === "complete" ? { completedAt: now } : {}),
  };
  await adminTransaction(async (tx) => {
    const updated = await tx.dataSubjectRequest.updateMany({ where: { id: request.id, status: request.status }, data });
    if (updated.count === 0) throw adminRefusal.conflict("The request changed while you were looking at it. Reload and try again.");
    if (deleting) await tx.user.delete({ where: { id: request.userId! } });
    await writeAudit(tx, { actor: auditActor(actor), action: `privacy.request.${input.action}`, category: "privacy", result: "SUCCESS", targetType: "user", targetId: request.userId, reason: input.reason, details: { requestId: request.id, kind: request.kind, status: next.status }, meta });
  });
  if (deleting && request.user) {
    await removeAuthLeftovers({ id: request.userId!, email: request.user.email });
    await removeSupportAndFeatureTraces({ id: request.userId!, email: request.user.email });
    await purgeDeletedAccountCache(request.userId!);
  }
  return { status: next.status };
}
