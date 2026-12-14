/**
 * Runs once when a Next.js server starts (Next's instrumentation hook).
 *
 * In development only, it starts the local reminder loop, so task reminders,
 * habit nudges and goal check-ins go out on time without a separate scheduler.
 * In production the host's cron calls /api/internal/reminders/run instead
 * (docs/reminders.md), and this does nothing.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "development") return;
  if (process.env.DEV_REMINDER_LOOP === "off") return;
  const { startDevReminderLoop } = await import("./lib/dev-reminder-loop");
  startDevReminderLoop();
}

/** Next.js calls this for every error it catches on the server; the console's log keeps the route, name and stack frames, never the message. */
export async function onRequestError(error: unknown, request: { method: string }, context: { routePath: string; routeType: string }) {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { recordServerError } = await import("./lib/server-error-log");
  await recordServerError(error, request, context);
}
