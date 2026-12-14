import "server-only";

import { prisma } from "@/lib/prisma";
import { checkCacheHealth, isSharedCacheConfigured } from "@/lib/server-cache";
import { recordOpsSamples } from "@/lib/ops-metrics";
import { judgeCheck, type ServiceCheck, type ServiceKey } from "@/lib/service-checks-model";

const TIMEOUT_MS = 4_000;

async function timed(work: () => Promise<{ ok: boolean; detail?: string }>) {
  const started = performance.now();
  try {
    const result = await work();
    return { ...result, ms: Math.round(performance.now() - started) };
  } catch {
    return { ok: false, ms: Math.round(performance.now() - started) };
  }
}

async function database() {
  return judgeCheck("database", { configured: true, ...(await timed(async () => { await prisma.$queryRaw`SELECT 1`; return { ok: true }; })) });
}

async function cache() {
  if (!isSharedCacheConfigured()) return judgeCheck("cache", { configured: false, ok: false, ms: 0, detail: "Not configured: every read goes to the database." });
  return judgeCheck("cache", { configured: true, ...(await timed(async () => ({ ok: await checkCacheHealth() }))) });
}

/** Asks a Python service whether it is ready. The answer's flags are read; nothing is sent but the request. */
async function ready(key: "engine" | "planner", baseUrl: string | undefined, tokenSet: boolean) {
  const url = baseUrl?.trim().replace(/\/$/, "");
  if (!url || !tokenSet) return judgeCheck(key, { configured: false, ok: false, ms: 0 });
  const result = await timed(async () => {
    const response = await fetch(`${url}/ready`, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store", redirect: "error" });
    const body = await response.json().catch(() => null) as { status?: unknown; provider?: unknown } | null;
    const ok = response.ok && body?.status === "ready";
    return { ok, detail: ok ? (typeof body?.provider === "string" ? `Ready, provider ${body.provider.slice(0, 20)}.` : "Ready.") : `Answered ${response.status}, not ready.` };
  });
  return judgeCheck(key, { configured: true, ...result });
}

/** Email is judged by what really happened in the last day, so a check never sends a message. */
async function email(now: Date): Promise<ServiceCheck> {
  if (!process.env.RESEND_API_KEY) return judgeCheck("email", { configured: false, ok: false, ms: 0, detail: "RESEND_API_KEY is not set, so nothing is sent." });
  const sent = await prisma.opsMetricHour.aggregate({ where: { kind: "SERVICE", name: "email", hour: { gte: new Date(now.getTime() - 86_400_000) } }, _sum: { runs: true, failures: true, totalMs: true } });
  const runs = sent._sum.runs ?? 0;
  const failures = sent._sum.failures ?? 0;
  if (runs === 0) return { key: "email", status: "idle", ms: null, detail: "Set up. No email sent in the last 24 hours, so nothing to judge it by." };
  return judgeCheck("email", { configured: true, ok: failures < runs, ms: Math.round((sent._sum.totalMs ?? 0) / runs), detail: failures === 0 ? `${runs} sent in 24 hours, none refused.` : `${failures} of ${runs} refused in 24 hours.` });
}

export async function checkService(key: ServiceKey, now = new Date()): Promise<ServiceCheck> {
  if (key === "database") return database();
  if (key === "cache") return cache();
  if (key === "engine") return ready("engine", process.env.INTELLIGENCE_SERVICE_URL, (process.env.INTELLIGENCE_SERVICE_TOKEN ?? "").length >= 32);
  if (key === "planner") return ready("planner", process.env.PLANNER_SERVICE_URL, Boolean(process.env.PLANNER_SERVICE_TOKEN));
  try { return await email(now); }
  catch { return judgeCheck("email", { configured: true, ok: false, ms: 0, detail: "Send history could not be read." }); }
}

export async function checkAllServices(now = new Date()): Promise<ServiceCheck[]> {
  return Promise.all((["database", "cache", "engine", "planner", "email"] as const).map((key) => checkService(key, now)));
}

/** One sample per scheduler call. Email is measured where it is sent, and a service that is off has no uptime. */
export async function sampleServices(now = new Date()) {
  const checks = (await checkAllServices(now)).filter((check) => check.key !== "email" && check.status !== "off");
  await recordOpsSamples(checks.map((check) => ({ kind: "SERVICE", name: check.key, ok: check.status !== "down", ms: check.ms ?? 0 })), now);
  return checks.length;
}
