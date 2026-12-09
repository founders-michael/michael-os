/**
 * Adaptive replanning (PR 2, Feature E): when today's plan slips, what slipped and what the planner proposes instead.
 * Pure and client-safe. The new times come only from the deterministic planner (`createPlanProposal`, §10.6); this
 * module only matches them to what was missed and words the change, on the user's clock. Nothing is moved until the
 * user approves sessions through the existing signed-token apply flow (§8 "no silent plan mutation"). A missed
 * session stays on the calendar as the record of what was planned: planned ≠ actual (§8).
 */
import { localTimeRange } from "@/lib/ai/daily-overview-model";

export type ReplanEvent = { eventType: string; taskId: string | null; title: string; taskTitle?: string | null; startAt: string; endAt: string };
export type MissedSession = { taskId: string; title: string; startAt: string; endAt: string };

/**
 * Tasks whose planned session today has ended while the task is still open, and that have no session still ahead.
 * The calendar lists no session for a completed task, so every ended `TASK_SESSION` here belongs to an open task.
 * One entry per task: its latest ended session.
 */
export function missedSessions(events: ReplanEvent[], now: string): MissedSession[] {
  const at = Date.parse(now);
  const sessions = events.filter((event) => event.eventType === "TASK_SESSION" && event.taskId);
  const ahead = new Set(sessions.filter((event) => Date.parse(event.endAt) > at).map((event) => event.taskId!));
  const latest = new Map<string, MissedSession>();
  for (const event of sessions) {
    if (Date.parse(event.endAt) > at || ahead.has(event.taskId!)) continue;
    const current = latest.get(event.taskId!);
    if (!current || Date.parse(event.endAt) > Date.parse(current.endAt)) {
      latest.set(event.taskId!, { taskId: event.taskId!, title: event.taskTitle ?? event.title, startAt: event.startAt, endAt: event.endAt });
    }
  }
  return [...latest.values()].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
}

export type ReplanChange = {
  taskId: string;
  title: string;
  /** The missed session, on the user's clock. */
  was: string;
  /** The planner's new sessions for the task today, on the user's clock; empty when it could not place the task. */
  proposed: string[];
  /** Why the task is not in the new plan, when it is not: the planner's own reason, or why it was not offered. */
  reason: string | null;
};

const NOT_OFFERED = "Not in this plan: it needs a time estimate (or, while in progress, the time remaining) before the planner can place it.";

/** Each missed task with the planner's new times for it, or the reason it has none. */
export function replanChanges(
  missed: MissedSession[],
  proposal: { proposedActivities: Array<{ taskId: string; startAt: string; endAt: string }>; unscheduledTasks: Array<{ taskId: string; reason: string }> },
  timeZone: string,
): ReplanChange[] {
  return missed.map((session) => {
    const proposed = proposal.proposedActivities
      .filter((activity) => activity.taskId === session.taskId)
      .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))
      .map((activity) => localTimeRange(activity.startAt, activity.endAt, timeZone));
    const unscheduled = proposal.unscheduledTasks.find((task) => task.taskId === session.taskId);
    return {
      taskId: session.taskId,
      title: session.title,
      was: localTimeRange(session.startAt, session.endAt, timeZone),
      proposed,
      reason: proposed.length ? null : unscheduled?.reason ?? NOT_OFFERED,
    };
  });
}
