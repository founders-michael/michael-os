import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getCached } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import { budgetMonth, crossedAlerts, totalCost, type AiConfig, type TokenUse } from "@/lib/ai-config-model";
import { tokenUseSince } from "@/lib/ai-usage";
import { getAiConfig } from "@/lib/ai-config";
import { fillBuckets, previousRange, rangeBuckets, rangeCacheScope, type DateRange } from "@/lib/admin/date-range";
import { activeUsersBetween, bucketKey } from "@/lib/admin/metrics-sql";
import { MIN_SEGMENT_SIZE } from "@/lib/admin/segment-size";

/**
 * What Michael did and what it cost in LifestyleOS, from the hourly totals (`AiUsageHour`) and the tool audit.
 * Counts only. Cost is tokens at the catalogue's price today, so changing a price restates the past; tokens of a
 * model with no price are reported beside the total, never left out silently.
 */
type Totals = {
  runs: number; failures: number; corrected: number; withheld: number; lookupLimits: number; failovers: number; modelCalls: number; toolCalls: number; toolFailures: number;
  inputTokens: number; outputTokens: number; totalMs: number; maxMs: number; under2s: number; under5s: number; under10s: number; under20s: number;
};
const COUNTS = ["runs", "failures", "corrected", "withheld", "lookupLimits", "failovers", "modelCalls", "toolCalls", "toolFailures", "inputTokens", "outputTokens", "totalMs", "under2s", "under5s", "under10s", "under20s"] as const;
const sums = Prisma.raw([...COUNTS.map((name) => `COALESCE(SUM("${name}"), 0)::float8 AS "${name}"`), `COALESCE(MAX("maxMs"), 0)::float8 AS "maxMs"`].join(", "));

type GroupRow = Totals & { feature: string; plan: string; provider: string; model: string; promptVersion: string; route: string };
type SeriesRow = { bucket: string; provider: string; model: string; runs: number; failures: number; inputTokens: number; outputTokens: number };

const within = (range: Pick<DateRange, "from" | "to">) => Prisma.sql`"hour" >= ${range.from} AND "hour" < ${range.to}`;
const EMPTY: Totals = { runs: 0, failures: 0, corrected: 0, withheld: 0, lookupLimits: 0, failovers: 0, modelCalls: 0, toolCalls: 0, toolFailures: 0, inputTokens: 0, outputTokens: 0, totalMs: 0, maxMs: 0, under2s: 0, under5s: 0, under10s: 0, under20s: 0 };
const add = (rows: readonly Totals[]) => rows.reduce<Totals>((all, row) => ({ ...Object.fromEntries(COUNTS.map((key) => [key, all[key] + row[key]])), maxMs: Math.max(all.maxMs, row.maxMs) }) as Totals, EMPTY);

/** Raw totals for a range, its buckets and the range before, cached two minutes. Priced by the caller, because prices can change. */
async function usageRows(range: DateRange) {
  return getCached({
    namespace: "admin", scope: "ai-usage", query: rangeCacheScope(range), tags: [resourceCacheTags.adminMetrics()], ttlSeconds: cacheTtlSeconds.adminMetrics,
    compute: async () => {
      const before = previousRange(range);
      const [groups, series, previous, active] = await Promise.all([
        prisma.$queryRaw<GroupRow[]>(Prisma.sql`SELECT "feature"::text AS feature, "plan", "provider", "model", "promptVersion", "route", ${sums} FROM "AiUsageHour" WHERE ${within(range)} GROUP BY 1, 2, 3, 4, 5, 6`),
        prisma.$queryRaw<SeriesRow[]>(Prisma.sql`
          SELECT ${bucketKey(range.bucket, Prisma.sql`"hour"`)} AS bucket, "provider", "model", SUM("runs")::float8 AS runs, SUM("failures")::float8 AS failures, SUM("inputTokens")::float8 AS "inputTokens", SUM("outputTokens")::float8 AS "outputTokens"
          FROM "AiUsageHour" WHERE ${within(range)} GROUP BY 1, 2, 3`),
        prisma.$queryRaw<GroupRow[]>(Prisma.sql`SELECT "provider", "model", ${sums} FROM "AiUsageHour" WHERE ${within(before)} GROUP BY 1, 2`),
        activeUsersBetween(range.from, range.to),
      ]);
      return { groups, series, previous, active };
    },
  });
}

const use = (row: TokenUse) => ({ provider: row.provider, model: row.model, inputTokens: row.inputTokens, outputTokens: row.outputTokens });

