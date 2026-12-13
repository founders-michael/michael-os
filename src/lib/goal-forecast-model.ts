/**
 * Goal forecasting (PR 3, Feature A): is a goal on course, from what the user actually did. Pure and
 * deterministic: the same records give the same forecast, and every figure is either a measurement (counted
 * from records) or an estimate (arithmetic on measurements, or on an assumption the user typed), labelled as
 * such. There are no confidence percentages: a range is shown only when the last eight weeks hold enough
 * completions to bound it by the user's own fastest and slowest four-week stretches, and otherwise the forecast
 * says what is missing.
 *
 * Progress is measured in one unit, chosen from what the goal has:
 *   - tasks: the goal's linked tasks (TASK_SUPPORTS_GOAL, and the tasks of its projects), when there are 3+;
 *   - milestones: when there are 2+ (and fewer than 3 tasks);
 *   - manual: the progress percentage the user maintains, which has no history, so no pace can be observed.
 */
export const FORECAST_WINDOW_DAYS = 28;
export const RANGE_WINDOW_WEEKS = 8;
export const MIN_TASKS_FOR_TASK_BASIS = 3;
export const MIN_MILESTONES_FOR_MILESTONE_BASIS = 2;
/** An observed pace needs at least this many completions in the window, and a goal at least this old. */
export const MIN_COMPLETIONS_FOR_PACE = 2;
export const MIN_GOAL_AGE_DAYS = 14;
/** A range needs this many completions over the eight weeks, spread over at least this many active weeks. */
export const MIN_COMPLETIONS_FOR_RANGE = 6;
export const MIN_ACTIVE_WEEKS_FOR_RANGE = 4;
const MAX_FORECAST_WEEKS = 520;

export type ForecastBasis = "tasks" | "milestones" | "manual";
export type ForecastItem = { done: boolean; completedOn: string | null; createdOn: string; remainingMinutes: number | null };
export type ForecastInput = {
  today: string;
  goal: { createdOn: string; targetDate: string | null; progress: number; status: "ACTIVE" | "COMPLETED" | "ARCHIVED" };
  tasks: ForecastItem[];
  milestones: Array<{ done: boolean; completedOn: string | null; createdOn: string; targetDate: string | null }>;
  /** Minutes allocated this week to the goal's projects (Feature F of PR 2); null when none is saved. */
  weeklyAllocationMinutes: number | null;
  /** The user's available minutes in a week (availability windows); null when not configured. */
  weeklyCapacityMinutes: number | null;
  /** What the user changed to explore: never stored, never mistaken for a measurement. */
  assumptions?: { weeklyPace?: number | null; targetDate?: string | null };
};

export type ForecastRiskCode =
  | "TARGET_PASSED" | "NO_TARGET_DATE" | "BEHIND_PACE" | "NO_RECENT_PROGRESS" | "OVERDUE_MILESTONES"
  | "UNESTIMATED_WORK" | "ALLOCATION_SHORT" | "CAPACITY_SHORT" | "NOTHING_TO_MEASURE";
export type ForecastRisk = { code: ForecastRiskCode; text: string };
export type ForecastAdjustment = { code: string; text: string };
export type Evidence = { label: string; value: string; kind: "measured" | "estimated" | "assumed" | "stated" };

export type GoalForecast = {
  basis: ForecastBasis;
  status: "on_track" | "behind" | "done" | "no_target" | "insufficient_data" | "target_passed";
  /** Measured: units done and total, or the user's own percentage. */
  progress: { done: number; total: number; percent: number; unit: "task" | "milestone" | "percent" };
  /** Estimated from the target date: units a week needed from today. Null without a future target. */
  requiredPace: number | null;
  /** Measured: units completed a week over the last four weeks. Null when there is not enough history. */
  observedPace: number | null;
  /** The pace the estimate used, and where it came from. */
  paceUsed: { value: number; source: "observed" | "assumed" } | null;
  /** Estimated: the local date the remaining units would be done at the pace used. */
  estimatedCompletion: string | null;
  /** Estimated, only when defensible: done between these dates at the fastest and slowest recent pace. */
  range: { earliest: string; latest: string | null; basis: string } | null;
  targetDate: string | null;
  risks: ForecastRisk[];
  adjustments: ForecastAdjustment[];
  evidence: Evidence[];
  /** What is missing for a forecast, in words; empty when the forecast is complete. */
  insufficient: string[];
  habitAdherence: { available: false; reason: string };
};

