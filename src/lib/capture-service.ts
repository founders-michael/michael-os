import "server-only";

/**
 * The Universal Capture Inbox (PR 2, Feature A). A capture is the user's own words, saved first and organised
 * after: Michael's engine suggests what it is (a model when the user allows one, else the deterministic rules),
 * the user reviews and edits the preview, and only their Convert creates the record, through the same
 * create-within functions the record's own screen uses. Every read and write is scoped by userId (rule 2).
 *
 * A suggestion is an inference, never a fact (§10.4): it is stored with its source and shown as a suggestion
 * until the user converts it, and the converted record is created from the values the user confirmed.
 */
import { Prisma, type CaptureItem } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { isSerializationConflict, serializableTransaction } from "@/lib/serializable-transaction";
import { getAIConfiguration } from "@/lib/ai/config";
import { checkAIRateLimit } from "@/lib/ai/rate-limit";
import { hasAiConsent } from "@/lib/ai-consent-service";
import { CalendarConflictError, afterCalendarEventCreated, createCalendarEventWithin } from "@/lib/calendar-service";
import {
  captureCreateInput, destinationOf, missingFor, normalizeCaptureValues, type CaptureKind, type CaptureLink, type CaptureValues, type CreateInput,
} from "@/lib/capture-model";
import { CAPTURE_OPEN_LIMIT, type CaptureCreateInput, type CaptureListQuery, type CaptureUpdateInput, type CaptureView } from "@/lib/capture-validation";
import { DomainError } from "@/lib/domain-error";
import { GoalAlignmentError, linkNewTaskToGoalWithin } from "@/lib/goal-alignment-service";
import { afterGoalCreated, createGoalWithin } from "@/lib/goal-service";
import { afterHabitCreated, createHabitWithin } from "@/lib/habit-service";
import { interpretCaptureText, TaskIntelligenceUnavailableError, type CaptureInterpretation } from "@/lib/intelligence-client";
import { createProjectWithin } from "@/lib/life-project-service";
import { userClock } from "@/lib/life-api";
import { afterTaskCreated, createTaskWithin, taskReminderAt, TaskRecurrenceError } from "@/lib/task-service";

export class CaptureError extends DomainError {}

type Tx = Prisma.TransactionClient;
type CaptureStatus = CaptureItem["status"];

const OPEN: CaptureStatus[] = ["NEW", "INTERPRETED", "NEEDS_INPUT", "FAILED"];
const VIEW_STATUSES: Record<CaptureView, CaptureStatus[]> = { inbox: OPEN, kept: ["KEPT"], converted: ["CONVERTED"], dismissed: ["DISMISSED"] };
/** Statuses a conversion may start from: an open capture, or a kept note the user now wants as a record. */
const CONVERTIBLE: CaptureStatus[] = [...OPEN, "KEPT"];
/** Candidates offered for a link, by request-local ref: at most twenty of each (the engine's bound). */
const CANDIDATE_LIMIT = 20;

const notFound = () => new CaptureError(404, "CAPTURE_NOT_FOUND", "That capture was not found.");

/** The stored suggestion (CaptureItem.suggestion): values in the kind's shape, the questions and a link by id. */
type StoredSuggestion = {
  v: 1;
  values: CaptureValues;
  questions: string[];
  link: { goalId: string } | { projectId: string } | null;
  /** "model" or "rules" for Michael's suggestion; "user" once the user edited it. */
  source: "model" | "rules" | "user";
  /** Why the rules answered when a model was allowed: shown, never hidden. */
  fallback: "MODEL_UNAVAILABLE" | "MODEL_INVALID" | "RATE_LIMITED" | "PROVIDER_TERMS" | null;
};

export type CaptureDto = {
  id: string;
  text: string;
  status: CaptureStatus;
  createdAt: string;
  /** Changes on every write: the screen keys its editable preview on it. */
  updatedAt: string;
  kind: CaptureKind | null;
  values: CaptureValues;
  questions: string[];
  link: { kind: "goal" | "project"; id: string; title: string } | null;
  missing: string[];
  source: StoredSuggestion["source"] | null;
  fallback: StoredSuggestion["fallback"];
  failure: string | null;
  converted: { kind: CaptureKind; available: boolean; href: string; label: string } | null;
};

