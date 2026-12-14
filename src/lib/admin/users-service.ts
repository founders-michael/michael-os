import "server-only";

import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { invalidateCacheTags } from "@/lib/server-cache";
import { adminInvalidationTags } from "@/lib/resource-cache";
import { adminTransaction, writeAudit, writeAuditMany } from "@/lib/admin/audit-service";
import { adminRefusal, AdminError } from "@/lib/admin/admin-errors";
import { confirmPhrases, phraseMatches, reasonSchema } from "@/lib/admin/confirmations";
import { describeUserAgent, maskIp, USER_DETAIL_SELECT, USER_ROW_SELECT } from "@/lib/admin/user-dto";
import { getPlatformSettings } from "@/lib/admin/platform-settings";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { RequestMeta } from "@/lib/admin/request-meta";

/**
 * The console's only reader and writer of user accounts. Every select below
 * names its columns: identity (name, email), operational metadata (dates,
 * verification, sign-in methods, access, status) and counts. No task, goal,
 * habit, calendar, note, memory, context or conversation content is ever
 * selected — `user-dto.test.ts` checks the select objects for content fields.
 */

const auditActor = (actor: AdminSessionActor) => ({ userId: actor.userId, email: actor.email, roleKey: actor.roleKey });

export const userListQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(["active", "suspended", "unverified"]).optional(),
  onboarding: z.enum(["done", "pending"]).optional(),
  sort: z.enum(["joined", "name", "email"]).default("joined"),
  dir: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type UserListQuery = z.infer<typeof userListQuerySchema>;


export function userListWhere(query: Pick<UserListQuery, "q" | "status" | "onboarding">): Prisma.UserWhereInput {
  const and: Prisma.UserWhereInput[] = [];
  if (query.q) and.push({ OR: [{ email: { contains: query.q, mode: "insensitive" } }, { name: { contains: query.q, mode: "insensitive" } }, { id: query.q }] });
  if (query.status === "suspended") and.push({ suspension: { isNot: null } });
  if (query.status === "active") and.push({ suspension: { is: null }, emailVerified: true });
  if (query.status === "unverified") and.push({ suspension: { is: null }, emailVerified: false });
  if (query.onboarding === "done") and.push({ profile: { is: { onboardingCompleted: true } } });
  if (query.onboarding === "pending") and.push({ OR: [{ profile: { is: null } }, { profile: { is: { onboardingCompleted: false } } }] });
  return and.length ? { AND: and } : {};
}

type UserRowRecord = Prisma.UserGetPayload<{ select: typeof USER_ROW_SELECT }>;

export function toUserRow(user: UserRowRecord) {
  const status = user.suspension ? "suspended" as const : user.emailVerified ? "active" as const : "unverified" as const;
  return {
    id: user.id, name: user.name, email: user.email, emailVerified: user.emailVerified, status,
    joinedAt: user.createdAt.toISOString(),
    lastActiveAt: user.sessions[0]?.updatedAt.toISOString() ?? null,
    onboarded: Boolean(user.profile?.onboardingCompleted),
    timeZone: user.profile?.timeZone ?? null,
    signInMethods: [...new Set(user.accounts.map((account) => account.providerId))].sort(),
    products: user.productPermissionsReceived.map((grant) => grant.permission),
    adminRole: user.adminAssignment?.role.name ?? null,
  };
}
export type AdminUserRow = ReturnType<typeof toUserRow>;

export async function listUsers(query: UserListQuery) {
  const where = userListWhere(query);
  const orderBy: Prisma.UserOrderByWithRelationInput = query.sort === "name" ? { name: query.dir } : query.sort === "email" ? { email: query.dir } : { createdAt: query.dir };
  const [rows, total] = await Promise.all([
    prisma.user.findMany({ where, orderBy: [orderBy, { id: "asc" }], skip: (query.page - 1) * query.limit, take: query.limit, select: USER_ROW_SELECT }),
    prisma.user.count({ where }),
  ]);
  return { page: query.page, limit: query.limit, total, rows: rows.map(toUserRow) };
}

/** Counts across the whole user base for the Users screen's tabs. */
export async function userStatusCounts() {
  const [all, suspended, unverified] = await Promise.all([
    prisma.user.count(),
    prisma.userSuspension.count(),
    prisma.user.count({ where: { emailVerified: false, suspension: { is: null } } }),
  ]);
  return { all, suspended, unverified, active: Math.max(0, all - suspended - unverified) };
}

const DAY = 86_400_000;

