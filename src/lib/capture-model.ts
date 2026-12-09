/**
 * The Capture Inbox's pure rules (PR 2, Feature A): what each kind of capture needs before it can become a
 * record, and the exact create input for it.
 *
 * Task, goal, habit and calendar event previews are draft-model.ts drafts — the single definition of what Michael
 * may propose (field specs, defaults, missing fields, create bodies) — so a capture's preview and the assistant's
 * draft form cannot drift. Reminders, projects and notes add their own small specs here. Every create input is
 * finally validated by the target's own create schema: the same authority as the screen that creates it.
 */
import { buildDraft, draftRequestBody, DRAFT_FIELDS, fieldsFor, type DraftFieldSpec, type DraftKind } from "@/lib/ai/draft-model";
import { calendarEventCreateSchema } from "@/lib/calendar-validation";
import { goalCreateSchema } from "@/lib/goal-validation";
import { habitCreateSchema } from "@/lib/habit-validation";
import { projectCreateSchema } from "@/lib/life-validation";
import { taskCreateSchema } from "@/lib/task-validation";

export const CAPTURE_KINDS = ["TASK", "REMINDER", "CALENDAR_EVENT", "HABIT", "GOAL", "PROJECT", "NOTE"] as const;
export type CaptureKind = (typeof CAPTURE_KINDS)[number];
export type CaptureValues = Record<string, unknown>;
export type CaptureLink = { goalId: string; title: string } | { projectId: string; title: string } | null;

export const CAPTURE_KIND_LABELS: Record<CaptureKind, string> = {
  TASK: "Task", REMINDER: "Reminder", CALENDAR_EVENT: "Calendar event", HABIT: "Habit", GOAL: "Goal", PROJECT: "Project", NOTE: "Note or idea",
};

const DRAFT_KIND: Partial<Record<CaptureKind, DraftKind>> = { TASK: "task", GOAL: "goal", HABIT: "habit", CALENDAR_EVENT: "calendarEvent" };

const OWN_FIELDS: Record<"REMINDER" | "PROJECT" | "NOTE", DraftFieldSpec[]> = {
  REMINDER: [
    { name: "title", label: "Remind me to", type: "text", required: true, maxLength: 160 },
    { name: "date", label: "Day", type: "date", required: true },
    { name: "time", label: "Time", type: "time", required: true },
  ],
  PROJECT: [
    { name: "name", label: "Project", type: "text", required: true, maxLength: 160 },
    { name: "description", label: "Description", type: "textarea", required: false, maxLength: 5000 },
    { name: "targetDate", label: "Target date", type: "date", required: false },
  ],
  NOTE: [
    { name: "title", label: "Title", type: "text", required: true, maxLength: 120 },
    { name: "body", label: "Note", type: "textarea", required: true, maxLength: 1000 },
  ],
};

/** Every field of a kind: the draft's for the four draft kinds, the capture's own otherwise. */
function allFields(kind: CaptureKind): DraftFieldSpec[] {
  const draftKind = DRAFT_KIND[kind];
  return draftKind ? DRAFT_FIELDS[draftKind] : OWN_FIELDS[kind as keyof typeof OWN_FIELDS];
}

/** The preview form for a kind and its current values (a daily habit shows no weekday picker, as in the chat form). */
export function captureFields(kind: CaptureKind, values: CaptureValues = {}): DraftFieldSpec[] {
  const draftKind = DRAFT_KIND[kind];
  return draftKind ? fieldsFor(draftKind, values) : allFields(kind);
}

/** What a kind may be attached to on conversion: a task or reminder to a goal or a project, a project to a goal. */
export function linkTargets(kind: CaptureKind): Array<"goal" | "project"> {
  if (kind === "TASK" || kind === "REMINDER") return ["goal", "project"];
  if (kind === "PROJECT") return ["goal"];
  return [];
}