function readSuggestion(value: Prisma.JsonValue | null): StoredSuggestion | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.v !== 1 || typeof record.values !== "object" || record.values === null) return null;
  return record as unknown as StoredSuggestion;
}

type LinkTitles = { goals: Map<string, string>; projects: Map<string, string> };

/** Titles for the links on a page of captures: one query per kind, scoped by userId, never one per row (rule 9.1). */
async function linkTitles(userId: string, rows: CaptureItem[]): Promise<LinkTitles> {
  const goalIds = new Set<string>(); const projectIds = new Set<string>();
  for (const row of rows) {
    const link = readSuggestion(row.suggestion)?.link;
    if (link && "goalId" in link) goalIds.add(link.goalId);
    if (link && "projectId" in link) projectIds.add(link.projectId);
  }
  const [goals, projects] = await Promise.all([
    goalIds.size ? prisma.goal.findMany({ where: { userId, id: { in: [...goalIds] } }, select: { id: true, title: true } }) : [],
    projectIds.size ? prisma.lifeProject.findMany({ where: { userId, id: { in: [...projectIds] } }, select: { id: true, name: true } }) : [],
  ]);
  return { goals: new Map(goals.map(({ id, title }) => [id, title])), projects: new Map(projects.map(({ id, name }) => [id, name])) };
}

function convertedRecordId(row: CaptureItem) {
  return row.convertedTaskId ?? row.convertedGoalId ?? row.convertedHabitId ?? row.convertedEventId ?? row.convertedProjectId;
}

function toDto(row: CaptureItem, titles: LinkTitles, timeZone: string): CaptureDto {
  const suggestion = readSuggestion(row.suggestion);
  const kind = (row.convertedKind ?? row.suggestedKind) as CaptureKind | null;
  const values = suggestion?.values ?? {};
  let link: CaptureDto["link"] = null;
  if (suggestion?.link && "goalId" in suggestion.link) {
    const title = titles.goals.get(suggestion.link.goalId);
    if (title) link = { kind: "goal", id: suggestion.link.goalId, title };
  } else if (suggestion?.link && "projectId" in suggestion.link) {
    const title = titles.projects.get(suggestion.link.projectId);
    if (title) link = { kind: "project", id: suggestion.link.projectId, title };
  }
  const recordId = convertedRecordId(row);
  return {
    id: row.id,
    text: row.text,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    kind,
    values,
    questions: suggestion?.questions ?? [],
    link,
    missing: kind && kind !== "NOTE" && row.status !== "CONVERTED" ? missingFor(kind, values, timeZone) : [],
    source: suggestion?.source ?? null,
    fallback: suggestion?.fallback ?? null,
    failure: row.status === "FAILED" ? row.failureCode : null,
    converted: row.convertedKind
      ? { kind: row.convertedKind as CaptureKind, available: Boolean(recordId), ...destinationOf(row.convertedKind as CaptureKind, row.convertedProjectId) }
      : null,
  };
}

async function present(userId: string, rows: CaptureItem[], timeZone?: string) {
  const zone = timeZone ?? (await userClock(userId)).timeZone;
  const titles = await linkTitles(userId, rows);
  return rows.map((row) => toDto(row, titles, zone));
}

/** Retried on a serialization conflict, so a lost race re-reads and answers from its own guard (rule 4). */
const serializable = serializableTransaction;

