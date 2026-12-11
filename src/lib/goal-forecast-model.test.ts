import assert from "node:assert/strict";
import test from "node:test";
import { forecastForModel, forecastGoal, weeklyCompletions, type ForecastInput } from "./goal-forecast-model";

const today = "2026-12-10";
const ago = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
const ahead = (days: number) => ago(-days);
const task = (completedDaysAgo: number | null, remainingMinutes: number | null = 60) => ({
  done: completedDaysAgo !== null, completedOn: completedDaysAgo === null ? null : ago(completedDaysAgo), createdOn: ago(90),
  remainingMinutes: completedDaysAgo === null ? remainingMinutes : 0,
});
const base = (overrides: Partial<ForecastInput> = {}): ForecastInput => ({
  today,
  goal: { createdOn: ago(90), targetDate: ahead(56), progress: 40, status: "ACTIVE" },
  tasks: [],
  milestones: [],
  weeklyAllocationMinutes: null,
  weeklyCapacityMinutes: null,
  ...overrides,
});

test("progress and pace are measured from linked tasks, and the estimate follows the observed pace", () => {
  // 4 done in the last four weeks (1 a week), 8 left, target in 8 weeks: needs 1 a week, finishes on time.
  const forecast = forecastGoal(base({ tasks: [task(3), task(10), task(17), task(24), ...Array.from({ length: 8 }, () => task(null))] }));
  assert.equal(forecast.basis, "tasks");
  assert.deepEqual(forecast.progress, { done: 4, total: 12, percent: 33, unit: "task" });
  assert.equal(forecast.observedPace, 1);
  assert.equal(forecast.requiredPace, 1);
  assert.equal(forecast.estimatedCompletion, ahead(56));
  assert.equal(forecast.status, "on_track");
  assert.deepEqual(forecast.evidence.map(({ label, kind }) => [label, kind]), [
    ["Progress", "measured"], ["Target date", "stated"], ["Observed pace", "measured"], ["Pace needed", "estimated"], ["Estimated completion", "estimated"], ["Estimated time left", "estimated"],
  ]);
});

test("a goal falling behind its target pace says so, with the pace needed and a later date to consider", () => {
  const forecast = forecastGoal(base({ goal: { createdOn: ago(90), targetDate: ahead(28), progress: 0, status: "ACTIVE" }, tasks: [task(5), task(20), ...Array.from({ length: 10 }, () => task(null))] }));
  assert.equal(forecast.status, "behind");
  assert.ok(forecast.risks.some((risk) => risk.code === "BEHIND_PACE"));
  assert.ok(forecast.adjustments.some((item) => item.code === "RAISE_PACE"));
  assert.ok(forecast.adjustments.some((item) => item.code === "MOVE_TARGET" && item.text.includes(forecast.estimatedCompletion!)));
});

test("too few recent completions give no pace and no estimate, and the forecast says why", () => {
  const forecast = forecastGoal(base({ tasks: [task(3), task(40), task(null), task(null)] }));
  assert.equal(forecast.observedPace, null);
  assert.equal(forecast.estimatedCompletion, null);
  assert.equal(forecast.status, "insufficient_data");
  assert.match(forecast.insufficient.join(" "), /1 task completed in the last four weeks; a pace needs at least 2/);
});

test("a young goal has no pace yet, whatever was completed", () => {
  const forecast = forecastGoal(base({ goal: { createdOn: ago(5), targetDate: ahead(30), progress: 0, status: "ACTIVE" }, tasks: [task(1), task(2), task(3), task(null)] }));
  assert.equal(forecast.observedPace, null);
  assert.match(forecast.insufficient[0]!, /5 days old/);
});

test("a manual percentage is shown as stated, never given a pace, and the user is told how to measure it", () => {
  const forecast = forecastGoal(base({ goal: { createdOn: ago(90), targetDate: ahead(30), progress: 40, status: "ACTIVE" } }));
  assert.equal(forecast.basis, "manual");
  assert.equal(forecast.evidence[0]!.kind, "stated");
  assert.equal(forecast.requiredPace, null);
  assert.equal(forecast.estimatedCompletion, null);
  assert.ok(forecast.risks.some((risk) => risk.code === "NOTHING_TO_MEASURE"));
  assert.ok(forecast.adjustments.some((item) => item.code === "LINK_WORK"));
});

