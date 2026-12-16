import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { runDueReminders } from "@/lib/reminder-service";
import { runDueDigests } from "@/lib/digest-service";
import { runDueCheckIns } from "@/lib/check-in-service";
import { runDueAlerts } from "@/lib/proactive-service";
import { runDueCampaigns } from "@/lib/admin/campaigns-service";
import { pruneIdempotencyRecords } from "@/lib/idempotency";
import { runBillingUpkeep } from "@/lib/billing-service";
import { pruneOpsRecords, recordOpsSamples } from "@/lib/ops-metrics";
import { recordBudgetAlerts } from "@/lib/admin/ai-usage-service";
import { sampleServices } from "@/lib/service-checks";
import { SCHEDULED_JOB_KEYS, safeErrorLabel, worthRecording, type JobOutcome, type ScheduledJobKey } from "@/lib/scheduled-jobs-model";

type JobWork = { processed: number; failed: number; result: unknown };

const JOBS: Record<ScheduledJobKey, (now: Date, trigger: "SCHEDULE" | "MANUAL") => Promise<JobWork>> = {
  "task-reminders": async (now) => { const run = await runDueReminders(now); return { processed: run.claimed, failed: run.emailFailed, result: run }; },
  digests: async (now) => { const run = await runDueDigests(now); return { processed: run.habits.claimed + run.goals.claimed, failed: run.habits.emailFailed + run.goals.emailFailed, result: run }; },
  "check-ins": async (now) => { const run = await runDueCheckIns(now); return { processed: run.claimed, failed: 0, result: run }; },
  "proactive-alerts": async (now) => { const run = await runDueAlerts(now); return { processed: run.claimed, failed: 0, result: run }; },
  announcements: async (now) => { const run = await runDueCampaigns(now); return { processed: run.inApp + run.emailed + run.emailFailed, failed: run.emailFailed, result: run }; },
  "billing-upkeep": async (now) => { const run = await runBillingUpkeep(now); return { processed: run.processed, failed: run.failed, result: run }; },
  "retry-key-cleanup": async (now) => { const count = await pruneIdempotencyRecords(now); return { processed: count, failed: 0, result: count }; },
  "ops-upkeep": async (now, trigger) => {
    await sampleServices(now);
    // Pruning early in each hour is enough, since the tables are bounded by age; five minutes wide, so the slowest cron allowed still hits it.
    const pruned = trigger === "MANUAL" || now.getUTCMinutes() < 5 ? await pruneOpsRecords(now) : 0;
    const alerts = await recordBudgetAlerts(now);
    return { processed: pruned + alerts, failed: 0, result: pruned };
  },
};

/** Marks the jobs as started and returns those an admin has paused, in one statement. */
async function startJobs(jobs: readonly ScheduledJobKey[], now: Date) {
  const values = Prisma.join(jobs.map((job) => Prisma.sql`(${job}, ${now}::timestamptz)`));
  const rows = await prisma.$queryRaw<Array<{ job: string; paused: boolean }>>(Prisma.sql`
    INSERT INTO "JobControl" AS c ("job", "lastStartedAt") VALUES ${values}
    ON CONFLICT ("job") DO UPDATE SET "lastStartedAt" = CASE WHEN c."pausedAt" IS NULL THEN EXCLUDED."lastStartedAt" ELSE c."lastStartedAt" END
    RETURNING c."job", c."pausedAt" IS NOT NULL AS paused`);
  return new Set(rows.filter((row) => row.paused).map((row) => row.job));
}

async function finishJobs(outcomes: readonly JobOutcome[], trigger: "SCHEDULE" | "MANUAL") {
  if (outcomes.length === 0) return;
  const finished = Prisma.join(outcomes.map((item) => Prisma.sql`(${item.job}, ${new Date(item.startedAt.getTime() + item.durationMs)}::timestamptz, ${item.status}::"JobRunStatus")`));
  const recorded = outcomes.filter((outcome) => worthRecording(outcome, trigger));
  await Promise.all([
    prisma.$executeRaw(Prisma.sql`UPDATE "JobControl" AS c SET "lastFinishedAt" = v.at, "lastStatus" = v.status FROM (VALUES ${finished}) AS v(job, at, status) WHERE c."job" = v.job`),
    recorded.length ? prisma.jobRun.createMany({
      data: recorded.map((item) => ({ job: item.job, status: item.status, trigger, startedAt: item.startedAt, finishedAt: new Date(item.startedAt.getTime() + item.durationMs), durationMs: item.durationMs, processed: item.processed, failed: item.failed, error: item.error })),
    }) : null,
    recordOpsSamples(outcomes.map((item) => ({ kind: "JOB", name: item.job, ok: item.status === "SUCCEEDED", ms: item.durationMs, processed: item.processed }))),
  ]);
}

async function runOne(job: ScheduledJobKey, trigger: "SCHEDULE" | "MANUAL") {
  const startedAt = new Date();
  try {
    const work = await JOBS[job](startedAt, trigger);
    return { outcome: { job, status: "SUCCEEDED", startedAt, durationMs: Date.now() - startedAt.getTime(), processed: work.processed, failed: work.failed, error: null } satisfies JobOutcome, result: work.result };
  } catch (error) {
    console.error(`[jobs] ${job} failed: ${safeErrorLabel(error)}.`);
    return { outcome: { job, status: "FAILED", startedAt, durationMs: Date.now() - startedAt.getTime(), processed: 0, failed: 0, error: safeErrorLabel(error) } satisfies JobOutcome, result: null };
  }
}

/**
 * One scheduler call: every job that is not paused, one after another so task
 * reminders go first. A job that fails does not stop the ones after it. Each
 * claims its own due work atomically, so an overlapping call sends nothing twice.
 */
export async function runScheduledJobs(): Promise<{ outcomes: JobOutcome[]; paused: string[]; results: Partial<Record<ScheduledJobKey, unknown>> }> {
  const paused = await startJobs(SCHEDULED_JOB_KEYS, new Date());
  const outcomes: JobOutcome[] = [];
  const results: Partial<Record<ScheduledJobKey, unknown>> = {};
  for (const job of SCHEDULED_JOB_KEYS) {
    if (paused.has(job)) continue;
    const { outcome, result } = await runOne(job, "SCHEDULE");
    outcomes.push(outcome);
    if (result !== null) results[job] = result;
  }
  try { await finishJobs(outcomes, "SCHEDULE"); } catch { console.error("[jobs] The run finished but could not be recorded."); }
  return { outcomes, paused: [...paused], results };
}

/** One job, now, because an admin asked. Null when it is paused. */
export async function runJobNow(job: ScheduledJobKey): Promise<JobOutcome | null> {
  const paused = await startJobs([job], new Date());
  if (paused.has(job)) return null;
  const { outcome } = await runOne(job, "MANUAL");
  await finishJobs([outcome], "MANUAL");
  return outcome;
}
