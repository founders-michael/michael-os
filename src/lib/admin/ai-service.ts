import "server-only";

import { z } from "zod";
import declarations from "../../../shared/ai/tool-declarations.json";
import { prisma } from "@/lib/prisma";
import { TOOL_LABELS } from "@/lib/ai/tool-labels";
import { AI_DEFAULTS, ROUTES, aiConfigProblems, aiConfigSchema, aiModelSchema, readAiConfig, type AiConfig } from "@/lib/ai-config-model";
import { adminInvalidationTags } from "@/lib/resource-cache";
import { can } from "@/lib/admin/permissions";
import { AdminError, adminRefusal } from "@/lib/admin/admin-errors";
import { confirmPhrases, phraseMatches, reasonSchema } from "@/lib/admin/confirmations";
import { configHistory, latestConfig, publishScope, rollbackScope } from "@/lib/admin/config-service";
import { changePlatformSettings, type rollbackSchema } from "@/lib/admin/settings-service";
import { toolStats } from "@/lib/admin/ai-usage-service";
import type { DateRange } from "@/lib/admin/date-range";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { RequestMeta } from "@/lib/admin/request-meta";

/**
 * Publishes Michael's LifestyleOS configuration: routing, the model catalogue, the tools he may use and the
 * budget. Every change is a version of one scope, whoever made it, so "what was live then" has one answer. The
 * rules are ai-config-model.ts; a configuration that cannot work is refused here with the reason.
 */
const SCOPE = { scope: "AI" as const, read: readAiConfig, category: "ai" as const, invalidate: adminInvalidationTags.aiPublished };

export const liveAiConfig = () => latestConfig(prisma, "AI", readAiConfig);
export const aiConfigHistory = () => configHistory("AI", readAiConfig, AI_DEFAULTS);

const shape = aiConfigSchema.shape;
const published = { reason: reasonSchema, expectedVersion: z.number().int().min(0).optional() };
export const routingChangeSchema = z.object({
  changes: z.object({ generalModel: shape.generalModel, planningModel: shape.planningModel, quickModel: shape.quickModel, fallbackModel: shape.fallbackModel, autoFailover: shape.autoFailover, timeoutSeconds: shape.timeoutSeconds, memoriesPerQuestion: shape.memoriesPerQuestion }).partial().strict(), ...published,
}).strict();
export const budgetChangeSchema = z.object({
  changes: z.object({ monthlyBudgetInr: shape.monthlyBudgetInr, alertFirst: shape.alertFirst, alertSecond: shape.alertSecond, alertThird: shape.alertThird, throttle: shape.throttle, economyFreeAt: shape.economyFreeAt, economyAt: shape.economyAt, pauseAt: shape.pauseAt }).partial().strict(), ...published,
}).strict();
/** `uses` says where the model answers: true puts it there, false takes it away if it was there. */
export const modelSaveSchema = z.object({ model: aiModelSchema, uses: z.object({ generalModel: z.boolean(), planningModel: z.boolean(), quickModel: z.boolean(), fallbackModel: z.boolean() }).partial().strict().default({}), reason: reasonSchema }).strict();
export const modelRemoveSchema = z.object({ name: aiModelSchema.shape.name, reason: reasonSchema }).strict();
export const toolSwitchSchema = z.object({ tool: z.string().max(64), enabled: z.boolean(), reason: reasonSchema, confirmation: z.string().max(80).optional() }).strict();

/** Refuses a configuration that could not work, in the words the rules give. */
function checked(next: AiConfig): AiConfig {
  const parsed = aiConfigSchema.parse(next);
  const [problem] = aiConfigProblems(parsed);
  if (problem) throw adminRefusal.invalid(problem);
  return parsed;
}

export const publishRouting = (actor: AdminSessionActor, input: z.infer<typeof routingChangeSchema>, meta: RequestMeta) =>
  publishScope(SCOPE, (current) => checked({ ...current, ...input.changes }), input, { actor, meta, action: "ai.routing.publish" });

export const publishBudget = (actor: AdminSessionActor, input: z.infer<typeof budgetChangeSchema>, meta: RequestMeta) =>
  publishScope(SCOPE, (current) => checked({ ...current, ...input.changes }), input, { actor, meta, action: "ai.budget.publish" });

/** Adds a model to the catalogue or changes it, and where it is used, as one version. Switching one off sends its routes to the fallback, so without one that is refused. */
export const saveModel = (actor: AdminSessionActor, input: z.infer<typeof modelSaveSchema>, meta: RequestMeta) =>
  publishScope(SCOPE, (current) => checked({
    ...current,
    ...Object.fromEntries(Object.entries(input.uses).flatMap(([field, used]) => (used ? [[field, input.model.name]] : current[field as keyof typeof input.uses] === input.model.name ? [[field, ""]] : []))),
    models: current.models.some((model) => model.name === input.model.name) ? current.models.map((model) => (model.name === input.model.name ? input.model : model)) : [...current.models, input.model],
  }), input, { actor, meta, action: "ai.model.save" });

