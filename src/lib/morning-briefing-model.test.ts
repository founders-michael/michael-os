import assert from "node:assert/strict";
import { test } from "node:test";
import { briefingForModel, daysUntil, dueTodayPlanning, missedSessionTasks, morningBriefing, relativeDay, type BriefingEvent } from "@/lib/morning-briefing-model";

const timeZone = "Asia/Kolkata";
const today = "2026-12-09";
// 10:30 AM in Kolkata.
const now = "2026-12-09T05:00:00.000Z";

const event = (over: Partial<BriefingEvent>): BriefingEvent => ({ title: "Event", eventType: "COMMITMENT", startAt: "2026-12-09T08:30:00.000Z", endAt: "2026-12-09T09:30:00.000Z", taskId: null, ...over });
const empty = { now, today, timeZone, events: [], dueToday: [], milestones: [], goals: [], inbox: { open: 0, needsInput: 0 } };

test("a quiet day has no briefing lines", () => {
  assert.deepEqual(morningBriefing(empty), { lines: [], missedSessions: 0 });
});

test("dates are named relative to today and days are counted between local dates", () => {
  assert.equal(relativeDay("2026-12-09", today), "today");
  assert.equal(relativeDay("2026-12-10", today), "tomorrow");
  assert.equal(relativeDay("2026-12-08", today), "yesterday");
  assert.equal(relativeDay("2026-12-11", today), "Fri, Dec 11");
  assert.equal(daysUntil(today, "2026-12-14"), 5);
  assert.equal(daysUntil("2026-12-31", "2027-01-01"), 1);
});

test("the next commitment is named on the user's clock with how many follow", () => {
  const { lines } = morningBriefing({ ...empty, events: [
    event({ title: "Dentist", startAt: "2026-12-09T08:30:00.000Z", endAt: "2026-12-09T09:00:00.000Z" }),
    event({ title: "Team sync", startAt: "2026-12-09T11:30:00.000Z", endAt: "2026-12-09T12:00:00.000Z" }),
    event({ title: "Focus", eventType: "UNAVAILABLE" }),
  ] });
  assert.deepEqual(lines.map(({ id, text }) => ({ id, text })), [{ id: "next", text: "Dentist at 2:00 PM, then 1 more commitment." }]);
});

test("a commitment under way is shown with its end and what follows", () => {
  const { lines } = morningBriefing({ ...empty, events: [
    event({ title: "Standup", startAt: "2026-12-09T04:45:00.000Z", endAt: "2026-12-09T05:15:00.000Z" }),
    event({ title: "Lunch", startAt: "2026-12-09T07:30:00.000Z", endAt: "2026-12-09T08:30:00.000Z" }),
  ] });
  assert.equal(lines[0].text, "Standup is on until 10:45 AM, then Lunch at 1:00 PM.");
  assert.equal(lines[0].tag, "Now");
});

test("commitments all behind the user say the rest of the day is open", () => {
  const { lines } = morningBriefing({ ...empty, events: [event({ startAt: "2026-12-09T03:00:00.000Z", endAt: "2026-12-09T04:00:00.000Z" })] });
  assert.equal(lines[0].text, "Your commitment for today is behind you; the rest of the day is open.");
});

test("ended sessions of open tasks are counted once per task and lead the briefing", () => {
  const events = [
    event({ eventType: "TASK_SESSION", taskId: "a", startAt: "2026-12-09T03:30:00.000Z", endAt: "2026-12-09T04:00:00.000Z" }),
    event({ eventType: "TASK_SESSION", taskId: "a", startAt: "2026-12-09T04:00:00.000Z", endAt: "2026-12-09T04:30:00.000Z" }),
    event({ eventType: "TASK_SESSION", taskId: "b", startAt: "2026-12-09T04:30:00.000Z", endAt: "2026-12-09T05:00:00.000Z" }),
    // Still running and later today: not missed.
    event({ eventType: "TASK_SESSION", taskId: "c", startAt: "2026-12-09T04:45:00.000Z", endAt: "2026-12-09T05:15:00.000Z" }),
    event({ eventType: "TASK_SESSION", taskId: "d", startAt: "2026-12-09T09:00:00.000Z", endAt: "2026-12-09T10:00:00.000Z" }),
    // Ended, but already given a later session: replanned, so not missed.
    event({ eventType: "TASK_SESSION", taskId: "e", startAt: "2026-12-09T03:00:00.000Z", endAt: "2026-12-09T03:30:00.000Z" }),
    event({ eventType: "TASK_SESSION", taskId: "e", startAt: "2026-12-09T10:00:00.000Z", endAt: "2026-12-09T10:30:00.000Z" }),
  ];
  assert.equal(missedSessionTasks(events, now), 2);
  const briefing = morningBriefing({ ...empty, events });
  assert.equal(briefing.missedSessions, 2);
  assert.equal(briefing.lines[0].id, "replan");
  assert.equal(briefing.lines[0].text, "2 tasks had a planned session that has ended, and they are still open.");
  assert.equal(briefing.lines[0].action?.href, "#replan");
});

