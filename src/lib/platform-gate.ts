import type { PlatformSettings } from "@/lib/admin/platform-settings-model";

/**
 * What maintenance and read-only mode do to one request. Pure; `proxy.ts`
 * applies it. The admin console, sign-in and the scheduler are never gated,
 * or an admin could not switch maintenance off again.
 */
const NEVER_GATED = [/^\/admin(?:\/|$)/, /^\/api\/admin(?:\/|$)/, /^\/api\/auth(?:\/|$)/, /^\/api\/internal(?:\/|$)/, /^\/maintenance$/];
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export type GateDecision = "pass" | "maintenance-page" | "maintenance-api" | "read-only";

export function platformGate(request: { pathname: string; method: string }, settings: Pick<PlatformSettings, "maintenanceMode" | "readOnlyMode">): GateDecision {
  if (NEVER_GATED.some((pattern) => pattern.test(request.pathname))) return "pass";
  const api = request.pathname.startsWith("/api/");
  if (settings.maintenanceMode) return api ? "maintenance-api" : "maintenance-page";
  if (settings.readOnlyMode && api && !SAFE_METHODS.has(request.method.toUpperCase())) return "read-only";
  return "pass";
}
