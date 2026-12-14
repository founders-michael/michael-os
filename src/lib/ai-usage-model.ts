import type { TurnTrace } from "@/lib/intelligence-protocol";

/** One model-backed call as the hourly totals count it (ai-usage.ts). Counts and names only: no user, message or id. Pure. */
export type AiUsageFeature = "CHAT" | "CATEGORY" | "CAPTURE" | "SCENARIO" | "CONSOLE";
export type AiUsageSample = {
  feature: AiUsageFeature; provider: string; model: string; promptVersion: string; route: string; plan: string;
  ok: boolean; outcome?: "corrected" | "withheld" | "lookup_limit"; failover?: boolean;
  modelCalls: number; toolCalls: number; toolFailures: number; inputTokens: number; outputTokens: number; ms: number;
};

/** What a chat turn used. A failed turn has no engine trace, so its model is unknown and its tokens are not counted. */
export function chatUsage(trace: TurnTrace, provider: string, plan: string): AiUsageSample {
  const engine = trace.engine;
  return {
    feature: "CHAT", provider: engine?.provider ?? provider, model: engine?.model ?? "unknown", promptVersion: engine?.promptVersion ?? "", route: engine?.route ?? "", plan,
    ok: trace.outcome === "answered", ...(engine && engine.reply !== "answered" ? { outcome: engine.reply } : {}), failover: engine?.failover ?? false,
    modelCalls: engine?.modelCalls ?? 0, toolCalls: trace.tools.length, toolFailures: trace.tools.filter((tool) => tool.status !== "completed").length,
    inputTokens: trace.usage?.inputTokens ?? 0, outputTokens: trace.usage?.outputTokens ?? 0, ms: trace.totalMs,
  };
}

export type EngineUsage = { provider: "gemini" | "ollama"; model: string; promptVersion: string; calls: number; ms: number; failure: string | null; inputTokens: number; outputTokens: number };

/** The engine's `X-Michael-Usage` header on a one-shot call, or null when there is none or it is not what the engine writes. */
export function parseEngineUsage(header: string | null): EngineUsage | null {
  if (!header || header.length > 1_000) return null;
  let raw: unknown;
  try { raw = JSON.parse(header); } catch { return null; }
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const count = (key: string) => (Number.isSafeInteger(value[key]) && (value[key] as number) >= 0 ? value[key] as number : 0);
  if ((value.provider !== "gemini" && value.provider !== "ollama") || typeof value.model !== "string" || !value.model || count("calls") === 0) return null;
  return {
    provider: value.provider, model: value.model.slice(0, 100), promptVersion: typeof value.promptVersion === "string" ? value.promptVersion.slice(0, 64) : "", calls: count("calls"), ms: count("ms"),
    failure: typeof value.failure === "string" ? value.failure.slice(0, 40) : null, inputTokens: count("inputTokens"), outputTokens: count("outputTokens"),
  };
}

/** The duration buckets a run falls in; each is cumulative, so a percentile reads straight off the totals. */
export function durationBuckets(ms: number) {
  return { under2s: ms < 2_000 ? 1 : 0, under5s: ms < 5_000 ? 1 : 0, under10s: ms < 10_000 ? 1 : 0, under20s: ms < 20_000 ? 1 : 0 };
}

/** "under 5 s": the smallest bucket holding at least 95% of runs, because only buckets are stored. */
export function p95Label(row: { runs: number; under2s: number; under5s: number; under10s: number; under20s: number }) {
  if (row.runs === 0) return "—";
  const needed = row.runs * 0.95;
  return row.under2s >= needed ? "under 2 s" : row.under5s >= needed ? "under 5 s" : row.under10s >= needed ? "under 10 s" : row.under20s >= needed ? "under 20 s" : "over 20 s";
}
