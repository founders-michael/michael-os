import { NextResponse, type NextRequest } from "next/server";
import { getPlatformSettings } from "@/lib/admin/platform-settings";
import { PLATFORM_DEFAULTS, type PlatformSettings } from "@/lib/admin/platform-settings-model";
import { platformGate } from "@/lib/platform-gate";
import { currentEnvironment, getFeatureRules, rulesFor } from "@/lib/feature-access";
import { allowedWhileOff, decideFeature, dependsOnPerson, featureForPath, NO_RULES, unavailableMessage } from "@/lib/features";

/**
 * Applies maintenance mode, read-only mode and the feature switches before a
 * request reaches the app, in one place, so no page or API can forget to.
 * It grants nothing: authorization stays in the routes, and a feature being
 * on says only that its route may answer.
 *
 * The settings are platform-wide, so this process keeps them for ten seconds
 * and refreshes in the background: after the first request none waits on the
 * database for this.
 */
const KEEP_MS = 10_000;
function kept<T>(read: () => Promise<T>, fallback: T) {
  let current: T | null = null;
  let readAt = 0;
  let reading: Promise<T> | null = null;
  const refresh = () => reading ??= read()
    .catch(() => current ?? fallback)
    .then((value) => { current = value; readAt = Date.now(); return value; })
    .finally(() => { reading = null; });
  return async () => {
    if (current === null) return refresh();
    if (Date.now() - readAt > KEEP_MS) void refresh();
    return current;
  };
}
const settings = kept<PlatformSettings>(getPlatformSettings, PLATFORM_DEFAULTS);
const featureRules = kept(getFeatureRules, NO_RULES);

/** Only a feature that is on for some people and off for others needs to know who is asking. */
async function signedInUserId(request: NextRequest) {
  try {
    const { auth } = await import("@/lib/auth");
    return (await auth.api.getSession({ headers: request.headers }))?.user.id ?? null;
  } catch { return null; }
}

async function featureGate(request: NextRequest) {
  const match = featureForPath(request.nextUrl.pathname);
  if (!match || (match.api && allowedWhileOff(request.method))) return null;
  const rules = await featureRules();
  const userId = dependsOnPerson(match.key, rules) ? await signedInUserId(request) : null;
  // Someone signed in has their own plan's exclusions; signed out, the free plan's (the route refuses them anyway).
  const theirs = userId ? await rulesFor(userId, rules, match.key).catch(() => rules) : rules;
  const decision = decideFeature(match.key, theirs, userId, currentEnvironment());
  return decision.on ? null : { ...match, why: decision.why };
}

export async function proxy(request: NextRequest) {
  const platform = await settings();
  const decision = platformGate({ pathname: request.nextUrl.pathname, method: request.method }, platform);
  if (decision === "pass") {
    const off = await featureGate(request);
    if (!off) return NextResponse.next();
    if (off.api) return NextResponse.json({ error: unavailableMessage(off.key, off.why), code: "FEATURE_UNAVAILABLE" }, { status: 503, headers: { "Cache-Control": "no-store" } });
    const page = new URL("/feature-unavailable", request.url);
    page.searchParams.set("feature", off.key);
    page.searchParams.set("why", off.why);
    return NextResponse.rewrite(page, { headers: { "Cache-Control": "no-store" } });
  }
  const headers = { "Retry-After": "300", "Cache-Control": "no-store" };
  // Next.js answers a rewritten page with the page's own status (200); the page is noindex, and the APIs below say 503.
  if (decision === "maintenance-page") return NextResponse.rewrite(new URL("/maintenance", request.url), { headers });
  return decision === "maintenance-api"
    ? NextResponse.json({ error: platform.maintenanceMessage, code: "MAINTENANCE" }, { status: 503, headers })
    : NextResponse.json({ error: "MichaelOS is read-only for maintenance, so this was not saved. Please try again later.", code: "READ_ONLY" }, { status: 503, headers });
}

// Signed-in app pages and their APIs. The landing page, sign-in pages and static files never pass through here.
// Razorpay's webhook is left out too: it reports money that already moved, so maintenance must not refuse it.
export const config = {
  matcher: [
    "/api/((?!admin|auth|internal|billing/webhook).*)",
    "/(assistant|calendar|check-in|focus|goals|habits|inbox|insights|knowledge|life|plan|plugins|projects|review|scenarios|settings|tasks|work|onboarding|products)/:path*",
  ],
};