/** One account as the console may see it: identity, access, sessions, activity counts, and admin history about it. */
export async function getUserDetail(userId: string, now = new Date()) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: USER_DETAIL_SELECT,
  });
  if (!user) return null;
  const since = new Date(now.getTime() - 30 * DAY);
  const [aiMessages30d, signIns30d, tickets, requests, impersonations, history] = await Promise.all([
    prisma.aiConversationMessage.count({ where: { userId, role: "USER", createdAt: { gte: since } } }),
    prisma.session.count({ where: { userId, createdAt: { gte: since } } }),
    prisma.supportTicket.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 10, select: { id: true, number: true, subject: true, status: true, priority: true, createdAt: true } }),
    prisma.dataSubjectRequest.findMany({ where: { userId }, orderBy: { requestedAt: "desc" }, take: 10, select: { id: true, kind: true, status: true, requestedAt: true, dueAt: true, scheduledFor: true } }),
    prisma.adminImpersonation.findMany({ where: { targetUserId: userId }, orderBy: { startedAt: "desc" }, take: 10, select: { id: true, adminId: true, reason: true, ticketId: true, startedAt: true, endedAt: true, expiresAt: true } }),
    prisma.adminAuditLog.findMany({ where: { targetType: "user", targetId: userId, occurredAt: { gte: new Date(now.getTime() - 365 * DAY) } }, orderBy: { id: "desc" }, take: 20, select: { id: true, occurredAt: true, actorEmail: true, action: true, result: true, reason: true } }),
  ]);
  const adminIds = [...new Set([...impersonations.map((row) => row.adminId), ...(user.suspension ? [user.suspension.suspendedById] : [])])];
  const admins = adminIds.length ? await prisma.user.findMany({ where: { id: { in: adminIds } }, select: { id: true, email: true } }) : [];
  const adminEmail = new Map(admins.map((admin) => [admin.id, admin.email]));
  const counts = user._count;
  return {
    ...toUserRow(user as unknown as UserRowRecord),
    onboardingStep: user.profile?.onboardingStep ?? 0,
    suspension: user.suspension ? { at: user.suspension.suspendedAt.toISOString(), reason: user.suspension.reason, by: adminEmail.get(user.suspension.suspendedById) ?? "an admin" } : null,
    signIns: user.accounts.map((account) => ({ provider: account.providerId, linkedAt: account.createdAt.toISOString() })),
    access: user.productPermissionsReceived.map((grant) => ({ permission: grant.permission, grantedAt: grant.grantedAt.toISOString() })),
    aiConsent: user.aiConsent ? { at: user.aiConsent.grantedAt.toISOString(), provider: user.aiConsent.provider } : null,
    sessions: user.sessions.map((session) => ({
      id: session.id, ref: session.id.slice(-6), createdAt: session.createdAt.toISOString(), lastSeenAt: session.updatedAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(), active: session.expiresAt > now, ip: maskIp(session.ipAddress), device: describeUserAgent(session.userAgent),
    })),
    counts: {
      tasks: counts.tasks, goals: counts.goals, habits: counts.habits, calendarEvents: counts.calendarEvents, memories: counts.memories,
      conversations: counts.aiConversations, focusSessions: counts.focusSessions, captures: counts.captures, projects: counts.lifeProjects, knowledge: counts.knowledgeEntries,
      aiMessages30d, signIns30d,
    },
    tickets: tickets.map((ticket) => ({ ...ticket, createdAt: ticket.createdAt.toISOString() })),
    dataRequests: requests.map((request) => ({ ...request, requestedAt: request.requestedAt.toISOString(), dueAt: request.dueAt.toISOString(), scheduledFor: request.scheduledFor?.toISOString() ?? null })),
    impersonations: impersonations.map((row) => ({ id: row.id, admin: adminEmail.get(row.adminId) ?? "former admin", reason: row.reason, ticketId: row.ticketId, startedAt: row.startedAt.toISOString(), endedAt: (row.endedAt ?? (row.expiresAt < now ? row.expiresAt : null))?.toISOString() ?? null })),
    history: history.map((row) => ({ id: row.id.toString(), at: row.occurredAt.toISOString(), actor: row.actorEmail ?? "system", action: row.action, result: row.result, reason: row.reason })),
  };
}
export type AdminUserDetail = NonNullable<Awaited<ReturnType<typeof getUserDetail>>>;

export const suspendSchema = z.object({ userIds: z.array(z.string().min(1).max(64)).min(1).max(100), reason: reasonSchema, confirmation: z.string().max(60) }).strict();

/**
 * Suspends accounts: a suspension row, every session (cookie and bearer)
 * deleted, any "view as" window on them ended. A new sign-in is refused by the
 * session hook in auth.ts. Admins and the actor are refused: an admin's access
 * is removed on Roles & Permissions first.
 */
