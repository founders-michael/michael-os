import "server-only";

import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { adminTransaction, recordAudit, writeAudit } from "@/lib/admin/audit-service";
import { adminRefusal, AdminError } from "@/lib/admin/admin-errors";
import { reasonSchema } from "@/lib/admin/confirmations";
import { fillBuckets, rangeBuckets, type DateRange } from "@/lib/admin/date-range";
import { runJobNow } from "@/lib/scheduled-jobs";
import { jobState, SCHEDULED_JOB_KEYS, SCHEDULED_JOBS, type ScheduledJobKey } from "@/lib/scheduled-jobs-model";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { RequestMeta } from "@/lib/admin/request-meta";

const actorOf = (actor: AdminSessionActor) => ({ userId: actor.userId, email: actor.email, roleKey: actor.roleKey });
const bucketSql = { hour: "hour", day: "day", week: "week", month: "month" } as const;

/** Every scheduled job with its state, and how it did in the range (every run counts, including those that found nothing due). */
export async function jobOverview(range: DateRange, now = new Date()) {
  const [controls, totals, throughput] = await Promise.all([
    prisma.jobControl.findMany(),
    prisma.opsMetricHour.groupBy({ by: ["name"], where: { kind: "JOB", hour: { gte: range.from, lt: range.to } }, _sum: { runs: true, failures: true, processed: true, totalMs: true }, _max: { maxMs: true } }),
    prisma.$queryRaw<Array<{ bucket: string; value: number }>>(Prisma.sql`
      SELECT to_char(date_trunc(${Prisma.raw(`'${bucketSql[range.bucket]}'`)}, "hour" AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD"T"HH24') AS bucket, SUM("processed")::int AS value
      FROM "OpsMetricHour" WHERE "kind" = 'JOB' AND "hour" >= ${range.from} AND "hour" < ${range.to} GROUP BY 1`),
  ]);
  const people = await prisma.user.findMany({ where: { id: { in: controls.flatMap((row) => (row.pausedById ? [row.pausedById] : [])) } }, select: { id: true, email: true } });
  const jobs = SCHEDULED_JOBS.map((job) => {
    const control = controls.find((row) => row.job === job.key);
    const total = totals.find((row) => row.name === job.key);
    const runs = total?._sum.runs ?? 0;
    return {
      ...job, state: jobState(control, now),
      lastStartedAt: control?.lastStartedAt?.toISOString() ?? null,
      paused: control?.pausedAt ? { at: control.pausedAt.toISOString(), reason: control.pauseReason ?? "", by: people.find((person) => person.id === control.pausedById)?.email ?? "an admin" } : null,
      runs, failures: total?._sum.failures ?? 0, processed: total?._sum.processed ?? 0,
      successRate: runs ? (runs - (total?._sum.failures ?? 0)) / runs : null,
      averageMs: runs ? Math.round((total?._sum.totalMs ?? 0) / runs) : null, maxMs: total?._max.maxMs ?? null,
    };
  });
  return { jobs, throughput: fillBuckets(rangeBuckets(range), { processed: throughput }) };
}
export type JobOverviewRow = Awaited<ReturnType<typeof jobOverview>>["jobs"][number];

export const jobRunsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  job: z.enum(SCHEDULED_JOB_KEYS).optional(),
  status: z.enum(["SUCCEEDED", "FAILED"]).optional(),
  trigger: z.enum(["SCHEDULE", "MANUAL"]).optional(),
});

/** The recorded runs in the range: those that sent something, failed, or were started by hand. */
export async function listJobRuns(query: z.infer<typeof jobRunsQuerySchema>, range: Pick<DateRange, "from" | "to">) {
  const where: Prisma.JobRunWhereInput = { startedAt: { gte: range.from, lt: range.to }, job: query.job, status: query.status, trigger: query.trigger };
  const [total, rows] = await Promise.all([
    prisma.jobRun.count({ where }),
    prisma.jobRun.findMany({ where, orderBy: { startedAt: "desc" }, skip: (query.page - 1) * query.limit, take: query.limit, select: { id: true, job: true, status: true, trigger: true, startedAt: true, durationMs: true, processed: true, failed: true, error: true } }),
  ]);
  return { page: query.page, limit: query.limit, total, rows: rows.map((row) => ({ ...row, name: SCHEDULED_JOBS.find((job) => job.key === row.job)?.name ?? row.job, startedAt: row.startedAt.toISOString() })) };
}
export type JobRunRow = Awaited<ReturnType<typeof listJobRuns>>["rows"][number];

export function jobKeyOf(value: string): ScheduledJobKey {
  const job = SCHEDULED_JOB_KEYS.find((key) => key === value);
  if (!job) throw adminRefusal.notFound("That job");
  return job;
}

export const jobPauseSchema = z.object({ paused: z.boolean(), reason: reasonSchema }).strict();
export const jobRunSchema = z.object({ reason: reasonSchema }).strict();

/** Pauses or resumes a job. The scheduler reads this before every run. A critical job cannot be paused. */
export async function setJobPaused(actor: AdminSessionActor, job: ScheduledJobKey, input: z.infer<typeof jobPauseSchema>, meta: RequestMeta) {
  if (input.paused && SCHEDULED_JOBS.find((item) => item.key === job)!.critical) throw new AdminError(409, "ADMIN_JOB_CRITICAL", "This job is critical and cannot be paused.");
  return adminTransaction(async (tx) => {
    const current = await tx.jobControl.findUnique({ where: { job }, select: { pausedAt: true } });
    if (Boolean(current?.pausedAt) === input.paused) throw adminRefusal.conflict(input.paused ? "That job is already paused." : "That job is not paused.");
    const data = input.paused ? { pausedAt: new Date(), pausedById: actor.userId, pauseReason: input.reason } : { pausedAt: null, pausedById: null, pauseReason: null };
    await tx.jobControl.upsert({ where: { job }, create: { job, ...data }, update: data });
    await writeAudit(tx, { actor: actorOf(actor), action: input.paused ? "ops.job.pause" : "ops.job.resume", category: "ops", result: "SUCCESS", targetType: "job", targetId: job, reason: input.reason, meta });
    return { job, paused: input.paused };
  });
}

/**
 * Runs one job now. It claims only work that is due, exactly as the scheduler
 * does, so pressing it twice sends nothing twice. The run is audited
 * with its outcome.
 */
export async function runJob(actor: AdminSessionActor, job: ScheduledJobKey, reason: string, meta: RequestMeta) {
  const outcome = await runJobNow(job);
  if (!outcome) throw adminRefusal.conflict("That job is paused. Resume it first.");
  await recordAudit({
    actor: actorOf(actor), action: "ops.job.run", category: "ops", result: outcome.status === "SUCCEEDED" ? "SUCCESS" : "FAILED", targetType: "job", targetId: job, reason,
    details: { processed: outcome.processed, failed: outcome.failed, durationMs: outcome.durationMs }, meta,
  });
  return { status: outcome.status, processed: outcome.processed, failed: outcome.failed, durationMs: outcome.durationMs, error: outcome.error };
}
