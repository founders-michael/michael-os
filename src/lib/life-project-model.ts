/**
 * Life Project arithmetic (PR 2, Feature B), pure so every number a screen shows is tested and explainable.
 *
 * Progress is never stored or guessed. It is measured from the project's own tasks and milestones, on the most
 * informative basis available, and the basis is returned with the number so the screen can say how it was
 * calculated: estimated effort when tasks carry estimates, else the task count, else milestones.
 * Dates are local calendar dates (YYYY-MM-DD) on the user's clock; comparing them as strings is exact.
 */

export type ProgressBasis = "effort" | "tasks" | "milestones" | "none";

export type ProjectProgress = {
  percent: number | null;
  basis: ProgressBasis;
  tasks: { done: number; total: number };
  milestones: { done: number; total: number };
  effort: { doneMinutes: number; totalMinutes: number; unestimatedTasks: number } | null;
  explanation: string;
};

export type TaskCounts = {
  done: number;
  total: number;
  /** Estimated minutes of done tasks and of all tasks, counting only tasks that carry an estimate. */
  doneMinutes: number;
  totalMinutes: number;
  estimatedTasks: number;
};

function hours(minutes: number) {
  const value = minutes / 60;
  return Number.isInteger(value) ? `${value}` : value.toFixed(1);
}

export function projectProgress(tasks: TaskCounts, milestones: { done: number; total: number }): ProjectProgress {
  const base = { tasks: { done: tasks.done, total: tasks.total }, milestones };
  if (tasks.estimatedTasks > 0 && tasks.totalMinutes > 0) {
    const unestimated = tasks.total - tasks.estimatedTasks;
    return {
      ...base,
      basis: "effort",
      percent: Math.round((tasks.doneMinutes / tasks.totalMinutes) * 100),
      effort: { doneMinutes: tasks.doneMinutes, totalMinutes: tasks.totalMinutes, unestimatedTasks: unestimated },
      explanation: `${hours(tasks.doneMinutes)} of ${hours(tasks.totalMinutes)} estimated hours done${unestimated > 0 ? ` (${unestimated} task${unestimated === 1 ? "" : "s"} without an estimate not counted)` : ""}.`,
    };
  }
  if (tasks.total > 0) {
    return { ...base, basis: "tasks", effort: null, percent: Math.round((tasks.done / tasks.total) * 100), explanation: `${tasks.done} of ${tasks.total} tasks done.` };
  }
  if (milestones.total > 0) {
    return { ...base, basis: "milestones", effort: null, percent: Math.round((milestones.done / milestones.total) * 100), explanation: `${milestones.done} of ${milestones.total} milestones reached.` };
  }
  return { ...base, basis: "none", effort: null, percent: null, explanation: "No tasks or milestones yet, so there is no progress to measure." };
}

export type MilestoneState = "done" | "overdue" | "due_soon" | "upcoming" | "undated";

/** "due_soon" is within the next 7 days, today included. */
export function milestoneState(milestone: { status: string; targetDate: string | null }, today: string): MilestoneState {
  if (milestone.status === "COMPLETED") return "done";
  if (!milestone.targetDate) return "undated";
  if (milestone.targetDate < today) return "overdue";
  return daysBetween(today, milestone.targetDate) <= 7 ? "due_soon" : "upcoming";
}

export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export type ProjectFlags = {
  /** The target date has passed and the project is not finished. */
  overdue: boolean;
  daysToTarget: number | null;
  overdueMilestones: number;
  overdueTasks: number;
};

export function projectFlags(project: { status: string; targetDate: string | null }, today: string, overdueMilestones: number, overdueTasks: number): ProjectFlags {
  const finished = project.status === "COMPLETED" || project.status === "ARCHIVED";
  return {
    overdue: !finished && Boolean(project.targetDate && project.targetDate < today),
    daysToTarget: project.targetDate ? daysBetween(today, project.targetDate) : null,
    overdueMilestones,
    overdueTasks,
  };
}

/** The first open milestone in the user's order, which is the one to reach next. */
export function nextMilestone<T extends { status: string; position: number }>(milestones: readonly T[]): T | null {
  return [...milestones].filter((milestone) => milestone.status !== "COMPLETED").sort((left, right) => left.position - right.position)[0] ?? null;
}

export type HistoryEntry = { at: string; kind: string; label: string };

const STATUS_WORDS: Record<string, string> = { PLANNED: "planned", ACTIVE: "active", ON_HOLD: "on hold", COMPLETED: "completed", ARCHIVED: "archived" };
const PRIORITY_WORDS: Record<string, string> = { LOW: "low", MEDIUM: "medium", HIGH: "high" };

/**
 * One timeline from three sources, newest first, at most `limit` entries: the project's own events, milestone
 * completions (from the milestones themselves) and task completions (from task status history).
 */
export function historyTimeline(input: {
  events: readonly { kind: string; fromValue: string | null; toValue: string | null; recordedAt: string }[];
  milestoneCompletions: readonly { title: string; completedAt: string }[];
  taskCompletions: readonly { title: string; completedAt: string }[];
  limit?: number;
}): HistoryEntry[] {
  const words = (kind: string, from: string | null, to: string | null) => {
    switch (kind) {
      case "CREATED": return "Project created";
      case "STATUS_CHANGED": return `Status changed from ${STATUS_WORDS[from ?? ""] ?? "unset"} to ${STATUS_WORDS[to ?? ""] ?? "unset"}`;
      case "TARGET_DATE_CHANGED": return to ? `Target date ${from ? `moved from ${from} to ${to}` : `set to ${to}`}` : "Target date removed";
      case "PRIORITY_CHANGED": return `Priority changed from ${PRIORITY_WORDS[from ?? ""] ?? from} to ${PRIORITY_WORDS[to ?? ""] ?? to}`;
      case "GOAL_CHANGED": return to ? (from ? "Linked to a different goal" : "Linked to a goal") : "Unlinked from its goal";
      case "AREA_CHANGED": return to ? (from ? "Moved to a different life area" : "Placed in a life area") : "Removed from its life area";
      default: return "Project updated";
    }
  };
  const entries: HistoryEntry[] = [
    ...input.events.map((event) => ({ at: event.recordedAt, kind: event.kind, label: words(event.kind, event.fromValue, event.toValue) })),
    ...input.milestoneCompletions.map((milestone) => ({ at: milestone.completedAt, kind: "MILESTONE_COMPLETED", label: `Milestone reached: ${milestone.title}` })),
    ...input.taskCompletions.map((task) => ({ at: task.completedAt, kind: "TASK_COMPLETED", label: `Task completed: ${task.title}` })),
  ];
  return entries.sort((left, right) => right.at.localeCompare(left.at)).slice(0, input.limit ?? 50);
}