/** Groups rows by one column, each with its cost, most expensive first (then busiest). */
function by(config: AiConfig, rows: readonly GroupRow[], key: "feature" | "plan" | "provider" | "model" | "promptVersion" | "route") {
  const groups = new Map<string, GroupRow[]>();
  for (const row of rows) groups.set(row[key], [...(groups.get(row[key]) ?? []), row]);
  return [...groups].map(([name, members]) => ({ name, ...add(members), cost: totalCost(config, members.map(use)) })).sort((a, b) => b.cost.inr - a.cost.inr || b.runs - a.runs);
}
export type UsageGroup = ReturnType<typeof by>[number];

export async function getAiUsage(range: DateRange) {
  const [config, rows] = await Promise.all([getAiConfig(), usageRows(range)]);
  const totals = add(rows.groups);
  const before = add(rows.previous);
  const buckets = rangeBuckets(range);
  const perBucket = new Map<string, SeriesRow[]>();
  for (const row of rows.series) perBucket.set(row.bucket, [...(perBucket.get(row.bucket) ?? []), row]);
  const cost = totalCost(config, rows.groups.map(use));
  const series = fillBuckets(buckets, {
    answered: rows.series.map((row) => ({ bucket: row.bucket, value: row.runs - row.failures })).reduce(mergeBuckets, []),
    failed: rows.series.map((row) => ({ bucket: row.bucket, value: row.failures })).reduce(mergeBuckets, []),
    inputTokens: rows.series.map((row) => ({ bucket: row.bucket, value: row.inputTokens })).reduce(mergeBuckets, []),
    outputTokens: rows.series.map((row) => ({ bucket: row.bucket, value: row.outputTokens })).reduce(mergeBuckets, []),
    cost: [...perBucket].map(([bucket, members]) => ({ bucket, value: Math.round(totalCost(config, members.map(use)).inr * 100) / 100 })),
  });
  return {
    totals, cost, series,
    previous: { runs: before.runs, tokens: before.inputTokens + before.outputTokens, cost: totalCost(config, rows.previous.map(use)).inr },
    // Under 50 people, a cost per person is close to one person's use.
    costPerActive: rows.active >= MIN_SEGMENT_SIZE ? cost.inr / rows.active : null, activePeople: rows.active,
    byFeature: by(config, rows.groups, "feature"), byModel: by(config, rows.groups, "model"), byProvider: by(config, rows.groups, "provider"),
    byPlan: by(config, rows.groups, "plan"), byRoute: by(config, rows.groups, "route"), byPrompt: by(config, rows.groups.filter((row) => row.promptVersion), "promptVersion"),
  };
}
export type AiUsage = Awaited<ReturnType<typeof getAiUsage>>;

function mergeBuckets(all: Array<{ bucket: string; value: number }>, row: { bucket: string; value: number }) {
  const found = all.find((item) => item.bucket === row.bucket);
  if (found) { found.value += row.value; return all; }
  return [...all, row];
}

/** This month against the budget: spend per IST day, the pace, and where it would end. */
export async function getBudget(now = new Date()) {
  const month = budgetMonth(now);
  const [config, rows, alerts] = await Promise.all([
    getAiConfig(),
    getCached({
      namespace: "admin", scope: "platform", query: `ai-spend-days:${month.key}`, tags: [resourceCacheTags.adminAi()], ttlSeconds: cacheTtlSeconds.adminAi,
      compute: () => prisma.$queryRaw<Array<TokenUse & { day: number }>>(Prisma.sql`
        SELECT EXTRACT(DAY FROM "hour" AT TIME ZONE 'Asia/Kolkata')::int AS day, "provider", "model", SUM("inputTokens")::float8 AS "inputTokens", SUM("outputTokens")::float8 AS "outputTokens"
        FROM "AiUsageHour" WHERE "hour" >= ${month.from} AND "hour" < ${month.to} GROUP BY 1, 2, 3`),
    }),
    prisma.aiBudgetAlert.findMany({ orderBy: { createdAt: "desc" }, take: 12, select: { id: true, month: true, percent: true, budgetInr: true, spentInr: true, createdAt: true } }),
  ]);
  const spent = totalCost(config, rows);
  let running = 0;
  const days = Array.from({ length: month.days }, (_, index) => {
    const day = index + 1;
    const cost = totalCost(config, rows.filter((row) => row.day === day)).inr;
    running += cost;
    return { label: String(day), spend: day <= month.day ? Math.round(cost * 100) / 100 : null, total: day <= month.day ? Math.round(running * 100) / 100 : null, pace: Math.round((config.monthlyBudgetInr / month.days) * day * 100) / 100 };
  });
  return {
    month: month.key, day: month.day, daysInMonth: month.days, spent, budgetInr: config.monthlyBudgetInr,
    used: config.monthlyBudgetInr > 0 ? spent.inr / config.monthlyBudgetInr : null,
    // A straight line from the days so far; shown only once there are three.
    forecastInr: month.day >= 3 && month.elapsed > 0 ? spent.inr / month.elapsed : null,
    days, alerts: alerts.map((alert) => ({ ...alert, createdAt: alert.createdAt.toISOString() })),
  };
}

