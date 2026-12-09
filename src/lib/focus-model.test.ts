import assert from "node:assert/strict";
import test from "node:test";
import {
  dayPartOf, elapsedSeconds, focusInsights, isStale, localHourAt, MIN_SESSIONS_FOR_INSIGHT, remainingSeconds, STALE_ACTIVE_GRACE_MINUTES,
  STALE_PAUSE_MINUTES, transition, type FocusTimer, type InsightSession,
} from "./focus-model";
import { focusActionSchema, focusStartSchema } from "./focus-validation";

const start = new Date("2026-12-09T09:00:00.000Z");
const at = (minutes: number) => new Date(start.getTime() + minutes * 60_000);
const session = (overrides: Partial<FocusTimer> = {}): FocusTimer => ({ status: "ACTIVE", startedAt: start, pausedAt: null, pausedSeconds: 0, plannedMinutes: 50, distractions: 0, ...overrides });
const apply = (timer: FocusTimer, update: Record<string, unknown>): FocusTimer => ({ ...timer, ...update } as FocusTimer);

test("the full lifecycle: start, pause, resume, finish — paused time is never focus", () => {
  let timer = session();
  assert.equal(elapsedSeconds(timer, at(20)), 20 * 60);
  const paused = transition(timer, { action: "pause" }, at(20));
  assert.ok(paused.ok);
  timer = apply(timer, paused.update);
  assert.equal(elapsedSeconds(timer, at(35)), 20 * 60, "the clock stops while paused");
  const resumed = transition(timer, { action: "resume" }, at(35));
  assert.ok(resumed.ok);
  timer = apply(timer, resumed.update);
  assert.equal(timer.pausedSeconds, 15 * 60);
  assert.equal(elapsedSeconds(timer, at(45)), 30 * 60);
  assert.equal(remainingSeconds(timer, at(45)), 20 * 60);
  const finished = transition(timer, { action: "finish", outcome: "PROGRESS", note: "  drafted intro  " }, at(70));
  assert.ok(finished.ok);
  assert.deepEqual(finished.update, { status: "COMPLETED", endedAt: at(70), pausedAt: null, pausedSeconds: 15 * 60, focusedSeconds: 55 * 60, outcome: "PROGRESS", note: "drafted intro" });
});

test("finishing while paused counts only up to the pause", () => {
  const paused = session({ status: "PAUSED", pausedAt: at(30) });
  const result = transition(paused, { action: "finish", outcome: "NO_PROGRESS" }, at(40));
  assert.ok(result.ok);
  assert.equal(result.update.focusedSeconds, 30 * 60);
  assert.equal(result.update.pausedSeconds, 10 * 60);
});

test("finishing records what the user said; it never completes the task", () => {
  const result = transition(session(), { action: "finish", outcome: "TASK_DONE" }, at(50));
  assert.ok(result.ok);
  assert.equal(result.update.outcome, "TASK_DONE");
  assert.deepEqual(Object.keys(result.update).sort(), ["endedAt", "focusedSeconds", "note", "outcome", "pausedAt", "pausedSeconds", "status"], "nothing about the task");
});

test("invalid transitions are refused with a reason", () => {
  assert.deepEqual(transition(session({ status: "PAUSED", pausedAt: at(5) }), { action: "pause" }, at(6)), { ok: false, status: 409, code: "FOCUS_ALREADY_PAUSED", message: "The session is already paused." });
  assert.equal((transition(session(), { action: "resume" }, at(6)) as { code: string }).code, "FOCUS_NOT_PAUSED");
  assert.equal((transition(session({ status: "COMPLETED" }), { action: "pause" }, at(6)) as { code: string }).code, "FOCUS_ENDED");
  assert.equal((transition(session({ distractions: 99 }), { action: "distraction" }, at(6)) as { code: string }).code, "FOCUS_DISTRACTIONS_LIMIT");
  const noted = transition(session({ distractions: 2 }), { action: "distraction" }, at(6));
  assert.ok(noted.ok && noted.update.distractions === 3);
});

test("abandoning keeps the time focused so far, with no outcome", () => {
  const result = transition(session(), { action: "abandon" }, at(12));
  assert.ok(result.ok);
  assert.equal(result.update.status, "ABANDONED");
  assert.equal(result.update.focusedSeconds, 12 * 60);
  assert.equal(result.update.outcome, undefined);
});

test("an interrupted session — a closed tab within the grace — carries on from server time", () => {
  const timer = session();
  assert.equal(isStale(timer, at(50 + STALE_ACTIVE_GRACE_MINUTES)), false);
  assert.equal(elapsedSeconds(timer, at(80)), 80 * 60, "time ran on while the tab was closed");
  assert.ok(remainingSeconds(timer, at(80)) < 0, "over time is shown, not hidden");
});

