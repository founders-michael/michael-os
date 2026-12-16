import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { DomainError } from "@/lib/domain-error";
import { calendarRange, localDateAt } from "@/lib/calendar-date";
import { currentPlanFor } from "@/lib/billing-service";
import { getEntitlements } from "@/lib/plan-entitlements";
import { entitlementsFor, limitMessage, reachedLimit, type PlanLimitKey } from "@/lib/plan-limits-model";

export { getEntitlements } from "@/lib/plan-entitlements";
export { currentPlanFor } from "@/lib/billing-service";

export class PlanLimitError extends DomainError {
  constructor(message: string) { super(403, "PLAN_LIMIT_REACHED", message); }
}

const COUNT: Record<Exclude<PlanLimitKey, "michaelDaily">, (tx: Prisma.TransactionClient, userId: string) => Promise<number>> = {
  goals: (tx, userId) => tx.goal.count({ where: { userId, status: "ACTIVE" } }),
  habits: (tx, userId) => tx.habit.count({ where: { userId, status: "ACTIVE" } }),
  projects: (tx, userId) => tx.lifeProject.count({ where: { userId, status: { in: ["PLANNED", "ACTIVE", "ON_HOLD"] } } }),
  memories: (tx, userId) => tx.memoryItem.count({ where: { userId, supersededAt: null } }),
  knowledge: (tx, userId) => tx.knowledgeEntry.count({ where: { userId } }),
};

/** Refuses one more when the person's plan is full. Counts inside the caller's Serializable transaction, and only when a limit is published. */
export async function assertPlanRoom(tx: Prisma.TransactionClient, userId: string, key: keyof typeof COUNT) {
  const [plan, entitlements] = await Promise.all([currentPlanFor(userId), getEntitlements()]);
  const limit = entitlementsFor(entitlements, plan.key)[key];
  if (limit === null) return;
  if (reachedLimit(limit, await COUNT[key](tx, userId))) throw new PlanLimitError(limitMessage(plan.name, key, limit));
}

/**
 * Null while the person may still write to Michael today (their own day);
 * otherwise what to tell them. Counts messages in saved conversations, which
 * is every message the app sends.
 */
export async function michaelDailyRefusal(userId: string, timeZone: string, now = new Date()) {
  const [plan, entitlements] = await Promise.all([currentPlanFor(userId), getEntitlements()]);
  const limit = entitlementsFor(entitlements, plan.key).michaelDaily;
  if (limit === null) return null;
  const today = localDateAt(timeZone, now);
  const { from } = calendarRange(today, "day", timeZone);
  const sent = await prisma.aiConversationMessage.count({ where: { userId, role: "USER", createdAt: { gte: new Date(from) }, conversation: { product: "LIFESTYLE" } } });
  return reachedLimit(limit, sent) ? limitMessage(plan.name, "michaelDaily", limit) : null;
}
