import "server-only";

import { prisma } from "@/lib/prisma";
import { localDateAt } from "@/lib/calendar-date";
import { effectiveTimeZone } from "@/lib/time-zone";
import { getAvailability } from "@/lib/calendar-service";
import { availableMinutesByDate, weekDates, weekStartOf } from "@/lib/allocation-model";
import { DomainError } from "@/lib/domain-error";
import { forecastGoal, type ForecastInput, type GoalForecast } from "@/lib/goal-forecast-model";

/**
 * Goal forecasts (PR 3, Feature A): loads what goal-forecast-model.ts needs for a set of the user's own goals in
 * a fixed number of queries, whatever the number of goals (rule 9.1), each scoped by userId and bounded:
 * the goals, their projects, the milestones of both, the tasks linked to them (TASK_SUPPORTS_GOAL) or in their
 * projects, this week's allocation and the user's availability. Read-only: a forecast changes nothing.
 *
 * Not cached: it is computed on demand from rows that are each read through an index ([userId, goalId] on
 * projects and relationships, [goalId, status] / [projectId, status] on milestones, the task primary key and
 * [userId, projectId]); a cached forecast would need every task, milestone and allocation write to invalidate it.
 */
const MAX_GOALS = 20;
const MAX_PROJECTS = 200;
const MAX_MILESTONES = 1_000;
const MAX_TASKS = 2_000;

export type GoalAssumptions = ForecastInput["assumptions"];
export type GoalForecastDto = GoalForecast & { goalId: string };

const localDate = (timeZone: string, at: Date | null) => (at ? localDateAt(timeZone, at) : null);

export async function getGoalForecasts(userId: string, goalIds: string[], options: { now?: Date; assumptions?: GoalAssumptions } = {}): Promise<Map<string, GoalForecastDto>> {
  const ids = [...new Set(goalIds)].slice(0, MAX_GOALS);
  const result = new Map<string, GoalForecastDto>();
  if (ids.length === 0) return result;
  const now = options.now ?? new Date();
  const profile = await prisma.userProfile.findUnique({ where: { userId }, select: { timeZone: true } });
  const timeZone = effectiveTimeZone(profile?.timeZone);
  const today = localDateAt(timeZone, now);
  const weekStart = weekStartOf(today);

  const [goals, projects, links, availability] = await Promise.all([
    prisma.goal.findMany({ where: { userId, id: { in: ids } }, select: { id: true, createdAt: true, targetDate: true, progress: true, status: true } }),
    prisma.lifeProject.findMany({ where: { userId, goalId: { in: ids }, status: { not: "ARCHIVED" } }, select: { id: true, goalId: true }, take: MAX_PROJECTS }),
    prisma.entityRelationship.findMany({ where: { userId, kind: "TASK_SUPPORTS_GOAL", goalId: { in: ids } }, select: { taskId: true, goalId: true }, take: MAX_TASKS }),
    getAvailability(userId),
  ]);
  if (goals.length === 0) return result;
  const projectIds = projects.map(({ id }) => id);
  const linkedTaskIds = [...new Set(links.flatMap(({ taskId }) => (taskId ? [taskId] : [])))];

  const [milestones, tasks, allocations] = await Promise.all([
    prisma.goalMilestone.findMany({
      where: { OR: [{ goalId: { in: goals.map(({ id }) => id) }, goal: { is: { userId } } }, ...(projectIds.length ? [{ projectId: { in: projectIds }, project: { is: { userId } } }] : [])] },
      select: { goalId: true, projectId: true, status: true, completedAt: true, createdAt: true, targetDate: true },
      take: MAX_MILESTONES,
    }),
    linkedTaskIds.length || projectIds.length ? prisma.task.findMany({
      where: { userId, OR: [...(linkedTaskIds.length ? [{ id: { in: linkedTaskIds } }] : []), ...(projectIds.length ? [{ projectId: { in: projectIds } }] : [])] },
      select: { id: true, projectId: true, status: true, completedAt: true, createdAt: true, remainingDurationMinutes: true, estimatedDurationMinutes: true },
      take: MAX_TASKS,
    }) : [],
    projectIds.length ? prisma.weeklyAllocation.findMany({ where: { userId, weekStart: new Date(`${weekStart}T00:00:00.000Z`), projectId: { in: projectIds } }, select: { projectId: true, minutes: true } }) : [],
  ]);

  const projectGoal = new Map(projects.map(({ id, goalId }) => [id, goalId!]));
  const linkedGoals = new Map<string, Set<string>>();
  for (const { taskId, goalId } of links) if (taskId && goalId) linkedGoals.set(taskId, (linkedGoals.get(taskId) ?? new Set()).add(goalId));
  const capacityByDate = availability.configured ? availableMinutesByDate(weekDates(weekStart), availability.windows) : null;
  const weeklyCapacity = capacityByDate ? [...capacityByDate.values()].reduce((sum, minutes) => sum + minutes, 0) : null;

  for (const goal of goals) {
    const goalTasks = tasks.filter((task) => linkedGoals.get(task.id)?.has(goal.id) || (task.projectId && projectGoal.get(task.projectId) === goal.id));
    const goalMilestones = milestones.filter((milestone) => milestone.goalId === goal.id || (milestone.projectId && projectGoal.get(milestone.projectId) === goal.id));
    const goalProjectIds = new Set(projects.filter((project) => project.goalId === goal.id).map(({ id }) => id));
    const goalAllocations = allocations.filter((row) => goalProjectIds.has(row.projectId));
    const forecast = forecastGoal({
      today,
      goal: { createdOn: localDateAt(timeZone, goal.createdAt), targetDate: goal.targetDate?.toISOString().slice(0, 10) ?? null, progress: goal.progress, status: goal.status },
      tasks: goalTasks.map((task) => ({
        done: task.status === "COMPLETED",
        completedOn: localDate(timeZone, task.completedAt),
        createdOn: localDateAt(timeZone, task.createdAt),
        remainingMinutes: task.status === "COMPLETED" ? 0 : task.remainingDurationMinutes ?? task.estimatedDurationMinutes ?? null,
      })),
      milestones: goalMilestones.map((milestone) => ({
        done: milestone.status === "COMPLETED",
        completedOn: localDate(timeZone, milestone.completedAt),
        createdOn: localDateAt(timeZone, milestone.createdAt),
        targetDate: milestone.targetDate?.toISOString().slice(0, 10) ?? null,
      })),
      weeklyAllocationMinutes: goalAllocations.length ? goalAllocations.reduce((sum, row) => sum + row.minutes, 0) : null,
      weeklyCapacityMinutes: weeklyCapacity,
      assumptions: options.assumptions,
    });
    result.set(goal.id, { goalId: goal.id, ...forecast });
  }
  return result;
}

/** One goal's forecast, with the user's assumptions applied; 404 when the goal is not theirs. */
export async function getGoalForecast(userId: string, goalId: string, assumptions?: GoalAssumptions, now?: Date) {
  const forecast = (await getGoalForecasts(userId, [goalId], { now, assumptions })).get(goalId);
  if (!forecast) throw new DomainError(404, "GOAL_NOT_FOUND", "That goal is not available.");
  return forecast;
}
