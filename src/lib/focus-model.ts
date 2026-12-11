/**
 * Focus Mode (PR 3, Feature D): one timed session on one task, paused and resumed, finished with an outcome.
 * Pure — the timer arithmetic, the allowed transitions, when an open session is stale, and the insights — so every
 * rule here is tested without a database. focus-service.ts is the only reader and writer of `FocusSession`.
 *
 * Time is always computed from server timestamps (startedAt, pausedAt, pausedSeconds), never from a client's clock,
 * so a closed tab or a sleeping laptop loses nothing: the session carries on, and the screen recomputes it.
 *
 * A session left open long past its planned end, or paused for hours, is *stale*: nobody knows when the focus
 * actually stopped, so its time is not counted. It can only be recorded as INTERRUPTED (focusedSeconds null), by
 * the user or by starting a new session — never finished as if all that time were focus.
 *
 * Finishing never completes the task. An outcome of TASK_DONE only lets the screen *ask* the user to complete it,
 * through the task's own endpoint.
 */
export const FOCUS_LIMITS = { minMinutes: 5, maxMinutes: 240, maxBreakMinutes: 60, maxDistractions: 99, noteChars: 500 } as const;
/** An active session is stale this long after its planned end (pauses excluded). */
export const STALE_ACTIVE_GRACE_MINUTES = 60;
/** A paused session is stale after this long paused. */
export const STALE_PAUSE_MINUTES = 120;
export const INSIGHT_WINDOW_DAYS = 28;
/** Below this many ended sessions in the window, no rate or typical length is stated. */
export const MIN_SESSIONS_FOR_INSIGHT = 5;
/** A part of the day is compared only with at least this many sessions in it. */
export const MIN_SESSIONS_PER_PART = 3;
/** And the best part must beat the next by at least this many percentage points. */
export const MIN_PART_DIFFERENCE = 15;

export const FOCUS_OUTCOMES = ["TASK_DONE", "PROGRESS", "NO_PROGRESS"] as const;
export type FocusOutcome = (typeof FOCUS_OUTCOMES)[number];
export type FocusStatus = "ACTIVE" | "PAUSED" | "COMPLETED" | "ABANDONED" | "INTERRUPTED";
export const OPEN_FOCUS_STATUSES = ["ACTIVE", "PAUSED"] as const;
export const FOCUS_OUTCOME_LABELS: Record<FocusOutcome, string> = { TASK_DONE: "Finished the task", PROGRESS: "Made progress", NO_PROGRESS: "No progress" };

export type FocusTimer = {
  status: FocusStatus; startedAt: Date; pausedAt: Date | null; pausedSeconds: number; plannedMinutes: number; distractions: number;
};

const seconds = (from: Date, to: Date) => Math.max(0, Math.floor((to.getTime() - from.getTime()) / 1000));

/** Seconds of focus so far: from the start to now (or to the pause), minus every completed pause. */
export function elapsedSeconds(session: FocusTimer, now: Date) {
  const until = session.status === "PAUSED" && session.pausedAt ? session.pausedAt : now;
  return Math.max(0, seconds(session.startedAt, until) - session.pausedSeconds);
}

export function remainingSeconds(session: FocusTimer, now: Date) {
  return session.plannedMinutes * 60 - elapsedSeconds(session, now);
}

export function isStale(session: FocusTimer, now: Date) {
  if (session.status === "PAUSED") return session.pausedAt !== null && seconds(session.pausedAt, now) > STALE_PAUSE_MINUTES * 60;
  if (session.status === "ACTIVE") return elapsedSeconds(session, now) > (session.plannedMinutes + STALE_ACTIVE_GRACE_MINUTES) * 60;
  return false;
}

export type FocusAction =
  | { action: "pause" } | { action: "resume" } | { action: "distraction" } | { action: "abandon" } | { action: "interrupt" }
  | { action: "finish"; outcome: FocusOutcome; note?: string | null };

