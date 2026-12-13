import { formatMinutes } from "@/lib/allocation-model";
import { describeWeekdays, parseProposalKey, WEEKDAY_LONG } from "@/lib/preference-proposals";

/**
 * Evidence-based learning (PR 3, E8), the part that is pure: what Michael has *observed* — counts read from the
 * user's records, labelled measured, each with the period it covers — kept apart from what he *infers*
 * (preference proposals, decided by the engine's published rules in `app/feedback/proposals.py`, each with its
 * evidence and a confidence label). Observations never change anything; a proposal changes something only when
 * the user presses Apply. And the history of those decisions, in words.
 */
export const LEARNING_PLAN_DAYS = 28;
export const LEARNING_HABIT_DAYS = 30;
export const LEARNING_HISTORY_DAYS = 180;

export type Observation = {
  key: "plan" | "reschedules" | "focus" | "habits" | "goals";
  label: string;
  value: string;
  detail: string;
  kind: "measured";
  /** The local dates the count covers, inclusive; null for a snapshot of now. */
  period: { from: string; to: string } | null;
  /** False when there is too little to read anything into, said in `detail`. */
  enough: boolean;
};

export type ObservationInput = {
  plan: { from: string; to: string; planned: number; completed: number; rescheduled: number };
  focus: { from: string; to: string; sessions: number; focusedMinutes: number };
  habits: { from: string; to: string; scheduled: number; done: number; count: number };
  goals: { total: number; onTrack: number; behind: number; insufficient: number; other: number };
};

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

export function buildObservations(input: ObservationInput): Observation[] {
  const { plan, focus, habits, goals } = input;
  return [
    {
      key: "plan", label: "Planned tasks done on their day",
      value: plan.planned ? `${plan.completed} of ${plan.planned}` : "None planned",
      detail: plan.planned
        ? "Counted as the Daily Review counts them: a task with a session or a due date on a day, done that day."
        : "No task had a session or due date in these four weeks, so there is nothing to compare.",
      kind: "measured", period: { from: plan.from, to: plan.to }, enough: plan.planned > 0,
    },
    {
      key: "reschedules", label: "Plan changes",
      value: plural(plan.rescheduled, "change"),
      detail: "Due dates moved and sessions rescheduled, as recorded when they happened.",
      kind: "measured", period: { from: plan.from, to: plan.to }, enough: true,
    },
    {
      key: "focus", label: "Focus sessions",
      value: focus.sessions ? `${plural(focus.sessions, "session")}, ${formatMinutes(focus.focusedMinutes)} focused` : "None yet",
      detail: focus.sessions
        ? "Finished and stopped sessions; interrupted ones are not counted as focus. Patterns by time of day are on Focus."
        : "Focus sessions you run are counted here.",
      kind: "measured", period: { from: focus.from, to: focus.to }, enough: focus.sessions > 0,
    },
    {
      key: "habits", label: "Habit check-ins",
      value: habits.scheduled ? `${habits.done} of ${habits.scheduled} scheduled` : "None scheduled",
      detail: habits.count ? `Across ${plural(habits.count, "active habit")}, on the days each was scheduled.` : "You have no active habits.",
      kind: "measured", period: { from: habits.from, to: habits.to }, enough: habits.scheduled > 0,
    },
    {
      key: "goals", label: "Goal forecasts",
      value: goals.total ? [goals.onTrack && `${goals.onTrack} on track`, goals.behind && `${goals.behind} needing more pace`, goals.insufficient && `${goals.insufficient} without enough history yet`, goals.other && `${goals.other} other`].filter(Boolean).join(", ") : "No active goals",
      detail: "From each goal's forecast: its measured progress and pace against its target date.",
      kind: "measured", period: null, enough: goals.total > 0,
    },
  ];
}

export type DecisionRow = { subject: string; kind: "PROPOSAL_ACCEPTED" | "PROPOSAL_DISMISSED"; on: string };

/** A past decision in words; a habit that has since been removed is named as such, never by a stale title. */
export function describeDecision(row: DecisionRow, habitTitles: Map<string, string>) {
  const parsed = parseProposalKey(row.subject);
  const decision = row.kind === "PROPOSAL_ACCEPTED" ? "Applied" : "Not now";
  if (!parsed) return { on: row.on, decision, what: "A suggestion" };
  if (parsed.kind === "AVOID_DAY_PART") return { on: row.on, decision, what: parsed.dayPart === "evening" ? "Stop planning sessions in the evening" : "Stop planning sessions in the morning" };
  if (parsed.kind === "FOCUS_LENGTH") return { on: row.on, decision, what: "Change the planned focus-session length" };
  const title = habitTitles.get(parsed.habitId);
  return { on: row.on, decision, what: title ? `Drop ${WEEKDAY_LONG[parsed.weekday]}s from “${title}”` : `Drop ${WEEKDAY_LONG[parsed.weekday]}s from a habit you've since removed` };
}

/** The headline of a proposal, as a question: nothing changes until the user answers it. */
export function proposalQuestion(proposal: { kind: string; dayPart?: string; change: { value: unknown }; habitTitle?: string; weekday?: number }) {
  if (proposal.kind === "AVOID_DAY_PART") return proposal.dayPart === "evening" ? `Stop planning sessions after ${proposal.change.value}?` : `Start planning sessions from ${proposal.change.value}?`;
  if (proposal.kind === "FOCUS_LENGTH") return `Plan focus sessions of ${proposal.change.value} minutes?`;
  return `Keep “${proposal.habitTitle}” to ${describeWeekdays(proposal.change.value as number[])}?`;
}
