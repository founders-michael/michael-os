import assert from "node:assert/strict";
import { test } from "node:test";
import {
  availableMinutesByDate, formatMinutes, monthDates, monthsBetween, plannerTaskBudgets, proposeMonthlyAllocation, proposeWeeklyAllocation,
  remainingWeeklyBudgets, weekStartOf, type AllocationProject,
} from "@/lib/allocation-model";

const project = (over: Partial<AllocationProject>): AllocationProject => ({
  id: "p", name: "Project", status: "ACTIVE", priority: "MEDIUM", startDate: null, targetDate: null,
  estimatedMinutes: null, doneMinutes: 0, openTaskMinutes: 0, ...over,
});
const weekdays = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startTime: "09:00", endTime: "11:00", active: true }));

test("calendar helpers name months and ISO weeks", () => {
  assert.equal(monthDates("2026-02-01").length, 28);
  assert.equal(monthDates("2028-02-01").length, 29);
  assert.equal(weekStartOf("2026-12-09"), "2026-12-07");
  assert.equal(weekStartOf("2026-12-13"), "2026-12-07");
  assert.equal(weekStartOf("2026-12-07"), "2026-12-07");
  assert.equal(monthsBetween("2026-12-01", "2027-02-01"), 3);
  assert.equal(monthsBetween("2026-12-01", "2026-12-01"), 1);
  assert.equal(formatMinutes(750), "12 h 30 min");
  assert.equal(formatMinutes(45), "45 min");
  assert.equal(formatMinutes(120), "2 h");
});

test("availability is counted per date from the weekly windows", () => {
  const minutes = availableMinutesByDate(["2026-12-07", "2026-12-12"], [...weekdays, { weekday: 1, startTime: "14:00", endTime: "15:30", active: true }, { weekday: 6, startTime: "10:00", endTime: "12:00", active: false }]);
  assert.equal(minutes.get("2026-12-07"), 210);
  assert.equal(minutes.get("2026-12-12"), 0);
});

test("a month spreads each project's remaining effort to its target, from the estimate or its tasks", () => {
  const plan = proposeMonthlyAllocation({ monthStart: "2026-12-01", capacityMinutes: 10_000, projects: [
    project({ id: "a", name: "Interviews", estimatedMinutes: 2400, doneMinutes: 600, targetDate: "2027-02-28" }),
    project({ id: "b", name: "Garden", openTaskMinutes: 300 }),
    project({ id: "c", name: "Taxes", estimatedMinutes: 500, targetDate: "2026-11-30" }),
  ] });
  const byId = new Map(plan.lines.map((line) => [line.projectId, line]));
  assert.equal(byId.get("a")!.minutes, 600);
  assert.match(byId.get("a")!.reason, /^30 h of your project estimate left over 3 months to its Feb 28, 2027 target\.$/);
  assert.equal(byId.get("b")!.minutes, 105, "300 min over 3 months is 100, rounded up to the 15-minute step");
  assert.match(byId.get("b")!.reason, /no target date, so it is spread over 3 months/);
  assert.equal(byId.get("c")!.minutes, 500 + 10, "late: all of it, rounded up to 510");
  assert.match(byId.get("c")!.reason, /target has passed/);
  assert.equal(plan.overcommitted, false);
  assert.equal(plan.allocatedMinutes, 600 + 105 + 510);
  // Late first, then nearest target.
  assert.deepEqual(plan.lines.map((line) => line.projectId), ["c", "a", "b"]);
});

test("projects on hold, finished or not started by the month's end are not planned", () => {
  const plan = proposeMonthlyAllocation({ monthStart: "2026-12-01", capacityMinutes: 10_000, projects: [
    project({ id: "hold", status: "ON_HOLD", openTaskMinutes: 60 }),
    project({ id: "done", status: "COMPLETED", openTaskMinutes: 60 }),
    project({ id: "later", status: "PLANNED", startDate: "2027-01-05", openTaskMinutes: 60 }),
    project({ id: "soon", status: "PLANNED", startDate: "2026-12-20", openTaskMinutes: 60 }),
  ] });
  assert.deepEqual(plan.lines.map((line) => line.projectId), ["soon"]);
});

test("a project with no work left gets no time and says why", () => {
  const [line] = proposeMonthlyAllocation({ monthStart: "2026-12-01", capacityMinutes: 600, projects: [project({ estimatedMinutes: 300, doneMinutes: 400 })] }).lines;
  assert.equal(line.minutes, 0);
  assert.match(line.reason, /raise the estimate/);
});

test("when capacity is short, the most pressing projects are covered first and the rest say how short", () => {
  const plan = proposeMonthlyAllocation({ monthStart: "2026-12-01", capacityMinutes: 500, projects: [
    project({ id: "low", name: "Low", priority: "LOW", openTaskMinutes: 900, targetDate: "2026-12-31" }),
    project({ id: "high", name: "High", priority: "HIGH", openTaskMinutes: 300, targetDate: "2026-12-31" }),
  ] });
  assert.equal(plan.overcommitted, true);
  assert.deepEqual(plan.lines.map(({ projectId, minutes, neededMinutes }) => ({ projectId, minutes, neededMinutes })), [
    { projectId: "high", minutes: 300, neededMinutes: 300 },
    { projectId: "low", minutes: 195, neededMinutes: 900 },
  ]);
  assert.match(plan.lines[1].reason, /covers 3 h 15 min of the 15 h it needs/);
  assert.ok(plan.allocatedMinutes <= 500);
});

