import "server-only";

import { headers } from "next/headers";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { getProfileForUser } from "@/lib/profile-service";
import { getTaskDashboardData, listTasks } from "@/lib/task-service";
import { getGoalDashboardData, listGoals } from "@/lib/goal-service";
import { getHabitDashboardData, listHabits } from "@/lib/habit-service";
import { getAvailability, listCalendarEvents } from "@/lib/calendar-service";
import { calendarRange, localDateAt, shiftLocalDate } from "@/lib/calendar-date";
import { requireOrganizationPermission } from "@/lib/organization-authorization";
import { hasOrganizationPermission } from "@/lib/organization-permissions";
import { getOrganization, listOrganizationMembers } from "@/lib/organization-service";
import { toolResultWithClientPayload, type AIAgentContext, type AIToolDeclaration } from "@/lib/ai/types";
import { createPlanProposal, PlanningWorkflowError } from "@/lib/planning-service";
import { getDailyReviewData } from "@/lib/daily-review-service";
import { getProjectDeliveryRisk } from "@/lib/delivery-risk-service";
import { getProjectExecutionMetrics } from "@/lib/execution-metrics-service";
import { getTaskDependencyAnalysis } from "@/lib/dependency-analysis-service";
import { listProjects } from "@/lib/organization-structure-service";
import { listWorkTasks } from "@/lib/work-task-service";
import { workTaskListQuerySchema } from "@/lib/work-task-validation";
import { dailyReviewDateSchema } from "@/lib/daily-review-validation";
import { hasProductPermission } from "@/lib/product-authorization";
import { buildDraft, type DraftKind } from "@/lib/ai/draft-model";
import { calendarEventsForModel, localMoment, membersForModel, planNotMadeForModel, proposalForModel, sessionsForModel } from "@/lib/ai/tool-results";
import { buildDailyOverview } from "@/lib/ai/daily-overview-model";
import { briefingForModel, dueTodayPlanning, morningBriefing } from "@/lib/morning-briefing-model";
import { getBriefingSources } from "@/lib/morning-briefing-service";
import { getPersonalTaskPriorities, getWorkTaskPriorities } from "@/lib/task-intelligence-service";
import { priorityBreakdown, priorityWhy, type RankedPriority } from "@/lib/task-priority-format";
import { getAIConfiguration } from "@/lib/ai/config";
import { memoriesForAssistant, ORGANIZATION_MEMORY_CLOCK } from "@/lib/memory-service";
import { MEMORY_QUERY_MAX, sensitivitiesForProvider } from "@/lib/memory-validation";
import { effectiveTimeZone } from "@/lib/time-zone";
import { PERSONAL_CONTEXT_SECTIONS } from "@/lib/personal-context-model";
import { getAssistantPersonalContext } from "@/lib/personal-context-service";
import toolDeclarationFile from "../../../shared/ai/tool-declarations.json";
import { getGoalForecasts } from "@/lib/goal-forecast-service";
import { forecastForModel } from "@/lib/goal-forecast-model";

