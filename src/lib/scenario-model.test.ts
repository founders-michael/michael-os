import assert from "node:assert/strict";
import test from "node:test";
import {
  additionalIn, compareScenarios, MAX_COMMITMENT_TOTAL_MINUTES, overlapMinutes, scenarioSummaryForMichael, simulateScenario, variantLabel, weekBaseline,
  type Scenario, type SimulationBaseline,
} from "./scenario-model";
import { scenarioSchema, scenarioSimulateSchema } from "./scenario-validation";
import { issueApprovalToken, verifyApprovalToken } from "./approval-token";

process.env.BETTER_AUTH_SECRET ??= "test-secret-that-is-long-enough-for-hmac-signing";

const H = 60;
const weekStarts = ["2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04"];
/** Four weeks, each with 20 h available, 4 h fixed, 1 h of habits and 10 h of planned project time: 5 h free. */
function baseline(overrides: Partial<SimulationBaseline> = {}): SimulationBaseline {
  return {
    today: "2026-12-14",
    capacityConfigured: true,
    weeks: weekStarts.map((weekStart) => ({ weekStart, capacityMinutes: 20 * H, fixedMinutes: 4 * H, habitMinutes: 1 * H, plannedWorkMinutes: 10 * H })),
    projects: [
      { id: "p-high", name: "Thesis", priority: "HIGH", targetDate: "2027-02-01", goal: { id: "g-1", title: "Graduate" }, remainingMinutes: 40 * H, weeklyMinutes: Object.fromEntries(weekStarts.map((week) => [week, 6 * H])) },
      { id: "p-low", name: "Garden", priority: "LOW", targetDate: "2027-01-10", goal: { id: "g-2", title: "Grow food" }, remainingMinutes: 12 * H, weeklyMinutes: Object.fromEntries(weekStarts.map((week) => [week, 4 * H])) },
    ],
    tasks: [
      { title: "Plant beds", projectId: "p-low", priority: "LOW", dueDate: "2026-12-30" },
      { title: "Write chapter", projectId: "p-high", priority: "HIGH", dueDate: "2027-01-20" },
    ],
    ...overrides,
  };
}
const scenario = (minutesPerWeek: number, weeks = 4, startWeek = "2026-12-14", title = "Spanish"): Scenario => ({ label: `Learn ${title}`, commitments: [{ title, minutesPerWeek, weeks, startWeek }] });

test("a commitment adds its time only in its own weeks", () => {
  const item = scenario(3 * H, 2, "2026-12-21");
  assert.equal(additionalIn(item, "2026-12-14"), 0);
  assert.equal(additionalIn(item, "2026-12-21"), 3 * H);
  assert.equal(additionalIn(item, "2026-12-28"), 3 * H);
  assert.equal(additionalIn(item, "2027-01-04"), 0);
});

test("a commitment within free time fits, takes nothing from projects and offers no alternatives", () => {
  const result = simulateScenario(scenario(4 * H), baseline());
  assert.equal(result.fits, true);
  assert.equal(result.totalShortfallMinutes, 0);
  assert.equal(result.totalFreeMinutes, 4 * 5 * H);
  assert.equal(result.totalAdditionalMinutes, 4 * 4 * H);
  assert.deepEqual(result.projectsAffected, []);
  assert.deepEqual(result.tasksLikelyDeferred, []);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.alternatives, []);
});

test("over capacity: the shortfall comes from the lowest-priority project first, with its goal, tasks and finish date", () => {
  const result = simulateScenario(scenario(8 * H), baseline());
  assert.equal(result.fits, false);
  assert.equal(result.weeksOverCapacity, 4);
  assert.equal(result.totalShortfallMinutes, 4 * 3 * H);
  assert.deepEqual(result.projectsAffected.map(({ id }) => id), ["p-low"], "3 h a week fits inside the low-priority project's 4 h");
  const garden = result.projectsAffected[0]!;
  assert.equal(garden.peakMinutesLost, 3 * H);
  assert.equal(garden.totalMinutesLost, 12 * H);
  assert.ok(garden.finishAfter && garden.finishBefore && garden.finishAfter > garden.finishBefore, "less time a week finishes later");
  assert.deepEqual(result.goalsAffected, [{ id: "g-2", title: "Grow food" }]);
  assert.deepEqual(result.tasksLikelyDeferred.map(({ title }) => title), ["Plant beds"]);
  assert.ok(result.conflicts[0]!.includes("Week of 2026-12-14"));
  assert.ok(result.tradeOffs[0]!.startsWith("Garden gives up up to 3 h a week"));
  assert.ok(result.tradeOffs[0]!.includes("after its target of 2027-01-10"));
});

