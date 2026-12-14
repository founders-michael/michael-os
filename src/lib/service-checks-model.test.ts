import assert from "node:assert/strict";
import { test } from "node:test";
import { judgeCheck, overallHealth, uptimeStrip, SERVICES } from "./service-checks-model";

const ok = (ms = 10) => ({ configured: true, ok: true, ms });

test("a service is off, down, slow or ok", () => {
  assert.equal(judgeCheck("cache", { configured: false, ok: false, ms: 0 }).status, "off");
  assert.equal(judgeCheck("cache", { configured: true, ok: false, ms: 5 }).status, "down");
  assert.equal(judgeCheck("cache", ok(601)).status, "slow");
  assert.equal(judgeCheck("cache", ok(600)).status, "ok");
});

test("only the database being down is an outage", () => {
  const all = SERVICES.map((service) => judgeCheck(service.key, ok()));
  const replace = (key: string, status: "down" | "slow" | "off") => all.map((check) => (check.key === key ? { ...check, status } : check));
  assert.equal(overallHealth(all).state, "ok");
  assert.equal(overallHealth(replace("database", "down")).state, "outage");
  assert.equal(overallHealth(replace("engine", "down")).state, "degraded");
  assert.equal(overallHealth(replace("engine", "slow")).state, "degraded");
  assert.equal(overallHealth(replace("engine", "off")).state, "ok");
});

test("uptime counts only what was measured; a day without checks is unknown, not up", () => {
  const strip = uptimeStrip([{ date: "2026-12-13", runs: 100, failures: 1 }], ["2026-12-12", "2026-12-13"]);
  assert.deepEqual(strip.cells, [{ date: "2026-12-12", ratio: null }, { date: "2026-12-13", ratio: 0.99 }]);
  assert.equal(strip.uptime, 0.99);
  assert.equal(strip.measuredDays, 1);
  assert.equal(uptimeStrip([], ["2026-12-13"]).uptime, null);
});
