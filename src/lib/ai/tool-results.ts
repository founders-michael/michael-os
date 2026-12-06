/**
 * Model-facing shapes for tool results whose source rows carry more than
 * Michael needs. Pure, so what reaches the engine and the model is tested.
 *
 * A tool result goes to services/intelligence and then to the model provider,
 * so it never carries an email address, a user id or an image (CLAUDE.md §10.3):
 * each shape below is an allowlist, not a filter.
 */

import { localDateAt } from "@/lib/calendar-date";
import { localClock, localTimeRange } from "@/lib/ai/daily-overview-model";

/** "Tue, Dec 8" on the user's clock. */
export function localDayLabel(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric" }).format(new Date(iso));
}

/**
 * When something happens, on the user's clock: "Tue, Dec 8, 2:00 PM – 4:00 PM".
 * Michael copies these words; he never converts an instant himself, because a
 * model-converted time is a fabricated one (the time-containment guard holds him to it).
 */
export function localWhen(startAt: string, endAt: string, timeZone: string) {
  return `${localDayLabel(startAt, timeZone)}, ${localTimeRange(startAt, endAt, timeZone)}`;
}

type ProposalForModel = {
  solverStatus: string;
  horizon: { from: string; to: string };
  summary: Record<string, number>;
  proposedActivities: Array<{ taskId: string; startAt: string; endAt: string; durationMinutes: number }>;
  unscheduledTasks: Array<{ taskId: string; reason: string }>;
  explanations: Array<{ taskId: string | null; message: string }>;
  warnings: Array<{ code: string; message: string }>;
  taskDetails: Array<{ id: string; title: string }>;
};

/**
 * The planner's proposal as Michael sees it: task titles, local dates and times,
 * the planner's own reasons. No task id, no session id, no approval token: those
 * stay in the client payload the user approves from (CLAUDE.md §10.3).
 */
export function proposalForModel(proposal: ProposalForModel, timeZone: string) {
  const titleOf = new Map(proposal.taskDetails.map((task) => [task.id, task.title]));
  const title = (taskId: string | null) => (taskId ? titleOf.get(taskId) ?? "Task" : null);
  const lastInstant = new Date(Date.parse(proposal.horizon.to) - 1);
  return {
    status: proposal.solverStatus,
    timeZone,
    dates: { from: localDateAt(timeZone, new Date(proposal.horizon.from)), to: localDateAt(timeZone, lastInstant) },
    summary: proposal.summary,
    sessions: proposal.proposedActivities.map((session) => ({
      task: title(session.taskId),
      date: localDateAt(timeZone, new Date(session.startAt)),
      when: localWhen(session.startAt, session.endAt, timeZone),
      durationMinutes: session.durationMinutes,
    })),
    unscheduled: proposal.unscheduledTasks.map((item) => ({ task: title(item.taskId), reason: item.reason })),
    explanations: proposal.explanations.map((item) => ({ task: title(item.taskId), explanation: item.message })),
    warnings: proposal.warnings.map(({ code, message }) => ({ code, message })),
  };
}

/**
 * A planning request the planner could not answer, said plainly so Michael can explain it instead of
 * improvising. `status: "not_planned"` selects the declaration's note telling him not to offer times of his own.
 */
export function planNotMadeForModel(code: string, message: string) {
  return { status: "not_planned" as const, code, reason: message };
}

/** "Mon, Dec 7, 2:40 PM": one moment on the user's clock, for a completion or any other single instant. */
export function localMoment(instant: Date | string, timeZone: string) {
  const iso = new Date(instant).toISOString();
  return `${localDayLabel(iso, timeZone)}, ${localClock(iso, timeZone)}`;
}

/** Planned session intervals on the user's clock ("Mon, Dec 7, 2:00 PM – 4:00 PM"), never as UTC instants. */
export function sessionsForModel(intervals: Readonly<Array<{ startAt: Date | string; endAt: Date | string }>>, timeZone: string) {
  return intervals.map(({ startAt, endAt }) => localWhen(new Date(startAt).toISOString(), new Date(endAt).toISOString(), timeZone));
}

/** Calendar events as Michael sees them: when they happen on the user's clock, never as UTC instants. */
export function calendarEventsForModel(events: Readonly<Array<{ title: string; description: string | null; eventType: string; schedulingMode: string; startAt: Date | string; endAt: Date | string; taskTitle?: string | null }>>, timeZone: string, limit = 100) {
  return events.slice(0, limit).map((event) => {
    const startAt = new Date(event.startAt).toISOString();
    const endAt = new Date(event.endAt).toISOString();
    return {
      title: event.title, description: event.description, eventType: event.eventType, schedulingMode: event.schedulingMode,
      date: localDateAt(timeZone, new Date(startAt)), when: localWhen(startAt, endAt, timeZone), taskTitle: event.taskTitle ?? null,
    };
  });
}

/** One organization member as `listOrganizationMembers` returns it. */
export type MemberRow = {
  id?: string;
  name: string | null;
  email?: string | null;
  image?: string | null;
  role: string;
  status: string;
  joinedAt: string;
};

/** The directory Michael may read: who is in the organization and their role. Never how to reach them. */
export function membersForModel(members: readonly MemberRow[], limit = 100) {
  return members.slice(0, limit).map(({ name, role, status, joinedAt }) => ({ name, role, status, joinedAt }));
}