export async function suspendUsers(actor: AdminSessionActor, input: z.infer<typeof suspendSchema>, meta: RequestMeta) {
  const ids = [...new Set(input.userIds)];
  const phrase = ids.length > 1 ? confirmPhrases.bulkSuspend(ids.length) : confirmPhrases.suspend();
  if (!phraseMatches(input.confirmation, phrase)) throw adminRefusal.invalid(`Type ${phrase} to confirm.`);
  if (ids.includes(actor.userId)) throw new AdminError(403, "ADMIN_SELF_ACTION", "You cannot suspend your own account.");
  const result = await adminTransaction(async (tx) => {
    const users = await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, suspension: { select: { userId: true } }, adminAssignment: { select: { userId: true } } } });
    if (users.length !== ids.length) throw adminRefusal.notFound("One of those accounts");
    const admins = users.filter((user) => user.adminAssignment);
    if (admins.length) throw new AdminError(403, "ADMIN_TARGET_IS_ADMIN", "An admin cannot be suspended here. Remove their admin role first.");
    const targets = users.filter((user) => !user.suspension).map((user) => user.id);
    if (targets.length === 0) throw adminRefusal.conflict("Those accounts are already suspended.");
    await tx.userSuspension.createMany({ data: targets.map((userId) => ({ userId, reason: input.reason, suspendedById: actor.userId })), skipDuplicates: true });
    const sessions = await tx.session.deleteMany({ where: { userId: { in: targets } } });
    await tx.adminImpersonation.updateMany({ where: { targetUserId: { in: targets }, endedAt: null }, data: { endedAt: new Date() } });
    await writeAuditMany(tx, targets.map((userId) => ({ actor: auditActor(actor), action: "users.suspend", category: "users" as const, result: "SUCCESS" as const, targetType: "user", targetId: userId, reason: input.reason, details: { bulk: targets.length > 1, batchSize: targets.length }, meta })));
    return { suspended: targets.length, sessionsEnded: sessions.count };
  });
  await invalidateCacheTags(adminInvalidationTags.metricsChanged());
  return result;
}

export const reasonOnlySchema = z.object({ reason: reasonSchema }).strict();

export async function unsuspendUser(actor: AdminSessionActor, userId: string, reason: string, meta: RequestMeta) {
  const result = await adminTransaction(async (tx) => {
    const removed = await tx.userSuspension.deleteMany({ where: { userId } });
    if (removed.count === 0) throw adminRefusal.conflict("That account is not suspended.");
    await writeAudit(tx, { actor: auditActor(actor), action: "users.unsuspend", category: "users", result: "SUCCESS", targetType: "user", targetId: userId, reason, meta });
    return { restored: true };
  });
  await invalidateCacheTags(adminInvalidationTags.metricsChanged());
  return result;
}

export const revokeSchema = z.object({ reason: reasonSchema, confirmation: z.string().max(60), sessionId: z.string().max(128).optional() }).strict();

/** Signs an account out everywhere, or out of one session. Destructive: needs the typed phrase for all sessions. */
export async function revokeSessions(actor: AdminSessionActor, userId: string, input: z.infer<typeof revokeSchema>, meta: RequestMeta) {
  if (!input.sessionId && !phraseMatches(input.confirmation, confirmPhrases.revokeSessions())) throw adminRefusal.invalid(`Type ${confirmPhrases.revokeSessions()} to confirm.`);
  if (userId === actor.userId) throw new AdminError(403, "ADMIN_SELF_ACTION", "Sign yourself out from your own account settings.");
  return adminTransaction(async (tx) => {
    const removed = await tx.session.deleteMany({ where: { userId, ...(input.sessionId ? { id: input.sessionId } : {}) } });
    await writeAudit(tx, { actor: auditActor(actor), action: input.sessionId ? "sessions.revoke_one" : "sessions.revoke_all", category: "security", result: "SUCCESS", targetType: "user", targetId: userId, reason: input.reason, details: { sessions: removed.count }, meta });
    return { revoked: removed.count };
  });
}

export const impersonateSchema = z.object({ reason: reasonSchema, ticketId: z.string().trim().max(64).optional() }).strict();

/**
 * Opens a read-only "view as" window on an account: never a session for that
 * user, at most 15 minutes (a CHECK enforces it), one open window per admin.
 */
