import test from "node:test";
import assert from "node:assert/strict";
import { daysUntil, nextDsrStatus } from "@/lib/admin/dsr-model";

const now = new Date("2026-12-14T10:00:00Z");

test("an export is verified, approved, then completed", () => {
  assert.deepEqual(nextDsrStatus({ kind: "EXPORT", status: "RECEIVED", scheduledFor: null }, "verify", now), { ok: true, status: "VERIFIED" });
  assert.deepEqual(nextDsrStatus({ kind: "EXPORT", status: "VERIFIED", scheduledFor: null }, "approve", now), { ok: true, status: "APPROVED" });
  assert.deepEqual(nextDsrStatus({ kind: "EXPORT", status: "APPROVED", scheduledFor: null }, "complete", now), { ok: true, status: "COMPLETED" });
});

test("nothing is approved before identity is verified", () => {
  assert.equal(nextDsrStatus({ kind: "DELETION", status: "RECEIVED", scheduledFor: null }, "approve", now).ok, false);
});

test("a deletion is scheduled on approval and runs only after the grace period", () => {
  assert.deepEqual(nextDsrStatus({ kind: "DELETION", status: "VERIFIED", scheduledFor: null }, "approve", now), { ok: true, status: "SCHEDULED" });
  assert.equal(nextDsrStatus({ kind: "DELETION", status: "SCHEDULED", scheduledFor: new Date("2027-01-13T10:00:00Z") }, "complete", now).ok, false);
  assert.deepEqual(nextDsrStatus({ kind: "DELETION", status: "SCHEDULED", scheduledFor: new Date("2026-12-14T09:59:00Z") }, "complete", now), { ok: true, status: "COMPLETED" });
  assert.equal(nextDsrStatus({ kind: "DELETION", status: "VERIFIED", scheduledFor: null }, "complete", now).ok, false);
});

test("an open request can be rejected (or withdrawn); a closed one cannot move", () => {
  assert.deepEqual(nextDsrStatus({ kind: "DELETION", status: "SCHEDULED", scheduledFor: now }, "reject", now), { ok: true, status: "REJECTED" });
  assert.equal(nextDsrStatus({ kind: "EXPORT", status: "COMPLETED", scheduledFor: null }, "reject", now).ok, false);
  assert.equal(nextDsrStatus({ kind: "EXPORT", status: "REJECTED", scheduledFor: null }, "verify", now).ok, false);
});

test("days until a deadline", () => {
  assert.equal(daysUntil(new Date("2026-12-16T10:00:00Z"), now), 2);
  assert.equal(daysUntil(new Date("2026-12-12T10:00:00Z"), now), -2);
});
