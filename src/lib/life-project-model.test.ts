import assert from "node:assert/strict";
import test from "node:test";
import { daysBetween, historyTimeline, milestoneState, nextMilestone, projectFlags, projectProgress } from "@/lib/life-project-model";

const none = { done: 0, total: 0, doneMinutes: 0, totalMinutes: 0, estimatedTasks: 0 };

test("progress uses estimated effort when tasks carry estimates, and says which tasks it could not count", () => {
  const progress = projectProgress({ done: 2, total: 5, doneMinutes: 120, totalMinutes: 480, estimatedTasks: 4 }, { done: 1, total: 4 });
  assert.equal(progress.basis, "effort");
  assert.equal(progress.percent, 25);
  assert.deepEqual(progress.effort, { doneMinutes: 120, totalMinutes: 480, unestimatedTasks: 1 });
  assert.equal(progress.explanation, "2 of 8 estimated hours done (1 task without an estimate not counted).");
});

test("without estimates it falls back to tasks, then milestones, and admits when there is nothing to measure", () => {
  assert.deepEqual([projectProgress({ ...none, done: 3, total: 4 }, { done: 0, total: 2 })].map(({ basis, percent, explanation }) => ({ basis, percent, explanation })), [{ basis: "tasks", percent: 75, explanation: "3 of 4 tasks done." }]);
  const milestones = projectProgress(none, { done: 1, total: 3 });
  assert.equal(milestones.basis, "milestones");
  assert.equal(milestones.percent, 33);
  const empty = projectProgress(none, { done: 0, total: 0 });
  assert.equal(empty.percent, null);
  assert.equal(empty.basis, "none");
});

test("milestone states are judged on the user's local date", () => {
  const today = "2026-12-09";
  assert.equal(milestoneState({ status: "COMPLETED", targetDate: "2026-12-01" }, today), "done");
  assert.equal(milestoneState({ status: "PENDING", targetDate: "2026-12-08" }, today), "overdue");
  assert.equal(milestoneState({ status: "PENDING", targetDate: today }, today), "due_soon");
  assert.equal(milestoneState({ status: "PENDING", targetDate: "2026-12-16" }, today), "due_soon");
  assert.equal(milestoneState({ status: "PENDING", targetDate: "2026-12-17" }, today), "upcoming");
  assert.equal(milestoneState({ status: "PENDING", targetDate: null }, today), "undated");
  assert.equal(daysBetween("2026-12-09", "2027-01-01"), 23);
});

test("a project is overdue only while unfinished after its target date", () => {
  assert.deepEqual(projectFlags({ status: "ACTIVE", targetDate: "2026-12-01" }, "2026-12-09", 1, 2), { overdue: true, daysToTarget: -8, overdueMilestones: 1, overdueTasks: 2 });
  assert.equal(projectFlags({ status: "COMPLETED", targetDate: "2026-12-01" }, "2026-12-09", 0, 0).overdue, false);
  assert.equal(projectFlags({ status: "ACTIVE", targetDate: null }, "2026-12-09", 0, 0).daysToTarget, null);
});

test("the next milestone is the first open one in the user's order", () => {
  const milestones = [
    { id: "c", status: "PENDING", position: 2 },
    { id: "a", status: "COMPLETED", position: 0 },
    { id: "b", status: "PENDING", position: 1 },
  ];
  assert.equal(nextMilestone(milestones)?.id, "b");
  assert.equal(nextMilestone([{ id: "a", status: "COMPLETED", position: 0 }]), null);
});

test("history merges the three sources newest first, in words, without ids", () => {
  const timeline = historyTimeline({
    events: [
      { kind: "CREATED", fromValue: null, toValue: "ACTIVE", recordedAt: "2026-12-01T09:00:00.000Z" },
      { kind: "STATUS_CHANGED", fromValue: "ACTIVE", toValue: "ON_HOLD", recordedAt: "2026-12-05T09:00:00.000Z" },
      { kind: "TARGET_DATE_CHANGED", fromValue: "2026-12-20", toValue: "2027-01-10", recordedAt: "2026-12-06T09:00:00.000Z" },
      { kind: "GOAL_CHANGED", fromValue: null, toValue: "set", recordedAt: "2026-12-02T09:00:00.000Z" },
    ],
    milestoneCompletions: [{ title: "Revise JavaScript", completedAt: "2026-12-04T10:00:00.000Z" }],
    taskCompletions: [{ title: "Study closures", completedAt: "2026-12-03T10:00:00.000Z" }],
  });
  assert.deepEqual(timeline.map(({ label }) => label), [
    "Target date moved from 2026-12-20 to 2027-01-10",
    "Status changed from active to on hold",
    "Milestone reached: Revise JavaScript",
    "Task completed: Study closures",
    "Linked to a goal",
    "Project created",
  ]);
  assert.equal(historyTimeline({ events: [], milestoneCompletions: [], taskCompletions: Array.from({ length: 80 }, (_, index) => ({ title: `T${index}`, completedAt: `2026-12-0${(index % 9) + 1}T00:00:00.000Z` })) }).length, 50);
});
