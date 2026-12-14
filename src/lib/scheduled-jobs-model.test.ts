import assert from "node:assert/strict";
import { test } from "node:test";
import { jobState, safeErrorLabel, worthRecording } from "./scheduled-jobs-model";

test("an idle scheduled run gets no row; work, failures and manual runs do", () => {
  assert.equal(worthRecording({ status: "SUCCEEDED", processed: 0, failed: 0 }, "SCHEDULE"), false);
  assert.equal(worthRecording({ status: "SUCCEEDED", processed: 2, failed: 0 }, "SCHEDULE"), true);
  assert.equal(worthRecording({ status: "SUCCEEDED", processed: 0, failed: 1 }, "SCHEDULE"), true);
  assert.equal(worthRecording({ status: "FAILED", processed: 0, failed: 0 }, "SCHEDULE"), true);
  assert.equal(worthRecording({ status: "SUCCEEDED", processed: 0, failed: 0 }, "MANUAL"), true);
});

test("a stored error never carries its message", () => {
  const error = Object.assign(new TypeError("Unique constraint failed for asha@example.test"), { code: "P2002" });
  assert.equal(safeErrorLabel(error), "TypeError (P2002)");
  assert.equal(safeErrorLabel(Object.assign(new Error("x"), { code: "asha@example.test" })), "Error");
  assert.equal(safeErrorLabel("asha@example.test"), "Unknown error");
});

test("a job is paused, never run, late, failing or fine, in that order", () => {
  const now = new Date("2026-12-14T10:00:00Z");
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  assert.equal(jobState(undefined, now), "never");
  assert.equal(jobState({ lastStartedAt: ago(60), lastStatus: "FAILED", pausedAt: ago(1) }, now), "paused");
  assert.equal(jobState({ lastStartedAt: ago(11), lastStatus: "SUCCEEDED", pausedAt: null }, now), "late");
  assert.equal(jobState({ lastStartedAt: ago(10), lastStatus: "SUCCEEDED", pausedAt: null }, now), "ok");
  assert.equal(jobState({ lastStartedAt: ago(1), lastStatus: "FAILED", pausedAt: null }, now), "failing");
});
