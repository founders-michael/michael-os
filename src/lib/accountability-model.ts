import type { CheckInPeriod } from "@/lib/check-in-schedule";

/**
 * The accountability check-in (PR 3, Feature E): what happened, as facts from the Daily and Weekly Review, kept
 * apart from what might come next, as suggestions. Pure and deterministic — no model writes a check-in — so every
 * sentence here is tested, including its tone: plain counts, no blame, no streak-shaming. A missed task is
 * "still open", never "failed"; a quiet day says where things stand, not what went wrong.
 */
export type CheckInInput = {
  period: CheckInPeriod;
  from: string;
  to: string;
  tasks: {
    planned: number; completedPlanned: number; completedAny: number;
    stillOpen: Array<{ title: string; dueDate: string | null }>;
    rescheduled: number | null; overdueNow: number;
  };
  /** The user's own words from the day's review, if they wrote any. */
  reflectionBlockers: string | null;
  goals: Array<{ title: string; progress: number; targetDate: string | null }>;
  projects: Array<{ id: string; name: string; percent: number | null; overdue: boolean }>;
  habits: { scheduled: number; completed: number } | null;
  focus: { sessions: number; minutes: number } | null;
  /** From the deterministic ranking; null when it could not be reached. */
  next: Array<{ title: string; reason: string }> | null;
};

export type CheckInFact = { key: string; label: string; value: string; detail?: string };
export type CheckIn = {
  period: CheckInPeriod; from: string; to: string;
  title: string;
  facts: CheckInFact[];
  stillOpen: Array<{ title: string; dueDate: string | null }>;
  blockers: string[];
  changes: string[];
  progress: {
    goals: Array<{ title: string; progress: number; targetDate: string | null }>;
    projects: Array<{ id: string; name: string; percent: number | null; overdue: boolean }>;
  };
  suggestions: Array<{ text: string; href: string }>;
  suggestionsNote: string;
  summary: string;
};

/** Words a check-in never uses: it reports, it does not judge (tested). */
export const CHECK_IN_BANNED_WORDS = ["fail", "failed", "only", "should have", "lazy", "disappoint", "behind", "again", "streak broken", "you missed"];

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const dayLabel = (date: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(new Date(`${date}T12:00:00Z`));
const shortLabel = (date: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${date}T12:00:00Z`));

export function buildCheckIn(input: CheckInInput): CheckIn {
  const daily = input.period === "daily";
  const span = daily ? "today" : "this week";
  const facts: CheckInFact[] = [];
  const { tasks } = input;
  facts.push(tasks.planned
    ? { key: "planned", label: daily ? "Planned for the day" : "Planned for the week", value: `${tasks.completedPlanned} of ${tasks.planned} done`, detail: "Tasks due or scheduled in this period, counted once each." }
    : { key: "planned", label: daily ? "Planned for the day" : "Planned for the week", value: "Nothing was planned", detail: "No task was due or scheduled in this period." });
  const unplannedDone = Math.max(0, tasks.completedAny - tasks.completedPlanned);
  if (tasks.completedAny > 0) facts.push({ key: "completed", label: "Completed", value: plural(tasks.completedAny, "task", "tasks"), ...(unplannedDone ? { detail: `${plural(unplannedDone, "was", "were")} not planned for ${span}.` } : {}) });
  if (input.habits && input.habits.scheduled > 0) facts.push({ key: "habits", label: "Habits", value: `${input.habits.completed} of ${input.habits.scheduled} check-ins`, detail: daily ? "Scheduled habits this week so far." : "Scheduled habit days this week." });
  if (input.focus && input.focus.sessions > 0) facts.push({ key: "focus", label: "Focus", value: `${plural(input.focus.sessions, "session", "sessions")}, ${input.focus.minutes} min on the timer` });
  if (tasks.overdueNow > 0) facts.push({ key: "overdue", label: "Past their due date", value: plural(tasks.overdueNow, "open task", "open tasks") });

  const blockers: string[] = [];
  if (input.reflectionBlockers?.trim()) blockers.push(`You noted: “${input.reflectionBlockers.trim().slice(0, 300)}”`);
  const lateProjects = input.projects.filter((project) => project.overdue);
  if (lateProjects.length) blockers.push(`${plural(lateProjects.length, "project is", "projects are")} past ${lateProjects.length === 1 ? "its" : "their"} target date: ${lateProjects.slice(0, 3).map(({ name }) => name).join(", ")}.`);

  const changes: string[] = [];
  if (tasks.rescheduled) changes.push(`${plural(tasks.rescheduled, "task was", "tasks were")} rescheduled ${span}.`);
  if (tasks.stillOpen.length) changes.push(`${plural(tasks.stillOpen.length, "planned task is", "planned tasks are")} still open and can move to another day.`);

  const suggestions: Array<{ text: string; href: string }> = [];
  if (tasks.stillOpen.length) suggestions.push({ text: `Pick a new day for ${tasks.stillOpen.length === 1 ? `“${tasks.stillOpen[0]!.title}”` : "the open tasks"}, or let them go.`, href: daily ? `/review?date=${input.to}` : "/tasks" });
  for (const item of (input.next ?? []).slice(0, 3)) suggestions.push({ text: `${item.title} — ${item.reason}`, href: "/tasks" });
  if (!daily && input.goals.length) suggestions.push({ text: "Look over your goals' forecasts before planning next week.", href: "/goals" });

  const summary = tasks.completedAny > 0
    ? `${plural(tasks.completedAny, "task", "tasks")} completed ${span}. See what moved and what's next.`
    : tasks.planned > 0
      ? `${plural(tasks.planned, "task was", "tasks were")} planned ${span}. See where things stand and what's next.`
      : `Here's where things stand ${span}, and what's next.`;

  return {
    period: input.period, from: input.from, to: input.to,
    title: daily ? `Your check-in for ${dayLabel(input.to)}` : `Your week, ${shortLabel(input.from)} – ${shortLabel(input.to)}`,
    facts,
    stillOpen: tasks.stillOpen.slice(0, 8),
    blockers, changes,
    progress: { goals: input.goals.slice(0, 6), projects: input.projects.slice(0, 6) },
    suggestions,
    suggestionsNote: input.next === null
      ? "Michael's ranking could not be reached, so there are no task suggestions this time."
      : "Suggestions come from Michael's task ranking and your open tasks. Nothing changes unless you act on them.",
    summary,
  };
}
