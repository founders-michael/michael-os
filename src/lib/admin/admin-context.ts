import "server-only";

import { cache } from "react";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { ZodError } from "zod";
import { prisma } from "@/lib/prisma";
import { privateJson } from "@/lib/private-api-response";
import { getRequestSession } from "@/lib/request-user-context";
import { can, type AdminActor, type AdminPermission } from "@/lib/admin/permissions";
import { effectivePermissions } from "@/lib/admin/role-seed";
import { AdminError, adminRefusal } from "@/lib/admin/admin-errors";
import { recordAudit, type AuditCategory } from "@/lib/admin/audit-service";
import { requestMetaFrom, type RequestMeta } from "@/lib/admin/request-meta";
import { consumeAdminRateLimit } from "@/lib/admin/rate-limit";
import { ADMIN_RATE_LIMITS } from "@/lib/admin/rate-limit-core";

/**
 * The admin console's one gate, server-side, in order: a signed-in session →
 * an admin role assignment (and no suspension) → a confirmed authenticator
 * code for this session → the permission the action needs. Pages and APIs
 * both call it; nothing about admin access is decided in the browser.
 */

export type AdminSessionActor = AdminActor & {
  email: string;
  name: string;
  roleName: string;
  sessionId: string;
  mfaExpiresAt: Date | null;
};

export type AdminResolution =
  | { state: "unauthenticated" }
  | { state: "not_admin"; userId: string; email: string }
  | { state: "mfa_required"; actor: AdminSessionActor; enrolled: boolean }
  | { state: "ready"; actor: AdminSessionActor };

export const resolveAdmin = cache(async (): Promise<AdminResolution> => {
  const session = await getRequestSession();
  if (!session) return { state: "unauthenticated" };
  const userId = session.user.id;
  const now = new Date();
  const [assignment, suspension, factor, mfaSession] = await Promise.all([
    prisma.adminAssignment.findUnique({ where: { userId }, select: { role: { select: { key: true, name: true, permissions: true } } } }),
    prisma.userSuspension.findUnique({ where: { userId }, select: { userId: true } }),
    prisma.adminMfaFactor.findUnique({ where: { userId }, select: { confirmedAt: true } }),
    prisma.adminMfaSession.findUnique({ where: { sessionId: session.session.id }, select: { userId: true, expiresAt: true } }),
  ]);
  if (!assignment || suspension) return { state: "not_admin", userId, email: session.user.email };
  const mfaValid = Boolean(mfaSession && mfaSession.userId === userId && mfaSession.expiresAt > now && factor?.confirmedAt);
  const actor: AdminSessionActor = {
    userId,
    email: session.user.email,
    name: session.user.name,
    roleKey: assignment.role.key,
    roleName: assignment.role.name,
    permissions: effectivePermissions(assignment.role),
    sessionId: session.session.id,
    mfaExpiresAt: mfaValid ? mfaSession!.expiresAt : null,
  };
  if (!mfaValid) return { state: "mfa_required", actor, enrolled: Boolean(factor?.confirmedAt) };
  return { state: "ready", actor };
});

/**
 * Whether to show someone the way into the console from the app: they hold an
 * admin role and are not suspended. A link, never a grant: `/admin` still
 * passes through `requireAdminPage` (authenticator code, permissions).
 */
export const hasAdminConsoleRole = cache(async (userId: string) => {
  const [assignment, suspension] = await Promise.all([
    prisma.adminAssignment.findUnique({ where: { userId }, select: { userId: true } }),
    prisma.userSuspension.findUnique({ where: { userId }, select: { userId: true } }),
  ]);
  return Boolean(assignment && !suspension);
});

export async function currentRequestMeta(): Promise<RequestMeta> {
  return requestMetaFrom(await headers());
}

function auditActor(resolution: AdminResolution) {
  if (resolution.state === "not_admin") return { userId: resolution.userId, email: resolution.email, roleKey: null };
  if (resolution.state === "mfa_required" || resolution.state === "ready") return { userId: resolution.actor.userId, email: resolution.actor.email, roleKey: resolution.actor.roleKey };
  return null;
}

/**
 * Records a refusal, at most once per actor and action per ten minutes, so a
 * refused admin (or a non-admin probing /admin) leaves a trail without being
 * able to flood the log.
 */
export async function recordDenied(resolution: AdminResolution, action: string, category: AuditCategory, meta: RequestMeta, details?: Record<string, string>) {
  const actor = auditActor(resolution);
  const bucket = `denied:${actor?.userId ?? `ip:${meta.ipAddress ?? "unknown"}`}:${action}`;
  const gate = await consumeAdminRateLimit(bucket, ADMIN_RATE_LIMITS.deniedAudit);
  if (!gate.allowed) return;
  await recordAudit({ actor, action, category, result: "DENIED", details: details ?? null, meta });
}