export async function listCaptures(userId: string, query: CaptureListQuery) {
  const statuses = VIEW_STATUSES[query.view];
  const [rows, counts] = await Promise.all([
    prisma.captureItem.findMany({
      where: { userId, status: { in: statuses } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.limit,
      take: query.limit + 1,
    }),
    prisma.captureItem.groupBy({ by: ["status"], where: { userId }, _count: { _all: true } }),
  ]);
  const byStatus = new Map(counts.map((row) => [row.status, row._count._all]));
  const count = (view: CaptureView) => VIEW_STATUSES[view].reduce((sum, status) => sum + (byStatus.get(status) ?? 0), 0);
  return {
    captures: await present(userId, rows.slice(0, query.limit)),
    page: query.page,
    hasMore: rows.length > query.limit,
    counts: { inbox: count("inbox"), kept: count("kept"), converted: count("converted"), dismissed: count("dismissed") },
  };
}

/** Open captures and how many of them need a detail from the user: one grouped, indexed query ([userId, status]). */
export async function openCaptureCounts(userId: string) {
  const rows = await prisma.captureItem.groupBy({ by: ["status"], where: { userId, status: { in: OPEN } }, _count: { _all: true } });
  return {
    open: rows.reduce((sum, row) => sum + row._count._all, 0),
    needsInput: rows.find((row) => row.status === "NEEDS_INPUT")?._count._all ?? 0,
  };
}

export async function getCapture(userId: string, captureId: string) {
  const row = await prisma.captureItem.findFirst({ where: { id: captureId, userId } });
  if (!row) throw notFound();
  return (await present(userId, [row]))[0];
}

export async function createCapture(userId: string, input: CaptureCreateInput) {
  const row = await serializable(async (tx) => {
    const open = await tx.captureItem.count({ where: { userId, status: { in: OPEN } } });
    if (open >= CAPTURE_OPEN_LIMIT) throw new CaptureError(409, "INBOX_FULL", `Your inbox holds ${CAPTURE_OPEN_LIMIT} captures. Convert, keep or dismiss some first.`);
    return tx.captureItem.create({ data: { userId, text: input.text } });
  });
  return (await present(userId, [row]))[0];
}

/** Whether a model may read this capture, by the same gates as a chat turn; otherwise why not (the rules answer). */
async function modelTerms(userId: string, dataUseAcknowledged: boolean): Promise<
  { useModel: true; provider: "gemini" | "ollama"; dataUseAcknowledged: boolean } | { useModel: false; fallback: StoredSuggestion["fallback"] }
> {
  let config;
  try { config = getAIConfiguration(); } catch { return { useModel: false, fallback: null }; }
  if (!config.enabled) return { useModel: false, fallback: null };
  let consented = false;
  try { consented = await hasAiConsent(userId, config.provider); } catch { consented = false; }
  if (!consented) return { useModel: false, fallback: null };
  if (config.dataTier === "unpaid" && !dataUseAcknowledged) return { useModel: false, fallback: "PROVIDER_TERMS" };
  if (!checkAIRateLimit(userId).allowed) return { useModel: false, fallback: "RATE_LIMITED" };
  return { useModel: true, provider: config.provider, dataUseAcknowledged };
}

/** The user's active goals and open projects, by request-local ref; the refs map back to ids only here. */
async function linkCandidates(userId: string) {
  const [goals, projects] = await Promise.all([
    prisma.goal.findMany({ where: { userId, status: "ACTIVE" }, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], take: CANDIDATE_LIMIT, select: { id: true, title: true } }),
    prisma.lifeProject.findMany({ where: { userId, status: { in: ["PLANNED", "ACTIVE", "ON_HOLD"] } }, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], take: CANDIDATE_LIMIT, select: { id: true, name: true } }),
  ]);
  return {
    goals: goals.map((goal, index) => ({ ref: `g${index + 1}`, id: goal.id, title: goal.title })),
    projects: projects.map((project, index) => ({ ref: `p${index + 1}`, id: project.id, title: project.name })),
  };
}

/**
 * Asks Michael what a capture is. Only an open capture is interpreted; the write is guarded on its status, so a
 * capture converted meanwhile is never overwritten. An unreachable engine marks it FAILED (retry, or choose a kind
 * yourself): the capture itself is never lost.
 */
