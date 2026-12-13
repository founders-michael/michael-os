import assert from "node:assert/strict";
import test from "node:test";
import { buildCheckIn, CHECK_IN_BANNED_WORDS, type CheckInInput } from "./accountability-model";
import { checkInAt, checkInDedupeKey, checkInRange, checkInSettingsSchema, nextCheckIn, pauseProblem, type CheckInSchedule } from "./check-in-schedule";

const zone = "Asia/Kolkata"; // UTC+5:30
const schedule = (overrides: Partial<CheckInSchedule> = {}): CheckInSchedule => ({ mode: "DAILY", dailyTime: "20:30", weekday: 7, weeklyTime: "18:00", pausedUntil: null, ...overrides });
// Wed 2026-12-09, 10:00 in Kolkata.
const wednesdayMorning = new Date("2026-12-09T04:30:00.000Z");

test("off sends nothing; daily is the same evening, then the next", () => {
  assert.equal(nextCheckIn(schedule({ mode: "OFF" }), zone, wednesdayMorning), null);
  const first = nextCheckIn(schedule(), zone, wednesdayMorning)!;
  assert.deepEqual([first.at.toISOString(), first.period, first.day], ["2026-12-09T15:00:00.000Z", "daily", "2026-12-09"]);
  assert.equal(nextCheckIn(schedule(), zone, first.at)!.day, "2026-12-10", "strictly after the one just sent");
});

test("weekly lands on its weekday; with both, the weekly one takes that day's place", () => {
  const weekly = nextCheckIn(schedule({ mode: "WEEKLY" }), zone, wednesdayMorning)!;
  assert.deepEqual([weekly.day, weekly.period, weekly.at.toISOString()], ["2026-12-13", "weekly", "2026-12-13T12:30:00.000Z"]);
  const saturdayNight = new Date("2026-12-12T16:00:00.000Z"); // Sat 21:30 local, after the daily slot
  const both = nextCheckIn(schedule({ mode: "BOTH" }), zone, saturdayNight)!;
  assert.deepEqual([both.day, both.period], ["2026-12-13", "weekly"], "one check-in on Sunday, the weekly one");
  assert.equal(nextCheckIn(schedule({ mode: "BOTH" }), zone, both.at)!.period, "daily");
  assert.deepEqual(checkInAt(schedule({ mode: "BOTH" }), zone, both.at), { period: "weekly", day: "2026-12-13" });
});

test("a pause skips every day through its date, then check-ins resume", () => {
  const paused = nextCheckIn(schedule({ pausedUntil: "2026-12-15" }), zone, wednesdayMorning)!;
  assert.equal(paused.day, "2026-12-16");
  assert.equal(pauseProblem("2026-12-08", "2026-12-09"), "A pause must end today or later.");
  assert.match(pauseProblem("2027-04-01", "2026-12-09")!, /at most 90 days/);
  assert.equal(pauseProblem("2026-12-20", "2026-12-09"), null);
});

test("each check-in has one dedupe key and one range", () => {
  assert.equal(checkInDedupeKey("daily", "2026-12-09"), "check-in:daily:2026-12-09");
  assert.ok(checkInDedupeKey("weekly", "2026-12-13").length <= 120);
  assert.deepEqual(checkInRange("weekly", "2026-12-13"), { from: "2026-12-07", to: "2026-12-13" });
  assert.deepEqual(checkInRange("daily", "2026-12-09"), { from: "2026-12-09", to: "2026-12-09" });
});

test("settings are strict: no owner, valid times and weekdays", () => {
  const ok = { mode: "BOTH", dailyTime: "20:30", weekday: 7, weeklyTime: "18:00", pausedUntil: null, inApp: true };
  assert.equal(checkInSettingsSchema.safeParse(ok).success, true);
  assert.equal(checkInSettingsSchema.safeParse({ ...ok, weekday: 8 }).success, false);
  assert.equal(checkInSettingsSchema.safeParse({ ...ok, dailyTime: "25:00" }).success, false);
  assert.equal(checkInSettingsSchema.safeParse({ ...ok, userId: "someone" }).success, false);
  assert.equal(checkInSettingsSchema.safeParse({ ...ok, pausedUntil: "2026-02-30" }).success, false);
});

