import "server-only";

import { prisma } from "@/lib/prisma";
import { getCached } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import { AI_DEFAULTS, budgetMonth, budgetStage, engineRouting, modelForRoute, readAiConfig, totalCost, type AiConfig, type BudgetStage, type EngineRouting } from "@/lib/ai-config-model";
import { currentPlan } from "@/lib/plan-service";
import { tokenUseSince } from "@/lib/ai-usage";

/** Michael's published configuration, cached 60 s and dropped on publish; a failed read is the defaults, never an error. */
export async function getAiConfig(): Promise<AiConfig> {
  try {
    return await getCached({
      namespace: "admin", scope: "platform", query: "ai-config", tags: [resourceCacheTags.adminAi()], ttlSeconds: cacheTtlSeconds.adminAi,
      compute: async () => readAiConfig((await prisma.configVersion.findFirst({ where: { scope: "AI" }, orderBy: { version: "desc" }, select: { values: true } }))?.values),
    });
  } catch {
    console.error("[ai-config] Could not read Michael's configuration; using defaults.");
    return AI_DEFAULTS;
  }
}

/** This month's spend at today's prices, at most a minute old. */
export async function monthSpend(now = new Date()) {
  const month = budgetMonth(now);
  const rows = await getCached({
    namespace: "admin", scope: "platform", query: `ai-spend:${month.key}`, tags: [resourceCacheTags.adminAi()], ttlSeconds: cacheTtlSeconds.adminAi,
    compute: () => tokenUseSince(month.from),
  });
  return { month, rows };
}

/** Where this month's spend puts a LifestyleOS request. Reads the spend only when a budget is set to act; a failed read never stops anyone. */
async function currentStage(config: AiConfig): Promise<BudgetStage> {
  if (!config.throttle || config.monthlyBudgetInr <= 0) return "normal";
  try { return budgetStage(config, totalCost(config, (await monthSpend()).rows).inr, currentPlan()); }
  catch {
    console.error("[ai-config] Spend could not be read; the budget is not applied.");
    return "normal";
  }
}

export type MichaelRuntime = { stage: BudgetStage; routing: EngineRouting | null; quickModel: string | null; disabledTools: string[] };

/** What the published configuration means for one LifestyleOS request, now. */
export async function michaelRuntime(): Promise<MichaelRuntime> {
  const config = await getAiConfig();
  const stage = await currentStage(config);
  return { stage, routing: engineRouting(config, stage), quickModel: modelForRoute(config, "quick"), disabledTools: config.disabledTools };
}

/** Whether the month's budget has paused Michael in LifestyleOS. */
export async function isMichaelOverBudget() {
  return (await currentStage(await getAiConfig())) === "paused";
}

export const MICHAEL_BUDGET_MESSAGE = "Michael is taking a break until the start of next month. Everything else in LifestyleOS keeps working.";
