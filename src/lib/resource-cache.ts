import type { CacheNamespace } from "@/lib/server-cache-core";

function scopedCacheTag(namespace: CacheNamespace, resource: string) {
  return `${namespace}:${resource}`;
}

export const cacheTtlSeconds = {
  organizationLists: 15,
  teamLists: 90,
  projectLists: 90,
  resourceDetails: 45,
  taskLists: 45,
  taskDetails: 45,
  taskDashboard: 15,
  capacity: 30,
  personalLists: 90,
  personalSummaries: 45,
  calendar: 30,
  calendarConflicts: 10,
  availability: 20,
  /** Task prioritization: recomputed by the intelligence service, invalidated by every task, goal or project write. */
  taskPriorities: 60,
  /** Memories change only when a person saves or deletes one, and every such write invalidates them. */
  memories: 120,
  /** Admin console aggregates (counts, rates, trends) per date range: minutes of staleness are fine for a dashboard. */
  adminMetrics: 120,
  /** Platform settings (maintenance mode, Michael's switch): read on every request, so short, and invalidated on publish. */
  adminSettings: 30,
  /** Live service checks: many admins opening Platform Health share one probe. */
  adminHealth: 20,
  /** A domain's email records change when someone edits DNS. */
  adminDns: 600,
  /** Feature switches, email copy, product defaults and paused notification types: invalidated when an admin publishes one. */
  adminFlags: 30,
  adminEmailCopy: 60,
  adminProduct: 60,
  /** Michael's published models, tools and budget, and the month's spend a budget acts on. */
  adminAi: 60,
  /** The plans and their prices: invalidated when an admin changes one. */
  billingPlans: 60,
  /** Which plan a person is on: invalidated by every write to their subscriptions; a webhook can be a minute late anyway. */
  billingPlan: 60,
} as const;

export const resourceCacheTags = {
  organizationList: (userId: string) => scopedCacheTag("organization", `user:${userId}:organizations`),
  workTasks: (organizationId: string) => scopedCacheTag("task", `organization:${organizationId}:tasks`),
  workTask: (organizationId: string, taskId: string) => scopedCacheTag("task", `organization:${organizationId}:task:${taskId}`),
  workTeams: (organizationId: string) => scopedCacheTag("team", `organization:${organizationId}:teams`),
  workTeam: (organizationId: string, teamId: string) => scopedCacheTag("team", `organization:${organizationId}:team:${teamId}`),
  workProjects: (organizationId: string) => scopedCacheTag("project", `organization:${organizationId}:projects`),
  workProject: (organizationId: string, projectId: string) => scopedCacheTag("project", `organization:${organizationId}:project:${projectId}`),
  workMilestones: (organizationId: string, projectId: string) => scopedCacheTag("project", `organization:${organizationId}:project:${projectId}:milestones`),
  workExecutionMetrics: (organizationId: string, projectId: string) => scopedCacheTag("project", `organization:${organizationId}:project:${projectId}:metrics`),
  /** Org-wide companion tag: a task mutation knows its organization but not its project. */
  workExecutionMetricsAll: (organizationId: string) => scopedCacheTag("project", `organization:${organizationId}:metrics`),
  workCapacity: (organizationId: string) => scopedCacheTag("capacity", `organization:${organizationId}:capacity`),
  workMemberAvailability: (organizationId: string, userId: string) => scopedCacheTag("capacity", `organization:${organizationId}:member:${userId}:availability`),
  lifestyleTasks: (userId: string) => scopedCacheTag("lifestyle", `user:${userId}:tasks`),
  lifestyleTask: (userId: string, taskId: string) => scopedCacheTag("lifestyle", `user:${userId}:task:${taskId}`),
  lifestyleGoals: (userId: string) => scopedCacheTag("lifestyle", `user:${userId}:goals`),
  lifestyleGoal: (userId: string, goalId: string) => scopedCacheTag("lifestyle", `user:${userId}:goal:${goalId}`),
  lifestyleHabits: (userId: string) => scopedCacheTag("lifestyle", `user:${userId}:habits`),
  lifestyleHabit: (userId: string, habitId: string) => scopedCacheTag("lifestyle", `user:${userId}:habit:${habitId}`),
  lifestyleCalendar: (userId: string) => scopedCacheTag("lifestyle", `user:${userId}:calendar`),
  lifestyleAvailability: (userId: string) => scopedCacheTag("lifestyle", `user:${userId}:availability`),
  lifestyleMemories: (userId: string) => scopedCacheTag("lifestyle", `user:${userId}:memories`),
  workMemories: (organizationId: string) => scopedCacheTag("organization", `organization:${organizationId}:memories`),
  /** Platform-wide, read only after the admin gate or by the app's own enforcement; never per tenant. */
  adminMetrics: () => scopedCacheTag("admin", "metrics"),
  adminSettings: () => scopedCacheTag("admin", "platform-settings"),
  adminHealth: () => scopedCacheTag("admin", "health"),
  adminFlags: () => scopedCacheTag("admin", "feature-flags"),
  adminEmailCopy: () => scopedCacheTag("admin", "email-copy"),
  adminProduct: () => scopedCacheTag("admin", "product-config"),
  adminAi: () => scopedCacheTag("admin", "ai-config"),
  /** Platform-wide: the plan catalogue is the same for everyone and holds no personal data. */
  billingPlans: () => scopedCacheTag("admin", "billing-plans"),
  lifestyleBilling: (userId: string) => scopedCacheTag("lifestyle", `user:${userId}:billing`),
};

