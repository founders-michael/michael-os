import assert from "node:assert/strict";
import test from "node:test";
import { incidentChange, incidentTimes } from "@/lib/admin/incident-model";

const now = new Date("2026-12-14T10:00:00Z");
const open = { status: "INVESTIGATING" as const, acknowledgedAt: null, resolvedAt: null };

test("the first owner or the first real status acknowledges, once", () => {
  assert.deepEqual(incidentChange(open, { status: "INVESTIGATING", ownerAssigned: false }, now), { ok: true, acknowledgedAt: null, resolvedAt: null });
  assert.deepEqual(incidentChange(open, { status: "INVESTIGATING", ownerAssigned: true }, now), { ok: true, acknowledgedAt: now, resolvedAt: null });
  const earlier = new Date("2026-12-14T09:00:00Z");
  const result = incidentChange({ ...open, acknowledgedAt: earlier }, { status: "MONITORING", ownerAssigned: true }, now);
  assert.ok(result.ok && result.acknowledgedAt === earlier);
});

test("resolving needs a resolution; reopening clears the resolved time", () => {
  assert.equal(incidentChange(open, { status: "RESOLVED", ownerAssigned: false, resolution: "fixed" }, now).ok, false);
  const resolved = incidentChange(open, { status: "RESOLVED", ownerAssigned: false, resolution: "Rolled the pool size back." }, now);
  assert.ok(resolved.ok && resolved.resolvedAt === now);
  const reopened = incidentChange({ status: "RESOLVED", acknowledgedAt: now, resolvedAt: now }, { status: "INVESTIGATING", ownerAssigned: false }, now);
  assert.ok(reopened.ok && reopened.resolvedAt === null && reopened.acknowledgedAt === now);
});

test("mean times cover only incidents that got that far", () => {
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
  assert.deepEqual(incidentTimes([]), { mttaMs: null, mttrMs: null });
  assert.deepEqual(incidentTimes([{ startedAt: now, acknowledgedAt: at(4), resolvedAt: at(60) }, { startedAt: now, acknowledgedAt: at(8), resolvedAt: null }]), { mttaMs: 6 * 60_000, mttrMs: 60 * 60_000 });
});
