/**
 * The What-if Life Simulator (PR 3, Feature B): what a hypothetical commitment would do to the user's weeks.
 * Pure and deterministic — it reads a baseline and returns numbers, so a simulation can never change the user's
 * data. The engine only interprets the question into assumptions (app/scenario); every figure here is computed
 * from the baseline and the confirmed assumptions, and the estimates among them are labelled.
 *
 * A week's free time = available time (availability windows) − fixed calendar commitments − timed habits −
 * planned work (the larger of the week's saved project allocations and its scheduled task sessions, so the same
 * work is not counted twice). A commitment that does not fit takes the shortfall from planned project time, the
 * lowest-priority project first: those projects, their goals, the tasks likely to slip and the target dates that
 * move are the trade-offs.
 */
export const SCENARIO_HORIZON_WEEKS = 12;
export const MAX_COMMITMENTS = 3;
export const MAX_SCENARIOS = 3;
/**
 * The most time one commitment may total (minutes a week × weeks). Making a scenario the user's plan creates a
 * project estimated at that total, and a project's estimate is at most 100,000 minutes (LifeProject_estimate_range,
 * projectCreateSchema), so a scenario past it could be simulated but never saved.
 */
export const MAX_COMMITMENT_TOTAL_MINUTES = 100_000;
const STEP = 15;

export type Commitment = { title: string; minutesPerWeek: number; weeks: number; startWeek: string };
export type Scenario = { label: string; commitments: Commitment[] };
export type WeekBaseline = { weekStart: string; capacityMinutes: number; fixedMinutes: number; habitMinutes: number; plannedWorkMinutes: number };
export type ProjectBaseline = {
  id: string; name: string; priority: "LOW" | "MEDIUM" | "HIGH"; targetDate: string | null;
  goal: { id: string; title: string } | null; remainingMinutes: number;
  /** Saved weekly allocation by week start. */
  weeklyMinutes: Record<string, number>;
};
export type TaskBaseline = { title: string; projectId: string; priority: "LOW" | "MEDIUM" | "HIGH"; dueDate: string | null };
export type SimulationBaseline = { today: string; capacityConfigured: boolean; weeks: WeekBaseline[]; projects: ProjectBaseline[]; tasks: TaskBaseline[] };

export type WeekResult = { weekStart: string; capacity: number; committed: number; free: number; additional: number; shortfall: number };
export type ProjectImpact = {
  id: string; name: string; goal: { id: string; title: string } | null;
  /** Estimated: the most planned time a week the scenario would take from it. */
  peakMinutesLost: number; totalMinutesLost: number;
  /** Estimated: when its remaining estimated work would finish, before and after (null: no time left for it). */
  finishBefore: string | null; finishAfter: string | null; targetDate: string | null;
};
export type Alternative = { key: "fit_free" | "spread" | "start_later" | "one_at_a_time"; label: string; description: string; scenario: Scenario; fits: boolean };
export type SimulationResult = {
  label: string;
  fits: boolean;
  peakAdditionalMinutes: number;
  totalAdditionalMinutes: number;
  /** Estimated: free time in the horizon before the scenario. */
  totalFreeMinutes: number;
  totalShortfallMinutes: number;
  weeksOverCapacity: number;
  weeks: WeekResult[];
  conflicts: string[];
  projectsAffected: ProjectImpact[];
  goalsAffected: Array<{ id: string; title: string }>;
  tasksLikelyDeferred: Array<{ title: string; project: string; dueDate: string | null }>;
  tradeOffs: string[];
  alternatives: Alternative[];
  notes: string[];
};

const DAY_MS = 86_400_000;
const addDays = (date: string, count: number) => new Date(Date.parse(`${date}T00:00:00Z`) + count * DAY_MS).toISOString().slice(0, 10);
const floorStep = (minutes: number) => Math.max(0, Math.floor(minutes / STEP) * STEP);
const PRIORITY_ORDER = { LOW: 0, MEDIUM: 1, HIGH: 2 } as const;
/** An alternative's label: the scenario's own, shortened so label and suffix stay within the 80 characters a scenario allows. */
export function variantLabel(label: string, suffix: string) {
  const tail = ` — ${suffix}`;
  return `${label.slice(0, Math.max(1, 80 - tail.length)).trimEnd()}${tail}`;
}
export function hours(minutes: number) {
  const h = Math.floor(Math.abs(minutes) / 60);
  const m = Math.round(Math.abs(minutes) % 60);
  const text = h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
  return minutes < 0 ? `−${text}` : text;
}

