import { z } from "zod";
import { localDateAt, localDateTimeToIso, shiftLocalDate } from "@/lib/calendar-date";
import { formatMinutes } from "@/lib/allocation-model";

/**
 * Proactive alerts (PR 3, Feature H): seven deterministic triggers over the user's own records, evaluated once a
 * day by the reminder job and on demand by the settings preview. Pure: the job, the preview and the tests give
 * the same alerts for the same records. No model is involved — every alert states the figures it fired on and
 * names one action the user can take; Michael is not asked to word or rank them.
 *
 * Frequency: at most one alert per trigger a day and at most MAX_ALERTS_PER_DAY a day in all, each with a dedupe
 * key whose period says how often the same subject may come back (a goal once a week, a milestone once per
 * target date, tomorrow's plan once per day …). Never in the user's sleep hours (profile bedtime → wake-up).
 */
export const PROACTIVE_TRIGGERS = [
  "SCHEDULE_CONFLICT", "NO_PLAN_TOMORROW", "MILESTONE_APPROACHING", "HABIT_AT_RISK",
  "IMPORTANT_TASK_OVERDUE", "WEEK_OVERLOADED", "GOAL_BEHIND_PACE",
] as const;
export type ProactiveTrigger = (typeof PROACTIVE_TRIGGERS)[number];

/** In PROACTIVE_TRIGGERS order, which is also the order alerts are kept in when more than the daily limit fire. */
export const PROACTIVE_TRIGGER_LABELS: Record<ProactiveTrigger, { label: string; description: string }> = {
  SCHEDULE_CONFLICT: { label: "Overlaps tomorrow", description: "Two things on tomorrow's calendar take the same time." },
  NO_PLAN_TOMORROW: { label: "Tomorrow's plan", description: "Tasks due tomorrow have no time planned, or need more time than you have." },
  MILESTONE_APPROACHING: { label: "Milestones coming up", description: "A milestone is due in the next three days." },
  HABIT_AT_RISK: { label: "Habit streaks", description: "A habit with a streak of three or more is still open late in the day." },
  IMPORTANT_TASK_OVERDUE: { label: "High-priority tasks past their date", description: "A high-priority task is past its due date." },
  WEEK_OVERLOADED: { label: "A full week", description: "Tasks due this week need more time than your availability holds." },
  GOAL_BEHIND_PACE: { label: "Goal pace", description: "A goal's forecast says its recent pace would not reach the target date." },
};

export const MAX_ALERTS_PER_DAY = 3;
export const MILESTONE_LOOKAHEAD_DAYS = 3;
export const HABIT_STREAK_AT_RISK = 3;
/** A habit's open check-in is only worth a word from midday on. */
export const HABIT_ALERT_FROM = "12:00";

const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Use a time like 18:00.");
export const alertSettingsSchema = z.object({
  enabled: z.boolean(),
  time,
  muted: z.array(z.enum(PROACTIVE_TRIGGERS)).max(PROACTIVE_TRIGGERS.length).transform((list) => [...new Set(list)]),
  /** NotificationPreference.inAppAlerts. Alerts have no email yet. */
  inApp: z.boolean(),
}).strict();
export type AlertSettings = z.infer<typeof alertSettingsSchema>;
export const DEFAULT_ALERT_SETTINGS: AlertSettings = { enabled: true, time: "18:00", muted: [], inApp: true };

/** Keeps only known trigger keys (a stored list may carry one a later version removed). */
export function knownTriggers(values: string[]): ProactiveTrigger[] {
  return values.filter((value): value is ProactiveTrigger => (PROACTIVE_TRIGGERS as readonly string[]).includes(value));
}

// ---------------------------------------------------------------- quiet hours and the schedule

export type SleepHours = { bedtime: string; wakeUpTime: string };

/** Inside the user's sleep hours, which may cross midnight (22:30 → 07:00) or not (08:00 → 16:00 for night work). */
export function inQuietHours(clock: string, sleep: SleepHours) {
  const { bedtime, wakeUpTime } = sleep;
  if (bedtime === wakeUpTime) return false;
  return bedtime > wakeUpTime ? clock >= bedtime || clock < wakeUpTime : clock >= bedtime && clock < wakeUpTime;
}

/** The local time alerts are evaluated: the chosen time, or wake-up when the chosen time falls in sleep hours. */
export function alertClock(settings: Pick<AlertSettings, "time">, sleep: SleepHours) {
  return inQuietHours(settings.time, sleep) ? sleep.wakeUpTime : settings.time;
}