test("a session left open too long is stale: it can only be recorded as interrupted, with no time counted", () => {
  const forgotten = session();
  const later = at(50 + STALE_ACTIVE_GRACE_MINUTES + 1);
  assert.equal(isStale(forgotten, later), true);
  for (const action of [{ action: "finish", outcome: "PROGRESS" }, { action: "pause" }, { action: "distraction" }, { action: "abandon" }] as const) {
    assert.equal((transition(forgotten, action, later) as { code: string }).code, "FOCUS_STALE", action.action);
  }
  const interrupted = transition(forgotten, { action: "interrupt" }, later);
  assert.ok(interrupted.ok);
  assert.deepEqual({ status: interrupted.update.status, focusedSeconds: interrupted.update.focusedSeconds, pausedAt: interrupted.update.pausedAt }, { status: "INTERRUPTED", focusedSeconds: null, pausedAt: null });
  const pausedForever = session({ status: "PAUSED", pausedAt: at(10) });
  assert.equal(isStale(pausedForever, at(10 + STALE_PAUSE_MINUTES)), false);
  assert.equal(isStale(pausedForever, at(11 + STALE_PAUSE_MINUTES)), true);
});

test("day parts and the user's clock", () => {
  assert.deepEqual([4, 5, 11, 12, 16, 17, 23].map(dayPartOf), ["night", "morning", "morning", "afternoon", "afternoon", "evening", "evening"]);
  assert.equal(localHourAt("Asia/Kolkata", new Date("2026-12-09T09:00:00.000Z")), 14);
  assert.equal(localHourAt("America/New_York", new Date("2026-12-09T04:30:00.000Z")), 23);
});

const ended = (status: InsightSession["status"], localHour: number, minutes: number | null = 45, distractions = 1): InsightSession => ({ status, localHour, plannedMinutes: 50, focusedSeconds: minutes === null ? null : minutes * 60, distractions, outcome: status === "COMPLETED" ? "PROGRESS" : null });

test("insights state nothing below the evidence threshold, and say why", () => {
  const insights = focusInsights([ended("COMPLETED", 9), ended("ABANDONED", 9, 10), { ...ended("ACTIVE", 9), status: "ACTIVE" }]);
  assert.equal(insights.ended, 2, "an open session is not counted");
  assert.equal(insights.completionRate.value, null);
  assert.match((insights.completionRate as { reason: string }).reason, new RegExp(`at least ${MIN_SESSIONS_FOR_INSIGHT}`));
  assert.equal(insights.bestDayPart.value, null);
  assert.equal(insights.timerMinutes, 55);
});

test("insights with enough evidence: rates, a typical length, and the best part of the day only when it stands out", () => {
  const sessions = [
    ...[8, 9, 10, 9].map((hour) => ended("COMPLETED", hour, 50)),
    ended("COMPLETED", 15, 30), ended("ABANDONED", 15, 5), ended("INTERRUPTED", 16, null), ended("ABANDONED", 14, 8),
  ];
  const insights = focusInsights(sessions);
  assert.deepEqual([insights.ended, insights.completed, insights.abandoned, insights.interrupted], [8, 5, 2, 1]);
  assert.equal(insights.completionRate.value, 63);
  assert.equal(insights.typicalCompletedMinutes.value, 50);
  assert.equal(insights.bestDayPart.value, "morning");
  assert.match((insights.bestDayPart as { basis: string }).basis, /100% of 4 morning sessions/);
  assert.equal(insights.timerMinutes, 4 * 50 + 30 + 5 + 8, "an interrupted session adds no time");
  const even = focusInsights([...[9, 9, 9].map((hour) => ended("COMPLETED", hour)), ...[15, 15, 15].map((hour) => ended("COMPLETED", hour))]);
  assert.equal(even.bestDayPart.value, null);
  assert.match((even.bestDayPart as { reason: string }).reason, /No part of the day stands out/);
});

test("validation: bounded lengths, known actions only, no owner or time from the client", () => {
  assert.equal(focusStartSchema.safeParse({ plannedMinutes: 4 }).success, false);
  assert.equal(focusStartSchema.safeParse({ plannedMinutes: 241 }).success, false);
  assert.equal(focusStartSchema.safeParse({ plannedMinutes: 25, startedAt: "2026-12-01T00:00:00Z" }).success, false);
  assert.equal(focusStartSchema.safeParse({ plannedMinutes: 25, userId: "someone" }).success, false);
  assert.deepEqual(focusStartSchema.parse({ plannedMinutes: 25, taskId: "" }), { plannedMinutes: 25, taskId: null, breakMinutes: 0 });
  assert.equal(focusActionSchema.safeParse({ action: "complete_task" }).success, false);
  assert.equal(focusActionSchema.safeParse({ action: "finish" }).success, false, "an outcome is required");
  assert.equal(focusActionSchema.safeParse({ action: "pause", focusedSeconds: 9_999 }).success, false);
});