/** Minutes a week the scenario's commitments add in one week. */
export function additionalIn(scenario: Scenario, weekStart: string) {
  return scenario.commitments.reduce((sum, commitment) => {
    const end = addDays(commitment.startWeek, commitment.weeks * 7);
    return weekStart >= commitment.startWeek && weekStart < end ? sum + commitment.minutesPerWeek : sum;
  }, 0);
}

function weeksOf(scenario: Scenario, baseline: SimulationBaseline): WeekResult[] {
  return baseline.weeks.map((week) => {
    const committed = week.fixedMinutes + week.habitMinutes + week.plannedWorkMinutes;
    const free = week.capacityMinutes - committed;
    const additional = additionalIn(scenario, week.weekStart);
    return { weekStart: week.weekStart, capacity: week.capacityMinutes, committed, free, additional, shortfall: Math.max(0, additional - Math.max(0, free)) };
  });
}

function shortfallOf(scenario: Scenario, baseline: SimulationBaseline) {
  return weeksOf(scenario, baseline).reduce((sum, week) => sum + week.shortfall, 0);
}

/** Who gives up time: per week, the shortfall comes out of planned project time, lowest priority first. */
function projectCuts(weeks: WeekResult[], projects: ProjectBaseline[]) {
  const order = [...projects].sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]
    || (b.targetDate ?? "9999-12-31").localeCompare(a.targetDate ?? "9999-12-31") || a.name.localeCompare(b.name));
  const cuts = new Map<string, Record<string, number>>();
  for (const week of weeks) {
    let left = week.shortfall;
    for (const project of order) {
      if (left <= 0) break;
      const planned = project.weeklyMinutes[week.weekStart] ?? 0;
      if (planned <= 0) continue;
      const cut = Math.min(left, planned);
      cuts.set(project.id, { ...(cuts.get(project.id) ?? {}), [week.weekStart]: cut });
      left -= cut;
    }
  }
  return cuts;
}

function finishDate(today: string, remaining: number, weeklyMinutes: number) {
  if (remaining <= 0) return today;
  if (weeklyMinutes <= 0) return null;
  return addDays(today, Math.ceil(remaining / weeklyMinutes * 7));
}

function impactOf(project: ProjectBaseline, cut: Record<string, number>, baseline: SimulationBaseline): ProjectImpact {
  const weeks = baseline.weeks.map(({ weekStart }) => weekStart);
  const planned = weeks.reduce((sum, week) => sum + (project.weeklyMinutes[week] ?? 0), 0);
  const lost = Object.values(cut).reduce((sum, minutes) => sum + minutes, 0);
  const averageBefore = planned / weeks.length;
  const averageAfter = (planned - lost) / weeks.length;
  return {
    id: project.id, name: project.name, goal: project.goal,
    peakMinutesLost: Math.max(0, ...Object.values(cut)),
    totalMinutesLost: lost,
    finishBefore: finishDate(baseline.today, project.remainingMinutes, averageBefore),
    finishAfter: finishDate(baseline.today, project.remainingMinutes, averageAfter),
    targetDate: project.targetDate,
  };
}

