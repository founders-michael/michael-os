import "server-only";

/**
 * Life Projects (PR 2, Feature B): a personal project between a goal and its tasks. Tasks stay Task rows
 * (Task.projectId) and milestones stay GoalMilestone rows (milestone-service.ts): no second task or milestone
 * system. Every read and write is scoped by userId (rule 2), lists are paginated and a page costs a fixed number
 * of queries (rule 9.1), writes are Serializable with a bounded retry (rule 4).
 *
 * Uncached (rule 9.3): progress depends on task writes made by other services, and a stale progress figure would
 * mislead; every read is bounded and indexed instead.
 */
import { Prisma, type LifeProjectEventKind } from "@/generated/prisma/client";
import { DomainError } from "@/lib/domain-error";
import { assertPlanRoom } from "@/lib/plan-service";
import { prisma } from "@/lib/prisma";
import { serializableTransaction } from "@/lib/serializable-transaction";
import { historyTimeline, milestoneState, nextMilestone, projectFlags, projectProgress, type ProjectFlags, type ProjectProgress, type TaskCounts } from "@/lib/life-project-model";
import type { ProjectCreateInput, ProjectListQuery, ProjectStatus, ProjectUpdateInput } from "@/lib/life-validation";
import { invalidateCacheTags } from "@/lib/server-cache";
import { lifestyleInvalidationTags, resourceCacheTags } from "@/lib/resource-cache";

export class LifeProjectError extends DomainError {}

type Tx = Prisma.TransactionClient;
/** Most tasks and milestones a project detail lists; counts and progress always cover all of them. */
export const PROJECT_DETAIL_TASK_LIMIT = 200;
const MILESTONE_LIMIT_PER_PROJECT = 100;

const serializable = serializableTransaction;

const iso = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;
const dateOnly = (value: string | null | undefined) => (value ? new Date(`${value}T00:00:00.000Z`) : null);

export type ProjectMilestoneDto = {
  id: string; title: string; description: string | null; status: "PENDING" | "COMPLETED"; position: number;
  targetDate: string | null; completedAt: string | null; state: ReturnType<typeof milestoneState>;
};

export type ProjectSummaryDto = {
  id: string; name: string; description: string | null; status: ProjectStatus; priority: "LOW" | "MEDIUM" | "HIGH";
  startDate: string | null; targetDate: string | null; estimatedMinutes: number | null; completedAt: string | null;
  goal: { id: string; title: string } | null; lifeArea: { id: string; name: string } | null;
  progress: ProjectProgress; flags: ProjectFlags; nextMilestone: ProjectMilestoneDto | null;
  createdAt: string; updatedAt: string;
};

export type ProjectDetailDto = ProjectSummaryDto & {
  notes: string | null;
  milestones: ProjectMilestoneDto[];
  tasks: { id: string; title: string; status: "TODO" | "IN_PROGRESS" | "COMPLETED"; priority: "LOW" | "MEDIUM" | "HIGH"; dueDate: string | null; estimatedDurationMinutes: number | null; overdue: boolean }[];
  /** True when the project has more tasks than the detail lists (progress still counts all of them). */
  tasksTruncated: boolean;
  history: ReturnType<typeof historyTimeline>;
};

const projectSelect = {
  id: true, name: true, description: true, notes: true, status: true, priority: true, startDate: true, targetDate: true,
  estimatedMinutes: true, completedAt: true, createdAt: true, updatedAt: true,
  goal: { select: { id: true, title: true } }, lifeArea: { select: { id: true, name: true } },
} as const;
type ProjectRow = Prisma.LifeProjectGetPayload<{ select: typeof projectSelect }>;
type MilestoneRow = { id: string; projectId: string | null; title: string; description: string | null; status: "PENDING" | "COMPLETED"; position: number; targetDate: Date | null; completedAt: Date | null };

function milestoneDto(row: MilestoneRow, today: string): ProjectMilestoneDto {
  const targetDate = iso(row.targetDate);
  return {
    id: row.id, title: row.title, description: row.description, status: row.status, position: row.position,
    targetDate, completedAt: row.completedAt?.toISOString() ?? null, state: milestoneState({ status: row.status, targetDate }, today),
  };
}

