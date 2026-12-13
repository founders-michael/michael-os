/**
 * Multi-horizon planning (PR 2, Feature F): month → week → day. Pure and client-safe, deterministic, no model.
 *
 * - A month's allocation spreads each open project's remaining effort over the months left to its target date,
 *   within the time the user's availability gives that month.
 * - A week's allocation takes what is left of each project's month and gives the week its share by available days.
 * - The day is the CP-SAT planner's: it keeps each project within what is left of each week (`plannerTaskBudgets`).
 *
 * Every figure here is planned time from the user's own estimates and availability, never actual time (§8).
 */
import { isoWeekday, shiftLocalDate } from "@/lib/calendar-date";

/** Allocations move in the planner's own step. */
export const ALLOCATION_STEP_MINUTES = 15;
/** A project without a target date is spread over this many months. */
export const UNDATED_PROJECT_MONTHS = 3;
/** How far ahead a month may be planned. */
export const ALLOCATION_MONTHS_AHEAD = 12;

export type AvailabilityWindowInput = { weekday: number; startTime: string; endTime: string; active: boolean };
export type AllocationProject = {
  id: string; name: string; status: string; priority: "LOW" | "MEDIUM" | "HIGH";
  startDate: string | null; targetDate: string | null; estimatedMinutes: number | null;
  /** Estimated minutes of the project's completed tasks, and of its open ones. */
  doneMinutes: number; openTaskMinutes: number;
};
export type AllocationLine = { projectId: string; name: string; minutes: number; neededMinutes: number; reason: string };

const roundUp = (minutes: number) => Math.ceil(minutes / ALLOCATION_STEP_MINUTES) * ALLOCATION_STEP_MINUTES;
const roundDown = (minutes: number) => Math.floor(minutes / ALLOCATION_STEP_MINUTES) * ALLOCATION_STEP_MINUTES;
const roundNearest = (minutes: number) => Math.round(minutes / ALLOCATION_STEP_MINUTES) * ALLOCATION_STEP_MINUTES;