const taskInput = z.object({ view: z.enum(["pending", "overdue", "completed", "all"]).optional() }).strict();
const goalInput = z.object({ status: z.enum(["ACTIVE", "COMPLETED", "ARCHIVED"]).optional() }).strict();
const habitInput = z.object({}).strict();
const calendarInput = z.object({ fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
const planningInput = z.object({ fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict();
const reviewInput = z.object({ reviewDate: dailyReviewDateSchema.optional() }).strict();
const contextInput = z.object({
  sections: z.array(z.enum(PERSONAL_CONTEXT_SECTIONS)).min(1).max(PERSONAL_CONTEXT_SECTIONS.length).optional(),
  about: z.string().trim().max(200).nullish(),
}).strict();
// Draft tool inputs are deliberately permissive about completeness: the model
// passes whatever the user actually said, and the server decides what is still
// missing. They are strict about shape so an unknown field is a tool error
// rather than a silently dropped value.
const draftTaskInput = z.object({
  title: z.string().trim().max(400).optional(),
  description: z.string().trim().max(5000).optional(),
  priority: z.string().trim().max(40).optional(),
  dueDate: z.string().trim().max(40).optional(),
  estimatedDurationMinutes: z.union([z.number(), z.string().trim().max(20)]).optional(),
  repeat: z.string().trim().max(40).optional(),
  reminderDate: z.string().trim().max(40).optional(),
  reminderTime: z.string().trim().max(20).optional(),
}).strict();
const draftGoalInput = z.object({
  title: z.string().trim().max(400).optional(),
  description: z.string().trim().max(5000).optional(),
  category: z.string().trim().max(200).optional(),
  targetDate: z.string().trim().max(40).optional(),
  progress: z.union([z.number(), z.string().trim().max(20)]).optional(),
}).strict();
const draftHabitInput = z.object({
  title: z.string().trim().max(400).optional(),
  description: z.string().trim().max(2000).optional(),
  frequency: z.string().trim().max(40).optional(),
  weekdays: z.array(z.union([z.number(), z.string().trim().max(10)])).max(14).optional(),
  startTime: z.string().trim().max(20).optional(),
  endTime: z.string().trim().max(20).optional(),
}).strict();
const draftEventInput = z.object({
  title: z.string().trim().max(400).optional(),
  description: z.string().trim().max(5000).optional(),
  eventType: z.string().trim().max(40).optional(),
  date: z.string().trim().max(40).optional(),
  startTime: z.string().trim().max(20).optional(),
  endTime: z.string().trim().max(20).optional(),
}).strict();
// Models often send null for a field they leave empty; for these tools null means
// "not given" (buildDraft drops it), so it is accepted rather than failing the call.
const draftMemoryInput = z.object({
  content: z.string().trim().max(1000).nullish(),
  sensitivity: z.string().trim().max(40).nullish(),
  keepUntil: z.string().trim().max(40).nullish(),
}).strict();
const memoryLookupInput = z.object({ about: z.string().trim().max(MEMORY_QUERY_MAX).nullish() }).strict();
/** Michael reads only what the active provider may receive: never SENSITIVE, PERSONAL only on a paid or local one. */
function memorySensitivities() {
  return sensitivitiesForProvider(getAIConfiguration().dataTier);
}
/**
 * The tool result for a memory draft: as for record drafts, the values go to the client, not back to the
 * model as saved. What the model should say next is the declaration's guidance, added by the engine.
 */
function memoryDraftResult(draft: ReturnType<typeof buildDraft>) {
  return toolResultWithClientPayload({
    saved: false,
    kind: draft.kind,
    draftPresentedToUser: true,
    missingRequiredDetails: draft.missing,
    readyToSave: draft.ready,
  }, draft);
}
// Resource identifiers only. Organization and user identity never appear here;
// they come from server-resolved context.
const projectScopedInput = z.object({ projectId: z.string().trim().min(1).max(128) }).strict();
const taskScopedInput = z.object({ taskId: z.string().trim().min(1).max(128) }).strict();
const projectSearchInput = z.object({ search: z.string().trim().max(120).default("") }).strict();
const workTaskSearchInput = z.object({ search: z.string().trim().max(120).default(""), projectId: z.string().trim().min(1).max(128).optional() }).strict();
/** A calendar date as YYYY-MM-DD, whether it arrives as a Date or (from the cache) as an ISO string. */
function dateOnly(value: Date | string | null | undefined) {
  return value ? new Date(value).toISOString().slice(0, 10) : null;
}
/**
 * Models often pass a project's name where its id belongs. Resolve it the way a
 * person would: an id the caller can see is used as is; otherwise exactly one
 * visible project with that name (ignoring case) stands in. Anything else is
 * passed through and fails as an unknown project. Visibility comes from
 * `listProjects`, so a name never resolves to a project the caller cannot see.
 */
async function resolveProjectReference(organizationId: string, userId: string, reference: string) {
  const { projects } = await listProjects(organizationId, userId, { status: "ALL", search: reference, page: 1, limit: 10 });
  if (projects.some((project) => project.id === reference)) return reference;
  const named = projects.filter((project) => project.name.trim().toLowerCase() === reference.trim().toLowerCase());
  return named.length === 1 ? named[0]!.id : reference;
}
/** Lookups return at most this many rows: enough to pick one by name, small enough for model context. */
const LOOKUP_LIMIT = 20;
/** Michael reads the top of the ranking: enough to advise on, small enough for model context. */
const PRIORITY_TOOL_LIMIT = 10;
const workPrioritiesInput = z.object({ scope: z.enum(["mine", "visible"]).optional() }).strict();

/**
 * One ranked task as Michael sees it. Every number and reason is the
 * intelligence service's, formatted by task-priority-format.ts; the tool adds
 * no arithmetic, so the figure-containment guard can hold Michael to it.
 */
function priorityForModel(item: RankedPriority & { task: { title: string; status: string; priority: string; dueDate: string | null } }) {
  return {
    rank: item.rank,
    title: item.task.title,
    status: item.task.status,
    priority: item.task.priority,
    dueDate: item.task.dueDate,
    score: item.score,
    readyToStart: item.actionable,
    why: priorityWhy(item),
    components: priorityBreakdown(item),
  };
}

// One definition of what each tool is called, says and accepts, read by both
// AI runtimes (this one and services/intelligence) so the model sees identical
// tools whichever engine runs the turn. Edit the JSON, never a copy of it.
const declarations: Record<string, AIToolDeclaration> = Object.fromEntries(
  toolDeclarationFile.tools.map(({ name, description, parameters }) => [name, { name, description, parameters } as AIToolDeclaration]),
);

type ToolContext = AIAgentContext & { now?: Date };
type ToolDefinition = {
  declaration: AIToolDeclaration;
  schema: z.ZodType;
  execute: (context: ToolContext, input: unknown) => Promise<unknown>;
};

async function verifyLifestyleContext(userId: string) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || session.user.id !== userId) throw new Error("TOOL_FORBIDDEN");
  if (!(await hasProductPermission(userId, "LIFESTYLE_OS_ACCESS"))) throw new Error("TOOL_FORBIDDEN");
  const profile = await getProfileForUser(userId);
  if (!profile?.onboardingCompleted) throw new Error("TOOL_FORBIDDEN");
  return profile;
}

const lifestyleTools: ToolDefinition[] = [
  {
    declaration: declarations.get_my_tasks!, schema: taskInput,
    execute: async (context, raw) => {
      const profile = await verifyLifestyleContext(context.userId);
      const args = taskInput.parse(raw);
      const data = await listTasks(context.userId, profile.timeZone, { view: args.view ?? "pending", sort: "dueDate", page: 1, limit: 12 });
      return { timeZone: profile.timeZone, tasks: data.tasks.map(({ title, description, status, priority, dueDate, remainingDurationMinutes, estimatedDurationMinutes, recurrence }) => ({ title, description, status, priority, dueDate, remainingDurationMinutes, estimatedDurationMinutes, repeats: recurrence?.active ? recurrence.label : null })) };
    },
  },
  {
    declaration: declarations.get_my_goals!, schema: goalInput,
    execute: async (context, raw) => {
      await verifyLifestyleContext(context.userId);
      const args = goalInput.parse(raw);
      const data = await listGoals(context.userId, { status: args.status, sort: "targetDate", limit: 12 });
      const goals = data.goals.slice(0, 12);
      // PR 3, Feature A: each active goal's deterministic forecast, so Michael explains figures it was given and
      // never estimates a pace or a date himself (figure containment holds him to these).
      const forecasts = await getGoalForecasts(context.userId, goals.filter((goal) => goal.status === "ACTIVE").map(({ id }) => id));
      return { goals: goals.map(({ id, title, description, category, status, progress, targetDate, milestoneCount, completedMilestoneCount }) => ({ title, description, category, status, progress, targetDate, milestoneCount, completedMilestoneCount, forecast: forecastForModel(forecasts.get(id)) })) };
    },
  },
  {
    declaration: declarations.get_my_habits!, schema: habitInput,
    execute: async (context, raw) => {
      const profile = await verifyLifestyleContext(context.userId);
      habitInput.parse(raw);
      const { habits } = await listHabits(context.userId, effectiveTimeZone(profile.timeZone), { status: "ACTIVE", limit: 12 });
      return { habits: habits.slice(0, 12).map(({ title, description, frequency, weekdays, startTime, endTime, todayScheduled, completedToday, currentStreak, bestStreak, completionPercentage, eligibleDays, completedDays }) => ({ title, description, frequency, weekdays, time: startTime ? (endTime ? `${startTime}–${endTime}` : startTime) : "any time", todayScheduled, completedToday, currentStreak, bestStreak, completionPercentage, eligibleDays, completedDays })) };
    },
  },
  {
    // What the user has saved about themselves and their life: the PersonalContext
    // contract (personal-context-model.ts), under the same session re-check as every
    // tool. Only the sections asked for are read; no email, id or location. The
    // model may read it, never write it.
    declaration: declarations.get_my_context!, schema: contextInput,
    execute: async (context, raw) => {
      const profile = await verifyLifestyleContext(context.userId);
      const { sections, about } = contextInput.parse(raw);
      return getAssistantPersonalContext(context.userId, profile, sections ?? null, context.now ?? new Date(), { about: about ?? null, allowed: memorySensitivities() });
    },
  },
  {
    declaration: declarations.get_my_calendar!, schema: calendarInput,
    execute: async (context, raw) => {
      const profile = await verifyLifestyleContext(context.userId);
      const args = calendarInput.parse(raw);
      if ((args.fromDate && !args.toDate) || (!args.fromDate && args.toDate)) throw new Error("TOOL_INVALID_ARGUMENTS");
      const fromDate = args.fromDate ?? localDateAt(profile.timeZone, context.now ?? new Date());
      const toDate = args.toDate ?? shiftLocalDate(fromDate, 6);
      if (fromDate > toDate || (Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86_400_000 > 13) throw new Error("TOOL_INVALID_ARGUMENTS");
      const range = calendarRange(fromDate, "day", profile.timeZone);
      const endRange = calendarRange(shiftLocalDate(toDate, 1), "day", profile.timeZone);
      const [calendar, availability] = await Promise.all([
        listCalendarEvents(context.userId, range.from, endRange.from),
        getAvailability(context.userId),
      ]);
      return {
        timeZone: profile.timeZone, fromDate, toDate,
        // Each event's date and time on the user's clock, never a UTC instant to convert.
        events: calendarEventsForModel(calendar.events, effectiveTimeZone(profile.timeZone)),
        truncated: calendar.truncated || calendar.events.length > 100,
        availability: { configured: availability.configured, windows: availability.windows.slice(0, 50).map(({ weekday, startTime, endTime, timeZone, active }) => ({ weekday, startTime, endTime, timeZone, active })) },
      };
    },
  },
  {
    declaration: declarations.get_daily_overview!, schema: habitInput,
    // The day as items — routine, timed schedule, tasks, goals, habits — not
    // just counts: "what's my routine today" needs the things themselves.
    // Shaping and time formatting live in daily-overview-model.ts (tested).
    execute: async (context, raw) => {
      const profile = await verifyLifestyleContext(context.userId);
      habitInput.parse(raw);
      const today = localDateAt(profile.timeZone, context.now ?? new Date());
      const dayRange = calendarRange(today, "day", profile.timeZone);
      const [taskData, goalData, habitData, calendar, goals, habits, briefingSources] = await Promise.all([
        getTaskDashboardData(context.userId, profile.timeZone, today),
        getGoalDashboardData(context.userId, profile.timeZone),
        getHabitDashboardData(context.userId, profile.timeZone),
        listCalendarEvents(context.userId, dayRange.from, dayRange.to),
        // Bounded reads: the overview lists at most 10 goals, and today's habits come from the active ones.
        listGoals(context.userId, { status: "ACTIVE", sort: "targetDate", limit: 10 }),
        listHabits(context.userId, profile.timeZone, { status: "ACTIVE", limit: 50 }),
        getBriefingSources(context.userId, today),
      ]);
      // The same briefing My Day shows (morning-briefing-model.ts), as words with times already on the user's clock.
      const briefing = morningBriefing({
        now: (context.now ?? new Date()).toISOString(), today, timeZone: profile.timeZone,
        events: calendar.events,
        dueToday: dueTodayPlanning(Object.values(taskData.sections).flat(), calendar.events, today),
        milestones: briefingSources.milestones,
        goals: goals.goals,
        inbox: briefingSources.inbox,
      });
      return { ...buildDailyOverview({
        localDate: today,
        timeZone: profile.timeZone,
        profile,
        counts: { tasks: taskData.summary, goals: goalData.summary, habits: habitData.summary },
        tasks: {
          today: taskData.sections.today,
          overdue: taskData.sections.overdue,
          upcoming: taskData.sections.upcoming,
          unscheduled: taskData.sections.backlog,
          completedToday: taskData.dailyTasks.filter((entry) => entry.completionAtSelectedDate).map((entry) => ({ title: entry.task.title, completedAt: entry.completionAtSelectedDate })),
        },
        events: calendar.events,
        goals: goals.goals,
        habits: habits.habits,
      }), briefing: briefingForModel(briefing) };
    },
  },
  {
    declaration: declarations.get_daily_review!, schema: reviewInput,
    execute: async (context, raw) => {
      const profile = await verifyLifestyleContext(context.userId);
      const args = reviewInput.parse(raw);
      const reviewDate = args.reviewDate ?? localDateAt(profile.timeZone, context.now ?? new Date());
      const review = await getDailyReviewData(context.userId, profile.timeZone, reviewDate);
      return {
        date: review.date,
        timeZone: review.timeZone,
        overview: review.overview,
        // Times on the user's clock, never UTC instants: Michael may state only times a tool gave him (E6).
        plannedTasks: review.plannedTasks.slice(0, 30).map(({ task, statusAtSelectedDate, dueDateAtSelectedDate, plannedIntervals }) => ({ title: task.title, description: task.description, priority: task.priority, status: statusAtSelectedDate, dueDate: dueDateAtSelectedDate, plannedSessions: sessionsForModel(plannedIntervals, review.timeZone) })),
        completedCycles: review.completedTasks.slice(0, 40).map(({ task, completedAt }) => ({ title: task.title, completedAt: localMoment(completedAt, review.timeZone) })),
        unfinishedTasks: review.missedTasks.slice(0, 30).map(({ task, statusAtSelectedDate, overdueAtSelectedDate, intentionallySkipped }) => ({ title: task.title, status: statusAtSelectedDate, overdue: overdueAtSelectedDate, intentionallySkipped })),
        time: review.time,
        weekly: { planned: review.weekly.planned, completed: review.weekly.completed, completionPercent: review.weekly.completionPercent, incomplete: review.weekly.incomplete, rescheduled: review.weekly.rescheduled, consistencyDays: review.weekly.consistencyDays, actualTrackedMinutes: review.weekly.actualTrackedMinutes },
      };
    },
  },
  {
    declaration: declarations.get_task_priorities!, schema: habitInput,
    execute: async (context, raw) => {
      const profile = await verifyLifestyleContext(context.userId);
      habitInput.parse(raw);
      const result = await getPersonalTaskPriorities(context.userId, profile.timeZone, { page: 1, limit: PRIORITY_TOOL_LIMIT });
      return {
        asOfDate: result.asOfDate, timeZone: result.timeZone, openTasks: result.openTasks, rankedTasks: result.total,
        showing: result.tasks.length,
        tasks: result.tasks.map(priorityForModel),
      };
    },
  },
  {
    // The user's own memories, filtered by owner, expiry and sensitivity in
    // SQL and ranked for the question by the intelligence service.
    declaration: declarations.get_my_memories!, schema: memoryLookupInput,
    execute: async (context, raw) => {
      const profile = await verifyLifestyleContext(context.userId);
      const { about } = memoryLookupInput.parse(raw);
      const owner = { kind: "user" as const, userId: context.userId, timeZone: effectiveTimeZone(profile.timeZone) };
      return memoriesForAssistant(owner, { query: about ?? null, allowed: memorySensitivities() });
    },
  },
  {
    declaration: declarations.draft_memory!, schema: draftMemoryInput,
    execute: async (context, raw) => {
      const profile = await verifyLifestyleContext(context.userId);
      const proposed = draftMemoryInput.parse(raw) as Record<string, unknown>;
      return memoryDraftResult(buildDraft("memory", proposed, effectiveTimeZone(profile.timeZone)));
    },
  },
  // Draft tools. These re-verify session identity and the LifestyleOS
  // entitlement like every other tool, but deliberately perform no write and
  // call no domain service: they return an unsaved proposal only. The write
  // happens when the user presses Save in the chat, which posts the reviewed
  // form to the same endpoint the Tasks/Goals/Habits/Calendar screens use,
  // under the user's own session. No route accepts a model-authored payload.
  ...([
    ["task", "draft_task", draftTaskInput],
    ["goal", "draft_goal", draftGoalInput],
    ["habit", "draft_habit", draftHabitInput],
    ["calendarEvent", "draft_calendar_event", draftEventInput],
  ] as const).map(([kind, toolName, schema]): ToolDefinition => ({
    declaration: declarations[toolName]!, schema,
    execute: async (context, raw) => {
      const profile = await verifyLifestyleContext(context.userId);
      const proposed = schema.parse(raw) as Record<string, unknown>;
      const draft = buildDraft(kind as DraftKind, proposed, profile.timeZone);
      // The model is told only what it must still ask for (the engine adds the
      // declared next step). The field values go
      // to the client as a payload so the model cannot restate them as saved,
      // and `saved: false` is repeated here because that is the fact it most
      // reliably gets wrong.
      return toolResultWithClientPayload({
        saved: false,
        kind: draft.kind,
        draftPresentedToUser: true,
        missingRequiredDetails: draft.missing,
        readyToSave: draft.ready,
      }, draft);
    },
  })),
  {
    declaration: declarations.prepare_schedule_proposal!, schema: planningInput,
    execute: async (context, raw) => {
      const profile = await verifyLifestyleContext(context.userId);
      const { fromDate, toDate } = planningInput.parse(raw);
      const timeZone = effectiveTimeZone(profile.timeZone);
      let proposal;
      try { proposal = await createPlanProposal(context.userId, fromDate, toDate); }
      catch (error) {
        // A plan the planner could not make (bad range, timeout, planner down) is explained,
        // so Michael says why instead of improvising a schedule of his own.
        if (error instanceof PlanningWorkflowError) return planNotMadeForModel(error.code, error.message);
        throw error;
      }
      // Times on the user's clock and the planner's reasons; the signed approval capability
      // and internal task and session ids stay in the client payload only.
      return toolResultWithClientPayload(proposalForModel(proposal, timeZone), proposal);
    },
  },
];

/** The names of the LifestyleOS tools, so the UI can list exactly what Michael is able to read. */
export const LIFESTYLE_TOOL_NAMES: readonly string[] = lifestyleTools.map((tool) => tool.declaration.name);

export async function getAITools(context: ToolContext): Promise<ToolDefinition[]> {
  if (context.product === "lifestyle") return lifestyleTools;
  if (!context.organizationId) throw new Error("TOOL_FORBIDDEN");
  const { membership, managerScope } = await requireOrganizationPermission(context.organizationId, "organization.read");
  const organizationTools: ToolDefinition[] = [{
    declaration: declarations.get_organization_overview!, schema: habitInput,
    execute: async () => {
      const authorized = await requireOrganizationPermission(context.organizationId!, "organization.read");
      const organization = await getOrganization(context.organizationId!, authorized.membership.id);
      return {
        name: organization.name,
        slug: organization.slug,
        policy: organization.policy,
        membership: { role: organization.membership.role, status: organization.membership.status },
      };
    },
  }];
  if (hasOrganizationPermission(membership.role, managerScope, "members.list")) organizationTools.push({
    declaration: declarations.get_organization_members!, schema: habitInput,
    execute: async () => {
      await requireOrganizationPermission(context.organizationId!, "members.list");
      // Names and roles only: an email never reaches the engine or the model (§10.3).
      return { members: membersForModel(await listOrganizationMembers(context.organizationId!)) };
    },
  });
  // W7 execution intelligence. Each re-verifies session identity and WorkOS
  // entitlement through requireOrganizationPermission, takes the organization
  // from server context, calls a domain service rather than prisma, and does no
  // arithmetic of its own: the service's numbers are returned unchanged.
  // Offer a tool only to a role that holds the permission its executor checks
  // (as members.list above): one it would always refuse is a failed lookup for
  // the user and a wasted model step. Each executor still re-checks.
  const canListProjects = hasOrganizationPermission(membership.role, managerScope, "projects.list");
  const canListWorkTasks = hasOrganizationPermission(membership.role, managerScope, "workTasks.list");
  // Name lookups: the W7 tools take ids, and a user names a project or task.
  // Both call the list services, which apply the caller's visibility (a member
  // sees only their projects and tasks) and are paginated and cached.
  if (canListProjects) organizationTools.push({
    declaration: declarations.find_projects!, schema: projectSearchInput,
    execute: async (toolContext, raw) => {
      const authorized = await requireOrganizationPermission(toolContext.organizationId!, "projects.list");
      const { search } = projectSearchInput.parse(raw);
      const result = await listProjects(toolContext.organizationId!, authorized.user.id, { status: "ALL", search, page: 1, limit: LOOKUP_LIMIT });
      return {
        projects: result.projects.map(({ id, name, status, priority, startDate, targetEndDate }) => ({ id, name, status, priority, startDate: dateOnly(startDate), targetEndDate: dateOnly(targetEndDate) })),
        total: result.total,
      };
    },
  });
  if (canListWorkTasks) organizationTools.push({
    declaration: declarations.find_work_tasks!, schema: workTaskSearchInput,
    execute: async (toolContext, raw) => {
      const authorized = await requireOrganizationPermission(toolContext.organizationId!, "workTasks.list");
      const { search, projectId } = workTaskSearchInput.parse(raw);
      const project = projectId ? await resolveProjectReference(toolContext.organizationId!, authorized.user.id, projectId) : undefined;
      const query = workTaskListQuerySchema.parse({ search, ...(project ? { projectId: project } : {}), limit: LOOKUP_LIMIT });
      const result = await listWorkTasks(toolContext.organizationId!, authorized.user.id, query);
      return {
        tasks: result.tasks.map(({ id, title, status, priority, dueDate, project }) => ({ id, title, status, priority, dueDate, project: project ? { id: project.id, name: project.name } : null })),
        total: result.total,
      };
    },
  });
  if (canListProjects) organizationTools.push({
    declaration: declarations.get_project_delivery_risk!, schema: projectScopedInput,
    execute: async (toolContext, raw) => {
      const authorized = await requireOrganizationPermission(toolContext.organizationId!, "projects.list");
      const { projectId } = projectScopedInput.parse(raw);
      const resolved = await resolveProjectReference(toolContext.organizationId!, authorized.user.id, projectId);
      return getProjectDeliveryRisk(toolContext.organizationId!, resolved, authorized.user.id);
    },
  });
  if (canListProjects) organizationTools.push({
    declaration: declarations.get_project_execution_metrics!, schema: projectScopedInput,
    execute: async (toolContext, raw) => {
      const authorized = await requireOrganizationPermission(toolContext.organizationId!, "projects.list");
      const { projectId } = projectScopedInput.parse(raw);
      const resolved = await resolveProjectReference(toolContext.organizationId!, authorized.user.id, projectId);
      return getProjectExecutionMetrics(toolContext.organizationId!, resolved, authorized.user.id);
    },
  });
  if (canListWorkTasks) organizationTools.push({
    declaration: declarations.get_task_dependency_analysis!, schema: taskScopedInput,
    execute: async (toolContext, raw) => {
      const authorized = await requireOrganizationPermission(toolContext.organizationId!, "workTasks.list");
      const { taskId } = taskScopedInput.parse(raw);
      return getTaskDependencyAnalysis(toolContext.organizationId!, taskId, authorized.user.id);
    },
  });
  if (canListWorkTasks) organizationTools.push({
    declaration: declarations.get_work_task_priorities!, schema: workPrioritiesInput,
    execute: async (toolContext, raw) => {
      const authorized = await requireOrganizationPermission(toolContext.organizationId!, "workTasks.list");
      const { scope } = workPrioritiesInput.parse(raw);
      const result = await getWorkTaskPriorities(toolContext.organizationId!, authorized.user.id, { page: 1, limit: PRIORITY_TOOL_LIMIT, scope: scope ?? "mine" });
      return {
        asOfDate: result.asOfDate, scope: result.scope, openTasks: result.openTasks, rankedTasks: result.total,
        showing: result.tasks.length,
        tasks: result.tasks.map((item) => ({ ...priorityForModel(item), project: item.task.project?.name ?? null })),
      };
    },
  });
  // Phase 5 memory. Every member may read the organization's memories; only a
  // role that may save one is offered the draft (its Save posts to a route
  // that checks the same permission again).
  organizationTools.push({
    declaration: declarations.get_organization_memories!, schema: memoryLookupInput,
    execute: async (toolContext, raw) => {
      const authorized = await requireOrganizationPermission(toolContext.organizationId!, "organization.read");
      const { about } = memoryLookupInput.parse(raw);
      const owner = { kind: "organization" as const, organizationId: toolContext.organizationId!, actorUserId: authorized.user.id, timeZone: ORGANIZATION_MEMORY_CLOCK };
      return memoriesForAssistant(owner, { query: about ?? null, allowed: memorySensitivities() });
    },
  });
  if (hasOrganizationPermission(membership.role, managerScope, "organizationMemory.manage")) organizationTools.push({
    declaration: declarations.draft_organization_memory!, schema: draftMemoryInput,
    execute: async (toolContext, raw) => {
      await requireOrganizationPermission(toolContext.organizationId!, "organizationMemory.manage");
      const proposed = draftMemoryInput.parse(raw) as Record<string, unknown>;
      return memoryDraftResult(buildDraft("organizationMemory", proposed, ORGANIZATION_MEMORY_CLOCK));
    },
  });
  return organizationTools;
}

export async function executeAITool(context: ToolContext, tool: ToolDefinition, input: unknown) {
  const parsed = tool.schema.safeParse(input);
  if (!parsed.success) throw new Error("TOOL_INVALID_ARGUMENTS");
  return tool.execute(context, parsed.data);
}

