import "server-only";

import { prisma } from "@/lib/prisma";
import { getCached } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import { can } from "@/lib/admin/permissions";
import { fillBuckets, previousRange, rangeBuckets, rangeCacheScope, type DateRange } from "@/lib/admin/date-range";
import { activeUsersBetween, activeUsersSeries, activeUserWindows, countInRange, featureAdoption, michaelSeries, onboardingFunnel, registrationsSeries, thirtyDayRetention } from "@/lib/admin/metrics-sql";
import { getBudget } from "@/lib/admin/ai-usage-service";
import { sampleRevenue } from "@/lib/admin/mock/revenue-mock";
import { sampleServiceMetrics } from "@/lib/admin/mock/infra-mock";
import type { AdminSessionActor } from "@/lib/admin/admin-context";

const sum = (rows: ReadonlyArray<{ value: number }>) => rows.reduce((total, row) => total + row.value, 0);

/**
 * The platform numbers behind the Dashboard, for one date range: cached two
 * minutes per range (rounded to five minutes so concurrent admins share it).
 * Counts only.
 */
export async function getPlatformMetrics(range: DateRange) {
  return getCached({
    namespace: "admin",
    scope: "platform-metrics",
    query: rangeCacheScope(range),
    tags: [resourceCacheTags.adminMetrics()],
    ttlSeconds: cacheTtlSeconds.adminMetrics,
    compute: async () => {
      const previous = previousRange(range);
      const [registrations, active, michael, windows, activeNow, activeBefore, registrationsBefore, michaelBefore, funnel, adoption, retention, totalUsers] = await Promise.all([
        registrationsSeries(range),
        activeUsersSeries(range),
        michaelSeries(range),
        activeUserWindows(range.to),
        activeUsersBetween(range.from, range.to),
        activeUsersBetween(previous.from, previous.to),
        countInRange("user", previous.from, previous.to),
        michaelSeries({ ...previous, bucket: "month" }),
        onboardingFunnel(range),
        featureAdoption(),
        thirtyDayRetention(range.to),
        prisma.user.count(),
      ]);
      const buckets = rangeBuckets(range);
      return {
        totalUsers,
        registrations: { total: sum(registrations), previous: registrationsBefore },
        active: { inRange: activeNow, previous: activeBefore, ...windows },
        michael: { turns: sum(michael.turns), previousTurns: sum(michaelBefore.turns), toolCalls: sum(michael.toolCalls), toolFailures: sum(michael.toolFailures) },
        series: fillBuckets(buckets, { registrations, active, turns: michael.turns, toolCalls: michael.toolCalls, toolFailures: michael.toolFailures }),
        funnel,
        adoption,
        retention,
      };
    },
  });
}

/** What the Dashboard shows this admin: platform metrics, plus the parts their role may see. */
export async function getDashboard(actor: AdminSessionActor, range: DateRange) {
  const [metrics, recentAudit, incidents, approvals, jobsFailed, budget] = await Promise.all([
    getPlatformMetrics(range),
    can(actor, "audit.read")
      ? prisma.adminAuditLog.findMany({ where: { occurredAt: { gte: range.from } }, orderBy: { id: "desc" }, take: 8, select: { id: true, occurredAt: true, actorEmail: true, action: true, result: true, targetType: true } })
      : null,
    can(actor, "ops.incidents") || can(actor, "ops.jobs")
      ? prisma.incident.findMany({ where: { status: { not: "RESOLVED" } }, orderBy: { startedAt: "desc" }, take: 5, select: { id: true, title: true, severity: true, status: true, startedAt: true, service: true } })
      : null,
    can(actor, "roles.manage") ? prisma.adminApprovalRequest.count({ where: { status: "PENDING", requestedById: { not: actor.userId } } }) : null,
    can(actor, "ops.jobs") ? prisma.jobRun.count({ where: { status: "FAILED", startedAt: { gte: range.from } } }) : null,
    can(actor, "ai.read") ? getBudget() : null,
  ]);
  const points = Math.min(metrics.series.length, 30);
  return {
    metrics,
    recentAudit: recentAudit?.map((row) => ({ id: row.id.toString(), at: row.occurredAt.toISOString(), actor: row.actorEmail ?? "system", action: row.action, result: row.result, targetType: row.targetType })) ?? null,
    incidents: incidents?.map((incident) => ({ ...incident, startedAt: incident.startedAt.toISOString() })) ?? null,
    pendingApprovals: approvals,
    failedJobs: jobsFailed,
    aiSpend: budget ? { inr: budget.spent.inr, used: budget.used, unpriced: budget.spent.unpricedTokens > 0 } : null,
    revenue: can(actor, "billing.read") ? sampleRevenue(range.key, points) : null,
    service: sampleServiceMetrics(range.key, points),
  };
}
