import "server-only";

import { z } from "zod";
import { getCached } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import { fillBuckets, previousRange, rangeBuckets, rangeCacheScope, type DateRange } from "@/lib/admin/date-range";
import { activeUsersBetween, activeUsersSeries, activeUserWindows, onboardingFunnel, registrationsSeries, sessionStartsSeries, thirtyDayRetention, weeklyCohorts } from "@/lib/admin/metrics-sql";
import { activationFunnel, featureUse, habitWeekdays, inactiveAccounts, monthlyChurn, segmentCounts, taskActivity } from "@/lib/admin/engagement-sql";
import { byWeekday, dropOffs, INACTIVE_DAYS, rateOf, retentionCurve, SEGMENTS, suppressSegments } from "@/lib/admin/engagement-model";
import { sampleUpgradeFunnel } from "@/lib/admin/mock/revenue-mock";

/**
 * The Engagement and Analytics screen. Platform totals are shown as they are;
 * a group of people (a segment, a cohort, the base of a rate) is shown only
 * from MIN_SEGMENT_SIZE accounts up, so nobody can be picked out of one.
 * Each tab loads only what it shows, cached per date range.
 */
const cached = <T>(part: string, range: DateRange | null, compute: () => Promise<T>) => getCached({
  namespace: "admin", scope: "platform", query: `engagement:${part}${range ? `:${rangeCacheScope(range)}` : ""}`,
  tags: [resourceCacheTags.adminMetrics()], ttlSeconds: cacheTtlSeconds.adminMetrics, compute,
});

export function getEngagementSummary(range: DateRange) {
  return cached("summary", range, async () => {
    const previous = previousRange(range);
    const [windows, before, retention, churn, funnel, funnelBefore] = await Promise.all([
      activeUserWindows(range.to), activeUserWindows(previous.to), thirtyDayRetention(range.to), monthlyChurn(range.to), onboardingFunnel(range), onboardingFunnel(previous),
    ]);
    return {
      windows, before,
      retention: { ...retention, rate: rateOf(retention.retained, retention.cohort) },
      churn: { ...churn, rate: rateOf(churn.lost, churn.base) },
      activation: { part: funnel.planned, base: funnel.registered, rate: rateOf(funnel.planned, funnel.registered), before: rateOf(funnelBefore.planned, funnelBefore.registered) },
      onboarding: { part: funnel.completed, base: funnel.registered, rate: rateOf(funnel.completed, funnel.registered), before: rateOf(funnelBefore.completed, funnelBefore.registered) },
      conversion: sampleUpgradeFunnel(range.key).rate,
      funnel,
    };
  });
}

export function getEngagementOverview(range: DateRange) {
  return cached("overview", range, async () => {
    const [active, registrations, sessions, segments] = await Promise.all([activeUsersSeries(range), registrationsSeries(range), sessionStartsSeries(range), getSegments()]);
    return { series: fillBuckets(rangeBuckets(range), { active, registrations, sessions }), segments };
  });
}

export function getSegments() {
  return cached("segments", null, async () => {
    const counts = await segmentCounts();
    const rows = SEGMENTS.map((segment) => ({ ...segment, count: counts.get(segment.key) ?? 0 }));
    return { total: rows.reduce((sum, row) => sum + row.count, 0), rows: suppressSegments(rows) };
  });
}

export function getFunnels(range: DateRange) {
  return cached("funnels", range, async () => {
    const [registration, activation] = await Promise.all([onboardingFunnel(range), activationFunnel(range)]);
    const registrationSteps = [
      { label: "Signed up", value: registration.registered }, { label: "Verified email", value: registration.verified },
      { label: "Started setup", value: registration.started }, { label: "Finished setup", value: registration.completed },
    ];
    const activationSteps = [
      { label: "Finished setup", value: activation.onboarded }, { label: "Saved a task, goal or habit", value: activation.saved },
      { label: "Completed or checked in", value: activation.acted }, { label: "Came back a week later", value: activation.returned },
    ];
    return { registration: registrationSteps, activation: activationSteps, upgrade: sampleUpgradeFunnel(range.key).steps, dropOffs: dropOffs([...registrationSteps, ...activationSteps.slice(1)]).slice(0, 4) };
  });
}

const COHORT_WEEKS = 10;
export function getRetention() {
  return cached("retention", null, async () => {
    const cohorts = await weeklyCohorts(COHORT_WEEKS);
    return { weeks: COHORT_WEEKS, cohorts, curve: retentionCurve(cohorts).filter((point) => point.people > 0) };
  });
}

export function getAdoption(range: DateRange) {
  return cached("adoption", range, async () => {
    const [active, features, tasks, weekdays] = await Promise.all([activeUsersBetween(range.from, range.to), featureUse(range), taskActivity(range), habitWeekdays(range)]);
    return {
      active,
      features: features.map((feature) => ({ ...feature, share: rateOf(feature.users, active) })).sort((a, b) => b.users - a.users),
      tasks: { series: fillBuckets(rangeBuckets(range), { created: tasks.created, completed: tasks.completed }), created: tasks.created.reduce((sum, row) => sum + row.value, 0), completed: tasks.completed.reduce((sum, row) => sum + row.value, 0), onTime: tasks.onTime.people >= 1 ? { due: tasks.onTime.due, rate: rateOf(tasks.onTime.kept, tasks.onTime.due) } : null },
      habits: byWeekday(weekdays),
    };
  });
}

export const inactiveQuerySchema = z.object({
  days: z.coerce.number().int().refine((value) => [INACTIVE_DAYS, 60, 90].includes(value)).default(INACTIVE_DAYS),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

/** Named accounts, so the caller checks `users.read` first. Not cached: it is identity, not a metric. */
export async function listInactive(query: z.infer<typeof inactiveQuerySchema>) {
  const result = await inactiveAccounts(query.days, { skip: (query.page - 1) * query.limit, take: query.limit });
  return { ...result, page: query.page, limit: query.limit };
}