export async function interpretCapture(userId: string, captureId: string, options: { dataUseAcknowledged: boolean }) {
  const row = await prisma.captureItem.findFirst({ where: { id: captureId, userId } });
  if (!row) throw notFound();
  if (!OPEN.includes(row.status)) throw new CaptureError(409, "CAPTURE_NOT_OPEN", "Only a capture in your inbox can be interpreted.");
  const { timeZone, today } = await userClock(userId);
  const [terms, candidates] = await Promise.all([modelTerms(userId, options.dataUseAcknowledged), linkCandidates(userId)]);
  const request = {
    text: row.text, today,
    goals: candidates.goals.map(({ ref, title }) => ({ ref, title })),
    projects: candidates.projects.map(({ ref, title }) => ({ ref, title })),
  };

  let result: CaptureInterpretation;
  let fallback: StoredSuggestion["fallback"] = terms.useModel ? null : terms.fallback;
  try {
    const first = await interpretCaptureText({
      ...request, useModel: terms.useModel,
      expectedProvider: terms.useModel ? terms.provider : null,
      dataUseAcknowledged: terms.useModel ? terms.dataUseAcknowledged : false,
    });
    if (first.action === "error") {
      // The engine refused the model on its own terms (provider changed, terms not acknowledged): the rules answer.
      fallback = "PROVIDER_TERMS";
      const second = await interpretCaptureText({ ...request, useModel: false, expectedProvider: null, dataUseAcknowledged: false });
      if (second.action === "error") throw new TaskIntelligenceUnavailableError(second.code);
      result = second;
    } else {
      result = first;
      if (first.fallbackReason) fallback = first.fallbackReason;
    }
  } catch (error) {
    if (!(error instanceof TaskIntelligenceUnavailableError)) throw error;
    console.error(`[capture] Interpretation failed (${error.code}).`);
    const failed = await prisma.captureItem.updateMany({
      where: { id: row.id, userId, status: { in: OPEN } },
      data: { status: "FAILED", failureCode: "ENGINE_UNAVAILABLE", attempts: { increment: 1 } },
    });
    if (failed.count === 0) throw new CaptureError(409, "CAPTURE_NOT_OPEN", "This capture changed while Michael was reading it.");
    return getCapture(userId, row.id);
  }

  // A code only, never the words: how often the rules stand in for a model is an operational signal.
  if (fallback) console.warn(`[capture] The rules interpreted a capture (${fallback}).`);
  const kind = result.kind as CaptureKind;
  const values = normalizeCaptureValues(kind, result.values, timeZone);
  let link: StoredSuggestion["link"] = null;
  if (result.link && "goalRef" in result.link) {
    const goal = candidates.goals.find(({ ref }) => ref === (result.link as { goalRef: string }).goalRef);
    if (goal) link = { goalId: goal.id };
  } else if (result.link && "projectRef" in result.link) {
    const project = candidates.projects.find(({ ref }) => ref === (result.link as { projectRef: string }).projectRef);
    if (project) link = { projectId: project.id };
  }
  const suggestion: StoredSuggestion = { v: 1, values, questions: result.questions, link, source: result.source, fallback };
  const needsInput = kind !== "NOTE" && missingFor(kind, values, timeZone).length > 0;
  const saved = await prisma.captureItem.updateMany({
    where: { id: row.id, userId, status: { in: OPEN } },
    data: {
      status: needsInput ? "NEEDS_INPUT" : "INTERPRETED",
      suggestedKind: kind,
      suggestion: suggestion as unknown as Prisma.InputJsonValue,
      interpretedBy: `${result.source}:${result.promptVersion}`.slice(0, 80),
      failureCode: null,
      attempts: { increment: 1 },
    },
  });
  if (saved.count === 0) throw new CaptureError(409, "CAPTURE_NOT_OPEN", "This capture changed while Michael was reading it.");
  return getCapture(userId, row.id);
}

/** Checks a link the user chose against their own records; returns it with its title for the preview. */
async function ownLink(tx: Tx | typeof prisma, userId: string, link: CaptureUpdateInput["link"]): Promise<CaptureLink> {
  if (!link) return null;
  if ("goalId" in link) {
    const goal = await tx.goal.findFirst({ where: { id: link.goalId, userId }, select: { id: true, title: true } });
    if (!goal) throw new CaptureError(400, "GOAL_NOT_FOUND", "Choose one of your own goals.");
    return { goalId: goal.id, title: goal.title };
  }
  const project = await tx.lifeProject.findFirst({ where: { id: link.projectId, userId }, select: { id: true, name: true } });
  if (!project) throw new CaptureError(400, "PROJECT_NOT_FOUND", "Choose one of your own projects.");
  return { projectId: project.id, title: project.name };
}