/** The next evaluation strictly after `after`; null when alerts are off. */
export function nextAlertAt(settings: Pick<AlertSettings, "enabled" | "time">, sleep: SleepHours, timeZone: string, after: Date): Date | null {
  if (!settings.enabled) return null;
  const clock = alertClock(settings, sleep);
  const today = localDateAt(timeZone, after);
  for (let offset = 0; offset <= 2; offset++) {
    const at = new Date(localDateTimeToIso(shiftLocalDate(today, offset), clock, timeZone));
    if (at > after) return at;
  }
  return null;
}

/** One notification per key per user (Notification's partial unique index); the period sets how often it may return. */
export function alertDedupeKey(trigger: ProactiveTrigger, subject: string, period: string) {
  const slug = trigger.toLowerCase().replaceAll("_", "-");
  return `alert:${slug}:${subject}:${period}`.slice(0, 120);
}

// ---------------------------------------------------------------- evaluation

export type ProactiveInput = {
  /** The user's local date, time (HH:mm), Monday of this week and Sunday of this week. */
  today: string;
  clock: string;
  weekStart: string;
  weekEnd: string;
  goals: Array<{
    id: string; title: string; targetDate: string;
    forecast: { status: string; requiredPace: number | null; observedPace: number | null; estimatedCompletion: string | null; unit: "task" | "milestone" | "percent" };
  }>;
  /** Pending milestones whose target date is today or in the next MILESTONE_LOOKAHEAD_DAYS days. */
  milestones: Array<{ id: string; title: string; targetDate: string; owner: { kind: "goal" | "project"; id: string; name: string } }>;
  /** Open tasks due from today to Sunday, and tomorrow's too on a Sunday (tomorrow is then next week's Monday). */
  tasksThisWeek: Array<{ id: string; title: string; dueDate: string; remainingMinutes: number | null }>;
  /** Open HIGH-priority tasks due before today, oldest first. */
  overdueHigh: Array<{ id: string; title: string; dueDate: string }>;
  /** Tasks with a session from now until the end of tomorrow. */
  plannedTaskIds: string[];
  /** Tomorrow's calendar entries, with times already on the user's clock. */
  eventsTomorrow: Array<{ id: string; title: string; eventType: "TASK_SESSION" | "COMMITMENT" | "UNAVAILABLE"; startAt: string; endAt: string; startClock: string; endClock: string }>;
  /** From the user's availability windows; null when none is set (a capacity alert then cannot be honest). */
  availableMinutes: { tomorrow: number; restOfWeek: number } | null;
  habits: Array<{ id: string; title: string; scheduledToday: boolean; doneToday: boolean; currentStreak: number }>;
};

export type ProactiveAlert = {
  trigger: ProactiveTrigger;
  key: string;
  title: string;
  /** One or two sentences of fact, no judgement. */
  body: string;
  /** The figures the alert fired on, each labelled measured (counted from records) or estimated (arithmetic). */
  why: Array<{ label: string; value: string; kind: "measured" | "estimated" }>;
  action: { label: string; href: string };
};

const quote = (title: string) => `“${title}”`;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const pace = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));
function dayWord(today: string, date: string) {
  if (date === today) return "today";
  if (date === shiftLocalDate(today, 1)) return "tomorrow";
  return `on ${date}`;
}

function conflicts(input: ProactiveInput): ProactiveAlert | null {
  const events = [...input.eventsTomorrow].sort((a, b) => a.startAt.localeCompare(b.startAt));
  const pairs: Array<[typeof events[number], typeof events[number]]> = [];
  for (let i = 0; i < events.length; i++) {
    for (let j = i + 1; j < events.length && events[j].startAt < events[i].endAt; j++) {
      if (events[i].eventType === "UNAVAILABLE" && events[j].eventType === "UNAVAILABLE") continue;
      pairs.push([events[i], events[j]]);
    }
  }
  if (pairs.length === 0) return null;
  const tomorrow = shiftLocalDate(input.today, 1);
  const [a, b] = pairs[0];
  return {
    trigger: "SCHEDULE_CONFLICT",
    key: alertDedupeKey("SCHEDULE_CONFLICT", "day", tomorrow),
    title: pairs.length === 1 ? "Two things overlap tomorrow" : `${pairs.length} overlaps on tomorrow's calendar`,
    body: `${quote(a.title)} (${a.startClock}–${a.endClock}) and ${quote(b.title)} (${b.startClock}–${b.endClock}) take the same time.`,
    why: [{ label: "Overlapping pairs tomorrow", value: String(pairs.length), kind: "measured" }],
    action: { label: "Open tomorrow", href: `/calendar?date=${tomorrow}` },
  };
}

