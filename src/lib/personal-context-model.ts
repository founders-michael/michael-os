/**
 * PersonalContext (shared/intelligence/personal-context.schema.json): what a LifestyleOS user has saved about
 * themselves and their life, in the one shape Michael reads for planning, advice and review. The engine's
 * Pydantic mirror (services/intelligence/app/context/personal.py) validates it and fits it to a budget.
 *
 * Pure: personal-context-service.ts loads only the sections asked for and passes the rows in. Every shape is an
 * allowlist — no id, email or location reaches the engine (CLAUDE.md §10.3) — and every time is formatted on the
 * user's clock with the daily overview's helpers, so Michael never converts one. It is a view over saved records,
 * never stored: memories stay in MemoryItem (get_my_memories), not here.
 */
import { localClock, wallClock, weekdayOf } from "@/lib/ai/daily-overview-model";
import { localWhen } from "@/lib/ai/tool-results";
import { localDateAt } from "@/lib/calendar-date";
import { habitTimeLabel } from "@/lib/calendar-habits";
import type { KnowledgeContextSection } from "@/lib/knowledge-model";

export const PERSONAL_CONTEXT_SECTIONS = ["about", "priorities", "routine", "availability", "goals", "tasks", "habits", "calendar", "recent", "knowledge"] as const;
export type PersonalContextSection = (typeof PERSONAL_CONTEXT_SECTIONS)[number];
/** What get_my_context reads when the caller names no sections: who the user is and how they work (two cheap reads). */
export const DEFAULT_CONTEXT_SECTIONS: readonly PersonalContextSection[] = ["about", "priorities", "routine"];
export const CONTEXT_LIMITS = { aboutChars: 2_000, titleChars: 200, goals: 8, habits: 10, calendarItems: 20, availabilityWindows: 21, calendarDays: 7, recentDays: 7 } as const;
/** Tasks shown per group, overdue first: at most 12 in all, never a ranking (that is get_task_priorities). */
export const CONTEXT_TASKS_PER_GROUP = { overdue: 4, today: 3, upcoming: 3, undated: 2 } as const;

const ISO_WEEKDAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"] as const;
type Weekday = (typeof ISO_WEEKDAYS)[number];
const SHORTENED = " [shortened]";
const EVENT_KIND: Record<string, "commitment" | "task session" | "unavailable time"> = { COMMITMENT: "commitment", TASK_SESSION: "task session", UNAVAILABLE: "unavailable time" };
const TASK_STATUS = { TODO: "to do", IN_PROGRESS: "in progress" } as const;

type Stated<S extends string> = { source: S; kind: "stated" };
type Recorded<S extends string> = { source: S; kind: "record" };

export type PersonalContext = {
  schemaVersion: 1;
  asOf: { date: string; weekday: Weekday; time: string; timeZone: string };
  sections: PersonalContextSection[];
  about?: Stated<"myContext"> & { preferredName: string; text: string | null; updatedOn: string | null };
  priorities?: Stated<"profile"> & { items: string[]; updatedOn: string };
  routine?: Stated<"profile"> & { wakeUp: string; bedtime: string; workDays: Weekday[]; workHours: string; focusSessionMinutes: number; breakMinutes: number; planningStyle: "STRUCTURED" | "BALANCED" | "FLEXIBLE"; updatedOn: string };
  availability?: Stated<"availability"> & { configured: boolean; windows: { day: Weekday; time: string }[] };
  goals?: Recorded<"goals"> & { active: number; items: { title: string; progressPercent: number; targetDate: string | null; milestones: string; nextMilestone: string | null }[] };
  tasks?: Recorded<"tasks"> & { open: number; overdue: number; dueToday: number; items: { title: string; priority: "LOW" | "MEDIUM" | "HIGH"; status: "to do" | "in progress"; due: string; remainingMinutes: number | null }[] };
  habits?: Recorded<"habits"> & { active: number; items: { title: string; days: string; time: string; currentStreakDays: number; bestStreakDays: number }[] };
  calendar?: Recorded<"calendar"> & { from: string; to: string; items: { title: string; date: string; when: string; kind: "commitment" | "task session" | "unavailable time" | "event" }[]; more: number };
  recent?: { source: "dailyReview"; kind: "computed"; from: string; to: string; planned: number; completed: number; completionPercent: number; rescheduled: number; activeDays: number; actualTimeTracked: false };
  /** A few Knowledge Hub entries chosen for one question (knowledge-service.ts `knowledgeForAssistant`), never the whole hub. */
  knowledge?: KnowledgeContextSection;
};

type ContextTask = { title: string; priority: "LOW" | "MEDIUM" | "HIGH"; status: string; dueDate: string | null; remainingDurationMinutes: number | null };
type Instant = string | Date;