/** Records each alert percentage this month's spend has newly reached. Runs with the upkeep job; the unique key makes a repeat harmless. */
export async function recordBudgetAlerts(now = new Date()) {
  const config = await getAiConfig();
  if (config.monthlyBudgetInr <= 0) return 0;
  const month = budgetMonth(now);
  const spentInr = totalCost(config, await tokenUseSince(month.from, month.to)).inr;
  const crossed = crossedAlerts(config, spentInr);
  if (crossed.length === 0) return 0;
  return (await prisma.aiBudgetAlert.createMany({
    data: crossed.map((percent) => ({ month: month.key, percent, budgetInr: config.monthlyBudgetInr, spentInr: Math.min(2_147_483_647, Math.round(spentInr)) })), skipDuplicates: true,
  })).count;
}

/** Every LifestyleOS tool's calls in a range. Arguments and results are never stored, so there are none to show. */
export async function toolStats(range: Pick<DateRange, "from" | "to">) {
  return prisma.$queryRaw<Array<{ tool: string; calls: number; failed: number; refused: number; avgMs: number; p95Ms: number; lastAt: Date }>>(Prisma.sql`
    SELECT "tool", COUNT(*)::int AS calls, COUNT(*) FILTER (WHERE "status"::text = 'FAILED')::int AS failed, COUNT(*) FILTER (WHERE "status"::text NOT IN ('COMPLETED', 'FAILED'))::int AS refused,
      ROUND(AVG("durationMs"))::int AS "avgMs", ROUND(percentile_cont(0.95) WITHIN GROUP (ORDER BY "durationMs"))::int AS "p95Ms", MAX("recordedAt") AS "lastAt"
    FROM "AiToolAuditEvent" WHERE "product" = 'LIFESTYLE' AND "recordedAt" >= ${range.from} AND "recordedAt" < ${range.to} GROUP BY 1`);
}

/** The newest tool runs, newest first: which tool, how it went and how long. Who asked is not shown. */
export async function toolRuns(input: { tool?: string; status?: "COMPLETED" | "FAILED" | "INVALID_ARGUMENTS" | "UNAVAILABLE"; range: Pick<DateRange, "from" | "to">; page: number; limit: number }) {
  const where = { product: "LIFESTYLE" as const, recordedAt: { gte: input.range.from, lt: input.range.to }, ...(input.tool ? { tool: input.tool } : {}), ...(input.status ? { status: input.status } : {}) };
  const [rows, total] = await Promise.all([
    prisma.aiToolAuditEvent.findMany({ where, orderBy: [{ recordedAt: "desc" }, { id: "desc" }], skip: (input.page - 1) * input.limit, take: input.limit, select: { id: true, tool: true, status: true, durationMs: true, recordedAt: true } }),
    prisma.aiToolAuditEvent.count({ where }),
  ]);
  return { rows: rows.map((row) => ({ ...row, recordedAt: row.recordedAt.toISOString() })), total, page: input.page, limit: input.limit };
}

/** What people did with Michael's replies: reports by reason, drafts kept or discarded, suggestions and planned sessions. Counts only. */
export async function replyOutcomes(range: Pick<DateRange, "from" | "to">) {
  const when = { gte: range.from, lt: range.to };
  const [reports, outcomes] = await Promise.all([
    prisma.aiReplyReport.groupBy({ by: ["reason"], where: { product: "LIFESTYLE", createdAt: when }, _count: { _all: true } }),
    prisma.outcomeEvent.groupBy({ by: ["kind"], where: { userId: { not: null }, recordedAt: when }, _count: { _all: true } }),
  ]);
  return {
    reports: Object.fromEntries(reports.map((row) => [row.reason, row._count._all])) as Partial<Record<"WRONG" | "OFFENSIVE" | "FALSE_SAVE_CLAIM" | "OTHER", number>>,
    outcomes: Object.fromEntries(outcomes.map((row) => [row.kind, row._count._all])) as Record<string, number>,
  };
}