export const removeModel = (actor: AdminSessionActor, input: z.infer<typeof modelRemoveSchema>, meta: RequestMeta) =>
  publishScope(SCOPE, (current) => {
    if (!current.models.some((model) => model.name === input.name)) throw adminRefusal.notFound("That model");
    const used = [...ROUTES.filter((route) => current[route.field] === input.name).map((route) => route.label), ...(current.fallbackModel === input.name ? ["Fallback"] : [])];
    if (used.length) throw adminRefusal.conflict(`${used.join(", ")} ${used.length === 1 ? "uses" : "use"} this model. Choose another first.`);
    return checked({ ...current, models: current.models.filter((model) => model.name !== input.name) });
  }, input, { actor, meta, action: "ai.model.remove" });

// ---------------------------------------------------------------- tools

type Declaration = { name: string; product: string; description: string; parameters: Record<string, unknown> };

/** LifestyleOS's tools as the engine declares them, with the app's words for each. WorkOS's are not listed. */
export const LIFESTYLE_TOOLS = (declarations.tools as Declaration[]).filter((tool) => tool.product === "lifestyle").map((tool) => ({
  name: tool.name, label: TOOL_LABELS[tool.name]?.label ?? tool.name, kind: TOOL_LABELS[tool.name]?.kind ?? "read" as const, detail: TOOL_LABELS[tool.name]?.detail ?? "",
  description: tool.description, parameters: tool.parameters,
}));
export const TOOL_NAMES: Record<string, string> = Object.fromEntries(LIFESTYLE_TOOLS.map((tool) => [tool.name, tool.label]));

/** The registry with each tool's switch and its use in a range. */
export async function toolRows(range: Pick<DateRange, "from" | "to">, config: Pick<AiConfig, "disabledTools">) {
  const stats = new Map((await toolStats(range)).map((row) => [row.tool, row]));
  return LIFESTYLE_TOOLS.map((tool) => {
    const row = stats.get(tool.name);
    return { ...tool, enabled: !config.disabledTools.includes(tool.name), calls: row?.calls ?? 0, failed: row?.failed ?? 0, refused: row?.refused ?? 0, avgMs: row?.avgMs ?? 0, p95Ms: row?.p95Ms ?? 0, lastAt: row ? new Date(row.lastAt).toISOString() : null };
  });
}

/** A tool that is off is never offered to the model, from the next message on. Turning one off needs its phrase. */
export async function switchTool(actor: AdminSessionActor, input: z.infer<typeof toolSwitchSchema>, meta: RequestMeta) {
  if (!LIFESTYLE_TOOLS.some((tool) => tool.name === input.tool)) throw adminRefusal.notFound("That tool");
  const phrase = confirmPhrases.disableTool(input.tool);
  if (!input.enabled && !phraseMatches(input.confirmation, phrase)) throw new AdminError(400, "ADMIN_CONFIRMATION_REQUIRED", `Type ${phrase} to confirm.`);
  return publishScope(SCOPE, (current) => checked({
    ...current, disabledTools: input.enabled ? current.disabledTools.filter((name) => name !== input.tool) : [...new Set([...current.disabledTools, input.tool])].sort(),
  }), input, { actor, meta, action: input.enabled ? "ai.tool.enable" : "ai.tool.disable" });
}

export const michaelSwitchSchema = z.object({ changes: z.object({ michaelPaused: z.boolean() }).strict(), reason: reasonSchema, confirmation: z.string().max(80) }).strict();

/** Pauses Michael everywhere, or brings him back. The same setting as Platform Settings, for the people who run him. */
export const switchMichael = (actor: AdminSessionActor, input: z.infer<typeof michaelSwitchSchema>, meta: RequestMeta) =>
  changePlatformSettings(actor, (current) => ({ ...current, michaelPaused: input.changes.michaelPaused }), { ...input, action: input.changes.michaelPaused ? "ai.michael.pause" : "ai.michael.resume", category: "ai" }, meta);

/** A version holds routing, tools and the budget together, so going back to one needs the right to change all three. */
export async function rollbackAiConfig(actor: AdminSessionActor, input: z.infer<typeof rollbackSchema>, meta: RequestMeta) {
  const missing = (["ai.models", "ai.tools", "ai.budget"] as const).find((permission) => !can(actor, permission));
  if (missing) throw new AdminError(403, "AI_ROLLBACK_NEEDS_ALL", `Rolling back changes routing, tools and the budget together, so it also needs ${missing}.`);
  return rollbackScope({ ...SCOPE, read: (values) => checked(readAiConfig(values)) }, input, { actor, meta, action: "ai.rollback" });
}