export const adminInvalidationTags = {
  settingsPublished: () => [resourceCacheTags.adminSettings()],
  /** "Run checks now", or an integration that was tested or switched. */
  healthRechecked: () => [resourceCacheTags.adminHealth()],
  flagsChanged: () => [resourceCacheTags.adminFlags()],
  emailCopyPublished: () => [resourceCacheTags.adminEmailCopy()],
  /** Product defaults, plan limits and paused notification types. */
  productPublished: () => [resourceCacheTags.adminProduct()],
  /** Michael's routing, tools, prices or budget. */
  aiPublished: () => [resourceCacheTags.adminAi()],
  plansChanged: () => [resourceCacheTags.billingPlans(), resourceCacheTags.adminProduct()],
  /** A change that moves dashboard numbers (a suspension, a ticket, an incident). */
  metricsChanged: () => [resourceCacheTags.adminMetrics()],
};

export const workInvalidationTags = {
  accessChange: (organizationId: string) => [
    resourceCacheTags.workTeams(organizationId),
    resourceCacheTags.workProjects(organizationId),
    resourceCacheTags.workTasks(organizationId),
    resourceCacheTags.workCapacity(organizationId),
  ],
  taskMutation: (organizationId: string, taskId?: string) => [
    resourceCacheTags.workTasks(organizationId),
    resourceCacheTags.workCapacity(organizationId),
    // A status or estimate change moves every completion percentage that counts
    // this task, so execution metrics must fall with it.
    resourceCacheTags.workExecutionMetricsAll(organizationId),
    ...(taskId ? [resourceCacheTags.workTask(organizationId, taskId)] : []),
  ],
  milestoneMutation: (organizationId: string, projectId: string) => [
    resourceCacheTags.workMilestones(organizationId, projectId),
    resourceCacheTags.workExecutionMetrics(organizationId, projectId),
    resourceCacheTags.workExecutionMetricsAll(organizationId),
    resourceCacheTags.workProject(organizationId, projectId),
  ],
  teamMutation: (organizationId: string, teamId?: string) => [
    resourceCacheTags.workTeams(organizationId),
    resourceCacheTags.workProjects(organizationId),
    resourceCacheTags.workTasks(organizationId),
    resourceCacheTags.workCapacity(organizationId),
    ...(teamId ? [resourceCacheTags.workTeam(organizationId, teamId)] : []),
  ],
  projectMutation: (organizationId: string, projectId?: string) => [
    resourceCacheTags.workProjects(organizationId),
    resourceCacheTags.workTeams(organizationId),
    resourceCacheTags.workTasks(organizationId),
    resourceCacheTags.workCapacity(organizationId),
    resourceCacheTags.workExecutionMetricsAll(organizationId),
    ...(projectId ? [
      resourceCacheTags.workProject(organizationId, projectId),
      resourceCacheTags.workMilestones(organizationId, projectId),
      resourceCacheTags.workExecutionMetrics(organizationId, projectId),
    ] : []),
  ],
  capacityMutation: (organizationId: string, userId?: string) => [
    resourceCacheTags.workCapacity(organizationId),
    ...(userId ? [resourceCacheTags.workMemberAvailability(organizationId, userId)] : []),
  ],  memoryMutation: (organizationId: string) => [resourceCacheTags.workMemories(organizationId)],
};

export const lifestyleInvalidationTags = {
  taskMutation: (userId: string, taskId?: string) => [
    resourceCacheTags.lifestyleTasks(userId),
    ...(taskId ? [resourceCacheTags.lifestyleTask(userId, taskId)] : []),
    resourceCacheTags.lifestyleCalendar(userId),
  ],
  goalMutation: (userId: string, goalId?: string) => [
    resourceCacheTags.lifestyleGoals(userId),
    ...(goalId ? [resourceCacheTags.lifestyleGoal(userId, goalId)] : []),
  ],
  habitMutation: (userId: string, habitId?: string) => [
    resourceCacheTags.lifestyleHabits(userId),
    ...(habitId ? [resourceCacheTags.lifestyleHabit(userId, habitId)] : []),
  ],
  calendarMutation: (userId: string) => [resourceCacheTags.lifestyleCalendar(userId)],
  availabilityMutation: (userId: string) => [
    resourceCacheTags.lifestyleAvailability(userId),
    resourceCacheTags.lifestyleCalendar(userId),
  ],  memoryMutation: (userId: string) => [resourceCacheTags.lifestyleMemories(userId)],
  billingMutation: (userId: string) => [resourceCacheTags.lifestyleBilling(userId)],
};
