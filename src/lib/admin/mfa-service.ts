import "server-only";

import { prisma } from "@/lib/prisma";
import { generateTotpSecret, otpauthUri, totpDriftSeconds, verifyTotp } from "@/lib/admin/totp";
import { qrPath } from "@/lib/admin/qr";
import { openSecret, sealSecret, secretBoxKey } from "@/lib/admin/secret-box";
import { adminTransaction, writeAudit } from "@/lib/admin/audit-service";
import { adminRefusal, AdminError } from "@/lib/admin/admin-errors";
import { SUPER_ADMIN } from "@/lib/admin/permissions";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { RequestMeta } from "@/lib/admin/request-meta";

/**
 * The console's second factor. Better Auth's own two-factor plugin challenges
 * only email and password sign-in, and admins may sign in with Google or
 * GitHub, so the console asks for an authenticator code itself: once per
 * sign-in session, valid for twelve hours, never longer than the session.
 */

export const MFA_SESSION_HOURS = 12;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;
const ISSUER = "MichaelOS Admin";

/**
 * The enrolment an admin without a confirmed factor sees: an unconfirmed
 * secret is created once and shown again until it is confirmed, so reloading
 * the page does not invalidate the code an app has just been given.
 */
export async function enrolmentFor(actor: Pick<AdminSessionActor, "userId" | "email">) {
  const key = secretBoxKey();
  const existing = await prisma.adminMfaFactor.findUnique({ where: { userId: actor.userId } });
  if (existing?.confirmedAt) return null;
  // Two tabs, or a page and its prefetch, may enrol at once: the second insert does nothing and both show the stored secret.
  // (An upsert would not do: Prisma reads first, so the loser fails on the unique key.)
  if (!existing) await prisma.adminMfaFactor.createMany({ data: [{ userId: actor.userId, secretCiphertext: sealSecret(generateTotpSecret(), key) }], skipDuplicates: true });
  const stored = existing ?? await prisma.adminMfaFactor.findUniqueOrThrow({ where: { userId: actor.userId } });
  const secret = openSecret(stored.secretCiphertext, key);
  const uri = otpauthUri({ secret, account: actor.email, issuer: ISSUER });
  return { secret, uri, qr: qrPath(uri) };
}

export type MfaVerification = { ok: true; expiresAt: Date } | { ok: false; code: "INVALID_CODE" | "LOCKED" | "NOT_ENROLLED"; lockedUntil?: Date } | { ok: false; code: "SETUP_MISMATCH"; driftSeconds: number | null };

/**
 * Checks a code for the current sign-in session. A used step never works
 * again; five wrong codes lock the factor for fifteen minutes. Success, failure
 * and lockout are each audited inside the transaction that records them.
 *
 * While the factor is not confirmed, wrong codes are audited and rate limited
 * but do not lock it: the secret is on that person's screen, so there is
 * nothing to guess, and a lock only punishes a mistyped key. The refusal then
 * says whether the key or the phone's clock is what is wrong.
 */
export async function verifyAdminMfa(actor: AdminSessionActor, sessionExpiresAt: Date, code: string, meta: RequestMeta, now = new Date()): Promise<MfaVerification> {
  const key = secretBoxKey();
  const auditActor = { userId: actor.userId, email: actor.email, roleKey: actor.roleKey };
  return adminTransaction(async (tx) => {
    const factor = await tx.adminMfaFactor.findUnique({ where: { userId: actor.userId } });
    if (!factor) return { ok: false, code: "NOT_ENROLLED" } as const;
    if (factor.lockedUntil && factor.lockedUntil > now) {
      await writeAudit(tx, { actor: auditActor, action: "admin.mfa.verify", category: "security", result: "DENIED", details: { reason: "locked" }, meta });
      return { ok: false, code: "LOCKED", lockedUntil: factor.lockedUntil } as const;
    }
    const check = verifyTotp(openSecret(factor.secretCiphertext, key), code, now.getTime(), factor.lastUsedStep);
    if (!check.ok && !factor.confirmedAt) {
      const driftSeconds = totpDriftSeconds(openSecret(factor.secretCiphertext, key), code, now.getTime());
      await writeAudit(tx, { actor: auditActor, action: "admin.mfa.enrol", category: "security", result: "DENIED", details: { reason: driftSeconds === null ? "wrong_key" : "clock" }, meta });
      return { ok: false, code: "SETUP_MISMATCH", driftSeconds } as const;
    }
    if (!check.ok) {
      const failedAttempts = factor.failedAttempts + 1;
      const lockedUntil = failedAttempts >= MAX_FAILED_ATTEMPTS ? new Date(now.getTime() + LOCKOUT_MINUTES * 60_000) : null;
      await tx.adminMfaFactor.update({ where: { userId: factor.userId }, data: { failedAttempts: lockedUntil ? 0 : failedAttempts, lockedUntil } });
      await writeAudit(tx, { actor: auditActor, action: lockedUntil ? "admin.mfa.locked" : "admin.mfa.verify", category: "security", result: "DENIED", details: { failedAttempts }, meta });
      return lockedUntil ? { ok: false, code: "LOCKED", lockedUntil } as const : { ok: false, code: "INVALID_CODE" } as const;
    }
    const firstConfirmation = !factor.confirmedAt;
    await tx.adminMfaFactor.update({
      where: { userId: factor.userId },
      data: { lastUsedStep: check.step, failedAttempts: 0, lockedUntil: null, ...(firstConfirmation ? { confirmedAt: now } : {}) },
    });
    const twelveHours = new Date(now.getTime() + MFA_SESSION_HOURS * 3_600_000);
    const expiresAt = sessionExpiresAt < twelveHours ? sessionExpiresAt : twelveHours;
    await tx.adminMfaSession.upsert({
      where: { sessionId: actor.sessionId },
      create: { sessionId: actor.sessionId, userId: actor.userId, verifiedAt: now, expiresAt },
      update: { userId: actor.userId, verifiedAt: now, expiresAt },
    });
    await writeAudit(tx, { actor: auditActor, action: firstConfirmation ? "admin.mfa.enrol" : "admin.mfa.verify", category: "security", result: "SUCCESS", meta });
    return { ok: true, expiresAt };
  });
}

/**
 * Removes another admin's factor so they enrol again (a lost phone). Never
 * one's own: an admin who could reset their own factor would make it optional.
 */
export async function resetAdminMfa(actor: AdminSessionActor, targetUserId: string, reason: string, meta: RequestMeta) {
  if (targetUserId === actor.userId) throw adminRefusal.conflict("You cannot reset your own authenticator. Ask another admin.");
  return adminTransaction(async (tx) => {
    const target = await tx.adminAssignment.findUnique({ where: { userId: targetUserId }, select: { role: { select: { key: true } } } });
    if (!target) throw adminRefusal.notFound("That admin");
    if (target.role.key === SUPER_ADMIN) throw new AdminError(403, "ADMIN_SUPER_ADMIN_IMMUTABLE", "A Super Admin's authenticator is reset from the command line only.");
    await tx.adminMfaFactor.deleteMany({ where: { userId: targetUserId } });
    await tx.adminMfaSession.deleteMany({ where: { userId: targetUserId } });
    await writeAudit(tx, { actor: { userId: actor.userId, email: actor.email, roleKey: actor.roleKey }, action: "admin.mfa.reset", category: "security", result: "SUCCESS", targetType: "admin", targetId: targetUserId, reason, meta });
  });
}
