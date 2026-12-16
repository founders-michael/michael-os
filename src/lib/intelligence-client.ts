import "server-only";

import { z } from "zod";
import { prioritizationResponseSchema, type PrioritizationResponse } from "@/lib/task-priority-format";
import type { TaskSignal } from "@/lib/task-signal";

import type { AgentResult } from "@/lib/ai/agent-result";
import { AIAgentError } from "@/lib/ai/agent-error";
import type { AIStreamEvent } from "@/lib/ai/agent-events";
import type { AIProviderName } from "@/lib/ai/config";
import { AIProviderError } from "@/lib/ai/provider-error";
import type { AIToolDefinition } from "@/lib/ai/tool-contract";
import type { AIAgentContext } from "@/lib/ai/types";
import {
  driveIntelligenceTurn, IntelligenceConfigurationError, intelligenceStepSchema, newCorrelationId, type IntelligenceStep, type TurnTrace,
} from "@/lib/intelligence-protocol";
import { recordToolAudit } from "@/lib/tool-audit-service";
import type { EngineRouting } from "@/lib/ai-config-model";
import { recordAiUsage } from "@/lib/ai-usage";
import { chatUsage, parseEngineUsage, type AiUsageFeature } from "@/lib/ai-usage-model";
import { currentPlanFor } from "@/lib/billing-service";

/**
 * Runs one chat turn on Michael's Python engine (services/intelligence).
 *
 * Python owns the turn: the instruction, the model call, which tool to run
 * next, the limits and every output check. This function is the transport. It
 * starts the turn, and whenever the engine asks for a tool it runs that tool
 * here, inside the user's own authenticated request, through the same
 * executor, Zod schema and domain services the TypeScript engine uses — then
 * hands the outcome back. The engine never holds credentials and has no route
 * to any data.
 *
 * The only engine since Phase 2 (the TypeScript one was removed); returns the
 * AgentResult the chat route streams and persists.
 */

function serviceConfiguration() {
  const url = process.env.INTELLIGENCE_SERVICE_URL?.trim().replace(/\/$/, "");
  const token = process.env.INTELLIGENCE_SERVICE_TOKEN ?? "";
  if (!url || token.length < 32) throw new IntelligenceConfigurationError("INTELLIGENCE_NOT_CONFIGURED");
  return { url, token };
}

