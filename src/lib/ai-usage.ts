import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { durationBuckets, type AiUsageSample } from "@/lib/ai-usage-model";
import type { TokenUse } from "@/lib/ai-config-model";

/**
 * Adds model-backed calls to the hour's totals (`AiUsageHour`), one statement per call. The only writer of that
 * table. LifestyleOS only: WorkOS use is not counted here. Never throws, because a count must not cost someone
 * their reply.
 */
export async function recordAiUsage(sample: AiUsageSample, now = new Date()) {
  const hour = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);
  const whole = (value: number) => Math.max(0, Math.min(100_000_000, Math.round(value)));
  const ms = Math.min(600_000, whole(sample.ms));
  const bucket = durationBuckets(ms);
  const columns: Array<[string, number]> = [
    ["runs", 1], ["failures", sample.ok ? 0 : 1], ["corrected", sample.outcome === "corrected" ? 1 : 0], ["withheld", sample.outcome === "withheld" ? 1 : 0],
    ["lookupLimits", sample.outcome === "lookup_limit" ? 1 : 0], ["failovers", sample.failover ? 1 : 0], ["modelCalls", whole(sample.modelCalls)],
    ["toolCalls", whole(sample.toolCalls)], ["toolFailures", whole(sample.toolFailures)], ["inputTokens", whole(sample.inputTokens)], ["outputTokens", whole(sample.outputTokens)],
    ["totalMs", ms], ["under2s", bucket.under2s], ["under5s", bucket.under5s], ["under10s", bucket.under10s], ["under20s", bucket.under20s],
  ];
  const names = Prisma.raw(columns.map(([name]) => `"${name}"`).join(", "));
  // Capped at the column's range, so a very busy hour can saturate but never fail.
  const added = Prisma.raw(columns.map(([name]) => `"${name}" = LEAST(m."${name}"::bigint + EXCLUDED."${name}", 2147483647)::int`).join(", "));
  try {
    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO "AiUsageHour" AS m ("hour", "feature", "plan", "provider", "model", "promptVersion", "route", ${names}, "maxMs")
      VALUES (${hour}::timestamptz, ${sample.feature}::"AiUsageFeature", ${sample.plan.slice(0, 12)}, ${sample.provider.slice(0, 16)}, ${sample.model.slice(0, 100)}, ${sample.promptVersion.slice(0, 64)}, ${sample.route.slice(0, 16)},
        ${Prisma.join(columns.map(([, value]) => Prisma.sql`${value}::int`))}, ${ms}::int)
      ON CONFLICT ("hour", "feature", "plan", "provider", "model", "promptVersion", "route") DO UPDATE SET ${added}, "maxMs" = GREATEST(m."maxMs", EXCLUDED."maxMs")`);
  } catch {
    console.error("[ai-usage] A call could not be counted.");
  }
}

/** Tokens per model since `from`, for a spend total. */
export async function tokenUseSince(from: Date, to?: Date): Promise<TokenUse[]> {
  const rows = await prisma.aiUsageHour.groupBy({ by: ["provider", "model"], where: { hour: { gte: from, ...(to ? { lt: to } : {}) } }, _sum: { inputTokens: true, outputTokens: true } });
  return rows.map((row) => ({ provider: row.provider, model: row.model, inputTokens: row._sum.inputTokens ?? 0, outputTokens: row._sum.outputTokens ?? 0 }));
}
