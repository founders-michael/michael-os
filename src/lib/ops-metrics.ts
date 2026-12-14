import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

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

/** Drops operations records past their retention: hourly totals 100 days, job runs 90, server errors 30. */
export async function pruneOpsRecords(now = new Date()) {
  const [metrics, runs, errors] = await Promise.all([
    prisma.opsMetricHour.deleteMany({ where: { hour: { lt: new Date(now.getTime() - 100 * DAY) } } }),
    prisma.jobRun.deleteMany({ where: { startedAt: { lt: new Date(now.getTime() - 90 * DAY) } } }),
    prisma.serverErrorEvent.deleteMany({ where: { occurredAt: { lt: new Date(now.getTime() - 30 * DAY) } } }),
  ]);
  return metrics.count + runs.count + errors.count;
}