const input = (overrides: Partial<CheckInInput> = {}): CheckInInput => ({
  period: "daily", from: "2026-12-09", to: "2026-12-09",
  tasks: { planned: 5, completedPlanned: 3, completedAny: 4, stillOpen: [{ title: "Call the bank", dueDate: "2026-12-09" }, { title: "Draft the essay", dueDate: null }], rescheduled: null, overdueNow: 1 },
  reflectionBlockers: "Waiting on the landlord",
  goals: [{ title: "Run a 10k", progress: 40, targetDate: "2027-03-01" }],
  projects: [{ id: "p1", name: "Move flat", percent: 60, overdue: true }],
  habits: { scheduled: 10, completed: 6 },
  focus: { sessions: 2, minutes: 75 },
  next: [{ title: "Book the movers", reason: "Due tomorrow." }],
  ...overrides,
});

test("facts and suggestions are kept apart, and each fact is a plain count", () => {
  const checkIn = buildCheckIn(input());
  assert.deepEqual(checkIn.facts.map(({ key, value }) => [key, value]), [
    ["planned", "3 of 5 done"], ["completed", "4 tasks"], ["habits", "6 of 10 check-ins"], ["focus", "2 sessions, 75 min on the timer"], ["overdue", "1 open task"],
  ]);
  assert.equal(checkIn.facts.find(({ key }) => key === "completed")!.detail, "1 was not planned for today.");
  assert.deepEqual(checkIn.stillOpen.map(({ title }) => title), ["Call the bank", "Draft the essay"]);
  assert.ok(checkIn.blockers[0]!.includes("Waiting on the landlord"), "the user's own words, quoted");
  assert.ok(checkIn.blockers[1]!.includes("Move flat"));
  assert.ok(checkIn.suggestions.some(({ text }) => text.startsWith("Book the movers — Due tomorrow.")));
  assert.equal(checkIn.suggestions[0]!.href, "/review?date=2026-12-09");
  assert.match(checkIn.suggestionsNote, /Nothing changes unless you act/);
});

test("no guilt: no check-in uses a judging word, on a good day or a quiet one", () => {
  const quiet = input({ tasks: { planned: 4, completedPlanned: 0, completedAny: 0, stillOpen: [{ title: "Gym", dueDate: null }], rescheduled: 3, overdueNow: 5 }, habits: { scheduled: 7, completed: 0 }, focus: { sessions: 0, minutes: 0 }, reflectionBlockers: null });
  for (const checkIn of [buildCheckIn(input()), buildCheckIn(quiet), buildCheckIn({ ...quiet, period: "weekly", from: "2026-12-07", to: "2026-12-13" })]) {
    const text = JSON.stringify({ ...checkIn, blockers: checkIn.blockers.filter((line) => !line.startsWith("You noted")) }).toLowerCase();
    for (const word of CHECK_IN_BANNED_WORDS) assert.doesNotMatch(text, new RegExp(`\\b${word}\\b`), `"${word}" in ${checkIn.period}`);
  }
  assert.equal(buildCheckIn(quiet).summary, "4 tasks were planned today. See where things stand and what's next.");
});

test("an unreachable ranking is said plainly, and a week reads as a week", () => {
  const week = buildCheckIn(input({ period: "weekly", from: "2026-12-07", to: "2026-12-13", next: null, tasks: { ...input().tasks, rescheduled: 2 } }));
  assert.equal(week.title, "Your week, Dec 7 – Dec 13");
  assert.match(week.suggestionsNote, /could not be reached/);
  assert.ok(week.changes.includes("2 tasks were rescheduled this week."));
  assert.ok(week.suggestions.some(({ href }) => href === "/goals"));
});
