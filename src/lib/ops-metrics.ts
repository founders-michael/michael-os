import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getProductConfig } from "@/lib/product-config";

export type OpsSample = { kind: "JOB" | "SERVICE"; name: string; ok: boolean; ms: number; processed?: number };

/**
 * Adds runs to the current hour's roll-up (`OpsMetricHour`), one statement for
 * any number of samples. The only writer of that table. Never throws: a
 * measurement must not break what it measures.
 */
export async function recordOpsSamples(samples: readonly OpsSample[], now = new Date()) {
  if (samples.length === 0) return;
  const hour = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);
  const values = Prisma.join(samples.map((sample) => {
    const ms = Math.max(0, Math.min(600_000, Math.round(sample.ms)));
    return Prisma.sql`(${sample.kind}::"OpsMetricKind", ${sample.name.slice(0, 40)}, ${hour}::timestamptz, 1, ${sample.ok ? 0 : 1}::int, ${Math.round(sample.processed ?? 0)}::int, ${ms}::int, ${ms}::int)`;
  }));
  try {
    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO "OpsMetricHour" AS m ("kind", "name", "hour", "runs", "failures", "processed", "totalMs", "maxMs") VALUES ${values}
      ON CONFLICT ("kind", "name", "hour") DO UPDATE SET
        "runs" = m."runs" + 1, "failures" = m."failures" + EXCLUDED."failures", "processed" = m."processed" + EXCLUDED."processed",
        "totalMs" = LEAST(m."totalMs"::bigint + EXCLUDED."totalMs", 2147483647)::int, "maxMs" = GREATEST(m."maxMs", EXCLUDED."maxMs")`);
  } catch {
    console.error("[ops] Could not record an hourly sample.");
  }
}

const DAY = 86_400_000;

/**
 * Drops records past the retention an admin published (product-config-model.ts).
 * Hourly totals are fixed at 100 days, because Platform Health shows 90.
 * Michael's usage totals keep 400 days, so a month can be set beside the same month last year.
 * Notifications people have read go only when a period is set, 5,000 a run.
 */
export async function pruneOpsRecords(now = new Date()) {
  const keep = await getProductConfig();
  const readBefore = new Date(now.getTime() - keep.readNotificationDays * DAY);
  const [metrics, usage, runs, errors, notifications] = await Promise.all([
    prisma.opsMetricHour.deleteMany({ where: { hour: { lt: new Date(now.getTime() - 100 * DAY) } } }),
    prisma.aiUsageHour.deleteMany({ where: { hour: { lt: new Date(now.getTime() - 400 * DAY) } } }),
    prisma.jobRun.deleteMany({ where: { startedAt: { lt: new Date(now.getTime() - keep.jobRunDays * DAY) } } }),
    prisma.serverErrorEvent.deleteMany({ where: { occurredAt: { lt: new Date(now.getTime() - keep.serverErrorDays * DAY) } } }),
    keep.readNotificationDays ? prisma.$executeRaw(Prisma.sql`DELETE FROM "Notification" WHERE "id" IN (SELECT "id" FROM "Notification" WHERE "readAt" < ${readBefore} ORDER BY "readAt" LIMIT 5000)`) : 0,
  ]);
  return metrics.count + usage.count + runs.count + errors.count + notifications;
}
