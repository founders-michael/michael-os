import assert from "node:assert/strict";
import test from "node:test";
import { buildPersonalContext, contextSections, CONTEXT_LIMITS, PERSONAL_CONTEXT_SECTIONS, type PersonalContextInput } from "@/lib/personal-context-model";
import schema from "../../shared/intelligence/personal-context.schema.json";

type Node = { type?: string | string[]; const?: unknown; enum?: unknown[]; pattern?: string; maxLength?: number; maxItems?: number; minimum?: number; maximum?: number; properties?: Record<string, Node>; required?: string[]; items?: Node; $ref?: string };
const definitions = (schema as unknown as { $defs: Record<string, Node> }).$defs;

/**
 * The built context against the shared JSON Schema, which Python holds to its Pydantic model: exactly the declared
 * keys, required keys present, consts, enums, patterns, lengths and list bounds respected.
 */
function conforms(value: unknown, node: Node = schema as unknown as Node, path = "context"): void {
  if (node.$ref) return conforms(value, definitions[node.$ref.replace("#/$defs/", "")]!, path);
  if (value === null) {
    assert.ok(Array.isArray(node.type) && node.type.includes("null"), `${path} may not be null`);
    return;
  }
  if ("const" in node) assert.deepEqual(value, node.const, path);
  if (node.enum) assert.ok(node.enum.includes(value), `${path}=${String(value)} is not in ${JSON.stringify(node.enum)}`);
  if (typeof value === "string") {
    if (node.pattern) assert.match(value, new RegExp(node.pattern), path);
    if (node.maxLength !== undefined) assert.ok(value.length <= node.maxLength, `${path} is longer than ${node.maxLength}`);
  }
  if (typeof value === "number") {
    if (node.minimum !== undefined) assert.ok(value >= node.minimum, `${path} is below ${node.minimum}`);
    if (node.maximum !== undefined) assert.ok(value <= node.maximum, `${path} is above ${node.maximum}`);
  }
  if (Array.isArray(value)) {
    if (node.maxItems !== undefined) assert.ok(value.length <= node.maxItems, `${path} has more than ${node.maxItems} items`);
    for (const [index, item] of value.entries()) conforms(item, node.items!, `${path}[${index}]`);
    return;
  }
  if (typeof value === "object" && node.properties) {
    const keys = Object.keys(value as object);
    assert.deepEqual(keys.filter((key) => !(key in node.properties!)), [], `${path} has undeclared keys`);
    for (const key of node.required ?? []) assert.ok(key in (value as object), `${path}.${key} is required`);
    for (const key of keys) conforms((value as Record<string, unknown>)[key], node.properties[key]!, `${path}.${key}`);
  }
}

const now = new Date("2026-12-08T08:35:00.000Z"); // Tue 2:05 PM in Asia/Kolkata
const task = (title: string, dueDate: string | null, priority: "LOW" | "MEDIUM" | "HIGH" = "MEDIUM") => ({ id: `task-${title}`, title, priority, status: "TODO", dueDate, remainingDurationMinutes: 60 });