/** "12 h 30 min", "45 min", "0 min". */
export function formatMinutes(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** "2026-12-01" for any date in December 2026. */
export function monthStartOf(date: string) {
  return `${date.slice(0, 7)}-01`;
}

/** Every date of the month that starts on `monthStart`. */
export function monthDates(monthStart: string) {
  const dates: string[] = [];
  for (let date = monthStart; date.slice(0, 7) === monthStart.slice(0, 7); date = shiftLocalDate(date, 1)) dates.push(date);
  return dates;
}

/** The Monday of the ISO week holding `date`. */
export function weekStartOf(date: string) {
  return shiftLocalDate(date, 1 - isoWeekday(date));
}

export function weekDates(weekStart: string) {
  return Array.from({ length: 7 }, (_, index) => shiftLocalDate(weekStart, index));
}

/** Months from `from` to `to`, both month starts, inclusive (Dec → Feb is 3). */
export function monthsBetween(from: string, to: string) {
  return (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Minutes of availability on each date, from the weekly windows (weekday 1 = Monday). */
export function availableMinutesByDate(dates: string[], windows: AvailabilityWindowInput[]) {
  const byWeekday = new Map<number, number>();
  for (const window of windows) {
    if (!window.active) continue;
    byWeekday.set(window.weekday, (byWeekday.get(window.weekday) ?? 0) + Math.max(0, minutesOf(window.endTime) - minutesOf(window.startTime)));
  }
  return new Map(dates.map((date) => [date, byWeekday.get(isoWeekday(date)) ?? 0]));
}

const shortDate = (date: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${date}T12:00:00Z`));
const PRIORITY_ORDER = { HIGH: 0, MEDIUM: 1, LOW: 2 } as const;

/** Projects a month plans: active ones, and planned ones that start by the month's end. */
export function plannableInMonth(project: AllocationProject, monthStart: string) {
  const monthEnd = monthDates(monthStart).at(-1)!;
  return project.status === "ACTIVE" || (project.status === "PLANNED" && (project.startDate === null || project.startDate <= monthEnd));
}

/**
 * The month's suggested allocation. Each project needs its remaining effort divided by the months left to its target
 * (all of it when the target has passed; three months when it has none). When the month's capacity cannot cover every
 * need, the most pressing projects are covered first: late, then nearest target, then priority, then name.
 */
export function proposeMonthlyAllocation(input: { monthStart: string; capacityMinutes: number; projects: AllocationProject[] }) {
  const needs = input.projects.filter((project) => plannableInMonth(project, input.monthStart)).map((project) => {
    const fromEstimate = project.estimatedMinutes !== null;
    const remaining = fromEstimate ? Math.max(0, project.estimatedMinutes! - project.doneMinutes) : project.openTaskMinutes;
    const targetMonth = project.targetDate ? monthStartOf(project.targetDate) : null;
    const late = targetMonth !== null && targetMonth < input.monthStart;
    const months = targetMonth === null ? UNDATED_PROJECT_MONTHS : late ? 1 : monthsBetween(input.monthStart, targetMonth);
    const basis = fromEstimate ? "of your project estimate" : "of its tasks' estimates";
    const reason = remaining === 0
      ? (fromEstimate ? "Its estimate is used up by completed tasks: raise the estimate to plan more time." : "No open task has an estimate: add estimates or a project estimate to plan time.")
      : late ? `${formatMinutes(remaining)} ${basis} left and its ${shortDate(project.targetDate!)} target has passed, so all of it is this month.`
        : targetMonth === null ? `${formatMinutes(remaining)} ${basis} left and no target date, so it is spread over ${UNDATED_PROJECT_MONTHS} months.`
          : `${formatMinutes(remaining)} ${basis} left over ${months} ${months === 1 ? "month" : "months"} to its ${shortDate(project.targetDate!)} target.`;
    return { project, needed: remaining === 0 ? 0 : roundUp(remaining / months), late, reason };
  });
  const order = [...needs].sort((a, b) =>
    Number(b.late) - Number(a.late)
    || (a.project.targetDate ?? "9999-12-31").localeCompare(b.project.targetDate ?? "9999-12-31")
    || PRIORITY_ORDER[a.project.priority] - PRIORITY_ORDER[b.project.priority]
    || a.project.name.localeCompare(b.project.name));
  const neededMinutes = needs.reduce((sum, need) => sum + need.needed, 0);
  const overcommitted = neededMinutes > input.capacityMinutes;
  let left = roundDown(Math.max(0, input.capacityMinutes));
  const lines: AllocationLine[] = order.map((need) => {
    const minutes = overcommitted ? Math.min(need.needed, left) : need.needed;
    left -= minutes;
    const short = minutes < need.needed ? ` Your available time this month covers ${formatMinutes(minutes)} of the ${formatMinutes(need.needed)} it needs.` : "";
    return { projectId: need.project.id, name: need.project.name, minutes, neededMinutes: need.needed, reason: need.reason + short };
  });
  return { lines, capacityMinutes: input.capacityMinutes, neededMinutes, allocatedMinutes: lines.reduce((sum, line) => sum + line.minutes, 0), overcommitted };
}

/**
 * The week's suggested allocation from the saved monthly ones. For each month the week touches, what is left of the
 * project's month (its allocation minus time already planned for it that month before this week) is shared over the
 * month's remaining available days, and the week takes the share of the days it holds. Days without availability do
 * not count, unless the user has no availability at all, when every day counts.
 */
export function proposeWeeklyAllocation(input: {
  weekStart: string;
  monthly: Array<{ monthStart: string; projectId: string; name: string; minutes: number }>;
  /** Minutes planned for a project in a month before this week, keyed `${monthStart}|${projectId}`. */
  plannedBefore: Map<string, number>;
  windows: AvailabilityWindowInput[];
}) {
  const days = weekDates(input.weekStart);
  const anyAvailability = input.windows.some((window) => window.active);
  const byProject = new Map<string, { name: string; minutes: number; parts: string[] }>();
  for (const month of [...new Set(input.monthly.map((row) => row.monthStart))].sort()) {
    const rest = monthDates(month).filter((date) => date >= input.weekStart);
    const available = availableMinutesByDate(rest, input.windows);
    const counts = (date: string) => !anyAvailability || available.get(date)! > 0;
    const restDays = rest.filter(counts).length;
    const weekDays = days.filter((date) => date.slice(0, 7) === month.slice(0, 7) && counts(date)).length;
    if (!restDays || !weekDays) continue;
    for (const row of input.monthly.filter((item) => item.monthStart === month)) {
      const left = Math.max(0, row.minutes - (input.plannedBefore.get(`${month}|${row.projectId}`) ?? 0));
      const share = left * weekDays / restDays;
      const entry = byProject.get(row.projectId) ?? { name: row.name, minutes: 0, parts: [] };
      entry.minutes += share;
      entry.parts.push(`${formatMinutes(left)} of its ${formatMinutes(row.minutes)} for ${new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long" }).format(new Date(`${month}T12:00:00Z`))} left over ${restDays} available ${restDays === 1 ? "day" : "days"}; this week holds ${weekDays}`);
      byProject.set(row.projectId, entry);
    }
  }
  const lines: AllocationLine[] = [...byProject.entries()].map(([projectId, entry]) => {
    const minutes = roundNearest(entry.minutes);
    return { projectId, name: entry.name, minutes, neededMinutes: minutes, reason: `${entry.parts.join("; ")}.` };
  }).sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name));
  return { lines, allocatedMinutes: lines.reduce((sum, line) => sum + line.minutes, 0) };
}

