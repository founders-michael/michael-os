import { timingSafeEqual } from "node:crypto";
import { runScheduledJobs } from "@/lib/scheduled-jobs";

export const instant = false;

/**
 * Runs the scheduled jobs (`scheduled-jobs.ts`): due task reminders, habit nudges and goal check-ins, accountability
 * check-ins, proactive alerts and upkeep. A job an admin paused is skipped. Called by a scheduler, never by a browser: in
 * production the host's cron (Vercel Cron sends `Authorization: Bearer
 * $CRON_SECRET` with a GET), locally `npm run reminders:run`.
 *
 * Fails closed: without a CRON_SECRET of at least 32 characters it refuses
 * every caller. The secret is compared in constant time. The response holds
 * counts only — no user, task or content.
 */
const MIN_SECRET_LENGTH = 32;

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < MIN_SECRET_LENGTH) return "unconfigured" as const;
  const header = request.headers.get("authorization") ?? "";
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected) ? "ok" as const : "refused" as const;
}

async function run(request: Request) {
  const access = authorized(request);
  if (access === "unconfigured") {
    console.error("[reminders] CRON_SECRET is not set (or shorter than 32 characters); the reminder job refuses every call.");
    return Response.json({ error: "The reminder job is not configured." }, { status: 503 });
  }
  if (access === "refused") return Response.json({ error: "Not allowed." }, { status: 401 });
  try {
    // Every job of this minute (scheduled-jobs.ts): task reminders first, then digests, check-ins, alerts and upkeep.
    const { outcomes, paused, results } = await runScheduledJobs();
    const failed = outcomes.filter((outcome) => outcome.status === "FAILED").map((outcome) => outcome.job);
    const reminders = results["task-reminders"];
    const body = {
      ...(reminders && typeof reminders === "object" ? reminders : {}),
      digests: results.digests ?? null, checkIns: results["check-ins"] ?? null, alerts: results["proactive-alerts"] ?? null,
      idempotencyPruned: results["retry-key-cleanup"] ?? 0, paused, failed,
    };
    if (failed.length) return Response.json({ error: "Part of the run failed.", ...body }, { status: 500, headers: { "Cache-Control": "no-store" } });
    return Response.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("[reminders] The reminder run failed.");
    return Response.json({ error: "The reminder run failed." }, { status: 500 });
  }
}

export const GET = run;
export const POST = run;