test("tasks due today without a planned session are counted", () => {
  assert.equal(morningBriefing({ ...empty, dueToday: [{ scheduled: false }, { scheduled: true }, { scheduled: false }] }).lines[0].text, "2 of 3 tasks due today have no time planned yet.");
  assert.equal(morningBriefing({ ...empty, dueToday: [{ scheduled: false }] }).lines[0].text, "The task due today has no time planned yet.");
  assert.equal(morningBriefing({ ...empty, dueToday: [{ scheduled: false }, { scheduled: false }] }).lines[0].text, "All 2 tasks due today have no time planned yet.");
  assert.deepEqual(morningBriefing({ ...empty, dueToday: [{ scheduled: true }] }).lines, []);
});

test("the earliest project milestone due within a week is named, late ones first and as a warning", () => {
  const project = { id: "p1", name: "Interview prep" };
  const upcoming = morningBriefing({ ...empty, milestones: [
    { title: "Mock interview", targetDate: "2026-12-11", project },
    { title: "Final round", targetDate: "2026-12-20", project },
  ] }).lines[0];
  assert.equal(upcoming.text, "“Mock interview” in Interview prep is due Fri, Dec 11.");
  assert.equal(upcoming.tone, "info");
  assert.equal(upcoming.action?.href, "/projects/p1");
  const late = morningBriefing({ ...empty, milestones: [
    { title: "Mock interview", targetDate: "2026-12-11", project },
    { title: "Resume", targetDate: "2026-12-08", project },
  ] }).lines[0];
  assert.equal(late.text, "“Resume” in Interview prep was due yesterday, and 1 more milestone is due this week.");
  assert.equal(late.tone, "warn");
});

test("the nearest unfinished active goal within two weeks is named with its progress", () => {
  const goals = [
    { title: "Run 10k", status: "ACTIVE", targetDate: "2026-12-14", progress: 40 },
    { title: "Read 12 books", status: "ACTIVE", targetDate: "2026-12-31", progress: 10 },
    { title: "Done one", status: "ACTIVE", targetDate: "2026-12-10", progress: 100 },
    { title: "Paused", status: "PAUSED", targetDate: "2026-12-10", progress: 0 },
    { title: "Lapsed", status: "ACTIVE", targetDate: "2026-12-01", progress: 0 },
  ];
  const line = morningBriefing({ ...empty, goals }).lines[0];
  assert.equal(line.text, "“Run 10k” is due in 5 days, at 40% progress.");
  assert.match(line.action!.href, /^\/assistant\?prompt=/);
  assert.equal(morningBriefing({ ...empty, goals: [{ ...goals[0], targetDate: today }] }).lines[0].text, "“Run 10k” is due today, at 40% progress.");
});

test("the inbox line prefers captures that need a detail", () => {
  assert.equal(morningBriefing({ ...empty, inbox: { open: 3, needsInput: 1 } }).lines[0].text, "1 capture needs a detail from you before it can be saved.");
  assert.equal(morningBriefing({ ...empty, inbox: { open: 3, needsInput: 0 } }).lines[0].text, "3 captures are waiting in your inbox.");
});

test("lines come in a fixed order and a section that could not load is left out", () => {
  const full = morningBriefing({
    ...empty,
    events: [event({ title: "Dentist" }), event({ eventType: "TASK_SESSION", taskId: "a", startAt: "2026-12-09T04:00:00.000Z", endAt: "2026-12-09T04:30:00.000Z" })],
    dueToday: [{ scheduled: false }],
    milestones: [{ title: "M", targetDate: "2026-12-10", project: { id: "p", name: "P" } }],
    goals: [{ title: "G", status: "ACTIVE", targetDate: "2026-12-12", progress: 5 }],
    inbox: { open: 1, needsInput: 0 },
  });
  assert.deepEqual(full.lines.map(({ id }) => id), ["replan", "next", "unplanned", "milestones", "goals", "inbox"]);
  const partial = morningBriefing({ ...empty, events: null, dueToday: null, milestones: null, goals: null, inbox: null });
  assert.deepEqual(partial, { lines: [], missedSessions: 0 });
  assert.deepEqual(briefingForModel(full)[0], { tag: "Plan slipped", text: full.lines[0].text });
  assert.equal("action" in briefingForModel(full)[0], false);
});

test("due-today planning counts each open task once, scheduled by its own sessions or a calendar session", () => {
  const task = (id: string, dueDate: string | null, status = "TODO") => ({ id, dueDate, status });
  const planning = dueTodayPlanning([
    { task: task("a", today), sessions: [] },
    { task: task("a", today), sessions: [{}] },
    { task: task("b", today), sessions: [] },
    { task: task("c", today), sessions: [] },
    { task: task("d", "2026-12-10"), sessions: [] },
    { task: task("e", today, "COMPLETED"), sessions: [] },
  ], [{ eventType: "TASK_SESSION", taskId: "c" }, { eventType: "COMMITMENT", taskId: null }], today);
  assert.deepEqual(planning, [{ scheduled: true }, { scheduled: false }, { scheduled: true }]);
});
