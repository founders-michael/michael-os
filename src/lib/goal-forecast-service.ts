import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { rowsPerOwner } from "@/lib/per-owner-rows";
import { localDateAt } from "@/lib/calendar-date";
import { effectiveTimeZone } from "@/lib/time-zone";
import { getAvailability } from "@/lib/calendar-service";
import { availableMinutesByDate, weekDates, weekStartOf, type AvailabilityWindowInput } from "@/lib/allocation-model";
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
  if (ids.length === 0) return new Map();
  const [profile, availability] = await Promise.all([
    prisma.userProfile.findUnique({ where: { userId }, select: { timeZone: true } }),
    getAvailability(userId),
  ]);
  const owner: ForecastOwner = { userId, timeZone: effectiveTimeZone(profile?.timeZone), goalIds: ids, windows: availability.configured ? availability.windows : null };
  return (await forecastGoalsForOwners([owner], options)).get(userId) ?? new Map();
}

/** Whose goals to forecast: the owner's clock and availability are loaded by the caller (the job batches them). */
export type ForecastOwner = { userId: string; timeZone: string; goalIds: string[]; windows: AvailabilityWindowInput[] | null };

/**
 * Forecasts for several users' goals in the same fixed number of queries (the proactive-alert job forecasts a
 * batch of users at once). Each read is scoped to the owners' user ids, and each owner's forecasts are built only
 * from rows carrying that owner's id, so one user's records never reach another's forecast.
 */
