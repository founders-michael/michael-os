import assert from "node:assert/strict";
import test from "node:test";
import { habitBlocksFor, type TimedHabit } from "@/lib/plan-habit-blocks";

const habit = (overrides: Partial<TimedHabit> = {}): TimedHabit => ({
  id: "gym", frequency: "DAILY", weekdays: [], startTime: "19:00", endTime: "20:00", createdAt: new Date("2026-11-01T00:00:00Z"), ...overrides,
});

test("a daily timed habit is kept free on every planning date, on the user's clock", () => {
  // 2026-12-08 is a Tuesday. IST is UTC+5:30, so 7 PM is 13:30Z.
  const blocks = habitBlocksFor([habit()], "2026-12-08", "2026-12-09", "Asia/Kolkata");
  assert.deepEqual(blocks.map((block) => block.id), ["habit:gym:2026-12-07", "habit:gym:2026-12-08", "habit:gym:2026-12-09"]);
  assert.deepEqual(blocks[1], { id: "habit:gym:2026-12-08", startAt: "2026-12-08T13:30:00.000Z", endAt: "2026-12-08T14:30:00.000Z", timeZone: "Asia/Kolkata" });
});

test("a habit on chosen weekdays is kept free only on those days", () => {
  const blocks = habitBlocksFor([habit({ frequency: "SELECTED_DAYS", weekdays: [2, 4] })], "2026-12-07", "2026-12-13", "Asia/Kolkata");
  // Tuesday 8 and Thursday 10 December.
  assert.deepEqual(blocks.map((block) => block.id), ["habit:gym:2026-12-08", "habit:gym:2026-12-10"]);
});

test("a habit that ends after midnight ends the next day", () => {
  const [late] = habitBlocksFor([habit({ startTime: "23:30", endTime: "00:30" })], "2026-12-08", "2026-12-08", "UTC");
  assert.deepEqual([late!.startAt, late!.endAt], ["2026-12-07T23:30:00.000Z", "2026-12-08T00:30:00.000Z"]);
});

test("habits without both times, or created after a date, keep nothing free that day", () => {
  assert.deepEqual(habitBlocksFor([habit({ endTime: null }), habit({ startTime: null })], "2026-12-08", "2026-12-08", "UTC"), []);
  const blocks = habitBlocksFor([habit({ createdAt: new Date("2026-12-08T12:00:00Z") })], "2026-12-07", "2026-12-09", "UTC");
  assert.deepEqual(blocks.map((block) => block.id), ["habit:gym:2026-12-08", "habit:gym:2026-12-09"]);
});

test("daylight saving is respected: 7 PM in London is 19:00Z in winter and 18:00Z in summer", () => {
  const since = { createdAt: new Date("2026-01-01T00:00:00Z") };
  const [winter] = habitBlocksFor([habit(since)], "2026-12-08", "2026-12-08", "Europe/London").slice(1);
  const [summer] = habitBlocksFor([habit(since)], "2026-07-08", "2026-07-08", "Europe/London").slice(1);
  assert.equal(winter!.startAt, "2026-12-08T19:00:00.000Z");
  assert.equal(summer!.startAt, "2026-07-08T18:00:00.000Z");
});

test("a clock change never leaves an empty or reversed block, and never throws", () => {
  // 2027-03-14 springs forward in New York: 02:00–02:59 does not exist (EST −5 before, EDT −4 after).
  const inGap = habitBlocksFor([habit({ startTime: "02:00", endTime: "02:45" })], "2027-03-13", "2027-03-15", "America/New_York");
  assert.deepEqual(inGap.map((block) => block.id), ["habit:gym:2027-03-12", "habit:gym:2027-03-13", "habit:gym:2027-03-15"], "a habit wholly in the skipped hour has no block that night");
  // Across the gap: from 01:30 EST to the first minute that exists after 02:30, 03:00 EDT — thirty real minutes.
  const [, , across] = habitBlocksFor([habit({ startTime: "01:30", endTime: "02:30" })], "2027-03-13", "2027-03-15", "America/New_York");
  assert.deepEqual([across!.id, across!.startAt, across!.endAt], ["habit:gym:2027-03-14", "2027-03-14T06:30:00.000Z", "2027-03-14T07:00:00.000Z"]);
  for (const block of [...inGap, across!]) assert.ok(Date.parse(block.endAt) > Date.parse(block.startAt), block.id);
});