const DAY_MS = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
const addDays = (date: string, count: number) => new Date(Date.parse(`${date}T00:00:00Z`) + count * DAY_MS).toISOString().slice(0, 10);
const round1 = (value: number) => Math.round(value * 10) / 10;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const unitWord = (basis: ForecastBasis, count: number) => basis === "tasks" ? plural(count, "task") : basis === "milestones" ? plural(count, "milestone") : `${count}%`;
const paceText = (basis: ForecastBasis, pace: number) => `${round1(pace)} ${basis === "tasks" ? "tasks" : "milestones"} a week`;
export function formatHours(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  return hours && rest ? `${hours} h ${rest} min` : hours ? `${hours} h` : `${rest} min`;
}

function basisOf(input: ForecastInput): ForecastBasis {
  if (input.tasks.length >= MIN_TASKS_FOR_TASK_BASIS) return "tasks";
  if (input.milestones.length >= MIN_MILESTONES_FOR_MILESTONE_BASIS) return "milestones";
  return "manual";
}

/** Completions per week over the last `weeks` weeks (oldest first), from completion dates on or before today. */
export function weeklyCompletions(completedOn: string[], today: string, weeks: number) {
  const counts = Array.from({ length: weeks }, () => 0);
  for (const date of completedOn) {
    const ago = days(date, today);
    if (ago < 0 || ago >= weeks * 7) continue;
    counts[weeks - 1 - Math.floor(ago / 7)]! += 1;
  }
  return counts;
}