export type FocusUpdate = {
  status?: FocusStatus; pausedAt?: Date | null; pausedSeconds?: number; endedAt?: Date; focusedSeconds?: number | null;
  outcome?: FocusOutcome; distractions?: number; note?: string | null;
};
export type TransitionResult = { ok: true; update: FocusUpdate } | { ok: false; status: number; code: string; message: string };

const refuse = (status: number, code: string, message: string): TransitionResult => ({ ok: false, status, code, message });

/** Pause time so far, including a pause still running: what pausedSeconds becomes when the session ends or resumes. */
function settledPause(session: FocusTimer, now: Date) {
  return session.pausedSeconds + (session.status === "PAUSED" && session.pausedAt ? seconds(session.pausedAt, now) : 0);
}

/** The one definition of what each action does to an open session. */
export function transition(session: FocusTimer, action: FocusAction, now: Date): TransitionResult {
  if (!OPEN_FOCUS_STATUSES.includes(session.status as "ACTIVE" | "PAUSED")) return refuse(409, "FOCUS_ENDED", "This session has already ended.");
  const stale = isStale(session, now);
  if (action.action === "interrupt") return { ok: true, update: { status: "INTERRUPTED", endedAt: now, pausedAt: null, pausedSeconds: settledPause(session, now), focusedSeconds: null } };
  if (stale) return refuse(409, "FOCUS_STALE", "This session was left open too long to know how much of it was focus. Record it as interrupted, then start a new one.");
  switch (action.action) {
    case "pause":
      return session.status === "ACTIVE" ? { ok: true, update: { status: "PAUSED", pausedAt: now } } : refuse(409, "FOCUS_ALREADY_PAUSED", "The session is already paused.");
    case "resume":
      return session.status === "PAUSED" ? { ok: true, update: { status: "ACTIVE", pausedAt: null, pausedSeconds: settledPause(session, now) } } : refuse(409, "FOCUS_NOT_PAUSED", "The session is not paused.");
    case "distraction":
      return session.distractions >= FOCUS_LIMITS.maxDistractions ? refuse(409, "FOCUS_DISTRACTIONS_LIMIT", "That's the most distractions one session can record.") : { ok: true, update: { distractions: session.distractions + 1 } };
    case "abandon":
      return { ok: true, update: { status: "ABANDONED", endedAt: now, pausedAt: null, pausedSeconds: settledPause(session, now), focusedSeconds: elapsedSeconds(session, now) } };
    case "finish":
      return { ok: true, update: { status: "COMPLETED", endedAt: now, pausedAt: null, pausedSeconds: settledPause(session, now), focusedSeconds: elapsedSeconds(session, now), outcome: action.outcome, note: action.note?.trim() || null } };
  }
}

// ---------------------------------------------------------------- insights

export type DayPart = "morning" | "afternoon" | "evening" | "night";
export const DAY_PART_LABELS: Record<DayPart, string> = { morning: "Mornings (5 AM – noon)", afternoon: "Afternoons (noon – 5 PM)", evening: "Evenings (5 PM – midnight)", night: "Nights (midnight – 5 AM)" };

export function dayPartOf(localHour: number): DayPart {
  if (localHour >= 5 && localHour < 12) return "morning";
  if (localHour >= 12 && localHour < 17) return "afternoon";
  if (localHour >= 17) return "evening";
  return "night";
}

/** The hour on the user's clock, 0–23. */
export function localHourAt(timeZone: string, at: Date) {
  const hour = new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(at);
  return Number(hour) % 24;
}

export type InsightSession = { status: FocusStatus; localHour: number; plannedMinutes: number; focusedSeconds: number | null; distractions: number; outcome: FocusOutcome | null };
type Stated<T> = { value: T; basis: string } | { value: null; reason: string };

export type FocusInsights = {
  windowDays: number;
  ended: number; completed: number; abandoned: number; interrupted: number;
  timerMinutes: number;
  completionRate: Stated<number>;
  typicalCompletedMinutes: Stated<number>;
  averageDistractions: Stated<number>;
  bestDayPart: Stated<DayPart>;
  outcomes: Record<FocusOutcome, number>;
  note: string;
};

