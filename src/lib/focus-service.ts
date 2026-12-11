import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { DomainError } from "@/lib/domain-error";
import { serializableTransaction } from "@/lib/serializable-transaction";
import { calendarRange, localDateAt, shiftLocalDate } from "@/lib/calendar-date";
import { localClock } from "@/lib/ai/daily-overview-model";
import { getPersonalTaskPriorities } from "@/lib/task-intelligence-service";
import { priorityWhy } from "@/lib/task-priority-format";
import { TaskIntelligenceUnavailableError } from "@/lib/intelligence-client";
import { excerpt } from "@/lib/knowledge-model";
import {
  elapsedSeconds, focusInsights, INSIGHT_WINDOW_DAYS, isStale, localHourAt, OPEN_FOCUS_STATUSES, remainingSeconds, transition,
  type FocusAction, type FocusOutcome, type FocusStatus,
} from "@/lib/focus-model";
import type { FocusHistoryQuery, FocusStartInput } from "@/lib/focus-validation";

/**
 * Focus Mode (PR 3, Feature D): the only reader and writer of `FocusSession`. Every query carries `userId`; an
 * action reads `{ id, userId }` first and writes by that id inside one Serializable transaction (rules 2 and 4).
 * At most one open session per user — the partial unique index `FocusSession_one_open_per_user` holds that even
 * against a race, and the loser is answered 409, not 500.
 *
 * Nothing here completes a task. Finishing records what the user said happened; the screen then asks whether to
 * mark the task complete and, only on a yes, calls the task's own endpoint.
 */
const OPEN = { in: [...OPEN_FOCUS_STATUSES] };
const sessionSelect = {
  id: true, status: true, plannedMinutes: true, breakMinutes: true, startedAt: true, pausedAt: true, pausedSeconds: true,
  endedAt: true, focusedSeconds: true, outcome: true, distractions: true, note: true,
  task: { select: { id: true, title: true, description: true, status: true, dueDate: true, remainingDurationMinutes: true } },
} satisfies Prisma.FocusSessionSelect;
type SessionRow = Prisma.FocusSessionGetPayload<{ select: typeof sessionSelect }>;

const notFound = () => new DomainError(404, "FOCUS_NOT_FOUND", "That focus session was not found.");
const running = () => new DomainError(409, "FOCUS_RUNNING", "A focus session is already running. Finish or abandon it first.");

function serialize(row: SessionRow, now: Date) {
  const timer = { ...row, status: row.status as FocusStatus };
  const open = row.status === "ACTIVE" || row.status === "PAUSED";
  return {
    id: row.id, status: row.status as FocusStatus, plannedMinutes: row.plannedMinutes, breakMinutes: row.breakMinutes,
    startedAt: row.startedAt.toISOString(), pausedAt: row.pausedAt?.toISOString() ?? null, pausedSeconds: row.pausedSeconds,
    endedAt: row.endedAt?.toISOString() ?? null, focusedSeconds: row.focusedSeconds, outcome: row.outcome as FocusOutcome | null,
    distractions: row.distractions, note: row.note,
    elapsedSeconds: open ? elapsedSeconds(timer, now) : row.focusedSeconds,
    remainingSeconds: open ? remainingSeconds(timer, now) : null,
    stale: open && isStale(timer, now),
    task: row.task ? {
      id: row.task.id, title: row.task.title, status: row.task.status,
      description: row.task.description ? excerpt(row.task.description, 400) : null,
      dueDate: row.task.dueDate?.toISOString().slice(0, 10) ?? null, remainingMinutes: row.task.remainingDurationMinutes,
    } : null,
  };
}
export type FocusSessionDto = ReturnType<typeof serialize>;

/** The open session, if any, as of the server's clock (the screen offsets its own clock by `serverNow`). */
export async function getCurrentFocus(userId: string, now = new Date()) {
  const row = await prisma.focusSession.findFirst({ where: { userId, status: OPEN }, select: sessionSelect });
  return { current: row ? serialize(row, now) : null, serverNow: now.toISOString() };
}

export async function startFocus(userId: string, input: FocusStartInput, now = new Date()) {
  try {
    const row = await serializableTransaction(async (tx) => {
      const open = await tx.focusSession.findFirst({ where: { userId, status: OPEN }, select: { id: true, status: true, startedAt: true, pausedAt: true, pausedSeconds: true, plannedMinutes: true, distractions: true } });
      if (open) {
        const timer = { ...open, status: open.status as FocusStatus };
        if (!isStale(timer, now)) throw running();
        // A stale session cannot be counted: starting anew records it as interrupted (the screen said so first).
        const result = transition(timer, { action: "interrupt" }, now);
        if (result.ok) await tx.focusSession.update({ where: { id: open.id }, data: result.update });
      }
      if (input.taskId) {
        const task = await tx.task.findFirst({ where: { id: input.taskId, userId }, select: { status: true } });
        if (!task) throw new DomainError(404, "TASK_NOT_FOUND", "That task was not found.");
        if (task.status === "COMPLETED") throw new DomainError(409, "TASK_COMPLETED", "That task is already complete.");
      }
      return tx.focusSession.create({
        data: { userId, taskId: input.taskId, plannedMinutes: input.plannedMinutes, breakMinutes: input.breakMinutes, startedAt: now },
        select: sessionSelect,
      });
    });
    return { session: serialize(row, now), serverNow: now.toISOString() };
  } catch (error) {
    // Two starts at once: the partial unique index lets one through.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw running();
    throw error;
  }
}