test("a week takes its share of what is left of each month by available days", () => {
  // Week of Mon Dec 14: weekdays from Dec 14 to Dec 31 are 14 available days; the week holds 5.
  const plan = proposeWeeklyAllocation({
    weekStart: "2026-12-14",
    monthly: [{ monthStart: "2026-12-01", projectId: "a", name: "Interviews", minutes: 840 }],
    plannedBefore: new Map([["2026-12-01|a", 280]]),
    windows: weekdays,
  });
  assert.equal(plan.lines[0].minutes, 195, "(840 − 280) × 5 / 14 = 200, to the nearest 15 minutes");
  assert.match(plan.lines[0].reason, /9 h 20 min of its 14 h for December left over 14 available days; this week holds 5/);
});

test("a week across two months adds its share of each", () => {
  // Mon Dec 28 – Sun Jan 3: Dec 28–31 are 4 of December's 4 remaining weekdays; Jan 1 is 1 of January's 21.
  const plan = proposeWeeklyAllocation({
    weekStart: "2026-12-28",
    monthly: [
      { monthStart: "2026-12-01", projectId: "a", name: "A", minutes: 120 },
      { monthStart: "2027-01-01", projectId: "a", name: "A", minutes: 2100 },
    ],
    plannedBefore: new Map(),
    windows: weekdays,
  });
  assert.equal(plan.lines[0].minutes, 120 + 105, "all 120 left of December plus 2100 × 1 / 21 = 100 of January, to 225");
  assert.equal(plan.lines[0].reason.split("; this week holds").length, 3);
});

test("without any availability every day counts", () => {
  const plan = proposeWeeklyAllocation({ weekStart: "2026-12-07", monthly: [{ monthStart: "2026-12-01", projectId: "a", name: "A", minutes: 250 }], plannedBefore: new Map(), windows: [] });
  // Dec 7–31 is 25 days; the week holds 7: 70.
  assert.equal(plan.lines[0].minutes, 75);
});

test("remaining weekly budgets subtract what is already used and never go below zero", () => {
  const budgets = remainingWeeklyBudgets(
    [{ projectId: "a", minutes: 120 }, { projectId: "a", minutes: 60 }, { projectId: "b", minutes: 30 }],
    new Map([["a", 90], ["b", 45]]),
  );
  assert.deepEqual([...budgets.entries()], [["a", 90], ["b", 0]]);
});

test("planner budgets: one per project per week, held to its week when the plan spans two", () => {
  // Planned on Friday 11 December for seven days: this week (from 7 Dec) and next (from 14 Dec), 120 minutes each.
  const thisWeek = { weekStart: "2026-12-07", from: "2026-12-07T00:00:00.000Z", to: "2026-12-14T00:00:00.000Z" };
  const nextWeek = { weekStart: "2026-12-14", from: "2026-12-14T00:00:00.000Z", to: "2026-12-21T00:00:00.000Z" };
  const allocations = [{ projectId: "book", weekStart: "2026-12-07", minutes: 120 }, { projectId: "book", weekStart: "2026-12-14", minutes: 120 }];
  const tasks = [{ id: "t1", projectId: "book" }, { id: "t2", projectId: null }];
  // 90 minutes already used this week (a session on Wednesday); none next week.
  const sessions = [{ projectId: "book", startAt: new Date("2026-12-09T10:00:00Z"), minutes: 90 }];
  const budgets = plannerTaskBudgets({ weeks: [thisWeek, nextWeek], allocations, sessions, tasks, maxMinutes: 10_080, maxBudgets: 100 });
  assert.deepEqual(budgets, [
    { id: "budget-1", taskIds: ["t1"], maxMinutes: 30, windowStart: thisWeek.from, windowEnd: thisWeek.to },
    { id: "budget-2", taskIds: ["t1"], maxMinutes: 120, windowStart: nextWeek.from, windowEnd: nextWeek.to },
  ], "never one 240-minute budget the plan could spend on Friday and Saturday");
  // Inside one week: no window, as before.
  assert.deepEqual(plannerTaskBudgets({ weeks: [nextWeek], allocations, sessions: [], tasks, maxMinutes: 10_080, maxBudgets: 100 }), [{ id: "budget-1", taskIds: ["t1"], maxMinutes: 120 }]);
  // A week without an allocation for the project leaves it unlimited that week.
  assert.equal(plannerTaskBudgets({ weeks: [thisWeek, nextWeek], allocations: allocations.slice(0, 1), sessions: [], tasks, maxMinutes: 10_080, maxBudgets: 100 }).length, 1);
});