function storedLink(link: CaptureLink): StoredSuggestion["link"] {
  if (!link) return null;
  return "goalId" in link ? { goalId: link.goalId } : { projectId: link.projectId };
}

/** The user's own edit of the preview. Their kind, values and link replace Michael's; the source becomes "user". */
export async function updateCaptureSuggestion(userId: string, captureId: string, input: CaptureUpdateInput) {
  const { timeZone } = await userClock(userId);
  const link = await ownLink(prisma, userId, input.link);
  const values = normalizeCaptureValues(input.kind, input.values, timeZone);
  const needsInput = input.kind !== "NOTE" && missingFor(input.kind, values, timeZone).length > 0;
  const suggestion: StoredSuggestion = { v: 1, values, questions: [], link: storedLink(link), source: "user", fallback: null };
  const updated = await prisma.captureItem.updateMany({
    where: { id: captureId, userId, status: { in: OPEN } },
    data: { status: needsInput ? "NEEDS_INPUT" : "INTERPRETED", suggestedKind: input.kind, suggestion: suggestion as unknown as Prisma.InputJsonValue, failureCode: null },
  });
  if (updated.count === 0) {
    await getCapture(userId, captureId); // 404 when it is not the caller's
    throw new CaptureError(409, "CAPTURE_NOT_OPEN", "Only a capture in your inbox can be edited.");
  }
  return getCapture(userId, captureId);
}

type Created = { target: CreateInput["target"]; id: string };

async function createRecordWithin(tx: Tx, userId: string, create: CreateInput, remindAt: Date | null): Promise<Created> {
  switch (create.target) {
    case "task": {
      const task = await createTaskWithin(tx, userId, create.input, remindAt);
      if (create.goalId) await linkNewTaskToGoalWithin(tx, userId, task.id, create.goalId);
      return { target: "task", id: task.id };
    }
    case "goal": return { target: "goal", id: (await createGoalWithin(tx, userId, create.input)).id };
    case "habit": return { target: "habit", id: (await createHabitWithin(tx, userId, create.input)).id };
    case "event": return { target: "event", id: (await createCalendarEventWithin(tx, userId, create.input)).id };
    case "project": return { target: "project", id: await createProjectWithin(tx, userId, create.input) };
  }
}

function targetColumn(created: Created): Prisma.CaptureItemUncheckedUpdateInput {
  switch (created.target) {
    case "task": return { convertedTaskId: created.id };
    case "goal": return { convertedGoalId: created.id };
    case "habit": return { convertedHabitId: created.id };
    case "event": return { convertedEventId: created.id };
    case "project": return { convertedProjectId: created.id };
  }
}

async function afterCreated(userId: string, created: Created) {
  switch (created.target) {
    case "task": return afterTaskCreated(userId, created.id);
    case "goal": return afterGoalCreated(userId, created.id);
    case "habit": return afterHabitCreated(userId, created.id);
    case "event": return afterCalendarEventCreated(userId);
    case "project": return; // Project lists are read uncached.
  }
}

/**
 * Converts a capture into exactly one record, from the values the user confirmed. The record and the capture's
 * CONVERTED state are written in one Serializable transaction, so a double submit creates one record: the second
 * request finds the capture converted and returns it unchanged (`created: false`).
 */
