import assert from "node:assert/strict";
import test from "node:test";
import { ENTITLEMENT_DEFAULTS, entitlementsSchema, limitMessage, reachedLimit, readEntitlements } from "@/lib/plan-limits-model";

test("with nothing published, no plan limits anything", () => {
  assert.deepEqual(readEntitlements(undefined), ENTITLEMENT_DEFAULTS);
  assert.equal(entitlementsSchema.safeParse(ENTITLEMENT_DEFAULTS).success, true);
  assert.equal(reachedLimit(null, 1_000_000), false);
});

test("a stored value that no longer fits falls back on its own, and an unknown feature is dropped", () => {
  const read = readEntitlements({ free: { goals: 5, habits: -2, memories: 5_000, without: ["whatIf", "removedFeature", "whatIf"] }, plus: "broken" });
  assert.equal(read.free.goals, 5);
  assert.equal(read.free.habits, null);
  assert.equal(read.free.memories, null, "above what the system holds");
  assert.deepEqual(read.free.without, ["whatIf"]);
  assert.deepEqual(read.plus, ENTITLEMENT_DEFAULTS.plus);
});

test("a limit is reached when it is full, and zero means none", () => {
  assert.equal(reachedLimit(3, 2), false);
  assert.equal(reachedLimit(3, 3), true);
  assert.equal(reachedLimit(0, 0), true);
  assert.match(limitMessage("free", "goals", 3), /Free plan includes 3 goals/);
  assert.match(limitMessage("free", "michaelDaily", 20), /today's 20 messages/);
});