export async function actOnFocus(userId: string, sessionId: string, action: FocusAction, now = new Date()) {
  const row = await serializableTransaction(async (tx) => {
    const session = await tx.focusSession.findFirst({ where: { id: sessionId, userId }, select: { id: true, status: true, startedAt: true, pausedAt: true, pausedSeconds: true, plannedMinutes: true, distractions: true } });
    if (!session) throw notFound();
    const result = transition({ ...session, status: session.status as FocusStatus }, action, now);
    if (!result.ok) throw new DomainError(result.status, result.code, result.message);
    return tx.focusSession.update({ where: { id: session.id }, data: result.update, select: sessionSelect });
  });
  const session = serialize(row, now);
  return {
    session, serverNow: now.toISOString(),
    // Only a question for the screen to ask: the task is not changed here.
    askToCompleteTask: action.action === "finish" && action.outcome === "TASK_DONE" && session.task !== null && session.task.status !== "COMPLETED",
  };
}

/** Past sessions, newest first, a page at a time, and the last four weeks' insights. */
export async function getFocusHistory(userId: string, query: FocusHistoryQuery, timeZone: string, now = new Date()) {
  const since = new Date(now.getTime() - INSIGHT_WINDOW_DAYS * 86_400_000);
  const [rows, total, window] = await Promise.all([
    prisma.focusSession.findMany({ where: { userId, status: { notIn: [...OPEN_FOCUS_STATUSES] } }, select: sessionSelect, orderBy: [{ startedAt: "desc" }, { id: "desc" }], skip: (query.page - 1) * query.limit, take: query.limit }),
    prisma.focusSession.count({ where: { userId, status: { notIn: [...OPEN_FOCUS_STATUSES] } } }),
    // [userId, startedAt]: bounded by the window and a hard cap.
    prisma.focusSession.findMany({ where: { userId, startedAt: { gte: since } }, select: { status: true, startedAt: true, plannedMinutes: true, focusedSeconds: true, distractions: true, outcome: true }, orderBy: { startedAt: "desc" }, take: 500 }),
  ]);
  return {
    sessions: rows.map((row) => serialize(row, now)),
    total, page: query.page, limit: query.limit, hasMore: query.page * query.limit < total,
    insights: focusInsights(window.map((row) => ({
      status: row.status as FocusStatus, localHour: localHourAt(timeZone, row.startedAt), plannedMinutes: row.plannedMinutes,
      focusedSeconds: row.focusedSeconds, distractions: row.distractions, outcome: row.outcome as FocusOutcome | null,
    }))),
  };
}

/**
 * Michael's suggestion for what to focus on next: the top actionable task in the deterministic ranking (not the
 * one just worked on), with its reason, and how long until the next thing on today's calendar. No model is called.
 */
export async function nextFocusTask(userId: string, input: { excludeTaskId: string | null; timeZone: string; defaultMinutes: number }, now = new Date()) {
  const today = localDateAt(input.timeZone, now);
  const endOfToday = new Date(calendarRange(shiftLocalDate(today, 1), "day", input.timeZone).from);
  const nextEvent = await prisma.calendarEvent.findFirst({
    where: { userId, cancelledAt: null, startAt: { gt: now, lt: endOfToday } },
    select: { title: true, startAt: true, task: { select: { title: true } } }, orderBy: { startAt: "asc" },
  });
  const freeMinutes = nextEvent ? Math.floor((nextEvent.startAt.getTime() - now.getTime()) / 60_000) : null;
  const upNext = nextEvent ? { title: nextEvent.task?.title ?? nextEvent.title, at: localClock(nextEvent.startAt.toISOString(), input.timeZone), inMinutes: freeMinutes! } : null;
  let ranking;
  try { ranking = await getPersonalTaskPriorities(userId, input.timeZone, { page: 1, limit: 10 }); }
  catch (error) {
    if (!(error instanceof TaskIntelligenceUnavailableError)) throw error;
    return { task: null, reason: "Michael's ranking is unavailable right now. Choose a task yourself.", upNext, suggestedMinutes: null };
  }
  const pick = ranking.tasks.find((item) => item.actionable && item.task.id !== input.excludeTaskId);
  if (!pick) return { task: null, reason: ranking.tasks.length ? "Your other open tasks are waiting on something first." : "You have no other open tasks.", upNext, suggestedMinutes: null };
  const remaining = pick.task.remainingDurationMinutes ?? pick.task.estimatedDurationMinutes ?? null;
  const limits = [input.defaultMinutes, ...(remaining ? [remaining] : []), ...(freeMinutes !== null && freeMinutes >= 5 ? [freeMinutes] : [])];
  return {
    task: { id: pick.task.id, title: pick.task.title, dueDate: pick.task.dueDate, remainingMinutes: remaining },
    reason: priorityWhy(pick),
    upNext,
    suggestedMinutes: Math.max(5, Math.min(240, Math.round(Math.min(...limits) / 5) * 5)),
  };
}
