import test from "node:test";
import assert from "node:assert/strict";
import { decide, MemoryWindows, windowKey } from "@/lib/admin/rate-limit-core";

const rule = { limit: 3, windowSeconds: 60 };

test("allows up to the limit in one window, then reports the wait", () => {
  const windows = new MemoryWindows();
  const now = 120_000 + 15_000;
  const key = windowKey("write:a", rule, now);
  const results = [1, 2, 3, 4].map(() => decide(windows.increment(key, rule.windowSeconds, now), rule, now));
  assert.deepEqual(results.map((result) => result.allowed), [true, true, true, false]);
  assert.equal(results[3]!.retryAfterSeconds, 45);
});

test("a new window starts a new count", () => {
  assert.notEqual(windowKey("a", rule, 59_000), windowKey("a", rule, 61_000));
  const windows = new MemoryWindows();
  windows.increment("k", 60, 0);
  assert.equal(windows.increment("k", 60, 61_000), 1);
});

test("the memory store stays bounded", () => {
  const windows = new MemoryWindows(2);
  windows.increment("a", 60, 0);
  windows.increment("b", 60, 0);
  windows.increment("c", 60, 0);
  assert.equal(windows.increment("a", 60, 0), 1);
});
