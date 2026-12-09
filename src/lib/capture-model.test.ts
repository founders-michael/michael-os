import assert from "node:assert/strict";
import test from "node:test";
import { captureCreateInput, captureFields, linkTargets, missingFor, normalizeCaptureValues, retargetValues } from "@/lib/capture-model";
import { captureConvertSchema, captureCreateSchema, captureListQuerySchema, captureUpdateSchema } from "@/lib/capture-validation";

const ZONE = "Europe/London";

test("missing details are named by their form labels, for draft kinds and the capture's own kinds", () => {
  assert.deepEqual(missingFor("REMINDER", { title: "Call the dentist" }, ZONE), ["Day", "Time"]);
  assert.deepEqual(missingFor("HABIT", { title: "Run", frequency: "SELECTED_DAYS" }, ZONE), ["Days"]);
  assert.deepEqual(missingFor("TASK", { title: "Pay rent" }, ZONE), []);
  assert.deepEqual(missingFor("CALENDAR_EVENT", { title: "Dinner", date: "2026-12-10", startTime: "19:00" }, ZONE), ["Ends"]);
  assert.deepEqual(missingFor("PROJECT", {}, ZONE), ["Project"]);
});

test("values are normalized to the kind: unknown keys and out-of-range values are dropped, never coerced", () => {
  const task = normalizeCaptureValues("TASK", { title: "  Pay rent ", priority: "URGENT", estimatedDurationMinutes: 4000, timesPerWeek: 3 }, ZONE);
  assert.deepEqual(task, { title: "Pay rent", priority: "MEDIUM" });
  const habit = normalizeCaptureValues("HABIT", { title: "Run", frequency: "SELECTED_DAYS", weekdays: [1, 3, 5], timesPerWeek: 3 }, ZONE);
  assert.deepEqual(habit, { title: "Run", frequency: "SELECTED_DAYS", weekdays: [1, 3, 5] });
  const reminder = normalizeCaptureValues("REMINDER", { title: "Call", date: "tomorrow", time: "25:00" }, ZONE);
  assert.deepEqual(reminder, { title: "Call" });
});

test("a daily habit shows no weekday picker; selected days do", () => {
  assert.equal(captureFields("HABIT", { frequency: "DAILY" }).some((field) => field.name === "weekdays"), false);
  assert.equal(captureFields("HABIT", { frequency: "SELECTED_DAYS" }).some((field) => field.name === "weekdays"), true);
});

test("a task carries its project, and its goal link separately (the relationship is written on conversion)", () => {
  const withProject = captureCreateInput("TASK", { title: "Draft the CV", priority: "HIGH", dueDate: "2026-12-12" }, { projectId: "p_1", title: "Job search" }, ZONE);
  assert.ok(withProject.ok && withProject.value.target === "task");
  assert.equal(withProject.ok && withProject.value.target === "task" && withProject.value.input.projectId, "p_1");
  const withGoal = captureCreateInput("TASK", { title: "Draft the CV", priority: "MEDIUM" }, { goalId: "g_1", title: "New job" }, ZONE);
  assert.ok(withGoal.ok && withGoal.value.target === "task" && withGoal.value.goalId === "g_1" && withGoal.value.input.projectId === undefined);
});

test("a reminder becomes a task due that day with a reminder at that time", () => {
  const result = captureCreateInput("REMINDER", { title: "Call the dentist", date: "2026-12-10", time: "10:00" }, null, ZONE);
  assert.ok(result.ok && result.value.target === "task");
  if (result.ok && result.value.target === "task") {
    assert.equal(result.value.input.dueDate, "2026-12-10");
    assert.deepEqual(result.value.input.reminder, { date: "2026-12-10", time: "10:00" });
  }
});

