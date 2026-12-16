import { z } from "zod";
import type { PlanKey } from "@/lib/plan-limits-model";

/**
 * Michael's published configuration for LifestyleOS (ConfigScope AI): which model answers which kind of message,
 * which tools he may use, what the models cost, and what happens as the month's budget is spent. Nothing
 * published means the engine's own configured model, every tool and no budget, as before this existed. Pure;
 * `getAiConfig` reads the published values and `publishAiConfig` is the only writer.
 *
 * The provider is not here. People consent to one provider by name (ai-consent-service.ts), so changing it is a
 * deployment that asks everyone again, never a setting.
 */
export const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/;
const modelName = z.string().trim().regex(MODEL_NAME, "Use the model's exact name, such as gemini-3.8-flash.");
/** A route's model; empty is the engine's configured one. */
const routeModel = z.union([z.literal(""), modelName]);
/** Rupees per million tokens, or null while no one has entered it. */
const price = z.number().min(0).max(100_000).nullable();
const percent = z.number().int().min(0).max(200);

export const aiModelSchema = z.object({
  name: modelName,
  enabled: z.boolean(),
  inputInr: price, outputInr: price,
  /** Null uses the engine's defaults (0.2 and 1,200 tokens). */
  temperature: z.number().min(0).max(1).nullable(),
  maxOutputTokens: z.number().int().min(400).max(4_000).nullable(),
}).strict();
export type AiModel = z.infer<typeof aiModelSchema>;

export const aiConfigSchema = z.object({
  generalModel: routeModel, planningModel: routeModel, quickModel: routeModel, fallbackModel: routeModel,
  autoFailover: z.boolean(),
  /** 0 is the engine's own limit. */
  timeoutSeconds: z.number().int().min(0).max(60).refine((value) => value === 0 || value >= 5, "Use 5 to 60 seconds, or 0 for the engine's own limit."),
  models: z.array(aiModelSchema).max(20).refine((rows) => new Set(rows.map((row) => row.name)).size === rows.length, "A model is listed twice."),
  disabledTools: z.array(z.string().regex(/^[a-z_]{3,64}$/)).max(40),
  /** 0 is no budget. */
  monthlyBudgetInr: z.number().int().min(0).max(100_000_000),
  alertFirst: percent, alertSecond: percent, alertThird: percent,
  /** Off: alerts only. On: the three percentages below act. 0 switches one off. */
  throttle: z.boolean(),
  economyFreeAt: percent, economyAt: percent, pauseAt: percent,
  memoriesPerQuestion: z.number().int().min(1).max(10),
}).strict();
export type AiConfig = z.infer<typeof aiConfigSchema>;

export const AI_DEFAULTS: AiConfig = {
  generalModel: "", planningModel: "", quickModel: "", fallbackModel: "", autoFailover: true, timeoutSeconds: 0, models: [], disabledTools: [],
  monthlyBudgetInr: 0, alertFirst: 50, alertSecond: 80, alertThird: 100, throttle: false, economyFreeAt: 80, economyAt: 90, pauseAt: 0, memoriesPerQuestion: 8,
};

/** Lenient: a field that no longer validates keeps its default, so a bad row can never stop Michael. */
export function readAiConfig(values: unknown): AiConfig {
  const stored = values && typeof values === "object" && !Array.isArray(values) ? values as Record<string, unknown> : {};
  return Object.fromEntries(Object.entries(aiConfigSchema.shape).map(([key, field]) => {
    const parsed = (field as z.ZodType).safeParse(stored[key]);
    return [key, stored[key] !== undefined && parsed.success ? parsed.data : AI_DEFAULTS[key as keyof AiConfig]];
  })) as AiConfig;
}

export const ROUTES = [
  { key: "general", field: "generalModel", label: "General questions", detail: "Anything that is not below: questions about tasks, goals, the day, advice." },
  { key: "planning", field: "planningModel", label: "Planning", detail: "“Plan my week”, “when should I study?”, “can I finish this by Friday?”. The planner still sets every time." },
  { key: "quick", field: "quickModel", label: "Quick actions", detail: "“Add milk to my tasks”, “remind me at 5”. Also categories, captured notes and what-ifs." },
] as const;
export type RouteKey = (typeof ROUTES)[number]["key"];

/** What is wrong with a configuration, in words an admin can act on. Empty when it may be published. */
export function aiConfigProblems(config: AiConfig): string[] {
  const problems: string[] = [];
  const off = new Set(config.models.filter((model) => !model.enabled).map((model) => model.name));
  for (const route of ROUTES) if (config[route.field] && off.has(config[route.field]) && !usable(config, config.fallbackModel)) problems.push(`${route.label} uses ${config[route.field]}, which is off, and there is no fallback that is on.`);
  if (config.fallbackModel && off.has(config.fallbackModel)) problems.push("The fallback model is off.");
  if (!(config.alertFirst < config.alertSecond && config.alertSecond < config.alertThird)) problems.push("Alert percentages must rise from the first to the third.");
  if (config.throttle) {
    if (config.monthlyBudgetInr === 0) problems.push("Throttling needs a monthly budget.");
    const steps = [config.economyFreeAt, config.economyAt, config.pauseAt].filter((value) => value > 0);
    if (steps.some((value, index) => index > 0 && value < steps[index - 1]!)) problems.push("Throttling steps must rise: the Free plan first, then everyone, then the pause.");
    if ((config.economyFreeAt > 0 || config.economyAt > 0) && !config.quickModel) problems.push("Moving people to a cheaper model needs a quick-action model.");
  }
  return problems;
}