const blank = (value: unknown) => value === undefined || value === null || (typeof value === "string" && value.trim() === "") || (Array.isArray(value) && value.length === 0);

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function ownValue(field: DraftFieldSpec, raw: unknown): unknown {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim();
  if (field.type === "text" || field.type === "textarea") return value ? value.slice(0, field.maxLength) : undefined;
  if (field.type === "date") return DATE.test(value) ? value : undefined;
  if (field.type === "time") return TIME.test(value) ? value : undefined;
  return undefined;
}

/**
 * A suggestion's values in the shape of its kind's form: unknown keys dropped and every value normalized against
 * its field, so the preview never shows a value the target's create schema would refuse. Draft kinds go through
 * buildDraft (with its defaults, e.g. a task's MEDIUM priority); the others through their own specs.
 */
export function normalizeCaptureValues(kind: CaptureKind, values: CaptureValues, timeZone: string): CaptureValues {
  const draftKind = DRAFT_KIND[kind];
  if (draftKind) return buildDraft(draftKind, values, timeZone).values;
  const normalized: CaptureValues = {};
  for (const field of OWN_FIELDS[kind as keyof typeof OWN_FIELDS]) {
    const value = ownValue(field, values[field.name]);
    if (value !== undefined) normalized[field.name] = value;
  }
  return normalized;
}

const first = (...candidates: unknown[]) => candidates.find((value) => !blank(value));

/**
 * The preview's values when the user switches its kind: what still applies carries over (the title, a day, a
 * time), nothing is invented, and the result is normalized for the new kind. A note keeps the user's own words.
 */
export function retargetValues(to: CaptureKind, values: CaptureValues, text: string, timeZone: string): CaptureValues {
  const title = String(first(values.title, values.name, text.split("\n")[0]) ?? "").trim().slice(0, 160);
  const day = first(values.date, values.dueDate, values.targetDate);
  const time = first(values.time, values.startTime);
  const next: Record<CaptureKind, CaptureValues> = {
    TASK: { title, dueDate: first(values.dueDate, values.date, values.targetDate), priority: values.priority, estimatedDurationMinutes: values.estimatedDurationMinutes, description: values.description },
    REMINDER: { title, date: day, time },
    CALENDAR_EVENT: { title, date: day, startTime: time, endTime: values.endTime, description: values.description },
    HABIT: { title, frequency: values.frequency, weekdays: values.weekdays, startTime: first(values.startTime, values.time), endTime: values.endTime },
    GOAL: { title, targetDate: first(values.targetDate, values.dueDate, values.date), description: values.description },
    PROJECT: { name: title, targetDate: first(values.targetDate, values.dueDate, values.date), description: values.description },
    NOTE: { title: title.slice(0, 120), body: first(values.body, text) },
  };
  return normalizeCaptureValues(to, next[to], timeZone);
}

/** Labels of the details the kind still needs before it can be converted (a note needs none: it is kept). */
export function missingFor(kind: CaptureKind, values: CaptureValues, timeZone: string): string[] {
  const draftKind = DRAFT_KIND[kind];
  const names = draftKind
    ? buildDraft(draftKind, values, timeZone).missing
    : OWN_FIELDS[kind as keyof typeof OWN_FIELDS].filter((field) => field.required && blank(values[field.name])).map((field) => field.name);
  const labels = new Map(allFields(kind).map((field) => [field.name, field.label]));
  return names.map((name) => labels.get(name) ?? name);
}

export type CreateInput =
  | { target: "task"; input: import("@/lib/task-validation").TaskCreateInput; goalId: string | null }
  | { target: "goal"; input: import("@/lib/goal-validation").GoalCreateInput }
  | { target: "habit"; input: import("@/lib/habit-validation").HabitCreateInput }
  | { target: "event"; input: import("@/lib/calendar-validation").CalendarEventCreateInput }
  | { target: "project"; input: import("@/lib/life-validation").ProjectCreateInput };

