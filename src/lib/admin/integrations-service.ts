import "server-only";

import { probeRazorpay } from "@/lib/billing-gateway";

import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getCacheMetrics } from "@/lib/server-cache";
import { checkService } from "@/lib/service-checks";
import { SCHEDULER_LATE_MINUTES } from "@/lib/scheduled-jobs-model";
import { recordAudit } from "@/lib/admin/audit-service";
import { adminRefusal } from "@/lib/admin/admin-errors";
import { reasonSchema } from "@/lib/admin/confirmations";
import { formatRelative, maskSecret } from "@/lib/admin/format";
import { currentHealth, recheckHealth } from "@/lib/admin/health-service";
import { getPlatformSettings } from "@/lib/admin/platform-settings";
import { changePlatformSettings } from "@/lib/admin/settings-service";
import { INTEGRATIONS, integrationState, judgeOAuthProbe, type Integration } from "@/lib/admin/integrations-model";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { RequestMeta } from "@/lib/admin/request-meta";

const DAY = 86_400_000;
const actorOf = (actor: AdminSessionActor) => ({ userId: actor.userId, email: actor.email, roleKey: actor.roleKey });
const isSet = (name: string) => Boolean(process.env[name]?.trim());

export function integrationOf(key: string): Integration {
  const integration = INTEGRATIONS.find((item) => item.key === key);
  if (!integration) throw adminRefusal.notFound("That integration");
  return integration;
}

/** People whose only way in is this provider: they are locked out while it is disconnected. */
async function soleProviderCounts() {
  const rows = await prisma.$queryRaw<Array<{ provider: string; linked: number; sole: number }>>(Prisma.sql`
    WITH methods AS (SELECT "userId", COUNT(DISTINCT "providerId") AS n FROM "account" GROUP BY 1)
    SELECT a."providerId" AS provider, COUNT(*)::int AS linked, COUNT(*) FILTER (WHERE m.n = 1)::int AS sole
    FROM "account" a JOIN methods m ON m."userId" = a."userId" WHERE a."providerId" IN ('google', 'github') GROUP BY 1`);
  return new Map(rows.map((row) => [row.provider, row]));
}

const count = (value: number, noun: string) => `${value.toLocaleString("en-IN")} ${noun}${value === 1 ? "" : "s"}`;

/** Every integration with its state, masked key, real usage and last test. No key leaves the server. */
export async function listIntegrations(now = new Date()) {
  const month = new Date(now.getTime() - 30 * DAY);
  const [settings, health, week, records, providers, scheduler] = await Promise.all([
    getPlatformSettings(),
    currentHealth(),
    prisma.opsMetricHour.groupBy({ by: ["name"], where: { kind: "SERVICE", hour: { gte: month } }, _sum: { runs: true, failures: true } }),
    prisma.adminAuditLog.findMany({ where: { targetType: "integration", action: { in: ["integrations.test", "integrations.rotation"] }, occurredAt: { gte: new Date(now.getTime() - 365 * DAY) } }, orderBy: { id: "desc" }, take: 200, select: { action: true, targetId: true, occurredAt: true, result: true, details: true } }),
    soleProviderCounts(),
    prisma.jobControl.aggregate({ _max: { lastStartedAt: true } }),
  ]);
  const called = scheduler._max.lastStartedAt;
  const cache = getCacheMetrics();
  return INTEGRATIONS.map((item) => {
    const configured = item.env.every(isSet);
    const disconnected = Boolean(item.disconnect && settings.disabledIntegrations.includes(item.disconnect));
    const test = records.find((row) => row.action === "integrations.test" && row.targetId === item.key);
    const rotation = records.find((row) => row.action === "integrations.rotation" && row.targetId === item.key);
    const check = health.checks.find((row) => row.key === item.service);
    const answering = item.key === "scheduler" ? Boolean(called && now.getTime() - called.getTime() < SCHEDULER_LATE_MINUTES * 60_000)
      : check && check.status !== "idle" && check.status !== "off" ? check.status !== "down" : null;
    const metric = week.find((row) => row.name === item.service);
    const runs = metric?._sum.runs ?? 0;
    const provider = providers.get(item.key);
    const usage = item.key === "resend" ? count(runs, "email") + " in 30 days"
      : provider || item.disconnect === "google" || item.disconnect === "github" ? count(provider?.linked ?? 0, "linked account")
      : item.key === "upstash" ? (cache.hits + cache.misses > 0 ? `${Math.round(cache.hitRatio * 100)}% of reads served from cache on this server` : "No reads on this server yet")
      : item.key === "scheduler" ? (called ? `Last called ${formatRelative(called, now)}` : "Never called")
      : runs > 0 ? count(runs, "check") + " in 30 days" : "Not measured yet";
    return {
      key: item.key, name: item.name, category: item.category, description: item.description, without: item.without, rotate: item.rotate,
      env: item.env.map((name) => ({ name, set: isSet(name) })),
      masked: configured ? (item.secretEnv ? maskSecret(process.env[item.secretEnv]) : "••••••••") : null,
      secretEnv: item.secretEnv ?? item.env[0]!,
      state: integrationState({ configured, disconnected, lastTestOk: test ? test.result === "SUCCESS" : null, answering }),
      canDisconnect: item.disconnect, disconnected,
      usage, failureRate: runs > 0 ? (metric?._sum.failures ?? 0) / runs : null,
      locksOut: provider?.sole ?? 0,
      lastTest: test ? { at: test.occurredAt.toISOString(), ok: test.result === "SUCCESS", detail: typeof (test.details as { detail?: unknown } | null)?.detail === "string" ? (test.details as { detail: string }).detail : "" } : null,
      lastRotation: rotation?.occurredAt.toISOString() ?? null,
    };
  });
}
export type IntegrationCard = Awaited<ReturnType<typeof listIntegrations>>[number];