const percent = (part: number, whole: number) => Math.round((part / whole) * 100);
function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
}

/**
 * What the last four weeks of sessions show, each figure stated only when the evidence supports it, and otherwise
 * why not. Only ended sessions count; an interrupted one counts as not completed but adds no time.
 */
export function focusInsights(sessions: readonly InsightSession[]): FocusInsights {
  const ended = sessions.filter((session) => session.status === "COMPLETED" || session.status === "ABANDONED" || session.status === "INTERRUPTED");
  const completed = ended.filter((session) => session.status === "COMPLETED");
  const enough = ended.length >= MIN_SESSIONS_FOR_INSIGHT;
  const short = (what: string) => ({ value: null, reason: `${what} needs at least ${MIN_SESSIONS_FOR_INSIGHT} finished, abandoned or interrupted sessions in ${INSIGHT_WINDOW_DAYS} days; there ${ended.length === 1 ? "is" : "are"} ${ended.length}.` });
  const parts = new Map<DayPart, { total: number; completed: number }>();
  for (const session of ended) {
    const part = dayPartOf(session.localHour);
    const entry = parts.get(part) ?? { total: 0, completed: 0 };
    entry.total += 1;
    if (session.status === "COMPLETED") entry.completed += 1;
    parts.set(part, entry);
  }
  const rated = [...parts].filter(([, entry]) => entry.total >= MIN_SESSIONS_PER_PART)
    .map(([part, entry]) => ({ part, rate: percent(entry.completed, entry.total), total: entry.total }))
    .sort((a, b) => b.rate - a.rate || b.total - a.total);
  let bestDayPart: Stated<DayPart>;
  if (rated.length < 2) bestDayPart = { value: null, reason: `Comparing parts of the day needs at least ${MIN_SESSIONS_PER_PART} sessions in each of two parts.` };
  else if (rated[0]!.rate - rated[1]!.rate < MIN_PART_DIFFERENCE) bestDayPart = { value: null, reason: `No part of the day stands out: ${rated.map(({ part, rate }) => `${part} ${rate}%`).join(", ")} finished.` };
  else bestDayPart = { value: rated[0]!.part, basis: `${rated[0]!.rate}% of ${rated[0]!.total} ${rated[0]!.part} sessions finished, against ${rated[1]!.rate}% of ${rated[1]!.total} in the ${rated[1]!.part}.` };

  const outcomes = { TASK_DONE: 0, PROGRESS: 0, NO_PROGRESS: 0 } as Record<FocusOutcome, number>;
  for (const session of completed) if (session.outcome) outcomes[session.outcome] += 1;
  return {
    windowDays: INSIGHT_WINDOW_DAYS,
    ended: ended.length, completed: completed.length,
    abandoned: ended.filter((session) => session.status === "ABANDONED").length,
    interrupted: ended.filter((session) => session.status === "INTERRUPTED").length,
    timerMinutes: Math.round(ended.reduce((sum, session) => sum + (session.focusedSeconds ?? 0), 0) / 60),
    completionRate: enough ? { value: percent(completed.length, ended.length), basis: `${completed.length} of ${ended.length} sessions finished.` } : short("A finish rate"),
    typicalCompletedMinutes: completed.length >= MIN_SESSIONS_FOR_INSIGHT
      ? { value: Math.round(median(completed.map((session) => session.focusedSeconds ?? 0)) / 60), basis: `The middle length of ${completed.length} finished sessions, by the timer.` }
      : { value: null, reason: `A typical length needs at least ${MIN_SESSIONS_FOR_INSIGHT} finished sessions; there ${completed.length === 1 ? "is" : "are"} ${completed.length}.` },
    averageDistractions: enough
      ? { value: Math.round((ended.reduce((sum, session) => sum + session.distractions, 0) / ended.length) * 10) / 10, basis: `Distractions you recorded, across ${ended.length} sessions.` }
      : short("An average"),
    bestDayPart,
    outcomes,
    note: "Times are what the focus timer measured between start and finish, pauses excluded. Time outside a session, and an interrupted session's time, is not known and not counted.",
  };
}
