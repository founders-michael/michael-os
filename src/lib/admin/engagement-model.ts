import { MIN_SEGMENT_SIZE } from "@/lib/admin/segment-size";

/**
 * How the Engagement screen reads its counts: which groups are large enough
 * to show, where a funnel loses people, and the average return curve. Pure.
 */
export const SEGMENTS = [
  { key: "new", label: "New", description: "Signed up in the last 7 days" },
  { key: "power", label: "Power users", description: "Active on 16 or more of the last 28 days" },
  { key: "regular", label: "Regular", description: "Active on 4 to 15 of the last 28 days" },
  { key: "light", label: "Light", description: "Active on 1 to 3 of the last 28 days" },
  { key: "neverStarted", label: "Never finished setup", description: "Signed up over a week ago, not active in the last 28 days" },
  { key: "slipping", label: "Slipping away", description: "Last active 28 to 60 days ago" },
  { key: "inactive", label: "Inactive", description: "No activity for 60 days or more" },
] as const;
export type SegmentKey = (typeof SEGMENTS)[number]["key"];

/** Anyone with no dated activity for this long counts as inactive in the list and the win-back audience. */
export const INACTIVE_DAYS = 30;

/** Null when the group is too small to show: a count of three people describes those three people. */
export function suppressSmall(count: number, minimum = MIN_SEGMENT_SIZE) {
  return count > 0 && count < minimum ? null : count;
}

/** A share, only when its base is large enough for it to describe a crowd. */
export function rateOf(part: number, base: number, minimum = MIN_SEGMENT_SIZE) {
  return base >= minimum ? part / base : null;
}

/**
 * Hides small groups of a whole. Hiding exactly one would give it away (the
 * total minus the rest), so the next smallest is hidden with it.
 */
export function suppressSegments<T extends { count: number }>(segments: readonly T[], minimum = MIN_SEGMENT_SIZE): Array<Omit<T, "count"> & { count: number | null }> {
  const hidden = new Set(segments.filter((segment) => suppressSmall(segment.count, minimum) === null));
  if (hidden.size === 1) {
    const next = segments.filter((segment) => !hidden.has(segment) && segment.count > 0).sort((a, b) => a.count - b.count)[0];
    if (next) hidden.add(next);
  }
  return segments.map((segment) => ({ ...segment, count: hidden.has(segment) ? null : segment.count }));
}

export type FunnelStep = { label: string; value: number };

/** The steps that lose the most people, largest loss first. Steps reached by too few are left out: their rate means nothing yet. */
export function dropOffs(steps: readonly FunnelStep[], minimum = MIN_SEGMENT_SIZE) {
  return steps.slice(1).map((step, index) => ({ from: steps[index]!.label, to: step.label, reached: steps[index]!.value, lost: Math.max(0, steps[index]!.value - step.value), rate: steps[index]!.value ? Math.max(0, 1 - step.value / steps[index]!.value) : 0 }))
    .filter((step) => step.reached >= minimum && step.lost > 0)
    .sort((a, b) => b.lost - a.lost || b.rate - a.rate);
}

/** Share of people still active N weeks after signing up, over every cohort that is old and large enough, weighted by size. */
export function retentionCurve(cohorts: ReadonlyArray<{ size: number; values: ReadonlyArray<number | null> }>) {
  const weeks = Math.max(0, ...cohorts.map((cohort) => cohort.values.length));
  return Array.from({ length: weeks }, (_, week) => {
    const known = cohorts.flatMap((cohort) => (typeof cohort.values[week] === "number" ? [{ size: cohort.size, value: cohort.values[week]! }] : []));
    const people = known.reduce((sum, item) => sum + item.size, 0);
    return { week, value: people ? known.reduce((sum, item) => sum + item.size * item.value, 0) / people : null, people };
  });
}

/** 0 for Monday … 6 for Sunday, every day present. */
export function byWeekday(rows: ReadonlyArray<{ weekday: number; value: number }>) {
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label, index) => ({ label, value: rows.find((row) => row.weekday === index + 1)?.value ?? 0 }));
}