function planTomorrow(input: ProactiveInput): ProactiveAlert | null {
  const tomorrow = shiftLocalDate(input.today, 1);
  const due = input.tasksThisWeek.filter((task) => task.dueDate === tomorrow);
  if (due.length === 0) return null;
  const planned = new Set(input.plannedTaskIds);
  const unplanned = due.filter((task) => !planned.has(task.id));
  const estimated = due.filter((task) => task.remainingMinutes !== null);
  const needed = estimated.reduce((sum, task) => sum + (task.remainingMinutes ?? 0), 0);
  const available = input.availableMinutes?.tomorrow ?? null;
  const overfull = available !== null && needed > available;
  if (unplanned.length === 0 && !overfull) return null;
  const why: ProactiveAlert["why"] = [
    { label: "Tasks due tomorrow", value: String(due.length), kind: "measured" },
    { label: "With time planned", value: String(due.length - unplanned.length), kind: "measured" },
  ];
  if (estimated.length) why.push({ label: "Their estimates add up to", value: formatMinutes(needed), kind: "estimated" });
  if (available !== null) why.push({ label: "Your availability tomorrow", value: formatMinutes(available), kind: "measured" });
  const body = overfull
    ? `The ${plural(due.length, "task")} due tomorrow need about ${formatMinutes(needed)}; your availability tomorrow is ${formatMinutes(available!)}.`
    : unplanned.length === due.length
      ? `${plural(due.length, "task")} ${due.length === 1 ? "is" : "are"} due tomorrow with no time planned yet${due.length === 1 ? `: ${quote(due[0].title)}` : ""}.`
      : `${unplanned.length} of the ${plural(due.length, "task")} due tomorrow ${unplanned.length === 1 ? "has" : "have"} no time planned yet.`;
  return {
    trigger: "NO_PLAN_TOMORROW",
    key: alertDedupeKey("NO_PLAN_TOMORROW", "day", tomorrow),
    title: overfull ? "Tomorrow holds more than fits" : "Tomorrow isn't planned yet",
    body, why,
    action: { label: "Plan tomorrow", href: "/plan" },
  };
}

function milestones(input: ProactiveInput): ProactiveAlert | null {
  const last = shiftLocalDate(input.today, MILESTONE_LOOKAHEAD_DAYS);
  const due = input.milestones.filter((m) => m.targetDate >= input.today && m.targetDate <= last).sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  if (due.length === 0) return null;
  const first = due[0];
  return {
    trigger: "MILESTONE_APPROACHING",
    key: alertDedupeKey("MILESTONE_APPROACHING", first.id, first.targetDate),
    title: `A milestone is due ${dayWord(input.today, first.targetDate)}`,
    body: `${quote(first.title)} in ${quote(first.owner.name)} is due ${dayWord(input.today, first.targetDate)}.${due.length > 1 ? ` ${plural(due.length - 1, "other milestone")} ${due.length === 2 ? "is" : "are"} due in the next ${MILESTONE_LOOKAHEAD_DAYS} days.` : ""}`,
    why: [{ label: "Target date", value: first.targetDate, kind: "measured" }, { label: `Milestones due in ${MILESTONE_LOOKAHEAD_DAYS} days`, value: String(due.length), kind: "measured" }],
    action: first.owner.kind === "project" ? { label: "Open the project", href: `/projects/${first.owner.id}` } : { label: "Open goals", href: "/goals" },
  };
}

function habits(input: ProactiveInput): ProactiveAlert | null {
  if (input.clock < HABIT_ALERT_FROM) return null;
  const open = input.habits.filter((habit) => habit.scheduledToday && !habit.doneToday && habit.currentStreak >= HABIT_STREAK_AT_RISK).sort((a, b) => b.currentStreak - a.currentStreak);
  if (open.length === 0) return null;
  const first = open[0];
  return {
    trigger: "HABIT_AT_RISK",
    key: alertDedupeKey("HABIT_AT_RISK", first.id, input.weekStart),
    title: "A streak is still open today",
    body: `${quote(first.title)} has a ${first.currentStreak}-day streak, and today's check-in is still open.${open.length > 1 ? ` So ${open.length === 2 ? "is" : "are"} ${plural(open.length - 1, "other habit")}.` : ""}`,
    why: [{ label: "Current streak", value: `${first.currentStreak} days`, kind: "measured" }],
    action: { label: "Open habits", href: "/habits" },
  };
}

function overdue(input: ProactiveInput): ProactiveAlert | null {
  if (input.overdueHigh.length === 0) return null;
  const first = input.overdueHigh[0];
  const others = input.overdueHigh.length - 1;
  return {
    trigger: "IMPORTANT_TASK_OVERDUE",
    key: alertDedupeKey("IMPORTANT_TASK_OVERDUE", first.id, input.weekStart),
    title: "A high-priority task is past its date",
    body: `${quote(first.title)} was due on ${first.dueDate}.${others > 0 ? ` ${plural(others, "other high-priority task")} ${others === 1 ? "is" : "are"} past ${others === 1 ? "its date" : "their dates"} too.` : ""} You can do it, move the date, or change its priority.`,
    why: [{ label: "Due date", value: first.dueDate, kind: "measured" }, { label: "High-priority tasks past their date", value: String(input.overdueHigh.length), kind: "measured" }],
    action: { label: "Open tasks", href: "/tasks" },
  };
}

