import "server-only";

/**
 * Loads Michael's PersonalContext (personal-context-model.ts): only the sections asked for, each through the
 * service that already owns that data (CLAUDE.md rule 7), each read bounded. Called by the get_my_context tool
 * after its session and entitlement check, with the profile that check loaded.
 *
 * Not cached as a whole (rule 9.3): it is read on a chat turn the user started, its hot parts are already cached
 * by their own services (task dashboard, availability, calendar, goals, habits), and one whole-context entry would
 * need every write path's invalidation for no measured gain.
 */
import { getPersonalContext } from "@/lib/account-service";
import { getAvailability, listCalendarEvents } from "@/lib/calendar-service";
import { calendarRange, localDateAt, shiftLocalDate } from "@/lib/calendar-date";
import { getWeeklyReviewSummary } from "@/lib/daily-review-service";
import { listGoals } from "@/lib/goal-service";
import { listHabits } from "@/lib/habit-service";
import { buildPersonalContext, CONTEXT_LIMITS, contextSections, type PersonalContext, type PersonalContextInput, type PersonalContextSection } from "@/lib/personal-context-model";
import { getTaskDashboardData } from "@/lib/task-service";
import { knowledgeForAssistant } from "@/lib/knowledge-service";
import type { KnowledgeSensitivity } from "@/lib/knowledge-model";

type ContextProfile = NonNullable<PersonalContextInput["profile"]> & { preferredName: string; timeZone: string };
type DashboardEntry = { task: { title: string; priority: "LOW" | "MEDIUM" | "HIGH"; status: string; dueDate: string | null; remainingDurationMinutes: number | null } };

const taskRows = (entries: readonly DashboardEntry[]) => entries.map(({ task }) => task);

/**
 * `knowledge.about` is what the question is about (the user's words), used only to choose Knowledge Hub entries;
 * `knowledge.allowed` the sensitivity levels the active provider may receive.
 */
export async function getAssistantPersonalContext(
  userId: string, profile: ContextProfile, requested: readonly PersonalContextSection[] | null, now = new Date(),
  knowledge: { about: string | null; allowed: readonly KnowledgeSensitivity[] } = { about: null, allowed: ["STANDARD"] },
): Promise<PersonalContext> {
  const sections = contextSections(requested);
  const wants = (section: PersonalContextSection) => sections.includes(section);
  const timeZone = profile.timeZone;
  const today = localDateAt(timeZone, now);
  const calendarTo = shiftLocalDate(today, CONTEXT_LIMITS.calendarDays);
  const recentFrom = shiftLocalDate(today, -CONTEXT_LIMITS.recentDays);

  const [about, availability, goals, tasks, habits, calendar, recent, notes] = await Promise.all([
    wants("about") ? getPersonalContext(userId) : null,
    wants("availability") ? getAvailability(userId) : null,
    wants("goals") ? listGoals(userId, { status: "ACTIVE", sort: "targetDate", limit: CONTEXT_LIMITS.goals }) : null,
    wants("tasks") ? getTaskDashboardData(userId, timeZone, today) : null,
    wants("habits") ? listHabits(userId, timeZone, { status: "ACTIVE", limit: CONTEXT_LIMITS.habits }) : null,
    // Seven local days from the start of today; listCalendarEvents reads only that range.
    wants("calendar") ? listCalendarEvents(userId, calendarRange(today, "day", timeZone).from, calendarRange(calendarTo, "day", timeZone).from) : null,
    // The seven days before today, as the Daily Review counts them.
    wants("recent") ? getWeeklyReviewSummary(userId, timeZone, recentFrom) : null,
    wants("knowledge") ? knowledgeForAssistant(userId, { about: knowledge.about, allowed: knowledge.allowed, timeZone, now }) : null,
  ]);

  return buildPersonalContext({
    now, timeZone, sections,
    ...(about ? { about: { preferredName: profile.preferredName, summary: about.summary, updatedAt: about.updatedAt } } : {}),
    ...(wants("priorities") || wants("routine") ? { profile } : {}),
    ...(availability ? { availability: { windows: availability.windows } } : {}),
    ...(goals ? { goals: { total: goals.total, goals: goals.goals } } : {}),
    ...(tasks ? {
      tasks: {
        summary: { outstanding: tasks.summary.outstanding, overdue: tasks.summary.overdue, dueToday: tasks.summary.dueToday },
        overdue: taskRows(tasks.sections.overdue), today: taskRows(tasks.sections.today),
        upcoming: taskRows(tasks.sections.upcoming), undated: taskRows(tasks.sections.backlog),
      },
    } : {}),
    ...(habits ? { habits: { total: habits.total, habits: habits.habits } } : {}),
    ...(calendar ? { calendar: { from: today, to: shiftLocalDate(calendarTo, -1), events: calendar.events } } : {}),
    ...(recent ? { recent: { from: recentFrom, to: shiftLocalDate(today, -1), ...recent } } : {}),
    ...(notes ? { knowledge: notes } : {}),
  });
}
