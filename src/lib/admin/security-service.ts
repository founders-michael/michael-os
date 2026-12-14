import "server-only";

import { prisma } from "@/lib/prisma";
import { adminTransaction, writeAudit } from "@/lib/admin/audit-service";
import { adminRefusal, AdminError } from "@/lib/admin/admin-errors";
import { describeUserAgent, maskIp } from "@/lib/admin/user-dto";
import { fillBuckets, rangeBuckets, type DateRange } from "@/lib/admin/date-range";
import { sessionStartsSeries } from "@/lib/admin/metrics-sql";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { RequestMeta } from "@/lib/admin/request-meta";

/** Console sessions that have passed MFA and not expired: who is in the console now, from where. */
export async function listAdminSessions(now = new Date()) {
  const rows = await prisma.adminMfaSession.findMany({
    where: { expiresAt: { gt: now } },
    orderBy: { verifiedAt: "desc" },
    take: 100,
    select: { sessionId: true, userId: true, verifiedAt: true, expiresAt: true, session: { select: { ipAddress: true, userAgent: true, user: { select: { email: true, adminAssignment: { select: { role: { select: { name: true } } } } } } } } },
  });
  return rows.map((row) => ({
    sessionId: row.sessionId, userId: row.userId, email: row.session.user.email, role: row.session.user.adminAssignment?.role.name ?? "No longer an admin",
    verifiedAt: row.verifiedAt.toISOString(), expiresAt: row.expiresAt.toISOString(), device: describeUserAgent(row.session.userAgent), ip: maskIp(row.session.ipAddress),
  }));
}

/** Ends another admin's console session: the sign-in session itself, so they sign in and pass MFA again. */
export async function endAdminSession(actor: AdminSessionActor, sessionId: string, reason: string, meta: RequestMeta) {
  if (sessionId === actor.sessionId) throw new AdminError(403, "ADMIN_SELF_ACTION", "Sign out to end your own session.");
  return adminTransaction(async (tx) => {
    const row = await tx.adminMfaSession.findUnique({ where: { sessionId }, select: { userId: true } });
    if (!row) throw adminRefusal.notFound("That console session");
    await tx.session.deleteMany({ where: { id: sessionId } });
    await writeAudit(tx, { actor: { userId: actor.userId, email: actor.email, roleKey: actor.roleKey }, action: "admin.session.end", category: "security", result: "SUCCESS", targetType: "admin", targetId: row.userId, reason, meta });
  });
}

/**
 * Sessions started in the range, per bucket, and the latest 25 with device
 * and network only. Sessions that ended are gone (better-auth deletes them),
 * so these are a floor on sign-ins; the screen says so.
 */
export async function signInActivity(range: Pick<DateRange, "from" | "to" | "bucket">) {
  const [series, recent, deniedAdmin] = await Promise.all([
    sessionStartsSeries(range),
    prisma.session.findMany({ where: { createdAt: { gte: range.from, lt: range.to } }, orderBy: { createdAt: "desc" }, take: 25, select: { id: true, createdAt: true, ipAddress: true, userAgent: true, user: { select: { id: true, email: true } } } }),
    prisma.adminAuditLog.count({ where: { result: "DENIED", occurredAt: { gte: range.from, lt: range.to } } }),
  ]);
  return {
    total: series.reduce((sum, row) => sum + row.value, 0),
    deniedAdminAttempts: deniedAdmin,
    series: fillBuckets(rangeBuckets(range), { sessions: series }),
    recent: recent.map((session) => ({ ref: session.id.slice(-6), at: session.createdAt.toISOString(), userId: session.user.id, email: session.user.email, device: describeUserAgent(session.userAgent), ip: maskIp(session.ipAddress) })),
  };
}

/** The MFA posture of every admin, for the Security overview. */
export async function mfaPosture(now = new Date()) {
  const admins = await prisma.adminAssignment.findMany({ select: { userId: true, user: { select: { adminMfaFactor: { select: { confirmedAt: true, lockedUntil: true } } } } } });
  const enrolled = admins.filter((admin) => admin.user.adminMfaFactor?.confirmedAt).length;
  const locked = admins.filter((admin) => admin.user.adminMfaFactor?.lockedUntil && admin.user.adminMfaFactor.lockedUntil > now).length;
  return { admins: admins.length, enrolled, pending: admins.length - enrolled, locked };
}
