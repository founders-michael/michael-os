import "server-only";

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { recordAiUsage } from "@/lib/ai-usage";
import { getAiConfig } from "@/lib/ai-config";
import { engineRouting, modelForRoute, MODEL_NAME, type RouteKey } from "@/lib/ai-config-model";
import { adminTransaction, recordAudit, writeAudit } from "@/lib/admin/audit-service";
import { AdminError, adminRefusal } from "@/lib/admin/admin-errors";
import { reasonSchema } from "@/lib/admin/confirmations";
import { draftProblem, draftStage, MAX_SECTION_CHARS } from "@/lib/admin/ai-prompt-model";
import { engineAbout, evaluate, previewMessage, tryPrompt } from "@/lib/admin/engine-admin";
import { LIFESTYLE_TOOLS } from "@/lib/admin/ai-service";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { RequestMeta } from "@/lib/admin/request-meta";

/**
 * Drafts of Michael's instruction, trying them, and evaluation runs. A draft never reaches a user: the text
 * Michael runs on lives in services/intelligence/app/prompts with a pinned version, and becomes live by a
 * release. The console writes, tries and proposes; it cannot publish.
 */
const auditActor = (actor: AdminSessionActor) => ({ userId: actor.userId, email: actor.email, roleKey: actor.roleKey });
const text = z.string().trim().min(1).max(MAX_SECTION_CHARS);
const message = z.string().trim().min(1, "Write a message to try.").max(2_000);

export const draftCreateSchema = z.object({ section: z.string().regex(/^[A-Za-z]{1,40}$/), text }).strict();
export const draftChangeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), text }).strict(),
  z.object({ action: z.literal("propose"), reason: reasonSchema }).strict(),
  z.object({ action: z.literal("withdraw"), reason: reasonSchema }).strict(),
]);
export const trySchema = z.object({ message, section: z.string().max(40).optional(), text: text.optional(), dataUseAcknowledged: z.boolean().default(false) }).strict()
  .refine((value) => (value.section === undefined) === (value.text === undefined), "A draft needs its section and its text.");
export const previewSchema = z.object({ message, reply: z.string().trim().max(6_000).optional() }).strict();
export const evaluationSchema = z.object({ mode: z.enum(["replay", "live"]), sample: z.number().int().min(1).max(12).default(6), draftId: z.string().max(64).optional() }).strict();
export const modelTestSchema = z.object({ model: z.string().regex(MODEL_NAME) }).strict();

/** Michael's instruction as the engine runs it now. */
export async function liveSections() {
  const about = await engineAbout();
  const prompt = about?.prompts.find((item) => item.name === "michael");
  return prompt ? { version: prompt.promptVersion, digest: prompt.promptDigest, sections: prompt.entries.filter((entry) => entry.kind === "section") } : null;
}

async function liveSection(key: string) {
  const live = await liveSections();
  if (!live) throw new AdminError(503, "ENGINE_UNREACHABLE", "Michael's engine could not be reached, so the live text cannot be read.");
  const section = live.sections.find((item) => item.key === key);
  if (!section) throw adminRefusal.notFound("That section");
  return { ...section, version: live.version };
}

function checkText(value: string, placeholders: readonly string[]) {
  const problem = draftProblem(value, placeholders);
  if (problem) throw adminRefusal.invalid(problem);
}

export async function listDrafts() {
  const [rows, live] = await Promise.all([
    prisma.aiPromptDraft.findMany({ where: { status: { not: "WITHDRAWN" } }, orderBy: { updatedAt: "desc" }, take: 30 }),
    liveSections(),
  ]);
  const ids = [...new Set(rows.flatMap((row) => [row.createdById, row.updatedById]))];
  const [people, runs] = rows.length ? await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true } }),
    prisma.aiEvaluationRun.findMany({ where: { draftId: { in: rows.map((row) => row.id) }, live: true }, orderBy: { createdAt: "desc" }, take: 60, select: { draftId: true, passed: true, cases: true, createdAt: true } }),
  ]) : [[], []];
  const email = new Map(people.map((person) => [person.id, person.email]));
  return rows.map((row) => {
    const liveText = live?.sections.find((section) => section.key === row.section)?.text ?? null;
    const run = runs.find((item) => item.draftId === row.id && item.createdAt >= row.updatedAt);
    return {
      id: row.id, section: row.section, text: row.text, baseText: row.baseText, baseVersion: row.baseVersion, reason: row.reason, stage: draftStage(row, liveText),
      // The live text moved on since this was written, so the diff against it is not the diff the author saw.
      outdated: liveText !== null && liveText !== row.baseText && liveText !== row.text,
      createdBy: email.get(row.createdById) ?? "a removed admin", updatedBy: email.get(row.updatedById) ?? "a removed admin", updatedAt: row.updatedAt.toISOString(),
      evaluation: run ? { passed: run.passed, cases: run.cases } : null,
    };
  });
}
export type PromptDraftRow = Awaited<ReturnType<typeof listDrafts>>[number];