/**
 * For admin pages. Unauthenticated → sign-in; not an admin → 404 (the console's
 * existence is not confirmed to non-admins); no MFA this session → the MFA step.
 * With a permission, returns whether the actor holds it so the page can render
 * its locked state; the refusal is audited.
 *
 * A prefetched link stops at connection(): only a screen someone opened runs
 * its queries and service checks, or records a refusal.
 */
export async function requireAdminPage(options: { permission?: PermissionNeed; screen?: string } = {}) {
  await connection();
  const resolution = await resolveAdmin();
  if (resolution.state === "unauthenticated") redirect("/lifestyle/login");
  if (resolution.state === "not_admin") {
    await recordDenied(resolution, "admin.console.open", "access", await currentRequestMeta());
    notFound();
  }
  if (resolution.state === "mfa_required") redirect("/admin/mfa");
  const actor = resolution.actor;
  const allowed = options.permission ? canAny(actor, options.permission) : true;
  if (!allowed && options.permission) {
    await recordDenied(resolution, `admin.screen.${options.screen ?? "open"}`, "access", await currentRequestMeta(), { permission: needLabel(options.permission) });
  }
  return { actor, allowed };
}

/** One permission, or any one of several. */
export type PermissionNeed = AdminPermission | readonly AdminPermission[];
const needLabel = (need: PermissionNeed) => (typeof need === "string" ? need : need.join(" or "));
const canAny = (actor: AdminActor, need: PermissionNeed) => (typeof need === "string" ? can(actor, need) : need.some((permission) => can(actor, permission)));

export type AdminApiContext = { actor: AdminSessionActor; meta: RequestMeta };

type AdminApiOptions = {
  /** The permission the endpoint needs; null for what every admin may do (ask for access, read their own permissions). */
  permission: PermissionNeed | null;
  /** The audit action name for a refusal of this endpoint. */
  action: string;
  category: AuditCategory;
  kind?: "read" | "write" | "model";
};

export function adminErrorResponse(error: unknown) {
  if (error instanceof AdminError) {
    const init: ResponseInit = { status: error.status };
    if (error.retryAfterSeconds) init.headers = { "Retry-After": String(error.retryAfterSeconds) };
    return Response.json({ error: error.message, code: error.code }, init);
  }
  if (error instanceof ZodError) return Response.json({ error: "The request was not valid.", code: "ADMIN_INVALID_REQUEST", fields: error.flatten().fieldErrors }, { status: 400 });
  return null;
}

/**
 * Wraps an admin API handler: rate limit → gate → permission → handler. A
 * refusal is audited as DENIED; an unexpected failure as FAILED. The handler
 * writes its own SUCCESS row inside its transaction (`adminTransaction`).
 */
export async function withAdminApi(request: Request, options: AdminApiOptions, handler: (context: AdminApiContext) => Promise<Response>) {
  const meta = requestMetaFrom(request.headers);
  const resolution = await resolveAdmin();
  try {
    const subject = auditActor(resolution)?.userId ?? `ip:${meta.ipAddress ?? "unknown"}`;
    const rule = ADMIN_RATE_LIMITS[options.kind ?? "read"];
    const limit = await consumeAdminRateLimit(`${options.kind ?? "read"}:${subject}`, rule);
    if (!limit.allowed) throw adminRefusal.rateLimited(limit.retryAfterSeconds);
    if (resolution.state === "unauthenticated") throw adminRefusal.unauthenticated();
    if (resolution.state === "not_admin") {
      await recordDenied(resolution, options.action, options.category, meta);
      throw adminRefusal.notAdmin();
    }
    if (resolution.state === "mfa_required") {
      await recordDenied(resolution, options.action, options.category, meta, { reason: "mfa" });
      throw adminRefusal.mfaRequired();
    }
    if (options.permission && !canAny(resolution.actor, options.permission)) {
      await recordDenied(resolution, options.action, options.category, meta, { permission: needLabel(options.permission) });
      throw adminRefusal.permission(needLabel(options.permission));
    }
    return await handler({ actor: resolution.actor, meta });
  } catch (error) {
    const known = adminErrorResponse(error);
    if (known) {
      // A refusal the handler raised (its own guard: self-escalation, Super Admin) is audited like the gate's.
      if (error instanceof AdminError && error.status === 403 && resolution.state === "ready" && error.code !== "ADMIN_PERMISSION_DENIED") {
        await recordDenied(resolution, options.action, options.category, meta, { code: error.code });
      }
      return known;
    }
    console.error(`[admin] ${options.action} failed.`);
    if (resolution.state === "ready") {
      await recordAudit({ actor: { userId: resolution.actor.userId, email: resolution.actor.email, roleKey: resolution.actor.roleKey }, action: options.action, category: options.category, result: "FAILED", meta });
    }
    return Response.json({ error: "Something went wrong. The action was not completed.", code: "ADMIN_FAILED" }, { status: 500 });
  }
}

/** Reads a JSON body without throwing on a malformed one. */
export async function readAdminJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw adminRefusal.invalid("The request body must be JSON.");
  }
}

export { privateJson };
