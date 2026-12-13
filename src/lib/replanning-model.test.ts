import assert from "node:assert/strict";
import { test } from "node:test";
import { missedSessions, replanChanges, type ReplanEvent } from "@/lib/replanning-model";

const timeZone = "Asia/Kolkata";
// 10:30 AM in Kolkata.
const now = "2026-12-09T05:00:00.000Z";
const session = (taskId: string, startAt: string, endAt: string, over: Partial<ReplanEvent> = {}): ReplanEvent => ({ eventType: "TASK_SESSION", taskId, title: `Session ${taskId}`, taskTitle: `Task ${taskId}`, startAt, endAt, ...over });

test("a missed session is an ended session of a task with nothing still ahead, once per task", () => {
  const missed = missedSessions([
    session("a", "2026-12-09T03:30:00.000Z", "2026-12-09T04:00:00.000Z"),
    session("a", "2026-12-09T04:00:00.000Z", "2026-12-09T04:30:00.000Z"),
    session("b", "2026-12-09T02:30:00.000Z", "2026-12-09T03:00:00.000Z", { taskTitle: null }),
    session("c", "2026-12-09T03:00:00.000Z", "2026-12-09T03:30:00.000Z"),
    session("c", "2026-12-09T08:00:00.000Z", "2026-12-09T09:00:00.000Z"),
    session("d", "2026-12-09T04:45:00.000Z", "2026-12-09T05:15:00.000Z"),
    { eventType: "COMMITMENT", taskId: null, title: "Standup", startAt: "2026-12-09T03:00:00.000Z", endAt: "2026-12-09T03:15:00.000Z" },
  ], now);
  // Earliest first; a's latest ended session; b falls back to the event title; c and d have time ahead.
  assert.deepEqual(missed, [
    { taskId: "b", title: "Session b", startAt: "2026-12-09T02:30:00.000Z", endAt: "2026-12-09T03:00:00.000Z" },
    { taskId: "a", title: "Task a", startAt: "2026-12-09T04:00:00.000Z", endAt: "2026-12-09T04:30:00.000Z" },
  ]);
});

test("a session ending exactly now counts as ended", () => {
  assert.equal(missedSessions([session("a", "2026-12-09T04:30:00.000Z", now)], now).length, 1);
});

test("each missed task gets the planner's new times on the user's clock, or the reason it has none", () => {
  const missed = missedSessions([
    session("a", "2026-12-09T03:30:00.000Z", "2026-12-09T04:30:00.000Z"),
    session("b", "2026-12-09T02:30:00.000Z", "2026-12-09T03:00:00.000Z"),
    session("c", "2026-12-09T02:00:00.000Z", "2026-12-09T02:30:00.000Z"),
  ], now);
  const changes = replanChanges(missed, {
    proposedActivities: [
      { taskId: "a", startAt: "2026-12-09T10:30:00.000Z", endAt: "2026-12-09T11:00:00.000Z" },
      { taskId: "a", startAt: "2026-12-09T08:30:00.000Z", endAt: "2026-12-09T09:00:00.000Z" },
      { taskId: "z", startAt: "2026-12-09T09:00:00.000Z", endAt: "2026-12-09T09:30:00.000Z" },
    ],
    unscheduledTasks: [{ taskId: "b", reason: "Not enough available time before its deadline." }],
  }, timeZone);
  assert.deepEqual(changes.map(({ taskId, was, proposed, reason }) => ({ taskId, was, proposed, reason: reason?.slice(0, 20) ?? null })), [
    { taskId: "c", was: "7:30 AM – 8:00 AM", proposed: [], reason: "Not in this plan: it" },
    { taskId: "b", was: "8:00 AM – 8:30 AM", proposed: [], reason: "Not enough available" },
    { taskId: "a", was: "9:00 AM – 10:00 AM", proposed: ["2:00 PM – 2:30 PM", "4:00 PM – 4:30 PM"], reason: null },
  ]);
});