export function forecastGoal(input: ForecastInput): GoalForecast {
  const { today, goal } = input;
  const basis = basisOf(input);
  const items = basis === "tasks" ? input.tasks : basis === "milestones" ? input.milestones : [];
  const done = basis === "manual" ? goal.progress : items.filter((item) => item.done).length;
  const total = basis === "manual" ? 100 : items.length;
  const remaining = Math.max(0, total - done);
  const percent = basis === "manual" ? goal.progress : total ? Math.round(done / total * 100) : 0;
  const targetDate = input.assumptions?.targetDate ?? goal.targetDate;
  const targetAssumed = Boolean(input.assumptions?.targetDate && input.assumptions.targetDate !== goal.targetDate);
  const daysLeft = targetDate ? days(today, targetDate) : null;
  const weeksLeft = daysLeft !== null && daysLeft > 0 ? daysLeft / 7 : null;
  const evidence: Evidence[] = [];
  const risks: ForecastRisk[] = [];
  const adjustments: ForecastAdjustment[] = [];
  const insufficient: string[] = [];

  evidence.push({
    label: "Progress",
    value: basis === "manual" ? `${goal.progress}% (the percentage you keep on the goal)` : `${unitWord(basis, done)} of ${total} done`,
    kind: basis === "manual" ? "stated" : "measured",
  });
  if (targetDate) evidence.push({ label: "Target date", value: targetAssumed ? `${targetDate} (your assumption)` : targetDate, kind: targetAssumed ? "assumed" : "stated" });

  // Observed pace: completions in the last four weeks, once the goal is old enough to have a pace at all.
  const completionDates = items.flatMap((item) => (item.done && item.completedOn ? [item.completedOn] : []));
  const recent = completionDates.filter((date) => { const ago = days(date, today); return ago >= 0 && ago < FORECAST_WINDOW_DAYS; }).length;
  const goalAge = days(goal.createdOn, today);
  let observedPace: number | null = null;
  if (basis === "manual") {
    insufficient.push("Progress on this goal is a percentage you set by hand, which keeps no history, so no pace can be measured. Link tasks or add milestones to measure it.");
  } else if (goalAge < MIN_GOAL_AGE_DAYS) {
    insufficient.push(`The goal is ${plural(goalAge, "day")} old; a pace needs at least ${MIN_GOAL_AGE_DAYS} days of history.`);
  } else if (recent < MIN_COMPLETIONS_FOR_PACE) {
    insufficient.push(`${unitWord(basis, recent)} completed in the last four weeks; a pace needs at least ${MIN_COMPLETIONS_FOR_PACE}.`);
  } else {
    observedPace = recent / (FORECAST_WINDOW_DAYS / 7);
    evidence.push({ label: "Observed pace", value: `${paceText(basis, observedPace)} (${unitWord(basis, recent)} in the last four weeks)`, kind: "measured" });
  }

  const assumedPace = input.assumptions?.weeklyPace;
  const paceUsed = assumedPace && assumedPace > 0 && basis !== "manual"
    ? { value: assumedPace, source: "assumed" as const }
    : observedPace ? { value: observedPace, source: "observed" as const } : null;
  if (paceUsed?.source === "assumed") evidence.push({ label: "Pace you assumed", value: paceText(basis, paceUsed.value), kind: "assumed" });

  const requiredPace = weeksLeft && basis !== "manual" ? remaining / weeksLeft : null;
  if (requiredPace !== null) evidence.push({ label: "Pace needed", value: `${paceText(basis, requiredPace)} to finish ${unitWord(basis, remaining)} by ${targetDate}`, kind: "estimated" });

  const estimatedCompletion = paceUsed && remaining > 0
    ? addDays(today, Math.min(MAX_FORECAST_WEEKS * 7, Math.ceil(remaining / paceUsed.value * 7)))
    : null;
  if (estimatedCompletion) evidence.push({ label: "Estimated completion", value: `${estimatedCompletion}, at ${paceText(basis, paceUsed!.value)}${paceUsed!.source === "assumed" ? " (your assumption)" : ""}`, kind: "estimated" });

  // A range only from the user's own history, and only with enough of it: no percentages, no invented spread.
  let range: GoalForecast["range"] = null;
  if (basis !== "manual" && remaining > 0 && paceUsed?.source === "observed") {
    const weekly = weeklyCompletions(completionDates, today, RANGE_WINDOW_WEEKS);
    const activeWeeks = weekly.filter((count) => count > 0).length;
    const totalRecent = weekly.reduce((sum, count) => sum + count, 0);
    if (totalRecent >= MIN_COMPLETIONS_FOR_RANGE && activeWeeks >= MIN_ACTIVE_WEEKS_FOR_RANGE) {
      const stretches = Array.from({ length: RANGE_WINDOW_WEEKS - 3 }, (_, start) => weekly.slice(start, start + 4).reduce((sum, count) => sum + count, 0) / 4);
      const fastest = Math.max(...stretches);
      const slowest = Math.min(...stretches);
      range = {
        earliest: addDays(today, Math.ceil(remaining / fastest * 7)),
        latest: slowest > 0 ? addDays(today, Math.min(MAX_FORECAST_WEEKS * 7, Math.ceil(remaining / slowest * 7))) : null,
        basis: `Your fastest and slowest four-week stretches in the last eight weeks (${paceText(basis, fastest)} and ${paceText(basis, slowest)}).`,
      };
    } else if (estimatedCompletion) {
      insufficient.push(`A range needs at least ${MIN_COMPLETIONS_FOR_RANGE} completions over ${MIN_ACTIVE_WEEKS_FOR_RANGE}+ different weeks in the last eight; there were ${totalRecent} over ${plural(activeWeeks, "week")}.`);
    }
  }

  // Risks, each from a record or a computed comparison.
  const overdueMilestones = input.milestones.filter((milestone) => !milestone.done && milestone.targetDate && milestone.targetDate < today).length;
  const openTasks = input.tasks.filter((task) => !task.done);
  const unestimated = openTasks.filter((task) => task.remainingMinutes === null).length;
  const remainingMinutes = openTasks.reduce((sum, task) => sum + (task.remainingMinutes ?? 0), 0);
  if (basis === "manual" && input.tasks.length === 0 && input.milestones.length === 0) risks.push({ code: "NOTHING_TO_MEASURE", text: "No tasks or milestones are linked, so progress depends only on the percentage you set." });
  if (!targetDate) risks.push({ code: "NO_TARGET_DATE", text: "There is no target date, so no pace is needed and none can be compared." });
  else if (daysLeft !== null && daysLeft < 0 && remaining > 0) risks.push({ code: "TARGET_PASSED", text: `The target date passed ${plural(-daysLeft, "day")} ago with ${unitWord(basis, remaining)} left.` });
  if (requiredPace !== null && observedPace !== null && observedPace < requiredPace) {
    risks.push({ code: "BEHIND_PACE", text: `The last four weeks' pace (${paceText(basis, observedPace)}) is below the pace needed (${paceText(basis, requiredPace)}).` });
  }
  if (basis !== "manual" && remaining > 0 && recent === 0 && goalAge >= MIN_GOAL_AGE_DAYS) risks.push({ code: "NO_RECENT_PROGRESS", text: "Nothing linked to this goal was completed in the last four weeks." });
  if (overdueMilestones) risks.push({ code: "OVERDUE_MILESTONES", text: `${plural(overdueMilestones, "milestone")} passed ${overdueMilestones === 1 ? "its" : "their"} target date unfinished.` });
  if (unestimated) risks.push({ code: "UNESTIMATED_WORK", text: `${plural(unestimated, "open task")} ${unestimated === 1 ? "has" : "have"} no time estimate, so the time left is understated.` });
  if (weeksLeft && remainingMinutes > 0) {
    const neededMinutes = remainingMinutes / weeksLeft;
    evidence.push({ label: "Estimated time left", value: `${formatHours(remainingMinutes)} in estimated tasks; about ${formatHours(Math.ceil(neededMinutes))} a week until ${targetDate}`, kind: "estimated" });
    if (input.weeklyAllocationMinutes !== null) {
      evidence.push({ label: "Allocated this week", value: formatHours(input.weeklyAllocationMinutes), kind: "stated" });
      if (input.weeklyAllocationMinutes < neededMinutes) risks.push({ code: "ALLOCATION_SHORT", text: `This week's allocation (${formatHours(input.weeklyAllocationMinutes)}) is less than the time a week the estimates need (${formatHours(Math.ceil(neededMinutes))}).` });
    }
    if (input.weeklyCapacityMinutes !== null && input.weeklyCapacityMinutes < neededMinutes) {
      risks.push({ code: "CAPACITY_SHORT", text: `The estimates need more time a week (${formatHours(Math.ceil(neededMinutes))}) than your availability has in total (${formatHours(input.weeklyCapacityMinutes)}).` });
    }
  }

  // Adjustments: deterministic, each a change the user can make themselves.
  if (basis === "manual") adjustments.push({ code: "LINK_WORK", text: "Link tasks to this goal, or add milestones, so its progress and pace can be measured." });
  if (!targetDate) adjustments.push({ code: "SET_TARGET", text: estimatedCompletion ? `Set a target date; at the current pace it would be around ${estimatedCompletion}.` : "Set a target date to see the pace it needs." });
  if (requiredPace !== null && (observedPace === null || observedPace < requiredPace)) {
    adjustments.push({ code: "RAISE_PACE", text: `Complete about ${Math.ceil(requiredPace * 10) / 10} ${basis === "tasks" ? "tasks" : "milestones"} a week to finish by ${targetDate}.` });
  }
  if (estimatedCompletion && targetDate && estimatedCompletion > targetDate) adjustments.push({ code: "MOVE_TARGET", text: `Or move the target date to ${estimatedCompletion}, when the ${paceUsed?.source === "assumed" ? "assumed" : "current"} pace would finish it.` });
  if (unestimated) adjustments.push({ code: "ESTIMATE_TASKS", text: `Add estimates to the ${plural(unestimated, "open task")} so the time needed is known.` });
  if (risks.some((risk) => risk.code === "ALLOCATION_SHORT")) adjustments.push({ code: "ALLOCATE_MORE", text: "Give this goal's projects more time in Plan ahead, or extend the target date." });

  const status: GoalForecast["status"] = goal.status === "COMPLETED" || (basis !== "manual" && total > 0 && remaining === 0) ? "done"
    : !targetDate ? "no_target"
    : daysLeft !== null && daysLeft < 0 ? "target_passed"
    : paceUsed === null ? "insufficient_data"
    : estimatedCompletion && estimatedCompletion > targetDate ? "behind"
    : "on_track";

  return {
    basis,
    status,
    progress: { done, total, percent, unit: basis === "tasks" ? "task" : basis === "milestones" ? "milestone" : "percent" },
    requiredPace: requiredPace === null ? null : round1(requiredPace),
    observedPace: observedPace === null ? null : round1(observedPace),
    paceUsed: paceUsed ? { value: round1(paceUsed.value), source: paceUsed.source } : null,
    estimatedCompletion,
    range,
    targetDate,
    risks,
    adjustments,
    evidence,
    insufficient,
    habitAdherence: { available: false, reason: "Habits are not linked to goals, so no habit is counted toward this forecast." },
  };
}

/**
 * What Michael reads (get_my_goals): the forecast's words and figures, each already labelled measured,
 * estimated, assumed or stated. Null when there is no forecast (a completed or archived goal).
 */
export function forecastForModel(forecast: GoalForecast | undefined) {
  if (!forecast) return null;
  return {
    status: FORECAST_STATUS_LABELS[forecast.status],
    measuredIn: forecast.basis === "manual" ? "the percentage the user sets" : `${forecast.basis} completed`,
    evidence: forecast.evidence.map(({ label, value, kind }) => `${label} (${kind}): ${value}`),
    range: forecast.range ? `Between ${forecast.range.earliest} and ${forecast.range.latest ?? "no later bound"}. ${forecast.range.basis}` : null,
    risks: forecast.risks.map(({ text }) => text),
    adjustments: forecast.adjustments.map(({ text }) => text),
    notEnoughData: forecast.insufficient,
  };
}

export const FORECAST_STATUS_LABELS: Record<GoalForecast["status"], string> = {
  on_track: "On track",
  behind: "Behind pace",
  done: "Done",
  no_target: "No target date",
  insufficient_data: "Not enough data yet",
  target_passed: "Target date passed",
};
