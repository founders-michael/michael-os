import assert from "node:assert/strict";
import test from "node:test";
import { chatUsage, durationBuckets, p95Label, parseEngineUsage } from "@/lib/ai-usage-model";
import type { TurnTrace } from "@/lib/intelligence-protocol";

const trace: TurnTrace = {
  correlationId: "turn_1", product: "lifestyle", outcome: "answered", steps: 3, totalMs: 4_200, usage: { inputTokens: 900, outputTokens: 80 },
  tools: [{ name: "get_my_tasks", status: "completed", ms: 20 }, { name: "get_my_goals", status: "failed", ms: 10 }],
  engine: { promptVersion: "michael-v4", promptDigest: "0123456789ab", provider: "gemini", model: "gemini-lite", attempts: 1, modelCalls: 2, modelMs: 3_000, reply: "corrected", route: "quick", failover: true },
};

test("a turn is counted by what produced it, without anyone's data", () => {
  const sample = chatUsage(trace, "gemini", "free");
  assert.deepEqual(sample, {
    feature: "CHAT", provider: "gemini", model: "gemini-lite", promptVersion: "michael-v4", route: "quick", plan: "free", ok: true, outcome: "corrected", failover: true,
    modelCalls: 2, toolCalls: 2, toolFailures: 1, inputTokens: 900, outputTokens: 80, ms: 4_200,
  });
  assert.equal(JSON.stringify(sample).includes("turn_1"), false);
});

test("a failed turn is counted as a failure of an unknown model", () => {
  const failed = chatUsage({ ...trace, outcome: "failed", failure: "RATE_LIMITED", engine: undefined, usage: undefined }, "gemini", "free");
  assert.equal(failed.ok, false);
  assert.equal(failed.model, "unknown");
  assert.equal(failed.inputTokens + failed.outputTokens, 0);
});

test("the engine's usage header is read strictly", () => {
  const header = JSON.stringify({ provider: "gemini", model: "gemini-lite", promptVersion: "classify-v1", calls: 1, ms: 640, failure: null, inputTokens: 40, outputTokens: 6 });
  assert.equal(parseEngineUsage(header)!.inputTokens, 40);
  for (const bad of [null, "", "not json", "[]", JSON.stringify({ provider: "other", model: "m", calls: 1 }), JSON.stringify({ provider: "gemini", model: "m", calls: 0 })]) assert.equal(parseEngineUsage(bad), null);
  assert.equal(parseEngineUsage(JSON.stringify({ provider: "gemini", model: "m", calls: 1, inputTokens: -5 }))!.inputTokens, 0);
});

test("durations fall in cumulative buckets and the 95th percentile reads off them", () => {
  assert.deepEqual(durationBuckets(4_200), { under2s: 0, under5s: 1, under10s: 1, under20s: 1 });
  assert.equal(p95Label({ runs: 100, under2s: 40, under5s: 94, under10s: 96, under20s: 100 }), "under 10 s");
  assert.equal(p95Label({ runs: 100, under2s: 0, under5s: 0, under10s: 0, under20s: 10 }), "over 20 s");
  assert.equal(p95Label({ runs: 0, under2s: 0, under5s: 0, under10s: 0, under20s: 0 }), "—");
});