test("a larger shortfall reaches the next project only after the lower-priority one is exhausted", () => {
  const result = simulateScenario(scenario(12 * H), baseline());
  assert.deepEqual(result.projectsAffected.map(({ id, peakMinutesLost }) => [id, peakMinutesLost]), [["p-low", 4 * H], ["p-high", 3 * H]]);
  assert.deepEqual(result.goalsAffected.map(({ id }) => id).sort(), ["g-1", "g-2"]);
});

test("alternatives: what fits, the same total over more weeks, a later start and one at a time are each checked", () => {
  const two: Scenario = { label: "Both", commitments: [{ title: "Spanish", minutesPerWeek: 4 * H, weeks: 2, startWeek: "2026-12-14" }, { title: "Running", minutesPerWeek: 4 * H, weeks: 2, startWeek: "2026-12-14" }] };
  const result = simulateScenario(two, baseline());
  const byKey = Object.fromEntries(result.alternatives.map((alternative) => [alternative.key, alternative]));
  assert.equal(byKey.fit_free?.fits, true);
  assert.ok(byKey.fit_free!.scenario.commitments.every((item) => item.minutesPerWeek % 15 === 0 && item.minutesPerWeek <= 150));
  assert.ok(byKey.spread, "same total, more weeks");
  const total = (s: Scenario) => s.commitments.reduce((sum, item) => sum + item.minutesPerWeek * item.weeks, 0);
  assert.ok(total(byKey.spread!.scenario) >= total(two));
  assert.equal(byKey.one_at_a_time?.fits, true, "one after the other, 4 h a week fits 5 h free");
  assert.deepEqual(byKey.one_at_a_time!.scenario.commitments.map(({ startWeek }) => startWeek), ["2026-12-14", "2026-12-28"]);
  for (const alternative of result.alternatives) assert.equal(scenarioSchema.safeParse(alternative.scenario).success, true, `${alternative.key} is a valid scenario`);
});

test("a later start is offered when the commitment fits after a busy stretch", () => {
  const busy = baseline();
  busy.weeks = busy.weeks.map((week, index) => (index < 2 ? { ...week, plannedWorkMinutes: 15 * H } : week));
  const result = simulateScenario(scenario(4 * H, 2), busy);
  const later = result.alternatives.find(({ key }) => key === "start_later");
  assert.equal(later?.scenario.commitments[0]!.startWeek, "2026-12-28");
  assert.equal(later?.fits, true);
});

test("without availability nothing fits and the reason is stated", () => {
  const result = simulateScenario(scenario(1 * H), baseline({ capacityConfigured: false, weeks: weekStarts.map((weekStart) => ({ weekStart, capacityMinutes: 0, fixedMinutes: 0, habitMinutes: 0, plannedWorkMinutes: 0 })) }));
  assert.equal(result.fits, false);
  assert.match(result.conflicts[0]!, /availability is not set/);
});

test("a commitment longer than the horizon says which weeks were not simulated", () => {
  const result = simulateScenario(scenario(1 * H, 20), baseline());
  assert.ok(result.notes.some((note) => note.includes("Only the next 4 weeks")));
  assert.ok(result.notes[0]!.includes("estimates"), "estimates are labelled as such");
});

test("comparison rows carry the deciding figures for each scenario", () => {
  const rows = compareScenarios([simulateScenario(scenario(2 * H), baseline()), simulateScenario(scenario(8 * H), baseline())]);
  assert.deepEqual(rows.map(({ fits, weeksOverCapacity, projectsAffected }) => [fits, weeksOverCapacity, projectsAffected]), [[true, 0, 0], [false, 4, 1]]);
  assert.equal(rows[1]!.shortfall, "12 h");
});

test("simulation never mutates the baseline", () => {
  const input = baseline();
  const before = JSON.stringify(input);
  simulateScenario(scenario(12 * H), input);
  assert.equal(JSON.stringify(input), before);
});

test("the summary for Michael carries only the computed figures and asks him to use them", () => {
  const summary = scenarioSummaryForMichael(simulateScenario(scenario(8 * H), baseline()));
  assert.ok(summary.startsWith("What-if: Learn Spanish. It does not fit: 4 of 4 weeks are over capacity, short 12 h in total."));
  assert.ok(summary.endsWith("Use only these figures."));
});

