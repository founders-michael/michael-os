/**
 * The scheduled jobs, in the order one scheduler call runs them. There is no
 * queue: the host's cron calls /api/internal/reminders/run every 1 to 5 minutes and
 * each job claims the work that is due. Pure, so the console and the runner
 * name, order and describe the same jobs.
 */
export const SCHEDULED_JOBS = [
  { key: "task-reminders", name: "Task reminders", critical: true, description: "Sends task reminders that are due, in the app and by email.", whenLate: "A reminder more than a day late is skipped." },
  { key: "digests", name: "Habit nudges and goal check-ins", critical: false, description: "Sends each person's habit nudge and goal check-in at the time they chose.", whenLate: "A digest more than 6 hours late is skipped; the next one is sent on time." },
  { key: "check-ins", name: "Accountability check-ins", critical: false, description: "Tells people their evening or weekly check-in is ready.", whenLate: "A check-in more than 6 hours late is skipped." },
  { key: "proactive-alerts", name: "Proactive alerts", critical: false, description: "Evaluates the seven alert triggers for people whose time has come.", whenLate: "An alert more than 6 hours late is skipped." },
  { key: "announcements", name: "Announcements", critical: false, description: "Sends the announcements admins scheduled: in the app all at once, by email 50 at a time.", whenLate: "Nothing is lost; they go out on the next run." },
  { key: "billing-upkeep", name: "Subscriptions upkeep", critical: false, description: "Expires checkouts nobody finished, and asks Razorpay about subscriptions whose period ended without word from it.", whenLate: "Nothing is lost; plans stay right because a renewal keeps a three-day grace." },
  { key: "retry-key-cleanup", name: "Retry-key clean-up", critical: false, description: "Deletes save keys past their retention.", whenLate: "Nothing is lost; old keys stay a little longer." },
  { key: "ops-upkeep", name: "Service checks and log pruning", critical: true, description: "Checks each service on every scheduler call and prunes old operations records.", whenLate: "Uptime has a gap for the minutes that were missed." },
] as const;

export type ScheduledJobKey = (typeof SCHEDULED_JOBS)[number]["key"];
export const SCHEDULED_JOB_KEYS = SCHEDULED_JOBS.map((job) => job.key) as [ScheduledJobKey, ...ScheduledJobKey[]];

export type JobOutcome = { job: ScheduledJobKey; status: "SUCCEEDED" | "FAILED"; startedAt: Date; durationMs: number; processed: number; failed: number; error: string | null };

/**
 * Whether a run gets its own row. The scheduler runs every few minutes and usually
 * finds nothing due; those runs only count in the hourly totals, or the
 * history would be 8,640 rows a day of nothing.
 */
export function worthRecording(outcome: Pick<JobOutcome, "status" | "processed" | "failed">, trigger: "SCHEDULE" | "MANUAL") {
  return trigger === "MANUAL" || outcome.status === "FAILED" || outcome.processed > 0 || outcome.failed > 0;
}

/** An error's name and code, never its message: a database error can quote the values it was given. */
export function safeErrorLabel(error: unknown) {
  if (!(error instanceof Error)) return "Unknown error";
  const code = "code" in error && typeof error.code === "string" && /^[A-Z0-9_]{1,40}$/.test(error.code) ? ` (${error.code})` : "";
  return `${error.name.slice(0, 80)}${code}`;
}

/** Minutes without a run after which the scheduler counts as late: two missed calls of the slowest cron allowed (docs/reminders.md). */
export const SCHEDULER_LATE_MINUTES = 10;

export type JobState = "paused" | "late" | "failing" | "ok" | "never";

export function jobState(row: { lastStartedAt: Date | null; lastStatus: string | null; pausedAt: Date | null } | undefined, now = new Date()): JobState {
  if (row?.pausedAt) return "paused";
  if (!row?.lastStartedAt) return "never";
  if (now.getTime() - row.lastStartedAt.getTime() > SCHEDULER_LATE_MINUTES * 60_000) return "late";
  return row.lastStatus === "FAILED" ? "failing" : "ok";
}