async function postStep(config: { url: string; token: string }, correlationId: string, body: unknown, timeoutMs: number): Promise<IntelligenceStep> {
  let response: Response;
  try {
    response = await fetch(`${config.url}/v1/agent/step`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${config.token}`, "x-correlation-id": correlationId },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (cause) {
    if (cause instanceof Error && (cause.name === "TimeoutError" || cause.name === "AbortError")) throw new AIAgentError("REQUEST_TIMEOUT");
    console.error(`[intelligence] The intelligence service could not be reached (${correlationId}).`);
    throw new AIProviderError("UNAVAILABLE");
  }
  if (response.status === 401 || response.status === 503) {
    console.error(`[intelligence] The intelligence service refused this server (status ${response.status}, ${correlationId}); check INTELLIGENCE_SERVICE_TOKEN on both sides.`);
    throw new IntelligenceConfigurationError("INTELLIGENCE_AUTHENTICATION_FAILED");
  }
  if (response.status >= 500) {
    console.error(`[intelligence] The intelligence service failed (status ${response.status}, ${correlationId}).`);
    throw new AIProviderError("UNAVAILABLE");
  }
  let json: unknown;
  try { json = await response.json(); } catch { json = null; }
  if (!response.ok) {
    const code = typeof (json as { error?: unknown } | null)?.error === "string" ? (json as { error: string }).error : "UNKNOWN";
    console.error(`[intelligence] A step was rejected (status ${response.status}, ${code.slice(0, 40)}, ${correlationId}).`);
    throw new AIAgentError("INVALID_MODEL_RESPONSE");
  }
  const parsed = intelligenceStepSchema.safeParse(json);
  if (!parsed.success) {
    console.error(`[intelligence] The intelligence service returned an unrecognized step (${correlationId}).`);
    throw new AIAgentError("INVALID_MODEL_RESPONSE");
  }
  return parsed.data;
}

export async function runIntelligenceTurn(input: {
  context: AIAgentContext;
  messages: { role: "user" | "assistant"; content: string }[];
  /** The tools this request may use, already filtered by product and permission. */
  tools: AIToolDefinition[];
  executeTool: (tool: AIToolDefinition, args: unknown) => Promise<unknown>;
  /** The provider the user was told processes their messages; the engine refuses any other. */
  expectedProvider: AIProviderName;
  dataUseAcknowledged: boolean;
  routing?: EngineRouting | null;
  onEvent?: (event: AIStreamEvent) => void;
}): Promise<AgentResult> {
  const config = serviceConfiguration();
  const correlationId = newCorrelationId();
  let trace: TurnTrace | null = null;
  try {
    return await driveIntelligenceTurn({
      ...input,
      correlationId,
      onTrace: (turn) => { trace = turn; logTurnTrace(turn); },
      postStep: (body, timeoutMs) => postStep(config, correlationId, body, timeoutMs),
    });
  } finally {
    // E7: one audit row per tool run, and the hour's totals, written before the reply leaves. Both are best effort.
    if (trace) await Promise.all([
      recordToolAudit(input.context, trace),
      input.context.product === "lifestyle" ? currentPlanFor(input.context.userId).then((plan) => recordAiUsage(chatUsage(trace!, input.expectedProvider, plan.key))) : null,
    ]);
  }
}

/**
 * One structured line per turn: prompt version, provider, model, attempts, model and tool timings, usage
 * and outcome. The correlation id joins it to the engine's own warnings. No message, argument or result.
 */
function logTurnTrace(trace: TurnTrace) {
  console.info(`[ai-trace] ${JSON.stringify(trace)}`);
}

// ---------------------------------------------------------------- task intelligence (Phase 4)
// Request/response calls, not turns: Next.js sends one authorized payload and
// gets one answer. Nothing here carries identity (no user, organization or
// record id); `ref`s are request-local. Mirrors services/intelligence/app/api/models.py.

/** The intelligence service could not answer; routes map this to 503 with their own message. */
export class TaskIntelligenceUnavailableError extends Error {
  constructor(public readonly code: string) { super(code); }
}

/** `feature` names the LifestyleOS feature whose hourly totals this call belongs to; a call that ran no model is not counted. */
async function postTaskIntelligence(path: string, body: unknown, timeoutMs: number, feature?: AiUsageFeature, plan = "free"): Promise<unknown> {
  let config;
  try { config = serviceConfiguration(); }
  catch { throw new TaskIntelligenceUnavailableError("INTELLIGENCE_NOT_CONFIGURED"); }
  const correlationId = newCorrelationId();
  let response: Response;
  try {
    response = await fetch(`${config.url}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${config.token}`, "x-correlation-id": correlationId },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch {
    console.error(`[intelligence] ${path} could not be reached (${correlationId}).`);
    throw new TaskIntelligenceUnavailableError("INTELLIGENCE_UNAVAILABLE");
  }
  if (!response.ok) {
    console.error(`[intelligence] ${path} failed (status ${response.status}, ${correlationId}).`);
    throw new TaskIntelligenceUnavailableError(response.status === 401 || response.status === 503 ? "INTELLIGENCE_AUTHENTICATION_FAILED" : "INTELLIGENCE_UNAVAILABLE");
  }
  const used = feature ? parseEngineUsage(response.headers.get("x-michael-usage")) : null;
  if (feature && used) {
    await recordAiUsage({
      feature, provider: used.provider, model: used.model, promptVersion: used.promptVersion, route: "quick", plan, ok: used.failure === null,
      modelCalls: used.calls, toolCalls: 0, toolFailures: 0, inputTokens: used.inputTokens, outputTokens: used.outputTokens, ms: used.ms,
    });
  }
  try { return await response.json(); }
  catch { throw new TaskIntelligenceUnavailableError("INTELLIGENCE_INVALID_RESPONSE"); }
}

/** Deterministic ranking of open tasks (no model). `asOfDate` is today on the owner's clock. */
export async function prioritizeTaskSignals(asOfDate: string, signals: TaskSignal[]): Promise<PrioritizationResponse> {
  const json = await postTaskIntelligence("/v1/tasks/prioritize", { schemaVersion: 1, asOfDate, signals }, 10_000);
  const parsed = prioritizationResponseSchema.safeParse(json);
  if (!parsed.success) throw new TaskIntelligenceUnavailableError("INTELLIGENCE_INVALID_RESPONSE");
  return parsed.data;
}

const suggestionResponseSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("suggestion"),
    categoryKey: z.string().max(120).nullable(),
    confidence: z.number().min(0).max(1).nullable(),
    sourceRef: z.string().min(1).max(200),
  }).strict(),
  z.object({ action: z.literal("error"), kind: z.enum(["provider", "agent", "configuration"]), code: z.string().min(1).max(80) }).strict(),
]);
export type CategorySuggestion = { categoryKey: string | null; confidence: number | null; sourceRef: string };

/** One category suggestion from the model, chosen only from registered keys; Python refuses the rest. */
export async function suggestTaskCategory(input: {
  product: "lifestyle" | "work";
  record: { title: string; description: string | null };
  expectedProvider: AIProviderName;
  dataUseAcknowledged: boolean;
  /** The published model for quick requests, or null for the engine's own. */
  model?: string | null;
  /** The person's plan, for the hour's usage totals. */
  plan?: string;
}): Promise<CategorySuggestion> {
  const json = await postTaskIntelligence("/v1/tasks/classify", {
    schemaVersion: 1,
    product: input.product,
    record: { title: input.record.title.slice(0, 200), description: input.record.description?.slice(0, 5_000) ?? null },
    expectedProvider: input.expectedProvider,
    dataUseAcknowledged: input.dataUseAcknowledged,
    ...(input.model ? { model: input.model } : {}),
  }, 65_000, input.product === "lifestyle" ? "CATEGORY" : undefined, input.plan);
  const parsed = suggestionResponseSchema.safeParse(json);
  if (!parsed.success) throw new TaskIntelligenceUnavailableError("INTELLIGENCE_INVALID_RESPONSE");
  if (parsed.data.action === "error") throw new TaskIntelligenceUnavailableError(parsed.data.code);
  const { categoryKey, confidence, sourceRef } = parsed.data;
  // An inference always states its confidence (DB CHECK); without one there is no suggestion.
  return categoryKey && confidence !== null ? { categoryKey, confidence, sourceRef } : { categoryKey: null, confidence: null, sourceRef };
}

const memorySelectionResponseSchema = z.object({
  schemaVersion: z.literal(1),
  modelVersion: z.string().min(1).max(40),
  queried: z.boolean(),
  matchedCount: z.number().int().min(0),
  selected: z.array(z.object({ ref: z.string().regex(/^m\d{1,4}$/), matched: z.boolean(), score: z.number().min(0) }).strict()).max(10),
}).strict();
export type MemorySelection = z.infer<typeof memorySelectionResponseSchema>;
export type MemoryCandidate = { ref: string; text: string; ageDays: number };

/**
 * Deterministic ranking of one scope's memories for a question (no model).
 * The caller has already filtered by owner, expiry and sensitivity in SQL;
 * candidates carry request-local refs and their text, never an id.
 */
export async function selectMemories(input: { product: "lifestyle" | "work"; query: string | null; limit: number; items: MemoryCandidate[] }): Promise<MemorySelection> {
  const json = await postTaskIntelligence("/v1/memory/select", { schemaVersion: 1, ...input }, 10_000);
  const parsed = memorySelectionResponseSchema.safeParse(json);
  if (!parsed.success) throw new TaskIntelligenceUnavailableError("INTELLIGENCE_INVALID_RESPONSE");
  return parsed.data;
}

const confidence = z.enum(["medium", "high"]);
const proposalResponseSchema = z.object({
  schemaVersion: z.literal(1),
  modelVersion: z.string().min(1).max(40),
  proposals: z.array(z.discriminatedUnion("kind", [
    z.object({
      key: z.string().regex(/^avoid_day_part:(morning|evening)$/),
      kind: z.literal("AVOID_DAY_PART"),
      dayPart: z.enum(["morning", "evening"]),
      change: z.object({ field: z.enum(["startTime", "endTime"]), value: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/) }).strict(),
      evidence: z.object({
        proposedInPart: z.number().int().min(0), deselectedInPart: z.number().int().min(0),
        proposedOutside: z.number().int().min(0), deselectedOutside: z.number().int().min(0),
      }).strict(),
      confidence,
    }).strict(),
    z.object({
      key: z.literal("focus_length"),
      kind: z.literal("FOCUS_LENGTH"),
      change: z.object({ field: z.literal("focusSessionMinutes"), value: z.number().int().min(15).max(180) }).strict(),
      evidence: z.object({
        sessions: z.number().int().min(0), nearMedian: z.number().int().min(0), medianMinutes: z.number().min(0),
        currentMinutes: z.number().int().min(0), latestDaysAgo: z.number().int().min(0),
      }).strict(),
      confidence,
    }).strict(),
    z.object({
      key: z.string().regex(/^habit_weekday:h\d{1,3}:[1-7]$/),
      kind: z.literal("HABIT_WEEKDAY"),
      habitRef: z.string().regex(/^h\d{1,3}$/),
      weekday: z.number().int().min(1).max(7),
      change: z.object({ field: z.literal("weekdays"), value: z.array(z.number().int().min(1).max(7)).min(1).max(6) }).strict(),
      evidence: z.object({
        scheduledOnDay: z.number().int().min(0), doneOnDay: z.number().int().min(0),
        scheduledOtherDays: z.number().int().min(0), doneOtherDays: z.number().int().min(0),
      }).strict(),
      confidence,
    }).strict(),
  ])).max(60),
}).strict();
export type PreferenceProposal = z.infer<typeof proposalResponseSchema>["proposals"][number];

export type ProposalEvidenceInput = {
  sessionsByHour: Array<{ hour: number; kept: number; deselected: number }>;
  suppressed: string[];
  /** PR 3 (E8): how many days ago the newest plan outcome was recorded; null when none. */
  sessionsLatestDaysAgo?: number | null;
  focus?: { currentMinutes: number; sessions: Array<{ plannedMinutes: number; focusedMinutes: number; daysAgo: number }> } | null;
  habits?: Array<{ ref: string; weekdays: number[]; byWeekday: Array<{ weekday: number; scheduled: number; done: number }>; latestDaysAgo: number | null }>;
};

/**
 * Michael's preference proposals from one user's evidence (no model): plan outcomes per local start hour,
 * completed focus-session lengths, and habit check-ins per weekday under request-local refs. No ids, no titles,
 * no dates beyond "days ago".
 */
export async function proposePreferences(input: ProposalEvidenceInput) {
  const json = await postTaskIntelligence("/v1/feedback/proposals", { schemaVersion: 1, ...input }, 10_000);
  const parsed = proposalResponseSchema.safeParse(json);
  if (!parsed.success) throw new TaskIntelligenceUnavailableError("INTELLIGENCE_INVALID_RESPONSE");
  return parsed.data;
}

const captureKind = z.enum(["TASK", "GOAL", "HABIT", "REMINDER", "CALENDAR_EVENT", "NOTE", "PROJECT"]);
const captureResponseSchema = z.discriminatedUnion("action", [
  z.object({
    schemaVersion: z.literal(1),
    action: z.literal("interpretation"),
    kind: captureKind,
    values: z.record(z.string().max(40), z.union([z.string().max(5000), z.number(), z.array(z.number().int()).max(7)])),
    questions: z.array(z.string().max(200)).max(4),
    link: z.union([z.object({ goalRef: z.string().regex(/^g\d{1,3}$/) }).strict(), z.object({ projectRef: z.string().regex(/^p\d{1,3}$/) }).strict(), z.null()]),
    source: z.enum(["model", "rules"]),
    fallbackReason: z.enum(["MODEL_UNAVAILABLE", "MODEL_INVALID"]).nullable(),
    promptVersion: z.string().min(1).max(40),
  }).strict(),
  z.object({ action: z.literal("error"), kind: z.enum(["provider", "agent", "configuration"]), code: z.string().min(1).max(80) }).strict(),
]);
export type CaptureInterpretation = Extract<z.infer<typeof captureResponseSchema>, { action: "interpretation" }>;

/**
 * One capture, interpreted by Michael's engine: the model when `useModel` (AI on, consent, provider terms), else
 * the deterministic rules. Goals and projects travel by request-local refs (g1, p1) and titles, never ids. An
 * "error" action (the provider changed, or the unpaid-tier terms were not acknowledged) is returned to the caller,
 * which answers with the rules instead.
 */
export async function interpretCaptureText(input: {
  text: string; today: string; useModel: boolean; expectedProvider: AIProviderName | null; dataUseAcknowledged: boolean;
  goals: Array<{ ref: string; title: string }>; projects: Array<{ ref: string; title: string }>;
  model?: string | null; plan?: string;
}): Promise<CaptureInterpretation | { action: "error"; code: string }> {
  const json = await postTaskIntelligence("/v1/capture/interpret", {
    schemaVersion: 1,
    text: input.text.slice(0, 1000),
    today: input.today,
    useModel: input.useModel,
    expectedProvider: input.expectedProvider,
    dataUseAcknowledged: input.dataUseAcknowledged,
    goals: input.goals.slice(0, 20).map(({ ref, title }) => ({ ref, title: title.slice(0, 160) })),
    projects: input.projects.slice(0, 20).map(({ ref, title }) => ({ ref, title: title.slice(0, 160) })),
    ...(input.useModel && input.model ? { model: input.model } : {}),
  }, input.useModel ? 30_000 : 10_000, "CAPTURE", input.plan);
  const parsed = captureResponseSchema.safeParse(json);
  if (!parsed.success) throw new TaskIntelligenceUnavailableError("INTELLIGENCE_INVALID_RESPONSE");
  return parsed.data.action === "error" ? { action: "error", code: parsed.data.code } : parsed.data;
}

const scenarioResponseSchema = z.discriminatedUnion("action", [
  z.object({
    schemaVersion: z.literal(1),
    action: z.literal("interpretation"),
    commitments: z.array(z.object({
      title: z.string().min(1).max(80),
      minutesPerWeek: z.number().int().min(15).max(4200).nullable(),
      weeks: z.number().int().min(1).max(52),
      weeksStated: z.boolean(),
    }).strict()).min(1).max(3),
    questions: z.array(z.string().max(200)).max(4),
    source: z.enum(["model", "rules"]),
    fallbackReason: z.enum(["MODEL_UNAVAILABLE", "MODEL_INVALID"]).nullable(),
    promptVersion: z.string().min(1).max(40),
  }).strict(),
  z.object({ action: z.literal("error"), kind: z.enum(["provider", "agent", "configuration"]), code: z.string().min(1).max(80) }).strict(),
]);
export type ScenarioInterpretation = Extract<z.infer<typeof scenarioResponseSchema>, { action: "interpretation" }>;

/**
 * A what-if question as structured assumptions (PR 3, Feature B): the model when `useModel`, else the engine's
 * deterministic rules. Only the person's words travel: no id, no record. The simulation is never the engine's.
 */
export async function interpretScenarioText(input: { text: string; useModel: boolean; expectedProvider: AIProviderName | null; dataUseAcknowledged: boolean; model?: string | null; plan?: string }): Promise<ScenarioInterpretation | { action: "error"; code: string }> {
  const json = await postTaskIntelligence("/v1/scenario/interpret", {
    schemaVersion: 1, text: input.text.slice(0, 500), useModel: input.useModel,
    expectedProvider: input.expectedProvider, dataUseAcknowledged: input.dataUseAcknowledged,
    ...(input.useModel && input.model ? { model: input.model } : {}),
  }, input.useModel ? 30_000 : 10_000, "SCENARIO", input.plan);
  const parsed = scenarioResponseSchema.safeParse(json);
  if (!parsed.success) throw new TaskIntelligenceUnavailableError("INTELLIGENCE_INVALID_RESPONSE");
  return parsed.data.action === "error" ? { action: "error", code: parsed.data.code } : parsed.data;
}

