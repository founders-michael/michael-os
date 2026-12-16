import assert from "node:assert/strict";
import test from "node:test";
import { AI_DEFAULTS, aiConfigProblems, aiConfigSchema, budgetMonth, budgetStage, costInr, crossedAlerts, engineRouting, modelForRoute, readAiConfig, totalCost, type AiConfig, type AiModel } from "@/lib/ai-config-model";
import { diffConfig } from "@/lib/admin/config-diff";

const model = (name: string, over: Partial<AiModel> = {}): AiModel => ({ name, enabled: true, inputInr: 100, outputInr: 400, temperature: null, maxOutputTokens: null, ...over });
const config = (over: Partial<AiConfig> = {}): AiConfig => ({ ...AI_DEFAULTS, ...over });

test("nothing published changes nothing", () => {
  assert.deepEqual(readAiConfig(null), AI_DEFAULTS);
  assert.equal(engineRouting(AI_DEFAULTS), null);
  assert.equal(budgetStage(AI_DEFAULTS, 1_000_000, "free"), "normal");
  assert.deepEqual(aiConfigProblems(AI_DEFAULTS), []);
  assert.equal(aiConfigSchema.safeParse(AI_DEFAULTS).success, true);
});

test("one bad stored field keeps its default and leaves the rest", () => {
  const read = readAiConfig({ quickModel: "gemini-lite", timeoutSeconds: 900, models: [{ name: "two words" }] });
  assert.equal(read.quickModel, "gemini-lite");
  assert.equal(read.timeoutSeconds, 0);
  assert.deepEqual(read.models, []);
});

test("a route uses its model, the fallback when that is off, and otherwise the engine's own", () => {
  const routed = config({ planningModel: "gemini-pro", fallbackModel: "gemini-flash", models: [model("gemini-pro"), model("gemini-flash")] });
  assert.equal(modelForRoute(routed, "planning"), "gemini-pro");
  assert.equal(modelForRoute(routed, "general"), null);
  const off = { ...routed, models: [model("gemini-pro", { enabled: false }), model("gemini-flash")] };
  assert.equal(modelForRoute(off, "planning"), "gemini-flash");
  assert.equal(modelForRoute({ ...off, fallbackModel: "" }, "planning"), null);
});

test("the engine is told only what was published", () => {
  const routing = engineRouting(config({ generalModel: "gemini-flash", fallbackModel: "gemini-lite", models: [model("gemini-flash", { temperature: 0.4 })] }));
  assert.deepEqual(routing, { general: "gemini-flash", planning: null, quick: null, fallback: "gemini-lite", timeoutMs: null, options: { "gemini-flash": { temperature: 0.4, maxOutputTokens: 1_200 } } });
  assert.equal(engineRouting(config({ generalModel: "gemini-flash", fallbackModel: "gemini-lite", autoFailover: false }))!.fallback, null);
});

test("a time limit is sent only when one was set", () => {
  assert.equal(engineRouting(config({})), null);
  assert.equal(engineRouting(config({ timeoutSeconds: 20 }))!.timeoutMs, 20_000);
  assert.equal(aiConfigSchema.shape.timeoutSeconds.safeParse(3).success, false);
});

test("in economy every message uses the quick model", () => {
  const routed = config({ generalModel: "gemini-pro", planningModel: "gemini-pro", quickModel: "gemini-lite" });
  const routing = engineRouting(routed, "economy")!;
  assert.deepEqual([routing.general, routing.planning, routing.quick], ["gemini-lite", "gemini-lite", "gemini-lite"]);
});

test("a budget moves Free people first, then everyone, then pauses", () => {
  const limited = config({ monthlyBudgetInr: 10_000, throttle: true, economyFreeAt: 70, economyAt: 90, pauseAt: 110, quickModel: "gemini-lite" });
  assert.deepEqual([6_999, 7_000, 9_000, 11_000].map((spent) => budgetStage(limited, spent, "free")), ["normal", "economy", "economy", "paused"]);
  assert.deepEqual([7_000, 9_000, 11_000].map((spent) => budgetStage(limited, spent, "pro")), ["normal", "economy", "paused"]);
  assert.equal(budgetStage({ ...limited, throttle: false }, 20_000, "free"), "normal");
  assert.equal(budgetStage({ ...limited, pauseAt: 0 }, 20_000, "pro"), "economy");
});

test("a configuration that cannot work says why", () => {
  assert.match(aiConfigProblems(config({ generalModel: "a-model", models: [model("a-model", { enabled: false })] }))[0]!, /no fallback/);
  assert.match(aiConfigProblems(config({ alertFirst: 90 }))[0]!, /must rise/);
  assert.match(aiConfigProblems(config({ throttle: true, quickModel: "x-lite" }))[0]!, /needs a monthly budget/);
  assert.match(aiConfigProblems(config({ throttle: true, monthlyBudgetInr: 100 }))[0]!, /quick-action model/);
  assert.match(aiConfigProblems(config({ throttle: true, monthlyBudgetInr: 100, quickModel: "x-lite", economyFreeAt: 95, economyAt: 90 }))[0]!, /steps must rise/);
});

test("cost is tokens at today's price, and what has no price is said, not guessed", () => {
  const priced = config({ models: [model("gemini-flash")] });
  assert.equal(costInr(priced, { provider: "gemini", model: "gemini-flash", inputTokens: 1_000_000, outputTokens: 500_000 }), 300);
  assert.equal(costInr(priced, { provider: "gemini", model: "gemini-new", inputTokens: 10, outputTokens: 1 }), null);
  assert.equal(costInr(priced, { provider: "ollama", model: "qwen2.5", inputTokens: 10_000, outputTokens: 1_000 }), 0);
  assert.deepEqual(totalCost(priced, [{ provider: "gemini", model: "gemini-flash", inputTokens: 1_000_000, outputTokens: 0 }, { provider: "gemini", model: "gemini-new", inputTokens: 10, outputTokens: 1 }]), { inr: 100, unpricedTokens: 11 });
});

test("the budget month turns over at midnight in India", () => {
  assert.equal(budgetMonth(new Date("2026-11-30T18:29:59Z")).key, "2026-11");
  const december = budgetMonth(new Date("2026-11-30T18:30:00Z"));
  assert.equal(december.key, "2026-12");
  assert.equal(december.from.toISOString(), "2026-11-30T18:30:00.000Z");
  assert.equal(december.days, 31);
});

test("alerts fire for each percentage reached, and never without a budget", () => {
  assert.deepEqual(crossedAlerts(config({ monthlyBudgetInr: 1_000 }), 850), [50, 80]);
  assert.deepEqual(crossedAlerts(config(), 850), []);
});

test("a change to one model's price reads as that model's price", () => {
  const before = config({ models: [model("gemini-flash")] });
  assert.deepEqual(diffConfig(before, config({ models: [model("gemini-flash", { inputInr: 120 })] })), [{ key: "models.gemini-flash.inputInr", before: "100", after: "120" }]);
  assert.ok(diffConfig(AI_DEFAULTS, before).every((change) => change.key.startsWith("models.gemini-flash.")));
});