// Rows as the services return them, ids and all: the builder must pass none of that on.
const rows = {
  availability: { windows: [
    { id: "window-2", weekday: 2, startTime: "14:00", endTime: "17:00", timeZone: "Asia/Kolkata", active: true },
    { id: "window-1", weekday: 1, startTime: "09:00", endTime: "12:00", timeZone: "Asia/Kolkata", active: true },
    { id: "window-3", weekday: 3, startTime: "09:00", endTime: "11:00", timeZone: "Europe/London", active: true },
    { id: "window-4", weekday: 4, startTime: "09:00", endTime: "11:00", timeZone: "Asia/Kolkata", active: false },
  ] },
  goals: { total: 3, goals: [
    { id: "goal-1", title: "Run a 10k", progress: 30, targetDate: "2027-03-01" as string | null, milestones: [{ id: "m1", title: "5k without stopping", status: "COMPLETED" }, { id: "m2", title: "8k without stopping", status: "TODO" }] },
    { id: "goal-2", title: "Read 12 books", progress: 75, targetDate: null as string | null, milestones: [] as { id: string; title: string; status: string }[] },
  ] },
  habits: { total: 2, habits: [
    { id: "habit-1", title: "Evening walk", frequency: "DAILY", weekdays: [] as number[], startTime: "19:00" as string | null, endTime: "19:30" as string | null, currentStreak: 4, bestStreak: 9 },
    { id: "habit-2", title: "Guitar", frequency: "SELECTED_DAYS", weekdays: [1, 3, 5], startTime: null as string | null, endTime: null as string | null, currentStreak: 0, bestStreak: 3 },
  ] },
  calendar: { from: "2026-12-08", to: "2026-12-14", events: [
    { id: "event-1", userId: "user-a", title: "Dentist", eventType: "COMMITMENT", startAt: "2026-12-10T05:30:00.000Z" as string | Date, endAt: "2026-12-10T06:30:00.000Z" as string | Date, taskTitle: null as string | null },
    { id: "event-2", userId: "user-a", title: "Session", eventType: "TASK_SESSION", startAt: new Date("2026-12-08T08:30:00.000Z") as string | Date, endAt: new Date("2026-12-08T10:30:00.000Z") as string | Date, taskTitle: "Write the grant application" as string | null },
  ] },
  recent: { from: "2026-12-01", to: "2026-12-07", planned: 10, completed: 6, completionPercent: 60, rescheduled: 2, consistencyDays: 4, days: [{ date: "2026-12-01" }], actualTrackedMinutes: null },
};