/** The rows each section is built from, as the existing services return them. Only the sections asked for are present. */
export type PersonalContextInput = {
  now: Date;
  timeZone: string;
  sections: readonly PersonalContextSection[];
  about?: { preferredName: string; summary: string; updatedAt: string | null };
  profile?: { priorities: string[]; wakeUpTime: string; bedtime: string; workStartTime: string | null; workEndTime: string | null; workDays: string[]; focusSessionMinutes: number; breakDurationMinutes: number; planningStyle: "STRUCTURED" | "BALANCED" | "FLEXIBLE"; updatedAt: Instant };
  availability?: { windows: { weekday: number; startTime: string; endTime: string; timeZone: string; active: boolean }[] };
  goals?: { total: number; goals: { title: string; progress: number; targetDate: string | null; milestones: { title: string; status: string }[] }[] };
  tasks?: { summary: { outstanding: number; overdue: number; dueToday: number }; overdue: ContextTask[]; today: ContextTask[]; upcoming: ContextTask[]; undated: ContextTask[] };
  habits?: { total: number; habits: { title: string; frequency: string; weekdays: number[]; startTime: string | null; endTime: string | null; currentStreak: number; bestStreak: number }[] };
  calendar?: { from: string; to: string; events: { title: string; eventType: string; startAt: Instant; endAt: Instant; taskTitle?: string | null }[] };
  recent?: { from: string; to: string; planned: number; completed: number; completionPercent: number; rescheduled: number; consistencyDays: number };
  /** Already chosen and bounded by the knowledge service. */
  knowledge?: KnowledgeContextSection;
};

/** Section names from a request, deduplicated and in the canonical order; the default when none are named. */
export function contextSections(requested: readonly PersonalContextSection[] | null | undefined): PersonalContextSection[] {
  const wanted = new Set(requested?.length ? requested : DEFAULT_CONTEXT_SECTIONS);
  return PERSONAL_CONTEXT_SECTIONS.filter((section) => wanted.has(section));
}

function clip(text: string, max: number) {
  return text.length <= max ? text : `${text.slice(0, max - SHORTENED.length)}${SHORTENED}`;
}

function isoDay(value: Instant, timeZone: string) {
  return localDateAt(timeZone, value instanceof Date ? value : new Date(value));
}

function weekdayName(isoWeekday: number): Weekday | null {
  return ISO_WEEKDAYS[isoWeekday - 1] ?? null;
}

function habitDays(frequency: string, weekdays: number[]) {
  if (frequency === "DAILY" || weekdays.length === 0) return "every day";
  return weekdays.map(weekdayName).filter((day): day is Weekday => day !== null).map((day) => day.charAt(0) + day.slice(1, 3).toLowerCase()).join(", ");
}

function taskItems(input: NonNullable<PersonalContextInput["tasks"]>): NonNullable<PersonalContext["tasks"]>["items"] {
  const item = (task: ContextTask, due: string) => ({
    title: clip(task.title, CONTEXT_LIMITS.titleChars),
    priority: task.priority,
    status: task.status === "IN_PROGRESS" ? TASK_STATUS.IN_PROGRESS : TASK_STATUS.TODO,
    due,
    remainingMinutes: task.remainingDurationMinutes,
  });
  const caps = CONTEXT_TASKS_PER_GROUP;
  return [
    ...input.overdue.slice(0, caps.overdue).map((task) => item(task, task.dueDate ? `overdue (was due ${task.dueDate})` : "overdue")),
    ...input.today.slice(0, caps.today).map((task) => item(task, "due today")),
    ...input.upcoming.slice(0, caps.upcoming).map((task) => item(task, task.dueDate ? `due ${task.dueDate}` : "no due date")),
    ...input.undated.slice(0, caps.undated).map((task) => item(task, "no due date")),
  ];
}