export async function createDraft(actor: AdminSessionActor, input: z.infer<typeof draftCreateSchema>, meta: RequestMeta) {
  const live = await liveSection(input.section);
  checkText(input.text, live.placeholders);
  if (input.text === live.text) throw adminRefusal.conflict("This is the live text. Change something first.");
  return adminTransaction(async (tx) => {
    const draft = await tx.aiPromptDraft.create({ data: { section: input.section, baseVersion: live.version, baseText: live.text, text: input.text, createdById: actor.userId, updatedById: actor.userId }, select: { id: true } });
    await writeAudit(tx, { actor: auditActor(actor), action: "ai.prompt.draft", category: "ai", result: "SUCCESS", targetType: "prompt-draft", targetId: draft.id, details: { section: input.section, basedOn: live.version, characters: input.text.length }, meta });
    return draft;
  });
}

export async function changeDraft(actor: AdminSessionActor, id: string, input: z.infer<typeof draftChangeSchema>, meta: RequestMeta) {
  const placeholders = input.action === "save" ? (await liveSection((await draftOr404(id)).section)).placeholders : [];
  if (input.action === "save") checkText(input.text, placeholders);
  return adminTransaction(async (tx) => {
    const draft = await tx.aiPromptDraft.findUnique({ where: { id } });
    if (!draft) throw adminRefusal.notFound("That draft");
    if (draft.status === "WITHDRAWN") throw adminRefusal.conflict("This draft was withdrawn.");
    if (input.action === "save" && draft.status === "PROPOSED") throw adminRefusal.conflict("This draft is proposed for release. Withdraw it and start another to change the text.");
    if (input.action === "propose") {
      if (draft.status === "PROPOSED") throw adminRefusal.conflict("This draft is already proposed.");
      const run = await tx.aiEvaluationRun.findFirst({ where: { draftId: id, live: true, createdAt: { gte: draft.updatedAt } }, orderBy: { createdAt: "desc" }, select: { id: true } });
      if (!run) throw adminRefusal.conflict("Evaluate this text with the model first, so whoever releases it can see how it did.");
    }
    const status = input.action === "propose" ? "PROPOSED" as const : input.action === "withdraw" ? "WITHDRAWN" as const : draft.status;
    // `updatedAt` is when the text last changed, which is what an evaluation is compared with.
    await tx.aiPromptDraft.update({ where: { id: draft.id }, data: { status, updatedById: actor.userId, ...(input.action === "save" ? { text: input.text } : { reason: input.reason, updatedAt: draft.updatedAt }) } });
    await writeAudit(tx, {
      actor: auditActor(actor), action: `ai.prompt.${input.action}`, category: "ai", result: "SUCCESS", targetType: "prompt-draft", targetId: id, reason: input.action === "save" ? null : input.reason,
      details: { section: draft.section, basedOn: draft.baseVersion }, meta,
    });
    return { id, status };
  });
}

async function draftOr404(id: string) {
  const draft = await prisma.aiPromptDraft.findUnique({ where: { id }, select: { id: true, section: true, text: true, status: true } });
  if (!draft || draft.status === "WITHDRAWN") throw adminRefusal.notFound("That draft");
  return draft;
}

/** What a console test used goes into the same totals as everyone's, because it is paid for from the same budget. */
async function countConsoleUse(run: { model: string | null; promptVersion: string; usage: { inputTokens: number; outputTokens: number } | null; ms: number; calls: number }) {
  const provider = (await engineAbout())?.provider;
  if (!provider || !run.model || !run.usage) return;
  await recordAiUsage({ feature: "CONSOLE", provider, model: run.model, promptVersion: run.promptVersion, route: "", plan: "", ok: true, modelCalls: run.calls, toolCalls: 0, toolFailures: 0, ...run.usage, ms: run.ms });
}

/** How a message would be handled up to the model, with the published routing. Calls no model. */
export async function previewForAdmin(input: z.infer<typeof previewSchema>) {
  const config = await getAiConfig();
  const allowedTools = LIFESTYLE_TOOLS.map((tool) => tool.name).filter((name) => !config.disabledTools.includes(name));
  return previewMessage({ message: input.message, allowedTools, routing: engineRouting(config), ...(input.reply ? { reply: input.reply } : {}) });
}