export type CreateInputResult = { ok: true; value: CreateInput } | { ok: false; message: string; fields?: Record<string, string[]> };

const invalid = (message: string, fields?: Record<string, string[]>): CreateInputResult => ({ ok: false, message, ...(fields ? { fields } : {}) });

/**
 * The record a confirmed capture becomes, validated by the target's own create schema. Returns why not when a
 * detail is missing or out of range; never fills one in. A note is kept, not converted, so it has no create input.
 */
export function captureCreateInput(kind: CaptureKind, values: CaptureValues, link: CaptureLink, timeZone: string): CreateInputResult {
  const missing = missingFor(kind, values, timeZone);
  if (missing.length) return invalid(`Add the missing details first: ${missing.join(", ")}.`);
  const projectId = link && "projectId" in link ? link.projectId : null;
  const goalId = link && "goalId" in link ? link.goalId : null;

  const draftKind = DRAFT_KIND[kind];
  if (draftKind) {
    const body = draftRequestBody(buildDraft(draftKind, values, timeZone));
    if (!body) return invalid("Check the start and end times: the event must end after it starts.");
    switch (kind) {
      case "TASK": {
        const parsed = taskCreateSchema.safeParse({ ...body, ...(projectId ? { projectId } : {}) });
        return parsed.success ? { ok: true, value: { target: "task", input: parsed.data, goalId } } : invalid("Check the task details.", parsed.error.flatten().fieldErrors);
      }
      case "GOAL": {
        const parsed = goalCreateSchema.safeParse(body);
        return parsed.success ? { ok: true, value: { target: "goal", input: parsed.data } } : invalid("Check the goal details.", parsed.error.flatten().fieldErrors);
      }
      case "HABIT": {
        const parsed = habitCreateSchema.safeParse(body);
        return parsed.success ? { ok: true, value: { target: "habit", input: parsed.data } } : invalid("Check the habit details.", parsed.error.flatten().fieldErrors);
      }
      default: {
        const parsed = calendarEventCreateSchema.safeParse(body);
        return parsed.success ? { ok: true, value: { target: "event", input: parsed.data } } : invalid("Check the event details.", parsed.error.flatten().fieldErrors);
      }
    }
  }
  if (kind === "REMINDER") {
    // A reminder is a task due that day with a reminder at that time: no second reminder system.
    const parsed = taskCreateSchema.safeParse({
      title: values.title, priority: "MEDIUM", dueDate: values.date, reminder: { date: values.date, time: values.time },
      ...(projectId ? { projectId } : {}),
    });
    return parsed.success ? { ok: true, value: { target: "task", input: parsed.data, goalId } } : invalid("Check the reminder's day and time.", parsed.error.flatten().fieldErrors);
  }
  if (kind === "PROJECT") {
    const parsed = projectCreateSchema.safeParse({
      name: values.name, ...(blank(values.description) ? {} : { description: values.description }),
      ...(blank(values.targetDate) ? {} : { targetDate: values.targetDate }), ...(goalId ? { goalId } : {}),
    });
    return parsed.success ? { ok: true, value: { target: "project", input: parsed.data } } : invalid("Check the project details.", parsed.error.flatten().fieldErrors);
  }
  return invalid("A note is kept in the inbox, not converted.");
}

/** Where a converted capture's record can be seen. */
export function destinationOf(kind: CaptureKind, projectId: string | null): { href: string; label: string } {
  switch (kind) {
    case "TASK": case "REMINDER": return { href: "/tasks", label: "Tasks" };
    case "GOAL": return { href: "/goals", label: "Goals" };
    case "HABIT": return { href: "/habits", label: "Habits" };
    case "CALENDAR_EVENT": return { href: "/calendar", label: "Calendar" };
    case "PROJECT": return { href: projectId ? `/projects/${projectId}` : "/projects", label: "Project" };
    default: return { href: "/inbox", label: "Inbox" };
  }
}