/** The model to use for a name: itself when it is on, else null. */
function usable(config: AiConfig, name: string): string | null {
  if (!name) return null;
  return config.models.find((model) => model.name === name)?.enabled === false ? null : name;
}

/** A route's model: its own, or the fallback when its own is switched off, or null for the engine's configured one. */
export function modelForRoute(config: AiConfig, route: RouteKey): string | null {
  const chosen = config[ROUTES.find((item) => item.key === route)!.field];
  return usable(config, chosen) ?? (chosen ? usable(config, config.fallbackModel) : null);
}

export type BudgetStage = "normal" | "economy" | "paused";

/** Where the month's spend puts someone on `plan`. Without a budget, or with throttling off, always normal. */
export function budgetStage(config: AiConfig, spentInr: number, plan: PlanKey): BudgetStage {
  if (!config.throttle || config.monthlyBudgetInr <= 0) return "normal";
  const used = (spentInr / config.monthlyBudgetInr) * 100;
  if (config.pauseAt > 0 && used >= config.pauseAt) return "paused";
  if (config.economyAt > 0 && used >= config.economyAt) return "economy";
  return plan === "free" && config.economyFreeAt > 0 && used >= config.economyFreeAt ? "economy" : "normal";
}

export type EngineRouting = {
  general: string | null; planning: string | null; quick: string | null; fallback: string | null; timeoutMs: number | null;
  options: Record<string, { temperature: number; maxOutputTokens: number }>;
};

/** What the engine is told with a turn (StartInput.routing), or null when nothing published differs from its own configuration. */
export function engineRouting(config: AiConfig, stage: BudgetStage = "normal"): EngineRouting | null {
  const [general, planning, quick] = [modelForRoute(config, "general"), modelForRoute(config, "planning"), modelForRoute(config, "quick")];
  const fallback = config.autoFailover ? usable(config, config.fallbackModel) : null;
  const options = Object.fromEntries(config.models.filter((model) => model.enabled && (model.temperature !== null || model.maxOutputTokens !== null))
    .map((model) => [model.name, { temperature: model.temperature ?? 0.2, maxOutputTokens: model.maxOutputTokens ?? 1_200 }]));
  if (!general && !planning && !quick && !fallback && Object.keys(options).length === 0 && config.timeoutSeconds === 0) return null;
  const economy = stage === "economy" && quick ? quick : null;
  return { general: economy ?? general, planning: economy ?? planning, quick, fallback, timeoutMs: config.timeoutSeconds ? config.timeoutSeconds * 1_000 : null, options };
}

// ---------------------------------------------------------------- cost

export type TokenUse = { provider: string; model: string; inputTokens: number; outputTokens: number };

/** Rupees for some tokens at the catalogue's price today. A local model costs nothing; null when no price is set. */
export function costInr(config: Pick<AiConfig, "models">, use: TokenUse): number | null {
  if (use.provider === "ollama" || use.inputTokens + use.outputTokens === 0) return 0;
  const model = config.models.find((item) => item.name === use.model);
  if (!model || model.inputInr === null || model.outputInr === null) return null;
  return (use.inputTokens * model.inputInr + use.outputTokens * model.outputInr) / 1_000_000;
}

/** A total over rows, and the tokens it could not price, so a total is never shown as if it were complete. */
export function totalCost(config: Pick<AiConfig, "models">, rows: readonly TokenUse[]) {
  let inr = 0;
  let unpricedTokens = 0;
  for (const row of rows) {
    const cost = costInr(config, row);
    if (cost === null) unpricedTokens += row.inputTokens + row.outputTokens;
    else inr += cost;
  }
  return { inr, unpricedTokens };
}

const IST_OFFSET_MS = 330 * 60_000;

/** The calendar month the budget is for, on the IST clock the console reports in. */
export function budgetMonth(now: Date) {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const [year, month] = [ist.getUTCFullYear(), ist.getUTCMonth()];
  const from = new Date(Date.UTC(year, month, 1) - IST_OFFSET_MS);
  const to = new Date(Date.UTC(year, month + 1, 1) - IST_OFFSET_MS);
  const days = Math.round((to.getTime() - from.getTime()) / 86_400_000);
  return { key: `${year}-${String(month + 1).padStart(2, "0")}`, from, to, days, day: ist.getUTCDate(), elapsed: (now.getTime() - from.getTime()) / (to.getTime() - from.getTime()) };
}

/** The alert percentages a month's spend has reached. */
export function crossedAlerts(config: AiConfig, spentInr: number) {
  if (config.monthlyBudgetInr <= 0) return [];
  const used = (spentInr / config.monthlyBudgetInr) * 100;
  return [config.alertFirst, config.alertSecond, config.alertThird].filter((value) => value > 0 && used >= value);
}