/** Task totals for a set of projects in two grouped queries, never one query per project. */
async function taskStats(userId: string, projectIds: string[], today: string) {
  if (!projectIds.length) return { counts: new Map<string, TaskCounts>(), overdue: new Map<string, number>() };
  const [groups, overdueGroups] = await Promise.all([
    prisma.task.groupBy({
      by: ["projectId", "status"],
      where: { userId, projectId: { in: projectIds } },
      _count: { _all: true, estimatedDurationMinutes: true },
      _sum: { estimatedDurationMinutes: true },
    }),
    prisma.task.groupBy({
      by: ["projectId"],
      where: { userId, projectId: { in: projectIds }, status: { not: "COMPLETED" }, dueDate: { lt: dateOnly(today)! } },
      _count: { _all: true },
    }),
  ]);
  const counts = new Map<string, TaskCounts>();
  for (const group of groups) {
    const key = group.projectId!;
    const entry = counts.get(key) ?? { done: 0, total: 0, doneMinutes: 0, totalMinutes: 0, estimatedTasks: 0 };
    const minutes = group._sum.estimatedDurationMinutes ?? 0;
    entry.total += group._count._all;
    entry.totalMinutes += minutes;
    entry.estimatedTasks += group._count.estimatedDurationMinutes;
    if (group.status === "COMPLETED") { entry.done += group._count._all; entry.doneMinutes += minutes; }
    counts.set(key, entry);
  }
  return { counts, overdue: new Map(overdueGroups.map((group) => [group.projectId!, group._count._all])) };
}

function summary(row: ProjectRow, milestones: MilestoneRow[], counts: TaskCounts | undefined, overdueTasks: number, today: string): ProjectSummaryDto {
  const dtos = milestones.map((milestone) => milestoneDto(milestone, today));
  const doneMilestones = dtos.filter((milestone) => milestone.status === "COMPLETED").length;
  const targetDate = iso(row.targetDate);
  return {
    id: row.id, name: row.name, description: row.description, status: row.status, priority: row.priority,
    startDate: iso(row.startDate), targetDate, estimatedMinutes: row.estimatedMinutes, completedAt: row.completedAt?.toISOString() ?? null,
    goal: row.goal, lifeArea: row.lifeArea,
    progress: projectProgress(counts ?? { done: 0, total: 0, doneMinutes: 0, totalMinutes: 0, estimatedTasks: 0 }, { done: doneMilestones, total: dtos.length }),
    flags: projectFlags({ status: row.status, targetDate }, today, dtos.filter((milestone) => milestone.state === "overdue").length, overdueTasks),
    nextMilestone: nextMilestone(dtos),
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  };
}

