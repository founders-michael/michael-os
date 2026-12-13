import "server-only";

/**
 * Adaptive replanning (PR 2, Feature E): a new plan for the rest of today when sessions slipped. The proposal is the
 * planner's (`createPlanProposal` for today, which starts at the next quarter hour), with its explanations, warnings
 * and signed approval token; this adds what slipped and how the plan answers it (replanning-model.ts). Nothing is
 * written here: the user approves sessions through `/api/calendar/plan/apply`, exactly as on the calendar.
 */
import { prisma } from "@/lib/prisma";
import { localDayStartIso, shiftLocalDate } from "@/lib/calendar-date";
import { userClock } from "@/lib/life-api";
import { createPlanProposal, PlanningWorkflowError } from "@/lib/planning-service";
import { missedSessions, replanChanges } from "@/lib/replanning-model";

/** Today's task sessions read to find what slipped: a day holds far fewer; bounded all the same ([userId, startAt]). */
const SESSION_LIMIT = 100;

export async function proposeReplan(userId: string) {
  const now = new Date();
  const { timeZone, today } = await userClock(userId, now);
  const sessions = await prisma.calendarEvent.findMany({
    where: {
      userId, eventType: "TASK_SESSION", cancelledAt: null,
      startAt: { gte: new Date(localDayStartIso(today, timeZone)), lt: new Date(localDayStartIso(shiftLocalDate(today, 1), timeZone)) },
      task: { is: { status: { not: "COMPLETED" } } },
    },
    orderBy: [{ startAt: "asc" }, { id: "asc" }],
    take: SESSION_LIMIT,
    select: { eventType: true, taskId: true, title: true, startAt: true, endAt: true, task: { select: { title: true } } },
  });
  const missed = missedSessions(sessions.map((event) => ({
    eventType: event.eventType, taskId: event.taskId, title: event.title, taskTitle: event.task?.title ?? null,
    startAt: event.startAt.toISOString(), endAt: event.endAt.toISOString(),
  })), now.toISOString());
  let proposal;
  try { proposal = await createPlanProposal(userId, today, today); }
  catch (error) {
    // Late in the evening the rest of today may be under a quarter hour: say so plainly instead of a range error.
    if (error instanceof PlanningWorkflowError && error.code === "INVALID_HORIZON") {
      throw new PlanningWorkflowError("DAY_OVER", "There is no time left today to replan. Plan tomorrow from the calendar instead.", 422);
    }
    throw error;
  }
  return { today, timeZone, missed: missed.length, changes: replanChanges(missed, proposal, timeZone), proposal };
}

export type ReplanDto = Awaited<ReturnType<typeof proposeReplan>>;