test("week baseline counts only available time from now on, and planned work once", () => {
  const day = (hour: number) => Date.UTC(2026, 11, 14, hour);
  const availability = [{ start: day(9), end: day(17) }, { start: day(9) + 86_400_000, end: day(17) + 86_400_000 }];
  const week = weekBaseline({
    weekStart: "2026-12-14", now: day(13), availability,
    fixed: [{ start: day(14), end: day(15) }, { start: day(19), end: day(21) }],
    sessions: [{ start: day(15), end: day(16) }],
    habits: [{ start: day(8), end: day(10) }],
    allocatedMinutes: 30,
  });
  assert.equal(week.capacityMinutes, 4 * H + 8 * H, "the morning already past is not free");
  assert.equal(week.fixedMinutes, 60, "a dinner after hours takes no working time");
  assert.equal(week.habitMinutes, 0, "a habit before now is not counted");
  assert.equal(week.plannedWorkMinutes, 60, "the larger of allocation and sessions");
  assert.equal(overlapMinutes({ start: day(8), end: day(10) }, availability), 60);
});

test("alternative labels stay within the 80 characters a scenario allows", () => {
  const label = variantLabel("x".repeat(80), "one at a time");
  assert.equal(label.length, 80);
  assert.ok(label.endsWith(" — one at a time"));
});

test("validation: Monday starts, quarter hours, strict shapes and at most three scenarios", () => {
  const ok = scenario(4 * H);
  assert.equal(scenarioSchema.safeParse(ok).success, true);
  assert.equal(scenarioSchema.safeParse({ ...ok, commitments: [{ ...ok.commitments[0], startWeek: "2026-12-15" }] }).success, false);
  assert.equal(scenarioSchema.safeParse({ ...ok, commitments: [{ ...ok.commitments[0], minutesPerWeek: 50 }] }).success, false);
  assert.equal(scenarioSchema.safeParse({ ...ok, userId: "someone-else" }).success, false);
  assert.equal(scenarioSimulateSchema.safeParse({ scenarios: [ok, ok, ok, ok] }).success, false);
});

test("validation: a commitment totals no more than a project estimate may hold, so every simulation can be saved", () => {
  // 40 h a week for 52 weeks = 124,800 minutes: past the 100,000 a project's estimate allows.
  assert.equal(scenarioSchema.safeParse(scenario(40 * H, 52)).success, false);
  assert.equal(scenarioSchema.safeParse(scenario(32 * H, 52)).success, true, "99,840 minutes fits");
  // 99,900 minutes with 2,010 free a week: the same total at 2,010 a week takes 50 weeks, 100,500 minutes, so the
  // "same total, more weeks" alternative is held to 49 weeks to stay something the user can save.
  const roomy = baseline();
  roomy.weeks = roomy.weeks.map((week) => ({ ...week, capacityMinutes: 2_910 }));
  const result = simulateScenario(scenario(3_330, 30), roomy);
  const spread = result.alternatives.find(({ key }) => key === "spread");
  assert.deepEqual(spread?.scenario.commitments.map(({ minutesPerWeek, weeks }) => [minutesPerWeek, weeks]), [[2_010, 49]]);
  for (const alternative of result.alternatives) {
    assert.ok(alternative.scenario.commitments.every((item) => item.minutesPerWeek * item.weeks <= MAX_COMMITMENT_TOTAL_MINUTES), `${alternative.key} stays within the limit`);
    assert.equal(scenarioSchema.safeParse(alternative.scenario).success, true, `${alternative.key} is a valid scenario`);
  }
});

test("an approval covers exactly the simulated scenario, for the user it was issued to", () => {
  const parse = (payload: unknown) => { const parsed = scenarioSchema.safeParse(payload); return parsed.success ? parsed.data : null; };
  const { token } = issueApprovalToken({ purpose: "scenario-commit", userId: "user-a", payload: scenario(4 * H) });
  assert.deepEqual(verifyApprovalToken(token, { purpose: "scenario-commit", userId: "user-a" }, parse)?.payload, scenario(4 * H));
  assert.equal(verifyApprovalToken(token, { purpose: "scenario-commit", userId: "user-b" }, parse), null, "another user's approval is refused");
  const [encoded, signature] = token.split(".");
  const swapped = Buffer.from(Buffer.from(encoded!, "base64url").toString().replace('"minutesPerWeek":240', '"minutesPerWeek":4200')).toString("base64url");
  assert.equal(verifyApprovalToken(`${swapped}.${signature}`, { purpose: "scenario-commit", userId: "user-a" }, parse), null, "a changed scenario is refused");
});