/**
 * What a plan may still give each project with a weekly allocation: the allocations of the weeks the plan touches
 * minus the time already used in them. Projects without an allocation are not limited.
 */
export function remainingWeeklyBudgets(allocations: Array<{ projectId: string; minutes: number }>, usedMinutes: Map<string, number>) {
  const total = new Map<string, number>();
  for (const row of allocations) total.set(row.projectId, (total.get(row.projectId) ?? 0) + row.minutes);
  return new Map([...total.entries()].map(([projectId, minutes]) => [projectId, Math.max(0, minutes - (usedMinutes.get(projectId) ?? 0))]));
}

export type PlannerTaskBudget = { id: string; taskIds: string[]; maxMinutes: number; windowStart?: string; windowEnd?: string };

/**
 * The planner's task budgets, one per project per allocation week the plan touches: what is left of that week's
 * allocation (minus the time already used in that week), for the project's tasks. When the plan touches more than
 * one week, each budget carries its week as a window (planner `windowStart`/`windowEnd`, half-open), so a plan made
 * on Friday for the next seven days cannot spend next week's minutes this week; a plan inside one week sends no
 * window, exactly as before. Weeks give their bounds as instants (`from`, `to`); sessions count toward the week
 * they start in. Projects without an allocation in a week are not limited in it.
 */
export function plannerTaskBudgets(input: {
  weeks: Array<{ weekStart: string; from: string; to: string }>;
  allocations: Array<{ projectId: string; weekStart: string; minutes: number }>;
  sessions: Array<{ projectId: string; startAt: Date; minutes: number }>;
  tasks: Array<{ id: string; projectId: string | null }>;
  maxMinutes: number;
  maxBudgets: number;
}): PlannerTaskBudget[] {
  const windowed = input.weeks.length > 1;
  const budgets: Array<Omit<PlannerTaskBudget, "id">> = [];
  for (const week of input.weeks) {
    const from = Date.parse(week.from);
    const to = Date.parse(week.to);
    const used = new Map<string, number>();
    for (const session of input.sessions) {
      if (session.startAt.getTime() >= from && session.startAt.getTime() < to) used.set(session.projectId, (used.get(session.projectId) ?? 0) + session.minutes);
    }
    for (const [projectId, minutes] of remainingWeeklyBudgets(input.allocations.filter((row) => row.weekStart === week.weekStart), used)) {
      const taskIds = input.tasks.filter((task) => task.projectId === projectId).map((task) => task.id);
      if (taskIds.length === 0) continue;
      budgets.push({ taskIds, maxMinutes: Math.min(minutes, input.maxMinutes), ...(windowed ? { windowStart: week.from, windowEnd: week.to } : {}) });
    }
  }
  return budgets.slice(0, input.maxBudgets).map((budget, index) => ({ id: `budget-${index + 1}`, ...budget }));
}