function alternativesFor(scenario: Scenario, weeks: WeekResult[], baseline: SimulationBaseline): Alternative[] {
  const alternatives: Alternative[] = [];
  const active = weeks.filter((week) => week.additional > 0);
  // Alternatives answer "it does not fit": a scenario that fits needs none.
  if (active.length === 0 || active.every((week) => week.shortfall === 0)) return alternatives;
  const minFree = Math.min(...active.map((week) => Math.max(0, week.free)));
  const peak = Math.max(...active.map((week) => week.additional));
  const fits = (candidate: Scenario) => shortfallOf(candidate, baseline) === 0;

  if (minFree >= STEP && minFree < peak) {
    const ratio = minFree / peak;
    const scaled: Scenario = { label: variantLabel(scenario.label, "what fits"), commitments: scenario.commitments.map((item) => ({ ...item, minutesPerWeek: floorStep(item.minutesPerWeek * ratio) })).filter((item) => item.minutesPerWeek >= STEP) };
    if (scaled.commitments.length) alternatives.push({ key: "fit_free", label: "Do what fits", description: `${scaled.commitments.map((item) => `${item.title}: ${hours(item.minutesPerWeek)} a week`).join("; ")} — the most your free time holds every week.`, scenario: scaled, fits: fits(scaled) });
    const spread: Scenario = {
      label: variantLabel(scenario.label, "spread out"),
      commitments: scenario.commitments.map((item) => {
        const perWeek = Math.max(STEP, floorStep(item.minutesPerWeek * ratio));
        return { ...item, minutesPerWeek: perWeek, weeks: Math.min(52, Math.ceil(item.minutesPerWeek * item.weeks / perWeek), Math.floor(MAX_COMMITMENT_TOTAL_MINUTES / perWeek)) };
      }),
    };
    alternatives.push({ key: "spread", label: "Same total, more weeks", description: `${spread.commitments.map((item) => `${item.title}: ${hours(item.minutesPerWeek)} a week for ${item.weeks} weeks`).join("; ")} — the same total time over a longer stretch.`, scenario: spread, fits: fits(spread) });
  }

  for (let offset = 1; offset < baseline.weeks.length; offset++) {
    const later: Scenario = { label: variantLabel(scenario.label, "later start"), commitments: scenario.commitments.map((item) => ({ ...item, startWeek: addDays(item.startWeek, offset * 7) })) };
    if (fits(later)) {
      alternatives.push({ key: "start_later", label: "Start later", description: `Starting the week of ${later.commitments[0]!.startWeek}, it fits the weeks simulated.`, scenario: later, fits: true });
      break;
    }
  }

  if (scenario.commitments.length > 1) {
    let start = scenario.commitments[0]!.startWeek;
    const sequential: Scenario = {
      label: variantLabel(scenario.label, "one at a time"),
      commitments: scenario.commitments.map((item) => { const next = { ...item, startWeek: start }; start = addDays(start, item.weeks * 7); return next; }),
    };
    alternatives.push({ key: "one_at_a_time", label: "One at a time", description: sequential.commitments.map((item) => `${item.title} from ${item.startWeek}`).join(", then "), scenario: sequential, fits: fits(sequential) });
  }
  return alternatives;
}

export function simulateScenario(scenario: Scenario, baseline: SimulationBaseline): SimulationResult {
  const weeks = weeksOf(scenario, baseline);
  const totalAdditional = weeks.reduce((sum, week) => sum + week.additional, 0);
  const totalShortfall = weeks.reduce((sum, week) => sum + week.shortfall, 0);
  const over = weeks.filter((week) => week.shortfall > 0);
  const cuts = projectCuts(weeks, baseline.projects);
  const projectsAffected = baseline.projects.filter((project) => cuts.has(project.id)).map((project) => impactOf(project, cuts.get(project.id)!, baseline))
    .sort((a, b) => b.totalMinutesLost - a.totalMinutesLost);
  const goals = new Map<string, { id: string; title: string }>();
  for (const project of projectsAffected) if (project.goal) goals.set(project.goal.id, project.goal);
  const lastWeek = baseline.weeks.at(-1)?.weekStart ?? baseline.today;
  const horizonEnd = addDays(lastWeek, 7);
  const affectedIds = new Set(projectsAffected.map(({ id }) => id));
  const projectName = new Map(baseline.projects.map(({ id, name }) => [id, name]));
  const tasksLikelyDeferred = baseline.tasks
    .filter((task) => affectedIds.has(task.projectId) && (task.dueDate === null || task.dueDate < horizonEnd))
    .sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"))
    .slice(0, 10)
    .map((task) => ({ title: task.title, project: projectName.get(task.projectId)!, dueDate: task.dueDate }));

  const conflicts: string[] = [];
  if (!baseline.capacityConfigured) conflicts.push("Your availability is not set, so there is no free time to compare against: set it in Settings → Calendar for a real answer.");
  for (const week of over.slice(0, 4)) {
    conflicts.push(`Week of ${week.weekStart}: ${hours(week.additional)} more is needed, but ${hours(Math.max(0, week.free))} is free after ${hours(week.committed)} already committed.`);
  }
  if (over.length > 4) conflicts.push(`… and ${over.length - 4} more weeks like these.`);

  const tradeOffs: string[] = [];
  for (const project of projectsAffected.slice(0, 5)) {
    const shift = project.finishBefore !== project.finishAfter
      ? project.finishAfter ? ` Its estimated finish moves from ${project.finishBefore ?? "unknown"} to ${project.finishAfter}${project.targetDate && project.finishAfter > project.targetDate ? `, after its target of ${project.targetDate}` : ""}.` : " It would have no planned time left in some weeks."
      : "";
    tradeOffs.push(`${project.name} gives up up to ${hours(project.peakMinutesLost)} a week (${hours(project.totalMinutesLost)} over the weeks simulated).${shift}`);
  }
  if (over.length && projectsAffected.length === 0) tradeOffs.push("No planned project time could make room, so the extra time would come from time you have not planned (rest, evenings or weekends outside your availability).");

  const notes = [
    "Free time, trade-offs and finish dates are estimates computed from your availability, calendar, habits and saved allocations; actual time spent is not tracked.",
  ];
  const longest = Math.max(...scenario.commitments.map((item) => item.weeks));
  if (longest > baseline.weeks.length) notes.push(`Only the next ${baseline.weeks.length} weeks are simulated; weeks after ${lastWeek} are not known yet.`);

  return {
    label: scenario.label,
    fits: totalShortfall === 0 && baseline.capacityConfigured,
    peakAdditionalMinutes: Math.max(0, ...weeks.map((week) => week.additional)),
    totalAdditionalMinutes: totalAdditional,
    totalFreeMinutes: weeks.reduce((sum, week) => sum + Math.max(0, week.free), 0),
    totalShortfallMinutes: totalShortfall,
    weeksOverCapacity: over.length,
    weeks,
    conflicts,
    projectsAffected,
    goalsAffected: [...goals.values()],
    tasksLikelyDeferred,
    tradeOffs,
    alternatives: alternativesFor(scenario, weeks, baseline),
    notes,
  };
}