test("milestones are the measure when there are not enough tasks", () => {
  const milestones = [
    { done: true, completedOn: ago(4), createdOn: ago(60), targetDate: ago(5) },
    { done: true, completedOn: ago(12), createdOn: ago(60), targetDate: null },
    { done: false, completedOn: null, createdOn: ago(60), targetDate: ago(2) },
  ];
  const forecast = forecastGoal(base({ milestones }));
  assert.equal(forecast.basis, "milestones");
  assert.equal(forecast.progress.unit, "milestone");
  assert.ok(forecast.risks.some((risk) => risk.code === "OVERDUE_MILESTONES"));
});

test("no range without enough history, and a range bounded by the user's own fastest and slowest stretches with it", () => {
  const thin = forecastGoal(base({ tasks: [task(1), task(8), task(null), task(null)] }));
  assert.equal(thin.range, null);
  assert.match(thin.insufficient.join(" "), /A range needs at least 6 completions/);

  // Two a week for the last four weeks, one a week the four before: 12 completions over 8 active weeks.
  const done = [1, 3, 8, 10, 15, 17, 22, 24, 30, 37, 44, 51].map((days) => task(days));
  const rich = forecastGoal(base({ tasks: [...done, ...Array.from({ length: 8 }, () => task(null))] }));
  assert.equal(rich.observedPace, 2);
  assert.ok(rich.range);
  assert.equal(rich.range!.earliest, ahead(28));
  assert.equal(rich.range!.latest, ahead(56));
  assert.match(rich.range!.basis, /fastest and slowest four-week stretches/);
});

test("an assumed pace and target change the estimate and are labelled as assumptions, never as measurements", () => {
  const input = base({ tasks: [task(3), task(10), task(17), task(24), ...Array.from({ length: 8 }, () => task(null))], assumptions: { weeklyPace: 4, targetDate: ahead(14) } });
  const forecast = forecastGoal(input);
  assert.deepEqual(forecast.paceUsed, { value: 4, source: "assumed" });
  assert.equal(forecast.estimatedCompletion, ahead(14));
  assert.equal(forecast.targetDate, ahead(14));
  assert.ok(forecast.evidence.some(({ label, kind }) => label === "Pace you assumed" && kind === "assumed"));
  assert.ok(forecast.evidence.some(({ label, kind }) => label === "Target date" && kind === "assumed"));
  assert.equal(forecast.range, null);
});

test("allocation and capacity shortfalls are compared against the estimated time left", () => {
  const forecast = forecastGoal(base({
    goal: { createdOn: ago(90), targetDate: ahead(14), progress: 0, status: "ACTIVE" },
    tasks: [task(3), task(10), task(null, 600), task(null, 600), task(null, null)],
    weeklyAllocationMinutes: 120, weeklyCapacityMinutes: 300,
  }));
  assert.ok(forecast.risks.some((risk) => risk.code === "ALLOCATION_SHORT"));
  assert.ok(forecast.risks.some((risk) => risk.code === "CAPACITY_SHORT"));
  assert.ok(forecast.risks.some((risk) => risk.code === "UNESTIMATED_WORK"));
});

test("a passed target and a missing target are risks of their own", () => {
  assert.equal(forecastGoal(base({ goal: { createdOn: ago(90), targetDate: ago(3), progress: 0, status: "ACTIVE" }, tasks: [task(null), task(null), task(2)] })).status, "target_passed");
  const none = forecastGoal(base({ goal: { createdOn: ago(90), targetDate: null, progress: 0, status: "ACTIVE" }, tasks: [task(2), task(9), task(null)] }));
  assert.equal(none.status, "no_target");
  assert.ok(none.adjustments.some((item) => item.code === "SET_TARGET"));
});

test("weekly completions count by week from today, oldest first, ignoring future dates", () => {
  assert.deepEqual(weeklyCompletions([ago(0), ago(6), ago(7), ago(20), ahead(1)], today, 4), [0, 1, 1, 2]);
});

test("what Michael reads is words and labelled figures, and says plainly when data is missing", () => {
  const forecast = forecastGoal(base({ tasks: [task(3), task(null), task(null)] }));
  const forModel = forecastForModel(forecast)!;
  assert.equal(forModel.status, "Not enough data yet");
  assert.ok(forModel.evidence.every((line) => /\((measured|estimated|assumed|stated)\)/.test(line)));
  assert.ok(forModel.notEnoughData.length > 0);
  assert.equal(forecastForModel(undefined), null);
  assert.equal(JSON.stringify(forModel).includes("goalId"), false);
});