export async function forecastGoalsForOwners(owners: ForecastOwner[], options: { now?: Date; assumptions?: GoalAssumptions } = {}): Promise<Map<string, Map<string, GoalForecastDto>>> {
  const result = new Map<string, Map<string, GoalForecastDto>>();
  const scoped = owners.map((owner) => ({ ...owner, goalIds: [...new Set(owner.goalIds)].slice(0, MAX_GOALS) })).filter((owner) => owner.goalIds.length > 0);
  if (scoped.length === 0) return result;
  const now = options.now ?? new Date();
  const userIds = scoped.map(({ userId }) => userId);
  const ids = scoped.flatMap(({ goalIds }) => goalIds);
  const clocks = new Map(scoped.map((owner) => {
    const today = localDateAt(owner.timeZone, now);
    return [owner.userId, { today, weekStart: weekStartOf(today) }];
  }));
  const weekStarts = [...new Set([...clocks.values()].map(({ weekStart }) => weekStart))].map((weekStart) => new Date(`${weekStart}T00:00:00.000Z`));
  const inUsers = Prisma.join(userIds);
  const inGoals = Prisma.join(ids);
  // The owners' open projects of these goals ([userId, goalId]), as a subquery so no id list grows with the batch.
  const ownProjects = Prisma.sql`SELECT p."id" FROM "LifeProject" p WHERE p."userId" IN (${inUsers}) AND p."goalId" IN (${inGoals}) AND p."status" <> 'ARCHIVED'`;

  // Every capped read is capped per owner (rowsPerOwner): in a batch, one user with many records never pushes
  // another user's tasks or milestones out of their forecast.
  const [goals, projects, links, milestones, tasks, allocations] = await Promise.all([
    prisma.goal.findMany({ where: { userId: { in: userIds }, id: { in: ids } }, select: { id: true, userId: true, createdAt: true, targetDate: true, progress: true, status: true } }),
    rowsPerOwner<{ id: string; userId: string; goalId: string }>({
      select: Prisma.sql`t."id", t."userId", t."goalId"`, from: Prisma.sql`"LifeProject" t`,
      where: Prisma.sql`t."userId" IN (${inUsers}) AND t."goalId" IN (${inGoals}) AND t."status" <> 'ARCHIVED'`,
      owner: Prisma.sql`t."userId"`, orderBy: Prisma.sql`t."id"`, limit: MAX_PROJECTS,
    }),
    rowsPerOwner<{ userId: string; taskId: string | null; goalId: string | null }>({
      select: Prisma.sql`t."userId", t."taskId", t."goalId"`, from: Prisma.sql`"EntityRelationship" t`,
      where: Prisma.sql`t."userId" IN (${inUsers}) AND t."kind" = 'TASK_SUPPORTS_GOAL' AND t."goalId" IN (${inGoals})`,
      owner: Prisma.sql`t."userId"`, orderBy: Prisma.sql`t."id"`, limit: MAX_TASKS,
    }),
    // The goals' own milestones ([goalId, status]) and their projects' ([projectId, status]); one owner each (CHECK).
    rowsPerOwner<{ goalId: string | null; projectId: string | null; status: string; completedAt: Date | null; createdAt: Date; targetDate: Date | null; userId: string }>({
      select: Prisma.sql`m."goalId", m."projectId", m."status", m."completedAt", m."createdAt", m."targetDate", m."userId"`,
      from: Prisma.sql`(
        SELECT t."id", t."goalId", t."projectId", t."status"::text AS "status", t."completedAt", t."createdAt", t."targetDate", g."userId"
        FROM "GoalMilestone" t JOIN "Goal" g ON g."id" = t."goalId"
        WHERE g."userId" IN (${inUsers}) AND g."id" IN (${inGoals})
        UNION ALL
        SELECT t."id", t."goalId", t."projectId", t."status"::text AS "status", t."completedAt", t."createdAt", t."targetDate", p."userId"
        FROM "GoalMilestone" t JOIN "LifeProject" p ON p."id" = t."projectId"
        WHERE p."userId" IN (${inUsers}) AND p."goalId" IN (${inGoals}) AND p."status" <> 'ARCHIVED'
      ) m`,
      where: Prisma.sql`TRUE`,
      owner: Prisma.sql`m."userId"`, orderBy: Prisma.sql`m."createdAt" DESC, m."id"`, limit: MAX_MILESTONES,
    }),
    // Tasks linked to the goals (TASK_SUPPORTS_GOAL, [userId, goalId]) or in their projects ([userId, projectId]).
    rowsPerOwner<{ id: string; userId: string; projectId: string | null; status: string; completedAt: Date | null; createdAt: Date; remainingDurationMinutes: number | null; estimatedDurationMinutes: number | null }>({
      select: Prisma.sql`t."id", t."userId", t."projectId", t."status"::text AS "status", t."completedAt", t."createdAt", t."remainingDurationMinutes", t."estimatedDurationMinutes"`,
      from: Prisma.sql`"Task" t`,
      where: Prisma.sql`t."userId" IN (${inUsers}) AND (
        t."id" IN (SELECT r."taskId" FROM "EntityRelationship" r WHERE r."userId" IN (${inUsers}) AND r."kind" = 'TASK_SUPPORTS_GOAL' AND r."goalId" IN (${inGoals}))
        OR t."projectId" IN (${ownProjects})
      )`,
      owner: Prisma.sql`t."userId"`, orderBy: Prisma.sql`t."createdAt" DESC, t."id"`, limit: MAX_TASKS,
    }),
    prisma.weeklyAllocation.findMany({
      where: { userId: { in: userIds }, weekStart: { in: weekStarts }, project: { is: { goalId: { in: ids }, status: { not: "ARCHIVED" } } } },
      select: { userId: true, weekStart: true, projectId: true, minutes: true },
    }),
  ]);
  if (goals.length === 0) return result;

  for (const owner of scoped) {
    const { today, weekStart } = clocks.get(owner.userId)!;
    const timeZone = owner.timeZone;
    const requested = new Set(owner.goalIds);
    const ownGoals = goals.filter((goal) => goal.userId === owner.userId && requested.has(goal.id));
    if (ownGoals.length === 0) continue;
    const ownerProjects = projects.filter((project) => project.userId === owner.userId);
    const projectGoal = new Map(ownerProjects.map(({ id, goalId }) => [id, goalId]));
    const linkedGoals = new Map<string, Set<string>>();
    for (const { userId, taskId, goalId } of links) if (userId === owner.userId && taskId && goalId) linkedGoals.set(taskId, (linkedGoals.get(taskId) ?? new Set()).add(goalId));
    const ownTasks = tasks.filter((task) => task.userId === owner.userId);
    const ownAllocations = allocations.filter((row) => row.userId === owner.userId && row.weekStart.toISOString().slice(0, 10) === weekStart);
    const capacityByDate = owner.windows ? availableMinutesByDate(weekDates(weekStart), owner.windows) : null;
    const weeklyCapacity = capacityByDate ? [...capacityByDate.values()].reduce((sum, minutes) => sum + minutes, 0) : null;
    const forecasts = new Map<string, GoalForecastDto>();

    for (const goal of ownGoals) {
      const goalTasks = ownTasks.filter((task) => linkedGoals.get(task.id)?.has(goal.id) || (task.projectId && projectGoal.get(task.projectId) === goal.id));
      const goalMilestones = milestones.filter((milestone) => milestone.userId === owner.userId && (milestone.goalId === goal.id || (milestone.projectId && projectGoal.get(milestone.projectId) === goal.id)));
      const goalProjectIds = new Set(ownerProjects.filter((project) => project.goalId === goal.id).map(({ id }) => id));
      const goalAllocations = ownAllocations.filter((row) => goalProjectIds.has(row.projectId));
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
      forecasts.set(goal.id, { goalId: goal.id, ...forecast });
    }
    result.set(owner.userId, forecasts);
  }
  return result;
}

/** One goal's forecast, with the user's assumptions applied; 404 when the goal is not theirs. */
export async function getGoalForecast(userId: string, goalId: string, assumptions?: GoalAssumptions, now?: Date) {
  const forecast = (await getGoalForecasts(userId, [goalId], { now, assumptions })).get(goalId);
  if (!forecast) throw new DomainError(404, "GOAL_NOT_FOUND", "That goal is not available.");
  return forecast;
}