async function modelOf(route: RouteKey) {
  return modelForRoute(await getAiConfig(), route);
}

/** Answers one made-up message with the live instruction or a draft. The message is not stored, here or in the audit log. */
export async function tryForAdmin(actor: AdminSessionActor, input: z.infer<typeof trySchema>, meta: RequestMeta) {
  const result = await tryPrompt({ message: input.message, overrides: input.section && input.text ? { [input.section]: input.text } : {}, model: await modelOf("general"), dataUseAcknowledged: input.dataUseAcknowledged });
  await Promise.all([
    countConsoleUse({ ...result, calls: 1 }),
    recordAudit({ actor: auditActor(actor), action: "ai.prompt.try", category: "ai", result: "SUCCESS", targetType: "prompt", targetId: input.section ?? null, details: { model: result.model, draft: result.draft }, meta }),
  ]);
  return result;
}

/** One short call to a named model: whether the provider has it, and how long it takes. */
export async function testModel(actor: AdminSessionActor, input: z.infer<typeof modelTestSchema>, meta: RequestMeta) {
  const result = await tryPrompt({ message: "Reply with the word ready.", overrides: {}, model: input.model, dataUseAcknowledged: true });
  await Promise.all([
    countConsoleUse({ ...result, calls: 1 }),
    recordAudit({ actor: auditActor(actor), action: "ai.model.test", category: "ai", result: "SUCCESS", targetType: "model", targetId: result.model, details: { ms: result.ms }, meta }),
  ]);
  // A name of another provider is answered by the configured model; say so rather than pass it off as a test.
  return { model: result.model, tested: result.model === input.model, ms: result.ms, usage: result.usage, replied: result.reply.length > 0 };
}

const runSelect = { id: true, live: true, provider: true, model: true, promptVersion: true, draftId: true, cases: true, passed: true, byArea: true, failures: true, secondsP50: true, secondsP90: true, startedById: true, createdAt: true } as const;

/** Runs the evaluation cases and keeps the result. A live run asks the model, with the draft when one is named. */
export async function runEvaluation(actor: AdminSessionActor, input: z.infer<typeof evaluationSchema>, meta: RequestMeta) {
  const draft = input.draftId ? await draftOr404(input.draftId) : null;
  if (draft && input.mode === "replay") throw adminRefusal.invalid("A replay uses prepared answers, so it cannot judge a draft. Choose the model run.");
  const started = Date.now();
  const result = await evaluate({ mode: input.mode, sample: input.sample, overrides: draft ? { [draft.section]: draft.text } : {}, model: await modelOf("general") });
  const run = await adminTransaction(async (tx) => {
    const row = await tx.aiEvaluationRun.create({
      data: {
        live: input.mode === "live", provider: result.provider, model: result.model, promptVersion: result.promptVersion, promptDigest: result.promptDigest, draftId: draft?.id ?? null,
        cases: result.summary.cases, passed: result.summary.passed, byArea: result.summary.byArea, failures: result.failures,
        inputTokens: result.usage?.inputTokens ?? 0, outputTokens: result.usage?.outputTokens ?? 0, secondsP50: result.summary.secondsP50, secondsP90: result.summary.secondsP90, startedById: actor.userId,
      },
      select: { id: true },
    });
    await writeAudit(tx, { actor: auditActor(actor), action: "ai.evaluation.run", category: "ai", result: "SUCCESS", targetType: "evaluation", targetId: row.id, details: { mode: input.mode, passed: result.summary.passed, cases: result.summary.cases, ...(draft ? { draft: draft.id } : {}) }, meta });
    return row;
  });
  await countConsoleUse({ model: result.model, promptVersion: result.promptVersion, usage: result.usage, ms: Date.now() - started, calls: result.summary.cases });
  return { id: run.id, passed: result.summary.passed, cases: result.summary.cases };
}

export async function evaluationHistory() {
  const rows = await prisma.aiEvaluationRun.findMany({ orderBy: { createdAt: "desc" }, take: 20, select: runSelect });
  const people = rows.length ? await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.startedById))] } }, select: { id: true, email: true } }) : [];
  const email = new Map(people.map((person) => [person.id, person.email]));
  return rows.map(({ startedById, ...row }) => ({
    ...row, createdAt: row.createdAt.toISOString(), startedBy: email.get(startedById) ?? "a removed admin",
    byArea: row.byArea as Record<string, string>, failures: row.failures as Array<{ case: string; reasons: string[] }>,
  }));
}
export type EvaluationRow = Awaited<ReturnType<typeof evaluationHistory>>[number];
