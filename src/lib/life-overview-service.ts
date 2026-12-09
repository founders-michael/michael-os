import "server-only";

/**
 * The Life overview (PR 2, Feature C): one read of the person's areas, tasks, goals, projects, habits and inbox,
 * through the services that own each (cached where they cache), plus the notices life-overview-model.ts computes
 * from them. Every query is scoped by userId and bounded. The aggregate itself is not cached: its project and inbox
 * parts change on every capture and project write, and each part is either cached by its owner or one indexed query.
 */
import { prisma } from "@/lib/prisma";
import { localDateAt } from "@/lib/calendar-date";
import { DomainError } from "@/lib/domain-error";
import { getGoalDashboardData } from "@/lib/goal-service";
import { getHabitDashboardData } from "@/lib/habit-service";
import { listLifeAreas } from "@/lib/life-area-service";
import { lifeNotices, lifeWidgetLayout, type LifeWidget } from "@/lib/life-overview-model";
import { listProjects } from "@/lib/life-project-service";
import { getProfileForUser } from "@/lib/profile-service";
import { getTaskSummary } from "@/lib/task-service";
import { effectiveTimeZone } from "@/lib/time-zone";

const OPEN_CAPTURES = ["NEW", "INTERPRETED", "NEEDS_INPUT", "FAILED"] as const;
/** Projects the overview lists; its counts and notices cover every open project up to the list bound. */
const PROJECTS_SHOWN = 6;

export async function getLifeOverview(userId: string) {
  const profile = await getProfileForUser(userId);
  const timeZone = effectiveTimeZone(profile?.timeZone);
  const today = localDateAt(timeZone);
  const [areas, goals, habits, tasks, projects, goalsByArea, captures] = await Promise.all([
    listLifeAreas(userId),
    getGoalDashboardData(userId, timeZone),
    getHabitDashboardData(userId, timeZone),
    getTaskSummary(userId, timeZone),
    listProjects(userId, { page: 1, limit: 100 }, today, { open: true }),
    prisma.goal.groupBy({ by: ["lifeAreaId"], where: { userId, status: "ACTIVE" }, _avg: { progress: true }, _count: { _all: true } }),
    prisma.captureItem.groupBy({ by: ["status"], where: { userId, status: { in: [...OPEN_CAPTURES] } }, _count: { _all: true } }),
  ]);
  const progressByArea = new Map(goalsByArea.map((row) => [row.lifeAreaId, row._avg.progress === null ? null : Math.round(row._avg.progress)]));
  const inbox = {
    open: captures.reduce((sum, row) => sum + row._count._all, 0),
    needsInput: captures.find((row) => row.status === "NEEDS_INPUT")?._count._all ?? 0,
  };
  const areaRows = areas.map((area) => ({ ...area, goalProgress: progressByArea.get(area.id) ?? null }));
  const habitSummary = habits.summary;
  return {
    today,
    timeZone,
    layout: lifeWidgetLayout(profile?.lifeDashboardWidgets),
    notices: lifeNotices({ areas: areaRows, tasks, projects: projects.projects, inbox, habits: habitSummary }),
    areas: areaRows,
    goalsWithoutArea: goalsByArea.find((row) => row.lifeAreaId === null)?._count._all ?? 0,
    tasks: { dueToday: tasks.dueToday, overdue: tasks.overdue, outstanding: tasks.outstanding },
    goals: { summary: goals.summary, recent: goals.goals },
    habits: { summary: habitSummary, today: habits.habits },
    projects: { open: projects.total, shown: projects.projects.slice(0, PROJECTS_SHOWN) },
    inbox,
  };
}

export type LifeOverviewDto = Awaited<ReturnType<typeof getLifeOverview>>;

/** Saves the widgets to show, in order. A person without a profile finishes onboarding first. */
export async function saveLifeWidgets(userId: string, widgets: LifeWidget[]) {
  const { count } = await prisma.userProfile.updateMany({ where: { userId }, data: { lifeDashboardWidgets: widgets } });
  if (count === 0) throw new DomainError(409, "PROFILE_REQUIRED", "Finish setting up your profile first.");
  return { widgets: lifeWidgetLayout(widgets) };
}
