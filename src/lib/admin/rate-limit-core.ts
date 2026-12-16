/**
 * Fixed-window counting for the admin rate limiter. Pure: the window store is
 * passed in, so the same rule runs against Redis and the in-process fallback.
 */
export type RateLimitRule = { limit: number; windowSeconds: number };
export type RateLimitDecision = { allowed: boolean; remaining: number; retryAfterSeconds: number };

export const ADMIN_RATE_LIMITS = {
  /** Page renders and list reads. */
  read: { limit: 240, windowSeconds: 60 },
  /** Mutations: every one also writes an audit row. */
  write: { limit: 40, windowSeconds: 60 },
  /** Anything that calls a model, because each call costs money. */
  model: { limit: 10, windowSeconds: 60 },
  /** MFA codes: six digits, so attempts are counted hard. */
  mfa: { limit: 5, windowSeconds: 60 },
  /** At most one DENIED audit row per actor and action per window, so refusals cannot flood the log. */
  deniedAudit: { limit: 1, windowSeconds: 600 },
} as const satisfies Record<string, RateLimitRule>;

export function windowKey(bucket: string, rule: RateLimitRule, nowMs: number) {
  return `admin-rl:${bucket}:${Math.floor(nowMs / 1000 / rule.windowSeconds)}`;
}

export function decide(count: number, rule: RateLimitRule, nowMs: number): RateLimitDecision {
  const windowEnd = (Math.floor(nowMs / 1000 / rule.windowSeconds) + 1) * rule.windowSeconds;
  const allowed = count <= rule.limit;
  return { allowed, remaining: Math.max(0, rule.limit - count), retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(windowEnd - nowMs / 1000)) };
}

/** The in-process window store: bounded, and pruned of expired windows when full. */
export class MemoryWindows {
  private readonly counts = new Map<string, { count: number; expiresAt: number }>();
  constructor(private readonly maxKeys = 20_000) {}

  increment(key: string, ttlSeconds: number, nowMs: number) {
    if (this.counts.size >= this.maxKeys) {
      for (const [entryKey, entry] of this.counts) if (entry.expiresAt <= nowMs) this.counts.delete(entryKey);
      while (this.counts.size >= this.maxKeys) this.counts.delete(this.counts.keys().next().value!);
    }
    const entry = this.counts.get(key);
    if (!entry || entry.expiresAt <= nowMs) {
      this.counts.set(key, { count: 1, expiresAt: nowMs + ttlSeconds * 1000 });
      return 1;
    }
    entry.count += 1;
    return entry.count;
  }

  clear() { this.counts.clear(); }
}
