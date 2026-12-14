import { z } from "zod";
import { privateJson } from "@/lib/private-api-response";
import { getRequestSession } from "@/lib/request-user-context";
import { recordDenied, resolveAdmin } from "@/lib/admin/admin-context";
import { verifyAdminMfa } from "@/lib/admin/mfa-service";
import { requestMetaFrom } from "@/lib/admin/request-meta";
import { consumeAdminRateLimit } from "@/lib/admin/rate-limit";
import { ADMIN_RATE_LIMITS } from "@/lib/admin/rate-limit-core";

const bodySchema = z.object({ code: z.string().regex(/^\d{6}$/) }).strict();

/** Confirms an authenticator code for this sign-in session (enrolment or challenge). */
export async function POST(request: Request) {
  const meta = requestMetaFrom(request.headers);
  const resolution = await resolveAdmin();
  if (resolution.state === "unauthenticated") return Response.json({ error: "Sign in to use the admin console.", code: "ADMIN_UNAUTHENTICATED" }, { status: 401 });
  if (resolution.state === "not_admin") {
    await recordDenied(resolution, "admin.mfa.verify", "security", meta);
    return Response.json({ error: "This account has no admin access.", code: "ADMIN_REQUIRED" }, { status: 403 });
  }
  if (resolution.state === "ready") return privateJson({ ok: true, alreadyVerified: true });

  const limit = await consumeAdminRateLimit(`mfa:${resolution.actor.userId}`, ADMIN_RATE_LIMITS.mfa);
  if (!limit.allowed) return Response.json({ error: `Too many attempts. Wait ${limit.retryAfterSeconds} seconds.`, code: "ADMIN_RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Enter the 6-digit code from your authenticator app.", code: "ADMIN_INVALID_REQUEST" }, { status: 400 });

  const session = await getRequestSession();
  if (!session) return Response.json({ error: "Sign in to use the admin console.", code: "ADMIN_UNAUTHENTICATED" }, { status: 401 });
  try {
    const result = await verifyAdminMfa(resolution.actor, new Date(session.session.expiresAt), parsed.data.code, meta);
    if (result.ok) return privateJson({ ok: true, expiresAt: result.expiresAt.toISOString() });
    if (result.code === "LOCKED") return Response.json({ error: "Too many wrong codes. The console is locked for 15 minutes for this account.", code: "ADMIN_MFA_LOCKED" }, { status: 423 });
    if (result.code === "NOT_ENROLLED") return Response.json({ error: "Reload the page to set up your authenticator.", code: "ADMIN_MFA_NOT_ENROLLED" }, { status: 409 });
    return Response.json({ error: "That code did not work. Check the time on your phone and try the newest code.", code: "ADMIN_MFA_INVALID" }, { status: 400 });
  } catch {
    console.error("[admin-mfa] Verification failed.");
    return Response.json({ error: "Could not check the code. Try again.", code: "ADMIN_FAILED" }, { status: 500 });
  }
}
