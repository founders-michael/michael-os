import test from "node:test";
import assert from "node:assert/strict";
import { slaDue, slaState, ticketChange, ticketSearch } from "@/lib/admin/support-model";

const at = (hours: number) => new Date(Date.UTC(2026, 11, 14, 0, 0, 0) + hours * 3_600_000);
const open = { status: "OPEN" as const, priority: "MEDIUM" as const, slaDueAt: slaDue(at(0), "MEDIUM"), waitingSince: null, resolvedAt: null };
const next = (result: ReturnType<typeof ticketChange>) => { assert.ok(result.ok, "expected the change to be allowed"); return result.next; };

test("time waiting on the customer is added to the limit", () => {
  const waiting = next(ticketChange(open, { status: "WAITING" }, at(2)));
  assert.deepEqual(waiting.waitingSince, at(2));
  assert.deepEqual(waiting.slaDueAt, at(24), "the limit only moves when they answer");
  const back = next(ticketChange({ ...open, ...waiting }, { status: "IN_PROGRESS" }, at(12)));
  assert.deepEqual(back.slaDueAt, at(34));
  assert.equal(back.waitingSince, null);
});

test("a new priority moves the limit by the difference, keeping time already added", () => {
  assert.deepEqual(next(ticketChange(open, { priority: "URGENT" }, at(1))).slaDueAt, at(4));
  assert.deepEqual(next(ticketChange({ ...open, slaDueAt: at(34) }, { priority: "HIGH" }, at(1))).slaDueAt, at(22));
});

test("solving needs a resolution, closing needs a solved ticket, and reopening starts a fresh limit", () => {
  assert.equal(ticketChange(open, { status: "RESOLVED", resolution: "done" }, at(1)).ok, false);
  assert.equal(ticketChange(open, { status: "CLOSED" }, at(1)).ok, false);
  const solved = next(ticketChange(open, { status: "RESOLVED", resolution: "Reset the reminder schedule." }, at(3)));
  assert.deepEqual(solved.resolvedAt, at(3));
  const closed = next(ticketChange({ ...open, ...solved }, { status: "CLOSED" }, at(5)));
  assert.deepEqual(closed.resolvedAt, at(3), "closing keeps when it was solved");
  assert.equal(ticketChange({ ...open, ...solved }, { status: "RESOLVED", priority: "LOW" }, at(5)).ok, false);
  const reopened = next(ticketChange({ ...open, ...closed }, { status: "OPEN" }, at(50)));
  assert.equal(reopened.resolvedAt, null);
  assert.deepEqual(reopened.slaDueAt, at(74));
});

test("where a ticket stands: late, soon, waiting or solved in time", () => {
  assert.equal(slaState(open, at(25)).state, "late");
  assert.equal(slaState(open, at(23)).state, "soon");
  assert.equal(slaState(open, at(3)).state, "ok");
  assert.equal(slaState({ ...open, status: "WAITING" }, at(99)).state, "waiting");
  assert.deepEqual(slaState({ ...open, status: "RESOLVED", resolvedAt: at(30) }, at(99)), { state: "done", met: false });
  assert.deepEqual(slaState({ ...open, status: "RESOLVED", resolvedAt: at(20) }, at(99)), { state: "done", met: true });
});

test("the search box reads a ticket number, an address or words", () => {
  assert.deepEqual(ticketSearch("#1042"), { number: 1042 });
  assert.deepEqual(ticketSearch(" 7 "), { number: 7 });
  assert.deepEqual(ticketSearch("Asha@Example.com"), { email: "asha@example.com" });
  assert.deepEqual(ticketSearch("reminders twice"), { subject: "reminders twice" });
  assert.equal(ticketSearch("  "), null);
});