/** Side by side: the figures that decide between scenarios, in one row each. */
export function compareScenarios(results: SimulationResult[]) {
  return results.map((result) => ({
    label: result.label,
    fits: result.fits,
    peakAdditional: hours(result.peakAdditionalMinutes),
    weeksOverCapacity: result.weeksOverCapacity,
    shortfall: hours(result.totalShortfallMinutes),
    projectsAffected: result.projectsAffected.length,
    goalsAffected: result.goalsAffected.length,
    tasksLikelyDeferred: result.tasksLikelyDeferred.length,
  }));
}

/** A plain-text summary for "Explain with Michael": the figures are in the user's message, so he may repeat them. */
export function scenarioSummaryForMichael(result: SimulationResult) {
  const lines = [
    `What-if: ${result.label}. ${result.fits ? "It fits my free time in the weeks simulated." : `It does not fit: ${result.weeksOverCapacity} of ${result.weeks.length} weeks are over capacity, short ${hours(result.totalShortfallMinutes)} in total.`}`,
    ...result.conflicts.slice(0, 3),
    ...result.tradeOffs.slice(0, 3),
    ...(result.alternatives.length ? [`Alternatives: ${result.alternatives.map((alternative) => `${alternative.label} (${alternative.description})`).join("; ")}`] : []),
  ];
  return `${lines.join("\n")}\nExplain these trade-offs to me and help me decide. Use only these figures.`;
}

// ---------------------------------------------------------------- baseline

export type Interval = { start: number; end: number };

/** Minutes of `interval` inside the (non-overlapping) `within` intervals. */
export function overlapMinutes(interval: Interval, within: readonly Interval[]) {
  let total = 0;
  for (const window of within) {
    const start = Math.max(interval.start, window.start);
    const end = Math.min(interval.end, window.end);
    if (start < end) total += end - start;
  }
  return Math.round(total / 60_000);
}

/**
 * One week's baseline from instants. Only time inside the user's availability counts, and only from `now` on:
 * a dinner after hours does not take working time, and hours already past are not free. Planned work is the
 * larger of the week's saved allocations and its scheduled task sessions, so the same work is not counted twice.
 */
export function weekBaseline(input: {
  weekStart: string; now: number; availability: readonly Interval[];
  fixed: readonly Interval[]; sessions: readonly Interval[]; habits: readonly Interval[]; allocatedMinutes: number;
}): WeekBaseline {
  const future = input.availability.flatMap((window) => (window.end > input.now ? [{ start: Math.max(window.start, input.now), end: window.end }] : []));
  const capacity = future.reduce((sum, window) => sum + Math.round((window.end - window.start) / 60_000), 0);
  const inside = (intervals: readonly Interval[]) => intervals.reduce((sum, interval) => sum + overlapMinutes(interval, future), 0);
  return {
    weekStart: input.weekStart,
    capacityMinutes: capacity,
    fixedMinutes: inside(input.fixed),
    habitMinutes: inside(input.habits),
    plannedWorkMinutes: Math.max(input.allocatedMinutes, inside(input.sessions)),
  };
}