test("an event is refused when it ends before it starts; a complete one gets instants on the user's clock", () => {
  const backwards = captureCreateInput("CALENDAR_EVENT", { title: "Dinner", eventType: "COMMITMENT", date: "2026-12-10", startTime: "20:00", endTime: "19:00" }, null, ZONE);
  assert.equal(backwards.ok, false);
  const event = captureCreateInput("CALENDAR_EVENT", { title: "Dinner", eventType: "COMMITMENT", date: "2026-07-10", startTime: "19:00", endTime: "21:00" }, null, ZONE);
  assert.ok(event.ok && event.value.target === "event");
  if (event.ok && event.value.target === "event") {
    assert.equal(event.value.input.startAt, "2026-07-10T18:00:00.000Z"); // BST: 19:00 in London
    assert.equal(event.value.input.schedulingMode, "FIXED");
    assert.equal(event.value.input.timeZone, ZONE);
  }
});

test("a project takes a goal link but ignores a project link; a note is never converted; a gap is never filled in", () => {
  const project = captureCreateInput("PROJECT", { name: "Kitchen renovation", targetDate: "2027-03-01" }, { goalId: "g_9", title: "Home" }, ZONE);
  assert.ok(project.ok && project.value.target === "project" && project.value.input.goalId === "g_9");
  const ignored = captureCreateInput("PROJECT", { name: "Kitchen renovation" }, { projectId: "p_9", title: "Other" }, ZONE);
  assert.ok(ignored.ok && ignored.value.target === "project" && ignored.value.input.goalId === undefined);
  assert.equal(captureCreateInput("NOTE", { title: "Idea", body: "A podcast about maps" }, null, ZONE).ok, false);
  const incomplete = captureCreateInput("REMINDER", { title: "Call" }, null, ZONE);
  assert.equal(incomplete.ok, false);
  assert.match(incomplete.ok ? "" : incomplete.message, /Day, Time/);
});

test("switching kind carries over what still applies and invents nothing", () => {
  assert.deepEqual(retargetValues("PROJECT", { title: "Learn Spanish", dueDate: "2027-06-01", priority: "HIGH" }, "Learn Spanish by June", ZONE), { name: "Learn Spanish", targetDate: "2027-06-01" });
  assert.deepEqual(retargetValues("REMINDER", { title: "Dentist", date: "2026-12-10", startTime: "10:00", endTime: "11:00" }, "Dentist at 10", ZONE), { title: "Dentist", date: "2026-12-10", time: "10:00" });
  assert.deepEqual(retargetValues("NOTE", { title: "Podcast idea" }, "Podcast idea: maps\nwith interviews", ZONE), { title: "Podcast idea", body: "Podcast idea: maps\nwith interviews" });
  assert.deepEqual(retargetValues("TASK", {}, "Buy milk\nand bread", ZONE), { title: "Buy milk", priority: "MEDIUM" });
});

test("links: tasks and reminders to a goal or project, projects to a goal, nothing else", () => {
  assert.deepEqual(linkTargets("TASK"), ["goal", "project"]);
  assert.deepEqual(linkTargets("REMINDER"), ["goal", "project"]);
  assert.deepEqual(linkTargets("PROJECT"), ["goal"]);
  assert.deepEqual(linkTargets("HABIT"), []);
  assert.deepEqual(linkTargets("NOTE"), []);
});

test("request schemas: bounded text, bounded values, no note conversion, strict shapes", () => {
  assert.equal(captureCreateSchema.safeParse({ text: "   " }).success, false);
  assert.equal(captureCreateSchema.safeParse({ text: "x".repeat(1001) }).success, false);
  assert.equal(captureCreateSchema.safeParse({ text: "Buy milk", userId: "someone" }).success, false);
  assert.equal(captureListQuerySchema.safeParse({ view: "inbox", limit: "51" }).success, false);
  assert.equal(captureConvertSchema.safeParse({ kind: "NOTE", values: { body: "x" } }).success, false);
  const many = Object.fromEntries(Array.from({ length: 13 }, (_, index) => [`field${String.fromCharCode(97 + index)}`, "x"]));
  assert.equal(captureUpdateSchema.safeParse({ kind: "TASK", values: many }).success, false);
  assert.equal(captureUpdateSchema.safeParse({ kind: "TASK", values: { title: "x" }, link: { goalId: "g", projectId: "p" } }).success, false);
  assert.equal(captureUpdateSchema.safeParse({ kind: "TASK", values: { title: "x" } }).success, true);
});
