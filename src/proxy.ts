import { NextResponse, type NextRequest } from "next/server";
import { getPlatformSettings } from "@/lib/admin/platform-settings";
import { PLATFORM_DEFAULTS, type PlatformSettings } from "@/lib/admin/platform-settings-model";
import { platformGate } from "@/lib/platform-gate";

/**
 * Applies maintenance and read-only mode before a request reaches the app, in
 * one place, so no page or API can forget to. It decides nothing about who the
 * user is: authorization stays in the routes.
 *
 * The settings are platform-wide and hold no user data, so this process keeps
 * them for ten seconds and refreshes in the background: after the first
 * request none waits on the database for this.
 */
const KEEP_MS = 10_000;
let current: PlatformSettings | null = null;
let readAt = 0;
let reading: Promise<PlatformSettings> | null = null;

function refresh() {
  reading ??= getPlatformSettings()
    .catch(() => current ?? PLATFORM_DEFAULTS)
    .then((settings) => { current = settings; readAt = Date.now(); return settings; })
    .finally(() => { reading = null; });
  return reading;
}

async function settings() {
  if (!current) return refresh();
  if (Date.now() - readAt > KEEP_MS) void refresh();
  return current;
}

export async function proxy(request: NextRequest) {
  const platform = await settings();
  const decision = platformGate({ pathname: request.nextUrl.pathname, method: request.method }, platform);
  if (decision === "pass") return NextResponse.next();
  const headers = { "Retry-After": "300", "Cache-Control": "no-store" };
  // Next.js answers a rewritten page with the page's own status (200); the page is noindex, and the APIs below say 503.
  if (decision === "maintenance-page") return NextResponse.rewrite(new URL("/maintenance", request.url), { headers });
  return decision === "maintenance-api"
    ? NextResponse.json({ error: platform.maintenanceMessage, code: "MAINTENANCE" }, { status: 503, headers })
    : NextResponse.json({ error: "MichaelOS is read-only for maintenance, so this was not saved. Please try again later.", code: "READ_ONLY" }, { status: 503, headers });
}

// Signed-in app pages and their APIs. The landing page, sign-in pages and static files never pass through here.
export const config = {
  matcher: [
    "/api/((?!admin|auth|internal).*)",
    "/(assistant|calendar|check-in|focus|goals|habits|inbox|insights|knowledge|life|plan|plugins|projects|review|scenarios|settings|tasks|work|onboarding|products)/:path*",
  ],
};