function input(overrides: Partial<PersonalContextInput> = {}): PersonalContextInput {
  return {
    now, timeZone: "Asia/Kolkata", sections: PERSONAL_CONTEXT_SECTIONS,
    about: { preferredName: "Asha", summary: "I teach in the mornings. Reach me at asha@example.com is not something Michael needs.", updatedAt: "2026-11-18T04:00:00.000Z" },
    profile: { priorities: ["Health", "Career"], wakeUpTime: "06:30", bedtime: "22:30", workStartTime: "10:00", workEndTime: "18:00", workDays: ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"], focusSessionMinutes: 50, breakDurationMinutes: 10, planningStyle: "BALANCED", updatedAt: new Date("2026-11-01T10:00:00.000Z") },
    availability: rows.availability,
    goals: rows.goals,
    tasks: {
      summary: { outstanding: 9, overdue: 5, dueToday: 1 },
      overdue: ["a", "b", "c", "d", "e"].map((title) => task(`Overdue ${title}`, "2026-12-05", "HIGH")),
      today: [task("File the expense report", "2026-12-08")],
      upcoming: [task("Book flights", "2026-12-10")],
      undated: [task("Clean the garage", null, "LOW"), task("Learn Rust", null), task("Fix the bike", null)],
    },
    habits: rows.habits,
    calendar: rows.calendar,
    recent: rows.recent,
    knowledge: { source: "knowledgeHub", kind: "stated", considered: 3, matchedQuestion: true, items: [{ title: "Why we chose the smaller flat", type: "decision", tags: ["move"], excerpt: "The commute matters more than space.", updatedOn: "2026-12-01", aboutThisQuestion: true }] },
    ...overrides,
  };
}

test("every section is built in the shared contract's shape", () => {
  const context = buildPersonalContext(input());
  conforms(context);
  assert.deepEqual(context.sections, [...PERSONAL_CONTEXT_SECTIONS]);
  assert.deepEqual(context.asOf, { date: "2026-12-08", weekday: "TUESDAY", time: "2:05 PM", timeZone: "Asia/Kolkata" });
});

test("nothing that identifies a record or reaches the user travels, only what the input's text itself says", () => {
  const sent = JSON.stringify(buildPersonalContext(input()));
  for (const identifier of ["task-", "goal-1", "habit-1", "window-1", "event-1", "user-a", "\"m1\"", "\"id\""]) assert.equal(sent.includes(identifier), false, identifier);
  // The user's own text is theirs to show; the builder adds no account email of its own.
  assert.equal(sent.match(/@example\.com/g)?.length, 1);
});

test("times are on the user's clock and say where they come from", () => {
  const context = buildPersonalContext(input());
  assert.deepEqual(context.routine, { source: "profile", kind: "stated", wakeUp: "6:30 AM", bedtime: "10:30 PM", workDays: ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"], workHours: "10:00 AM – 6:00 PM", focusSessionMinutes: 50, breakMinutes: 10, planningStyle: "BALANCED", updatedOn: "2026-11-01" });
  assert.deepEqual(context.calendar!.items, [
    { title: "Dentist", date: "2026-12-10", when: "Thu, Dec 10, 11:00 AM – 12:00 PM", kind: "commitment" },
    { title: "Write the grant application", date: "2026-12-08", when: "Tue, Dec 8, 2:00 PM – 4:00 PM", kind: "task session" },
  ]);
  assert.deepEqual(context.availability!.windows, [
    { day: "MONDAY", time: "9:00 AM – 12:00 PM" },
    { day: "TUESDAY", time: "2:00 PM – 5:00 PM" },
    { day: "WEDNESDAY", time: "9:00 AM – 11:00 AM (Europe/London)" },
  ]);
  assert.deepEqual(context.habits!.items.map(({ days, time }) => ({ days, time })), [{ days: "every day", time: "7:00 PM – 7:30 PM" }, { days: "Mon, Wed, Fri", time: "any time" }]);
  assert.deepEqual(context.about!.updatedOn, "2026-11-18");
});

test("tasks are grouped by urgency within fixed bounds, and never ranked", () => {
  const tasks = buildPersonalContext(input()).tasks!;
  assert.deepEqual({ open: tasks.open, overdue: tasks.overdue, dueToday: tasks.dueToday }, { open: 9, overdue: 5, dueToday: 1 });
  assert.deepEqual(tasks.items.map(({ title, due }) => `${title}|${due}`), [
    "Overdue a|overdue (was due 2026-12-05)", "Overdue b|overdue (was due 2026-12-05)", "Overdue c|overdue (was due 2026-12-05)", "Overdue d|overdue (was due 2026-12-05)",
    "File the expense report|due today", "Book flights|due 2026-12-10", "Clean the garage|no due date", "Learn Rust|no due date",
  ]);
});

test("goals, recent results and what is unknown are stated plainly", () => {
  const context = buildPersonalContext(input());
  assert.deepEqual(context.goals!.items, [
    { title: "Run a 10k", progressPercent: 30, targetDate: "2027-03-01", milestones: "1 of 2 done", nextMilestone: "8k without stopping" },
    { title: "Read 12 books", progressPercent: 75, targetDate: null, milestones: "none", nextMilestone: null },
  ]);
  assert.deepEqual(context.recent, { source: "dailyReview", kind: "computed", from: "2026-12-01", to: "2026-12-07", planned: 10, completed: 6, completionPercent: 60, rescheduled: 2, activeDays: 4, actualTimeTracked: false });
  const empty = buildPersonalContext(input({ sections: ["about"], about: { preferredName: "Asha", summary: "   ", updatedAt: null } }));
  assert.deepEqual(empty.about, { source: "myContext", kind: "stated", preferredName: "Asha", text: null, updatedOn: null });
});

test("only the sections asked for are built, in one order, and a missing one is not promised", () => {
  assert.deepEqual(contextSections(null), ["about", "priorities", "routine"]);
  assert.deepEqual(contextSections(["calendar", "about", "calendar"]), ["about", "calendar"]);
  const partial = buildPersonalContext(input({ sections: ["goals", "recent"], recent: undefined }));
  assert.deepEqual(partial.sections, ["goals"]);
  assert.equal("recent" in partial || "about" in partial || "tasks" in partial, false);
  conforms(partial);
});

test("long text and long lists are bounded", () => {
  const long = buildPersonalContext(input({ about: { preferredName: "Asha", summary: "x".repeat(5_000), updatedAt: null } }));
  assert.equal(long.about!.text!.length, CONTEXT_LIMITS.aboutChars);
  assert.ok(long.about!.text!.endsWith(" [shortened]"));
  const events = Array.from({ length: 30 }, (_, index) => ({ title: `Event ${index}`, eventType: "COMMITMENT", startAt: "2026-12-09T05:30:00.000Z", endAt: "2026-12-09T06:00:00.000Z" }));
  const busy = buildPersonalContext(input({ calendar: { from: "2026-12-08", to: "2026-12-14", events } }));
  assert.equal(busy.calendar!.items.length, CONTEXT_LIMITS.calendarItems);
  assert.equal(busy.calendar!.more, 10);
  conforms(long);
  conforms(busy);
});
