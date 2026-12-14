import "server-only";

import { z } from "zod";
import { getCached } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import { AdminError } from "@/lib/admin/admin-errors";
import type { EngineRouting } from "@/lib/ai-config-model";

/**
 * The console's questions to Michael's engine (services/intelligence/app/api/admin.py): what is running, how a
 * message would be handled, a drafted section tried on a made-up message, and the evaluation cases. No one's data
 * is sent: messages are typed by the admin. The engine's service token never leaves this server.
 */
const count = z.number().int().nonnegative();
const digest = z.string().regex(/^[0-9a-f]{12}$/);
const tokens = z.object({ inputTokens: count, outputTokens: count });

const aboutSchema = z.object({
  provider: z.enum(["gemini", "ollama"]), model: z.string(), dataTier: z.enum(["paid", "unpaid"]),
  limits: z.object({ maxToolCalls: count, maxIterations: count, timeoutMs: count, maxOutputChars: count }),
  guards: z.array(z.string()),
  prompts: z.array(z.object({
    name: z.string(), promptVersion: z.string(), promptDigest: digest, tokens: count,
    entries: z.array(z.object({ key: z.string(), kind: z.enum(["section", "text"]), text: z.string(), placeholders: z.array(z.string()), tokens: count })),
  })),
});
export type EngineAbout = z.infer<typeof aboutSchema>;
export type EnginePrompt = EngineAbout["prompts"][number];

const checkedSchema = z.object({ unsupportedFigures: count, inventedTimes: z.array(z.string()), falseSaveClaim: z.boolean(), outcome: z.enum(["answered", "corrected", "withheld"]), delivered: z.string() });
export type GuardCheck = z.infer<typeof checkedSchema>;

const previewSchema = z.object({
  route: z.enum(["general", "planning", "quick"]), model: z.string(), fallbackModel: z.string().nullable(), timeoutMs: count,
  intents: z.object({ planning: z.boolean(), month: z.boolean(), priorities: z.boolean(), briefing: z.boolean(), context: z.string().nullable() }),
  planDates: z.array(z.string()).length(2).nullable(), lookups: z.array(z.string()), estimatedInputTokens: count, reply: checkedSchema.nullable(),
});
export type MessagePreview = z.infer<typeof previewSchema>;

const trySchema = z.object({
  reply: z.string(), checked: checkedSchema.nullable(), model: z.string(), draft: z.boolean(), promptVersion: z.string(), promptDigest: digest,
  instructionTokens: count, usage: tokens, ms: count,
});
export type PromptTry = z.infer<typeof trySchema>;

const evaluationSchema = z.object({
  mode: z.enum(["replay", "live"]), provider: z.string(), model: z.string().nullable(), draft: z.boolean(), promptVersion: z.string(), promptDigest: digest,
  summary: z.object({ cases: count, passed: count, passRate: z.number(), byArea: z.record(z.string(), z.string()), secondsP50: z.number(), secondsP90: z.number() }),
  failures: z.array(z.object({ case: z.string(), reasons: z.array(z.string()) })), usage: tokens.nullable(),
});
export type EvaluationResult = z.infer<typeof evaluationSchema>;

const MESSAGES: Record<string, string> = {
  RATE_LIMITED: "The model's provider is limiting requests. Wait a minute and try again.",
  MODEL_NOT_FOUND: "The provider has no model by that name.",
  ACCESS_DENIED: "The provider refused the key.",
  EVALUATION_UNAVAILABLE: "The evaluation cases are not installed with the engine.",
  DATA_USE_ACKNOWLEDGEMENT_REQUIRED: "Confirm the provider's terms for what you type first.",
};

async function ask<T>(path: string, schema: z.ZodType<T>, body: unknown, timeoutMs: number): Promise<T> {
  const url = process.env.INTELLIGENCE_SERVICE_URL?.trim().replace(/\/$/, "");
  const token = process.env.INTELLIGENCE_SERVICE_TOKEN ?? "";
  if (!url || token.length < 32) throw new AdminError(503, "ENGINE_NOT_CONFIGURED", "Michael's engine is not configured on this server.");
  let response: Response;
  try {
    response = await fetch(`${url}/v1/admin/${path}`, {
      method: body === null ? "GET" : "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
      headers: { authorization: `Bearer ${token}`, ...(body === null ? {} : { "content-type": "application/json" }) }, ...(body === null ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new AdminError(503, "ENGINE_UNREACHABLE", "Michael's engine could not be reached.");
  }
  const json = await response.json().catch(() => null) as { error?: unknown; message?: unknown } | null;
  if (!response.ok) {
    const code = typeof json?.error === "string" ? json.error.slice(0, 60) : "ENGINE_REFUSED";
    // The engine words a draft's problem for its author; everything else gets our own words.
    if (code === "DRAFT_INVALID" && typeof json?.message === "string") throw new AdminError(400, code, json.message.slice(0, 200));
    throw new AdminError(response.status === 400 ? 400 : 503, code, MESSAGES[code] ?? (response.status === 404 ? "This engine is older than the console. Deploy services/intelligence first." : "Michael's engine could not answer that."));
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new AdminError(503, "ENGINE_UNEXPECTED", "Michael's engine answered in a form this console does not know.");
  return parsed.data;
}

/** What the engine is running, shared for 20 seconds. Null when it cannot be asked, so a screen can say so and still show everything else. */
export async function engineAbout(): Promise<EngineAbout | null> {
  try {
    return await getCached({
      namespace: "admin", scope: "platform", query: "engine-about", tags: [resourceCacheTags.adminHealth()], ttlSeconds: cacheTtlSeconds.adminHealth,
      compute: () => ask("about", aboutSchema, null, 5_000),
    });
  } catch { return null; }
}

export const previewMessage = (input: { message: string; allowedTools: string[]; routing: EngineRouting | null; reply?: string }) => ask("preview", previewSchema, { schemaVersion: 1, ...input }, 10_000);
export const tryPrompt = (input: { message: string; overrides: Record<string, string>; model: string | null; dataUseAcknowledged: boolean }) => ask("try", trySchema, { schemaVersion: 1, ...input }, 65_000);
export const evaluate = (input: { mode: "replay" | "live"; sample: number; overrides: Record<string, string>; model: string | null }) => ask("evaluate", evaluationSchema, { schemaVersion: 1, ...input }, 280_000);
