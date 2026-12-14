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
import type { rollbackSchema } from "@/lib/admin/settings-service";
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
export const modelSaveSchema = z.object({ model: aiModelSchema, reason: reasonSchema }).strict();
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

/** Adds a model to the catalogue or changes it. Switching one off sends its routes to the fallback, so without one that is refused. */
export const saveModel = (actor: AdminSessionActor, input: z.infer<typeof modelSaveSchema>, meta: RequestMeta) =>
  publishScope(SCOPE, (current) => checked({
    ...current,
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
export type LifestyleTool = (typeof LIFESTYLE_TOOLS)[number];

/** A tool that is off is never offered to the model, from the next message on. Turning one off needs its phrase. */
export async function switchTool(actor: AdminSessionActor, input: z.infer<typeof toolSwitchSchema>, meta: RequestMeta) {
  if (!LIFESTYLE_TOOLS.some((tool) => tool.name === input.tool)) throw adminRefusal.notFound("That tool");
  const phrase = confirmPhrases.disableTool(input.tool);
  if (!input.enabled && !phraseMatches(input.confirmation, phrase)) throw new AdminError(400, "ADMIN_CONFIRMATION_REQUIRED", `Type ${phrase} to confirm.`);
  return publishScope(SCOPE, (current) => checked({
    ...current, disabledTools: input.enabled ? current.disabledTools.filter((name) => name !== input.tool) : [...new Set([...current.disabledTools, input.tool])].sort(),
  }), input, { actor, meta, action: input.enabled ? "ai.tool.enable" : "ai.tool.disable" });
}

/** A version holds routing, tools and the budget together, so going back to one needs the right to change all three. */
export async function rollbackAiConfig(actor: AdminSessionActor, input: z.infer<typeof rollbackSchema>, meta: RequestMeta) {
  const missing = (["ai.models", "ai.tools", "ai.budget"] as const).find((permission) => !can(actor, permission));
  if (missing) throw adminRefusal.permission(missing);
  return rollbackScope({ ...SCOPE, read: (values) => checked(readAiConfig(values)) }, input, { actor, meta, action: "ai.rollback" });
}