export async function startImpersonation(actor: AdminSessionActor, userId: string, input: z.infer<typeof impersonateSchema>, meta: RequestMeta) {
  if (userId === actor.userId) throw new AdminError(403, "ADMIN_SELF_ACTION", "You cannot view as yourself.");
  const settings = await getPlatformSettings();
  const minutes = Math.min(15, settings.impersonationMinutes);
  return adminTransaction(async (tx) => {
    const target = await tx.user.findUnique({ where: { id: userId }, select: { id: true, adminAssignment: { select: { userId: true } } } });
    if (!target) throw adminRefusal.notFound("That account");
    if (target.adminAssignment) throw new AdminError(403, "ADMIN_TARGET_IS_ADMIN", "Admins cannot be viewed as.");
    const now = new Date();
    await tx.adminImpersonation.updateMany({ where: { adminId: actor.userId, endedAt: null, expiresAt: { gt: now } }, data: { endedAt: now } });
    const window = await tx.adminImpersonation.create({ data: { adminId: actor.userId, targetUserId: userId, reason: input.reason, ticketId: input.ticketId || null, startedAt: now, expiresAt: new Date(now.getTime() + minutes * 60_000) }, select: { id: true, expiresAt: true } });
    await writeAudit(tx, { actor: auditActor(actor), action: "users.impersonate.start", category: "users", result: "SUCCESS", targetType: "user", targetId: userId, reason: input.reason, details: { windowId: window.id, minutes, ticketId: input.ticketId ?? null }, meta });
    return { id: window.id, expiresAt: window.expiresAt.toISOString() };
  });
}

export async function endImpersonation(actor: AdminSessionActor, windowId: string, meta: RequestMeta) {
  return adminTransaction(async (tx) => {
    const window = await tx.adminImpersonation.findFirst({ where: { id: windowId, adminId: actor.userId }, select: { id: true, targetUserId: true, endedAt: true } });
    if (!window) throw adminRefusal.notFound("That view-as window");
    if (!window.endedAt) await tx.adminImpersonation.update({ where: { id: window.id }, data: { endedAt: new Date() } });
    await writeAudit(tx, { actor: auditActor(actor), action: "users.impersonate.end", category: "users", result: "SUCCESS", targetType: "user", targetId: window.targetUserId, details: { windowId: window.id }, meta });
    return { ended: true };
  });
}

/**
 * The "view as" page: what the account's own screens would show, as counts
 * and states only. Opening it is audited every time. It is refused once the
 * window ends, and it never contains a title, note, message or memory.
 */
export async function getViewAs(actor: AdminSessionActor, windowId: string, meta: RequestMeta, now = new Date()) {
  const window = await prisma.adminImpersonation.findFirst({
    where: { id: windowId, adminId: actor.userId, endedAt: null, expiresAt: { gt: now } },
    select: { id: true, targetUserId: true, expiresAt: true, reason: true, ticketId: true },
  });
  if (!window) return null;
  const userId = window.targetUserId;
  const weekAhead = new Date(now.getTime() + 7 * DAY);
  const [detail, tasksByStatus, goalsByStatus, habitsByStatus, dueSoon, overdue, eventsAhead, notificationPreference, unreadNotifications] = await Promise.all([
    getUserDetail(userId, now),
    prisma.task.groupBy({ by: ["status"], where: { userId }, _count: { _all: true } }),
    prisma.goal.groupBy({ by: ["status"], where: { userId }, _count: { _all: true } }),
    prisma.habit.groupBy({ by: ["status"], where: { userId }, _count: { _all: true } }),
    prisma.task.count({ where: { userId, status: { not: "COMPLETED" }, dueDate: { gte: now, lte: weekAhead } } }),
    prisma.task.count({ where: { userId, status: { not: "COMPLETED" }, dueDate: { lt: now } } }),
    prisma.calendarEvent.count({ where: { userId, startAt: { gte: now, lte: weekAhead } } }),
    prisma.notificationPreference.findUnique({ where: { userId }, select: { inAppTasks: true, inAppGoals: true, inAppHabits: true, emailTasks: true, emailGoals: true, emailHabits: true, inAppCheckIns: true, inAppAlerts: true } }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);
  if (!detail) return null;
  // A sensitive read: if it cannot be recorded, it is not shown.
  await adminTransaction((tx) => writeAudit(tx, { actor: auditActor(actor), action: "users.impersonate.view", category: "users", result: "SUCCESS", targetType: "user", targetId: userId, details: { windowId: window.id }, meta }));
  const group = (rows: Array<{ status: string; _count: { _all: number } }>) => Object.fromEntries(rows.map((row) => [row.status, row._count._all]));
  return {
    window: { id: window.id, expiresAt: window.expiresAt.toISOString(), reason: window.reason, ticketId: window.ticketId },
    user: detail,
    state: {
      tasks: group(tasksByStatus), goals: group(goalsByStatus), habits: group(habitsByStatus),
      dueThisWeek: dueSoon, overdue, eventsThisWeek: eventsAhead, unreadNotifications,
      notifications: notificationPreference,
    },
  };
}

const EXPORT_LIMIT = 10_000;

/** The export's rows: the list's own select, at most 10,000, newest first. */
export async function exportUsers(query: UserListQuery) {
  const rows = await prisma.user.findMany({ where: userListWhere(query), orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: EXPORT_LIMIT, select: USER_ROW_SELECT });
  return rows.map(toUserRow);
}