function week(input: ProactiveInput): ProactiveAlert | null {
  // On a Sunday the input also carries Monday's tasks (for tomorrow's plan); they belong to next week.
  const tasks = input.tasksThisWeek.filter((task) => task.dueDate <= input.weekEnd);
  if (!input.availableMinutes || tasks.length === 0) return null;
  const estimated = tasks.filter((task) => task.remainingMinutes !== null);
  const needed = estimated.reduce((sum, task) => sum + (task.remainingMinutes ?? 0), 0);
  const available = input.availableMinutes.restOfWeek;
  if (needed <= available) return null;
  const unestimated = tasks.length - estimated.length;
  return {
    trigger: "WEEK_OVERLOADED",
    key: alertDedupeKey("WEEK_OVERLOADED", "week", input.weekStart),
    title: "This week holds more than your available time",
    body: `Tasks due by ${input.weekEnd} need about ${formatMinutes(needed)}; your availability from today to then is ${formatMinutes(available)}.${unestimated ? ` ${plural(unestimated, "task")} without an estimate ${unestimated === 1 ? "isn't" : "aren't"} counted.` : ""}`,
    why: [
      { label: "Open tasks due this week", value: String(input.tasksThisWeek.length), kind: "measured" },
      { label: "Their estimates add up to", value: formatMinutes(needed), kind: "estimated" },
      { label: "Available from today", value: formatMinutes(available), kind: "measured" },
    ],
    action: { label: "Open your plan", href: "/plan" },
  };
}

function goals(input: ProactiveInput): ProactiveAlert | null {
  const behind = input.goals.filter((goal) => goal.forecast.status === "behind").sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  if (behind.length === 0) return null;
  const goal = behind[0];
  const { requiredPace, observedPace, estimatedCompletion, unit } = goal.forecast;
  const why: ProactiveAlert["why"] = [{ label: "Target date", value: goal.targetDate, kind: "measured" }];
  if (requiredPace !== null) why.push({ label: `Needed a week (${unit}s)`, value: pace(requiredPace), kind: "estimated" });
  if (observedPace !== null) why.push({ label: `Last four weeks, a week (${unit}s)`, value: pace(observedPace), kind: "measured" });
  if (estimatedCompletion) why.push({ label: "Done at that pace around", value: estimatedCompletion, kind: "estimated" });
  const figures = requiredPace !== null && observedPace !== null
    ? ` Reaching ${goal.targetDate} needs about ${pace(requiredPace)} ${unit}s a week; the last four weeks averaged ${pace(observedPace)}.`
    : estimatedCompletion ? ` At the recent pace it would be done around ${estimatedCompletion}, after ${goal.targetDate}.` : "";
  return {
    trigger: "GOAL_BEHIND_PACE",
    key: alertDedupeKey("GOAL_BEHIND_PACE", goal.id, input.weekStart),
    title: "A goal's recent pace won't reach its date",
    body: `${quote(goal.title)}.${figures} Its forecast shows options: more time, a later date or a smaller scope.`,
    why,
    action: { label: "Open the forecast", href: "/goals" },
  };
}

const EVALUATORS: Record<ProactiveTrigger, (input: ProactiveInput) => ProactiveAlert | null> = {
  SCHEDULE_CONFLICT: conflicts, NO_PLAN_TOMORROW: planTomorrow, MILESTONE_APPROACHING: milestones, HABIT_AT_RISK: habits,
  IMPORTANT_TASK_OVERDUE: overdue, WEEK_OVERLOADED: week, GOAL_BEHIND_PACE: goals,
};

/** Every trigger that fires on these records, at most one each, in PROACTIVE_TRIGGERS order. */
export function evaluateProactive(input: ProactiveInput): ProactiveAlert[] {
  return PROACTIVE_TRIGGERS.flatMap((trigger) => EVALUATORS[trigger](input) ?? []);
}

/**
 * What the job sends: drops muted triggers and keys already sent, then keeps the first ones (by trigger order)
 * up to the day's remaining allowance. `held` is what the limit kept back — shown in the preview, never queued.
 */
export function selectAlerts(alerts: ProactiveAlert[], options: { muted: ProactiveTrigger[]; sentKeys: Set<string>; sentToday: number; max?: number }) {
  const allowance = Math.max(0, (options.max ?? MAX_ALERTS_PER_DAY) - options.sentToday);
  const eligible = alerts.filter((alert) => !options.muted.includes(alert.trigger) && !options.sentKeys.has(alert.key));
  return { deliver: eligible.slice(0, allowance), held: eligible.slice(allowance) };
}
