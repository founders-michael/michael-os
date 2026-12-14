import test from "node:test";
import assert from "node:assert/strict";
import { byWeekday, dropOffs, rateOf, retentionCurve, suppressSegments, suppressSmall } from "@/lib/admin/engagement-model";

test("a group under 50 is hidden; an empty one is not, because it describes nobody", () => {
  assert.equal(suppressSmall(49), null);
  assert.equal(suppressSmall(50), 50);
  assert.equal(suppressSmall(0), 0);
  assert.equal(rateOf(10, 49), null);
  assert.equal(rateOf(25, 50), 0.5);
});

test("one hidden group never stands alone, or the total would reveal it", () => {
  const hidden = suppressSegments([{ key: "a", count: 12 }, { key: "b", count: 400 }, { key: "c", count: 70 }, { key: "d", count: 0 }]);
  assert.deepEqual(hidden.map((segment) => segment.count), [null, 400, null, 0]);
  assert.deepEqual(suppressSegments([{ key: "a", count: 60 }, { key: "b", count: 70 }]).map((segment) => segment.count), [60, 70]);
  assert.deepEqual(suppressSegments([{ key: "a", count: 6 }, { key: "b", count: 7 }]).map((segment) => segment.count), [null, null]);
});

test("drop-offs name the largest losses and ignore steps few people reached", () => {
  const steps = [{ label: "Signed up", value: 1000 }, { label: "Verified", value: 900 }, { label: "Set up", value: 500 }, { label: "Planned", value: 40 }, { label: "Asked Michael", value: 2 }];
  assert.deepEqual(dropOffs(steps).map((step) => [step.to, step.lost]), [["Planned", 460], ["Set up", 400], ["Verified", 100]]);
  assert.deepEqual(dropOffs([{ label: "a", value: 0 }, { label: "b", value: 0 }]), []);
});

test("the return curve weighs cohorts by size and skips weeks nobody has reached", () => {
  const curve = retentionCurve([{ size: 100, values: [1, 0.5, null] }, { size: 300, values: [1, 0.1, null] }, { size: 10, values: [null, null, null] }]);
  assert.equal(curve[0]!.value, 1);
  assert.ok(Math.abs(curve[1]!.value! - 0.2) < 1e-9);
  assert.equal(curve[2]!.value, null);
  assert.deepEqual(retentionCurve([]), []);
});

test("every weekday has a bar, Monday first", () => {
  assert.deepEqual(byWeekday([{ weekday: 7, value: 3 }]).map((day) => day.value), [0, 0, 0, 0, 0, 0, 3]);
});