/** `open` (server callers only) narrows to planned, active and on-hold projects in the query itself. */
export async function listProjects(userId: string, query: ProjectListQuery, today: string, options: { open?: boolean } = {}) {
  const where: Prisma.LifeProjectWhereInput = {
    userId,
    // Archived projects appear only when asked for by status.
    ...(options.open ? { status: { in: ["PLANNED", "ACTIVE", "ON_HOLD"] } } : query.status ? { status: query.status } : { status: { not: "ARCHIVED" } }),
    ...(query.lifeAreaId ? { lifeAreaId: query.lifeAreaId } : {}),
    ...(query.goalId ? { goalId: query.goalId } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.lifeProject.findMany({
      where, select: projectSelect,
      orderBy: [{ targetDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * query.limit, take: query.limit,
    }),
    prisma.lifeProject.count({ where }),
  ]);
  const ids = rows.map(({ id }) => id);
  const [stats, milestones] = await Promise.all([
    taskStats(userId, ids, today),
    ids.length ? prisma.goalMilestone.findMany({
      where: { projectId: { in: ids }, project: { is: { userId } } },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      take: ids.length * MILESTONE_LIMIT_PER_PROJECT,
    }) : Promise.resolve([]),
  ]);
  const byProject = new Map<string, MilestoneRow[]>();
  for (const milestone of milestones) byProject.set(milestone.projectId!, [...(byProject.get(milestone.projectId!) ?? []), milestone]);
  return {
    projects: rows.map((row) => summary(row, byProject.get(row.id) ?? [], stats.counts.get(row.id), stats.overdue.get(row.id) ?? 0, today)),
    page: query.page, limit: query.limit, total, pages: Math.max(1, Math.ceil(total / query.limit)),
  };
}

export async function getProject(userId: string, projectId: string, today: string): Promise<ProjectDetailDto | null> {
  const row = await prisma.lifeProject.findFirst({ where: { id: projectId, userId }, select: projectSelect });
  if (!row) return null;
  const [milestones, tasks, stats, events] = await Promise.all([
    prisma.goalMilestone.findMany({ where: { projectId: row.id }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], take: MILESTONE_LIMIT_PER_PROJECT }),
    prisma.task.findMany({
      where: { userId, projectId: row.id },
      orderBy: [{ status: "asc" }, { dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
      take: PROJECT_DETAIL_TASK_LIMIT + 1,
      select: { id: true, title: true, status: true, priority: true, dueDate: true, estimatedDurationMinutes: true },
    }),
    taskStats(userId, [row.id], today),
    prisma.lifeProjectEvent.findMany({ where: { userId, projectId: row.id }, orderBy: { recordedAt: "desc" }, take: 50 }),
  ]);
  const listed = tasks.slice(0, PROJECT_DETAIL_TASK_LIMIT);
  // Task completions for the history, bounded by the listed task ids and the newest 50 ([taskId, changedAt] index).
  const completions = listed.length ? await prisma.taskStatusHistory.findMany({
    where: { userId, status: "COMPLETED", taskId: { in: listed.map(({ id }) => id) } },
    orderBy: { changedAt: "desc" }, take: 50, select: { taskId: true, changedAt: true },
  }) : [];
  const titleOf = new Map(listed.map((task) => [task.id, task.title]));
  const base = summary(row, milestones, stats.counts.get(row.id), stats.overdue.get(row.id) ?? 0, today);
  return {
    ...base,
    notes: row.notes,
    milestones: milestones.map((milestone) => milestoneDto(milestone, today)),
    tasks: listed.map((task) => {
      const dueDate = iso(task.dueDate);
      return { ...task, dueDate, overdue: task.status !== "COMPLETED" && Boolean(dueDate && dueDate < today) };
    }),
    tasksTruncated: tasks.length > PROJECT_DETAIL_TASK_LIMIT,
    history: historyTimeline({
      events: events.map((event) => ({ kind: event.kind, fromValue: event.fromValue, toValue: event.toValue, recordedAt: event.recordedAt.toISOString() })),
      milestoneCompletions: milestones.filter((milestone) => milestone.completedAt).map((milestone) => ({ title: milestone.title, completedAt: milestone.completedAt!.toISOString() })),
      taskCompletions: completions.map((entry) => ({ title: titleOf.get(entry.taskId) ?? "A task", completedAt: entry.changedAt.toISOString() })),
    }),
  };
}

async function assertLinks(tx: Tx, userId: string, input: { goalId?: string | null; lifeAreaId?: string | null }) {
  if (input.goalId) {
    const goal = await tx.goal.findFirst({ where: { id: input.goalId, userId }, select: { id: true } });
    if (!goal) throw new LifeProjectError(400, "GOAL_NOT_FOUND", "Choose one of your own goals.");
  }
  if (input.lifeAreaId) {
    const area = await tx.lifeArea.findFirst({ where: { id: input.lifeAreaId, userId, archivedAt: null }, select: { id: true } });
    if (!area) throw new LifeProjectError(400, "LIFE_AREA_NOT_FOUND", "Choose one of your own life areas.");
  }
}

/** Creates a project inside the caller's transaction (capture conversion); createProject wraps it. */
export async function createProjectWithin(tx: Tx, userId: string, input: ProjectCreateInput) {
  await assertLinks(tx, userId, input);
  await assertPlanRoom(tx, userId, "projects");
  const created = await tx.lifeProject.create({
    data: {
      userId, name: input.name, description: input.description ?? null, notes: input.notes ?? null,
      status: input.status, priority: input.priority, startDate: dateOnly(input.startDate), targetDate: dateOnly(input.targetDate),
      estimatedMinutes: input.estimatedMinutes ?? null, goalId: input.goalId ?? null, lifeAreaId: input.lifeAreaId ?? null,
    },
    select: { id: true },
  });
  await tx.lifeProjectEvent.create({ data: { userId, projectId: created.id, kind: "CREATED", toValue: input.status } });
  return created.id;
}

export async function createProject(userId: string, input: ProjectCreateInput, today: string) {
  const id = await serializable((tx) => createProjectWithin(tx, userId, input));
  return getProject(userId, id, today);
}

export async function updateProject(userId: string, projectId: string, input: ProjectUpdateInput, today: string) {
  const found = await serializable(async (tx) => {
    const current = await tx.lifeProject.findFirst({ where: { id: projectId, userId } });
    if (!current) return false;
    await assertLinks(tx, userId, input);
    const startDate = input.startDate !== undefined ? input.startDate : iso(current.startDate);
    const targetDate = input.targetDate !== undefined ? input.targetDate : iso(current.targetDate);
    if (startDate && targetDate && targetDate < startDate) throw new LifeProjectError(400, "DATE_ORDER", "The target date cannot be before the start date.");

    const events: { kind: LifeProjectEventKind; fromValue: string | null; toValue: string | null }[] = [];
    if (input.status !== undefined && input.status !== current.status) events.push({ kind: "STATUS_CHANGED", fromValue: current.status, toValue: input.status });
    if (input.targetDate !== undefined && input.targetDate !== iso(current.targetDate)) events.push({ kind: "TARGET_DATE_CHANGED", fromValue: iso(current.targetDate), toValue: input.targetDate });
    if (input.priority !== undefined && input.priority !== current.priority) events.push({ kind: "PRIORITY_CHANGED", fromValue: current.priority, toValue: input.priority });
    // Link changes are recorded without ids or titles: only that the link was set, changed or removed.
    if (input.goalId !== undefined && input.goalId !== current.goalId) events.push({ kind: "GOAL_CHANGED", fromValue: current.goalId ? "set" : null, toValue: input.goalId ? "set" : null });
    if (input.lifeAreaId !== undefined && input.lifeAreaId !== current.lifeAreaId) events.push({ kind: "AREA_CHANGED", fromValue: current.lifeAreaId ? "set" : null, toValue: input.lifeAreaId ? "set" : null });

    await tx.lifeProject.updateMany({
      where: { id: projectId, userId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.priority !== undefined ? { priority: input.priority } : {}),
        ...(input.startDate !== undefined ? { startDate: dateOnly(input.startDate) } : {}),
        ...(input.targetDate !== undefined ? { targetDate: dateOnly(input.targetDate) } : {}),
        ...(input.estimatedMinutes !== undefined ? { estimatedMinutes: input.estimatedMinutes } : {}),
        ...(input.goalId !== undefined ? { goalId: input.goalId } : {}),
        ...(input.lifeAreaId !== undefined ? { lifeAreaId: input.lifeAreaId } : {}),
        ...(input.status !== undefined && input.status !== current.status ? {
          status: input.status,
          completedAt: input.status === "COMPLETED" ? new Date() : input.status === "ARCHIVED" ? current.completedAt : null,
        } : {}),
      },
    });
    if (events.length) await tx.lifeProjectEvent.createMany({ data: events.map((event) => ({ userId, projectId, ...event })) });
    return true;
  });
  return found ? getProject(userId, projectId, today) : null;
}

/** Deletes the project and its milestones; its tasks stay, out of the project (cleared in the same transaction). */
export async function deleteProject(userId: string, projectId: string) {
  const unlinked = await serializable(async (tx) => {
    const current = await tx.lifeProject.findFirst({ where: { id: projectId, userId }, select: { id: true } });
    if (!current) return null;
    const tasks = await tx.task.findMany({ where: { userId, projectId }, select: { id: true } });
    await tx.task.updateMany({ where: { userId, projectId }, data: { projectId: null } });
    await tx.lifeProject.deleteMany({ where: { id: projectId, userId } });
    return tasks.map(({ id }) => id);
  });
  if (!unlinked) return false;
  // The unlinked tasks' cached copies carry the old projectId (rule 9.3: every write path invalidates).
  await invalidateCacheTags([...lifestyleInvalidationTags.taskMutation(userId), ...unlinked.map((id) => resourceCacheTags.lifestyleTask(userId, id))]);
  return true;
}

/** Open tasks in no project, for "move an existing task in" (bounded; [userId, projectId, status] index). */
export async function listUnassignedOpenTasks(userId: string, limit = 100) {
  return prisma.task.findMany({
    where: { userId, projectId: null, status: { not: "COMPLETED" } },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
    take: limit,
    select: { id: true, title: true },
  });
}

/**
 * Pending milestones of the user's open projects due on or before `horizon` (late ones included), earliest first,
 * for the morning briefing. Bounded by `limit`; scoped through the project's owner.
 */
export async function upcomingProjectMilestones(userId: string, horizon: string, limit = 10) {
  const rows = await prisma.goalMilestone.findMany({
    where: {
      status: "PENDING",
      targetDate: { not: null, lte: dateOnly(horizon)! },
      project: { is: { userId, status: { in: ["PLANNED", "ACTIVE", "ON_HOLD"] } } },
    },
    orderBy: [{ targetDate: "asc" }, { position: "asc" }, { id: "asc" }],
    take: limit,
    select: { title: true, targetDate: true, project: { select: { id: true, name: true } } },
  });
  return rows.map((row) => ({ title: row.title, targetDate: iso(row.targetDate)!, project: row.project! }));
}

/**
 * The user's plannable projects (active, planned) with their effort for allocation (Feature F): the project estimate
 * and the estimated minutes of its completed and open tasks, from the same grouped task query the project list uses.
 */
export async function plannableProjects(userId: string, today: string, limit = 50) {
  const rows = await prisma.lifeProject.findMany({
    where: { userId, status: { in: ["PLANNED", "ACTIVE"] } },
    orderBy: [{ targetDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }, { id: "asc" }],
    take: limit,
    select: { id: true, name: true, status: true, priority: true, startDate: true, targetDate: true, estimatedMinutes: true },
  });
  const stats = await taskStats(userId, rows.map(({ id }) => id), today);
  return rows.map((row) => {
    const counts = stats.counts.get(row.id);
    return {
      id: row.id, name: row.name, status: row.status, priority: row.priority,
      startDate: iso(row.startDate), targetDate: iso(row.targetDate), estimatedMinutes: row.estimatedMinutes,
      doneMinutes: counts?.doneMinutes ?? 0, openTaskMinutes: (counts?.totalMinutes ?? 0) - (counts?.doneMinutes ?? 0),
    };
  });
}
