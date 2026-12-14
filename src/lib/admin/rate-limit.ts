import "server-only";

import { resolveRedisConfiguration } from "@/lib/server-cache-core";
import { decide, MemoryWindows, windowKey, type RateLimitDecision, type RateLimitRule } from "@/lib/admin/rate-limit-core";

/**
 * The admin APIs' limiter: one fixed window per bucket, counted in the shared
 * Redis (Upstash REST) so every instance sees the same count. When Redis is
 * not configured or does not answer within 800 ms the count falls back to this
 * process, which still limits; a cache outage never fails an admin request.
 */

const config = resolveRedisConfiguration(process.env);
const memory = new MemoryWindows();

async function redisIncrement(key: string, ttlSeconds: number) {
  if (!config.enabled || !config.url || !config.token) return null;
  try {
    const response = await fetch(`${config.url.replace(/\/+$/, "")}/pipeline`, {
      method: "POST",
      headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json" },
      // SET … NX starts the window with its expiry; INCR keeps that expiry.
      body: JSON.stringify([["SET", key, "0", "EX", String(ttlSeconds), "NX"], ["INCR", key]]),
      signal: AbortSignal.timeout(800),
      cache: "no-store",
    });
    if (!response.ok) return null;
    const results: unknown = await response.json();
    const count = Array.isArray(results) ? (results[1] as { result?: unknown } | undefined)?.result : undefined;
    return typeof count === "number" ? count : null;
  } catch {
    return null;
  }
}

export async function consumeAdminRateLimit(bucket: string, rule: RateLimitRule, nowMs = Date.now()): Promise<RateLimitDecision> {
  const key = windowKey(bucket, rule, nowMs);
  const count = (await redisIncrement(key, rule.windowSeconds)) ?? memory.increment(key, rule.windowSeconds, nowMs);
  return decide(count, rule, nowMs);
}