export async function convertCapture(userId: string, captureId: string, input: CaptureUpdateInput) {
  const { timeZone } = await userClock(userId);
  const link = await ownLink(prisma, userId, input.link);
  const values = normalizeCaptureValues(input.kind, input.values, timeZone);
  const create = captureCreateInput(input.kind, values, link, timeZone);
  if (!create.ok) throw new CaptureError(400, "CAPTURE_INCOMPLETE", create.message);
  // Read before the transaction, as createTask does: the reminder's clock is not part of what the write guards.
  const remindAt = create.value.target === "task" ? await taskReminderAt(userId, create.value.input.reminder) : null;
  const suggestion: StoredSuggestion = { v: 1, values, questions: [], link: storedLink(link), source: "user", fallback: null };

  const outcome = await serializable(async (tx) => {
    const row = await tx.captureItem.findFirst({ where: { id: captureId, userId }, select: { id: true, status: true } });
    if (!row) throw notFound();
    if (row.status === "CONVERTED") return { created: null };
    if (!CONVERTIBLE.includes(row.status)) throw new CaptureError(409, "CAPTURE_NOT_OPEN", "Restore this capture before converting it.");
    const created = await createRecordWithin(tx, userId, create.value, remindAt);
    await tx.captureItem.update({
      where: { id: row.id },
      data: {
        ...targetColumn(created), status: "CONVERTED", convertedKind: input.kind, convertedAt: new Date(),
        suggestedKind: input.kind, suggestion: suggestion as unknown as Prisma.InputJsonValue, failureCode: null,
      },
    });
    return { created };
  });
  if (outcome.created) await afterCreated(userId, outcome.created);
  return { capture: await getCapture(userId, captureId), created: Boolean(outcome.created) };
}

async function moveStatus(userId: string, captureId: string, from: CaptureStatus[], to: (row: CaptureItem, timeZone: string) => CaptureStatus, refusal: string) {
  const { timeZone } = await userClock(userId);
  return serializable(async (tx) => {
    const row = await tx.captureItem.findFirst({ where: { id: captureId, userId } });
    if (!row) throw notFound();
    if (!from.includes(row.status)) throw new CaptureError(409, "CAPTURE_STATUS", refusal);
    const updated = await tx.captureItem.update({ where: { id: row.id }, data: { status: to(row, timeZone) } });
    return updated;
  }).then(async (row) => (await present(userId, [row], timeZone))[0]);
}

/** Keeps a capture as a note in the inbox's Kept list: nothing is created. */
export function keepCapture(userId: string, captureId: string) {
  return moveStatus(userId, captureId, OPEN, () => "KEPT", "Only a capture in your inbox can be kept.");
}

export function dismissCapture(userId: string, captureId: string) {
  return moveStatus(userId, captureId, [...OPEN, "KEPT"], () => "DISMISSED", "A converted capture cannot be dismissed.");
}

/** Back to the inbox, in the state its suggestion implies. */
export function restoreCapture(userId: string, captureId: string) {
  return moveStatus(userId, captureId, ["DISMISSED", "KEPT"], (row, timeZone) => {
    const kind = row.suggestedKind as CaptureKind | null;
    if (!kind) return row.failureCode ? "FAILED" : "NEW";
    const values = readSuggestion(row.suggestion)?.values ?? {};
    return kind !== "NOTE" && missingFor(kind, values, timeZone).length > 0 ? "NEEDS_INPUT" : "INTERPRETED";
  }, "Only a kept or dismissed capture can be restored.");
}

/** Deletes the capture itself (the user's words). A record it was converted into is never touched. */
export async function deleteCapture(userId: string, captureId: string) {
  const deleted = await prisma.captureItem.deleteMany({ where: { id: captureId, userId } });
  if (deleted.count === 0) throw notFound();
}

/** Maps the domain refusals conversion can meet to the same envelope as CaptureError. */
export function captureDomainError(error: unknown): DomainError | null {
  if (error instanceof DomainError) return error;
  if (error instanceof TaskRecurrenceError) return new CaptureError(error.status, error.code, error.message);
  if (error instanceof GoalAlignmentError) return new CaptureError(error.status, error.code, error.message);
  if (error instanceof CalendarConflictError) return new CaptureError(409, "CALENDAR_CONFLICT", "That time overlaps something already in your calendar. Choose another time.");
  if (isSerializationConflict(error)) return new CaptureError(409, "CAPTURE_CONFLICT", "This capture changed at the same time. Please try again.");
  return null;
}
