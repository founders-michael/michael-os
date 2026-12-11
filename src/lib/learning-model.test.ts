import assert from "node:assert/strict";
import test from "node:test";
import { buildObservations, describeDecision, proposalQuestion, type ObservationInput } from "./learning-model";
import { describeWeekdays } from "./preference-proposals";

const input: ObservationInput = {
  plan: { from: "2026-11-09", to: "2026-12-06", planned: 24, completed: 18, rescheduled: 7 },
  focus: { from: "2026-11-12", to: "2026-12-09", sessions: 12, focusedMinutes: 550 },
  habits: { from: "2026-11-10", to: "2026-12-09", scheduled: 52, done: 41, count: 3 },
  goals: { total: 5, onTrack: 2, behind: 1, insufficient: 2, other: 0 },
};

test("observations are measured counts with their period, never a judgement", () => {
  const observations = buildObservations(input);
  assert.deepEqual(observations.map(({ key }) => key), ["plan", "reschedules", "focus", "habits", "goals"]);
  assert.ok(observations.every((item) => item.kind === "measured"));
  assert.equal(observations[0].value, "18 of 24");
  assert.deepEqual(observations[0].period, { from: "2026-11-09", to: "2026-12-06" });
  assert.equal(observations[2].value, "12 sessions, 9 h 10 min focused");
  assert.equal(observations[3].value, "41 of 52 scheduled");
  assert.equal(observations[4].value, "2 on track, 1 needing more pace, 2 without enough history yet");
  for (const item of observations) assert.doesNotMatch(`${item.value} ${item.detail}`.toLowerCase(), /\b(fail|failed|lazy|should have|disappoint|percent|%)\b/);
});

test("thin evidence says so instead of reading something into it", () => {
  const observations = buildObservations({ ...input, plan: { ...input.plan, planned: 0, completed: 0 }, focus: { ...input.focus, sessions: 0, focusedMinutes: 0 }, habits: { ...input.habits, scheduled: 0, done: 0, count: 0 }, goals: { total: 0, onTrack: 0, behind: 0, insufficient: 0, other: 0 } });
  assert.deepEqual(observations.filter(({ enough }) => !enough).map(({ key }) => key), ["plan", "focus", "habits", "goals"]);
  assert.match(observations[0].detail, /nothing to compare/);
});

test("past decisions read as words, and a removed habit is never named by a stale title", () => {
  const titles = new Map([["cm4habit", "Walk"]]);
  assert.deepEqual(describeDecision({ subject: "habit_weekday:cm4habit:6", kind: "PROPOSAL_ACCEPTED", on: "2026-12-01" }, titles), { on: "2026-12-01", decision: "Applied", what: "Drop Saturdays from “Walk”" });
  assert.match(describeDecision({ subject: "habit_weekday:gone:6", kind: "PROPOSAL_DISMISSED", on: "2026-12-01" }, titles).what, /habit you've since removed/);
  assert.equal(describeDecision({ subject: "focus_length", kind: "PROPOSAL_DISMISSED", on: "2026-12-01" }, titles).decision, "Not now");
  assert.equal(describeDecision({ subject: "nonsense key", kind: "PROPOSAL_DISMISSED", on: "2026-12-01" }, titles).what, "A suggestion");
});

test("each proposal is asked as a question", () => {
  assert.equal(proposalQuestion({ kind: "AVOID_DAY_PART", dayPart: "evening", change: { value: "17:00" } }), "Stop planning sessions after 17:00?");
  assert.equal(proposalQuestion({ kind: "FOCUS_LENGTH", change: { value: 25 } }), "Plan focus sessions of 25 minutes?");
  assert.equal(proposalQuestion({ kind: "HABIT_WEEKDAY", habitTitle: "Walk", change: { value: [1, 3, 5] } }), "Keep “Walk” to Mondays, Wednesdays and Fridays?");
  assert.equal(describeWeekdays([1, 2, 3, 4, 5, 6, 7]), "every day");
});
