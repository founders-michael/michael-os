import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getCached, invalidateCacheTags } from "@/lib/server-cache";
import { adminInvalidationTags, cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import { checkAllServices } from "@/lib/service-checks";
import { SERVICES, uptimeStrip, type UptimeDay } from "@/lib/service-checks-model";
import { SCHEDULED_JOBS, jobState } from "@/lib/scheduled-jobs-model";
import { fillBuckets, rangeBuckets } from "@/lib/admin/date-range";

const DAY = 86_400_000;
export const UPTIME_DAYS = 90;

/** The live checks, shared for 20 seconds so ten open consoles do not mean ten probes. */
export async function currentHealth() {
  return getCached({
    namespace: "admin", scope: "platform", query: "service-checks", tags: [resourceCacheTags.adminHealth()], ttlSeconds: cacheTtlSeconds.adminHealth,
    compute: async () => ({ checks: await checkAllServices(), checkedAt: new Date().toISOString() }),
  });
}

/** "Run checks now": forgets the shared result and probes again. */
export async function recheckHealth() {
  await invalidateCacheTags(adminInvalidationTags.healthRechecked());
  return currentHealth();
}

function istDates(days: number, now: Date) {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });
  return Array.from({ length: days }, (_, index) => format.format(new Date(now.getTime() - (days - 1 - index) * DAY)));
}

/** Uptime per service per IST day for 90 days, from the checks each scheduler call makes. */
export async function uptimeHistory(now = new Date()) {
  const rows = await prisma.$queryRaw<Array<{ name: string; date: string; runs: number; failures: number }>>(Prisma.sql`
    SELECT "name", to_char("hour" AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS date, SUM("runs")::int AS runs, SUM("failures")::int AS failures
    FROM "OpsMetricHour" WHERE "kind" = 'SERVICE' AND "hour" >= ${new Date(now.getTime() - UPTIME_DAYS * DAY)} GROUP BY 1, 2`);
  const dates = istDates(UPTIME_DAYS, now);
  return SERVICES.map((service) => ({ ...service, ...uptimeStrip(rows.filter((row) => row.name === service.key) as UptimeDay[], dates) }));
}

/** Average answer time per service per hour, last 24 hours, with null where nothing was measured. */
export async function checkLatency(now = new Date()) {
  const from = new Date(now.getTime() - DAY);
  const rows = await prisma.opsMetricHour.findMany({ where: { kind: "SERVICE", name: { in: ["database", "cache", "engine", "planner"] }, hour: { gte: from } }, select: { name: true, hour: true, runs: true, failures: true, totalMs: true, maxMs: true } });
  const key = (hour: Date) => { const ist = new Date(hour.getTime() + 330 * 60_000); return `${ist.toISOString().slice(0, 11)}${String(ist.getUTCHours()).padStart(2, "0")}`; };
  const cells = new Map(rows.map((row) => [`${row.name}:${key(row.hour)}`, row]));
  return {
    // Hours start on the half hour in IST, so a UTC hour is matched to the IST hour it starts in.
    series: rangeBuckets({ from, to: now, bucket: "hour" }).map((bucket) => ({ label: bucket.label, ...Object.fromEntries(["database", "cache", "engine", "planner"].map((name) => {
      const cell = cells.get(`${name}:${bucket.key}`);
      return [name, cell && cell.runs > 0 ? Math.round(cell.totalMs / cell.runs) : null];
    })) }) as { label: string } & Record<string, number | string | null>),
    checks: rows.reduce((sum, row) => sum + row.runs, 0),
    failures: rows.reduce((sum, row) => sum + row.failures, 0),
  };
}

/** Server errors per hour over the last day, and the newest few. */
export async function recentServerErrors(now = new Date()) {
  const from = new Date(now.getTime() - DAY);
  const [byHour, latest, total] = await Promise.all([
    prisma.$queryRaw<Array<{ bucket: string; value: number }>>(Prisma.sql`
      SELECT to_char(date_trunc('hour', "occurredAt" AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD"T"HH24') AS bucket, COUNT(*)::int AS value
      FROM "ServerErrorEvent" WHERE "occurredAt" >= ${from} GROUP BY 1`),
    prisma.serverErrorEvent.findMany({ where: { occurredAt: { gte: from } }, orderBy: { occurredAt: "desc" }, take: 6, select: { id: true, occurredAt: true, route: true, method: true, errorName: true } }),
    prisma.serverErrorEvent.count({ where: { occurredAt: { gte: from } } }),
  ]);
  return { total, series: fillBuckets(rangeBuckets({ from, to: now, bucket: "hour" }), { errors: byHour }), latest: latest.map((row) => ({ ...row, occurredAt: row.occurredAt.toISOString() })) };
}

export async function jobStates(now = new Date()) {
  const rows = new Map((await prisma.jobControl.findMany({ select: { job: true, lastStartedAt: true, lastFinishedAt: true, lastStatus: true, pausedAt: true } })).map((row) => [row.job, row]));
  return SCHEDULED_JOBS.map((job) => {
    const row = rows.get(job.key);
    return { key: job.key, name: job.name, critical: job.critical, state: jobState(row, now), lastStartedAt: row?.lastStartedAt?.toISOString() ?? null };
  });
}

export async function openIncidents(take = 5) {
  const rows = await prisma.incident.findMany({ where: { status: { not: "RESOLVED" } }, orderBy: { startedAt: "desc" }, take, select: { id: true, title: true, severity: true, status: true, service: true, startedAt: true } });
  return rows.map((row) => ({ ...row, startedAt: row.startedAt.toISOString() }));
}