async function probe(url: string, init: RequestInit) {
  return fetch(url, { ...init, signal: AbortSignal.timeout(6_000), cache: "no-store", redirect: "error" });
}

/** Asks the provider whether it accepts our credentials. Sends no email, signs nobody in and reads no user data. */
async function testIntegration(key: string): Promise<{ ok: boolean; detail: string }> {
  if (key === "resend") {
    const response = await probe("https://api.resend.com/domains", { headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}` } });
    const body = await response.json().catch(() => null) as { name?: unknown } | null;
    if (response.ok) return { ok: true, detail: "Resend accepts this key." };
    // A key limited to sending may not list domains; being told so means the key itself is valid.
    if (body?.name === "restricted_api_key") return { ok: true, detail: "Resend accepts this key (sending only)." };
    return { ok: false, detail: `Resend refused this key (${response.status}).` };
  }
  if (key === "google") {
    const response = await probe("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code: "connection-test", client_id: process.env.GOOGLE_CLIENT_ID ?? "", client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "", redirect_uri: `${process.env.BETTER_AUTH_URL ?? ""}/api/auth/callback/google` }) });
    const body = await response.json().catch(() => null) as { error?: unknown } | null;
    return judgeOAuthProbe(typeof body?.error === "string" ? body.error : null);
  }
  if (key === "github") {
    const response = await probe("https://github.com/login/oauth/access_token", { method: "POST", headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code: "connection-test", client_id: process.env.GITHUB_CLIENT_ID ?? "", client_secret: process.env.GITHUB_CLIENT_SECRET ?? "" }) });
    const body = await response.json().catch(() => null) as { error?: unknown } | null;
    return judgeOAuthProbe(typeof body?.error === "string" ? body.error : null);
  }
  if (key === "razorpay") return probeRazorpay();
  if (key === "scheduler") {
    const last = await prisma.jobControl.aggregate({ _max: { lastStartedAt: true } });
    const at = last._max.lastStartedAt;
    if ((process.env.CRON_SECRET ?? "").length < 32) return { ok: false, detail: "CRON_SECRET is shorter than 32 characters, so every call is refused." };
    return at && Date.now() - at.getTime() < SCHEDULER_LATE_MINUTES * 60_000 ? { ok: true, detail: `The scheduler called within the last ${SCHEDULER_LATE_MINUTES} minutes.` } : { ok: false, detail: `The scheduler has not called in the last ${SCHEDULER_LATE_MINUTES} minutes.` };
  }
  const check = await checkService(integrationOf(key).service!);
  return { ok: check.status === "ok" || check.status === "slow", detail: check.detail };
}

export async function runIntegrationTest(actor: AdminSessionActor, key: string, meta: RequestMeta) {
  const integration = integrationOf(key);
  if (!integration.env.every(isSet)) throw adminRefusal.conflict(`${integration.name} is not configured: set ${integration.env.join(" and ")}.`);
  const started = performance.now();
  let result: { ok: boolean; detail: string };
  try { result = await testIntegration(key); }
  catch { result = { ok: false, detail: "It could not be reached." }; }
  const ms = Math.round(performance.now() - started);
  await recordAudit({ actor: actorOf(actor), action: "integrations.test", category: "ops", result: result.ok ? "SUCCESS" : "FAILED", targetType: "integration", targetId: key, details: { ms, detail: result.detail }, meta });
  await recheckHealth();
  return { ...result, ms };
}

export const rotationSchema = z.object({ reason: reasonSchema }).strict();

/** Records that a rotation started. The key itself is never sent here: it changes in the environment, with a deploy. */
export async function recordRotation(actor: AdminSessionActor, key: string, reason: string, meta: RequestMeta) {
  const integration = integrationOf(key);
  if (!integration.rotate) throw adminRefusal.conflict(`${integration.name} has no key to rotate.`);
  await recordAudit({ actor: actorOf(actor), action: "integrations.rotation", category: "ops", result: "SUCCESS", targetType: "integration", targetId: key, reason, meta });
  return { key };
}

export const connectionSchema = z.object({ connected: z.boolean(), reason: reasonSchema, confirmation: z.string().max(80) }).strict();

/** Switches an integration off or on for everyone, as a platform settings version. The code that uses it checks and refuses. */
export async function setIntegrationConnected(actor: AdminSessionActor, key: string, input: z.infer<typeof connectionSchema>, meta: RequestMeta) {
  const target = integrationOf(key).disconnect;
  if (!target) throw adminRefusal.conflict("That integration cannot be disconnected from the console.");
  const result = await changePlatformSettings(actor, (current) => ({
    ...current,
    disabledIntegrations: input.connected ? current.disabledIntegrations.filter((item) => item !== target) : [...new Set([...current.disabledIntegrations, target])].sort(),
  }), { reason: input.reason, confirmation: input.confirmation, action: input.connected ? "integrations.connect" : "integrations.disconnect", category: "ops" }, meta);
  await recheckHealth();
  return result;
}