export function buildPersonalContext(input: PersonalContextInput): PersonalContext {
  const { timeZone } = input;
  const date = localDateAt(timeZone, input.now);
  const context: PersonalContext = {
    schemaVersion: 1,
    asOf: { date, weekday: weekdayOf(date) as Weekday, time: localClock(input.now.toISOString(), timeZone), timeZone },
    sections: contextSections(input.sections),
  };
  for (const section of context.sections) {
    if (section === "about" && input.about) {
      const text = input.about.summary.trim();
      context.about = {
        source: "myContext", kind: "stated", preferredName: clip(input.about.preferredName, 100),
        text: text ? clip(text, CONTEXT_LIMITS.aboutChars) : null,
        updatedOn: input.about.updatedAt ? isoDay(input.about.updatedAt, timeZone) : null,
      };
    }
    if (section === "priorities" && input.profile) {
      context.priorities = { source: "profile", kind: "stated", items: input.profile.priorities.slice(0, 3).map((item) => clip(item, 100)), updatedOn: isoDay(input.profile.updatedAt, timeZone) };
    }
    if (section === "routine" && input.profile) {
      const profile = input.profile;
      context.routine = {
        source: "profile", kind: "stated",
        wakeUp: wallClock(profile.wakeUpTime), bedtime: wallClock(profile.bedtime),
        workDays: ISO_WEEKDAYS.filter((day) => profile.workDays.includes(day)),
        workHours: profile.workStartTime && profile.workEndTime ? `${wallClock(profile.workStartTime)} – ${wallClock(profile.workEndTime)}` : "not set",
        focusSessionMinutes: profile.focusSessionMinutes, breakMinutes: profile.breakDurationMinutes, planningStyle: profile.planningStyle,
        updatedOn: isoDay(profile.updatedAt, timeZone),
      };
    }
    if (section === "availability" && input.availability) {
      const windows = input.availability.windows
        .filter((window) => window.active && weekdayName(window.weekday))
        .sort((left, right) => left.weekday - right.weekday || left.startTime.localeCompare(right.startTime))
        .slice(0, CONTEXT_LIMITS.availabilityWindows)
        // A window kept in another zone says so, rather than passing its clock off as the user's.
        .map((window) => ({ day: weekdayName(window.weekday)!, time: `${wallClock(window.startTime)} – ${wallClock(window.endTime)}${window.timeZone === timeZone ? "" : ` (${window.timeZone})`}` }));
      context.availability = { source: "availability", kind: "stated", configured: windows.length > 0, windows };
    }
    if (section === "goals" && input.goals) {
      context.goals = {
        source: "goals", kind: "record", active: input.goals.total,
        items: input.goals.goals.slice(0, CONTEXT_LIMITS.goals).map((goal) => {
          const done = goal.milestones.filter((milestone) => milestone.status === "COMPLETED").length;
          const next = goal.milestones.find((milestone) => milestone.status !== "COMPLETED");
          return {
            title: clip(goal.title, CONTEXT_LIMITS.titleChars), progressPercent: Math.round(goal.progress), targetDate: goal.targetDate,
            milestones: goal.milestones.length ? `${done} of ${goal.milestones.length} done` : "none",
            nextMilestone: next ? clip(next.title, CONTEXT_LIMITS.titleChars) : null,
          };
        }),
      };
    }
    if (section === "tasks" && input.tasks) {
      const { summary } = input.tasks;
      context.tasks = { source: "tasks", kind: "record", open: summary.outstanding, overdue: summary.overdue, dueToday: summary.dueToday, items: taskItems(input.tasks) };
    }
    if (section === "habits" && input.habits) {
      context.habits = {
        source: "habits", kind: "record", active: input.habits.total,
        items: input.habits.habits.slice(0, CONTEXT_LIMITS.habits).map((habit) => ({
          title: clip(habit.title, CONTEXT_LIMITS.titleChars), days: habitDays(habit.frequency, habit.weekdays),
          time: habit.startTime ? habitTimeLabel(habit.startTime, habit.endTime) : "any time",
          currentStreakDays: habit.currentStreak, bestStreakDays: habit.bestStreak,
        })),
      };
    }
    if (section === "calendar" && input.calendar) {
      const events = input.calendar.events;
      context.calendar = {
        source: "calendar", kind: "record", from: input.calendar.from, to: input.calendar.to,
        items: events.slice(0, CONTEXT_LIMITS.calendarItems).map((event) => {
          const startAt = new Date(event.startAt).toISOString();
          const endAt = new Date(event.endAt).toISOString();
          return { title: clip(event.taskTitle ?? event.title, CONTEXT_LIMITS.titleChars), date: isoDay(startAt, timeZone), when: localWhen(startAt, endAt, timeZone), kind: EVENT_KIND[event.eventType] ?? "event" };
        }),
        more: Math.max(0, events.length - CONTEXT_LIMITS.calendarItems),
      };
    }
    if (section === "recent" && input.recent) {
      const recent = input.recent;
      context.recent = {
        source: "dailyReview", kind: "computed", from: recent.from, to: recent.to,
        planned: recent.planned, completed: recent.completed, completionPercent: recent.completionPercent,
        rescheduled: recent.rescheduled, activeDays: recent.consistencyDays, actualTimeTracked: false,
      };
    }
    if (section === "knowledge" && input.knowledge) {
      const knowledge = input.knowledge;
      context.knowledge = { ...knowledge, considered: Math.min(knowledge.considered, 200), items: knowledge.items.slice(0, 5) };
    }
  }
  // A section asked for but not loaded is left out of the list too, so the list never promises data.
  context.sections = context.sections.filter((section) => context[section] !== undefined);
  return context;
}
