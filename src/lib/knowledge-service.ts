import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { assertPlanRoom } from "@/lib/plan-service";
import { prisma } from "@/lib/prisma";
import { DomainError } from "@/lib/domain-error";
import { serializableTransaction } from "@/lib/serializable-transaction";
import { localDateAt } from "@/lib/calendar-date";
import { selectMemories, TaskIntelligenceUnavailableError } from "@/lib/intelligence-client";
import {
  candidateText, excerpt, KNOWLEDGE_LIMITS, KNOWLEDGE_LINK_KINDS, knowledgeContextItem,
  type KnowledgeContextSection, type KnowledgeKind, type KnowledgeLinks, type KnowledgeSensitivity,
} from "@/lib/knowledge-model";
import type { KnowledgeCreateInput, KnowledgeListQuery, KnowledgeUpdateInput } from "@/lib/knowledge-validation";

/**
 * The Personal Knowledge Hub (PR 3, Feature C): the only reader and writer of `KnowledgeEntry` and of its
 * KNOWLEDGE_ABOUT_* relationships. Every query carries `userId` in its `where`; an entry is found by
 * `{ id, userId }` before any write, inside the same Serializable transaction (rule 2). A link names only the
 * user's own records: each target is read under the same `userId` first, and the composite foreign keys refuse a
 * cross-user link even if that check were skipped.
 *
 * Reads are bounded: lists page (at most 50), a search scans only this user's rows, of which there are at most
 * 2,000 (the per-user cap, enforced on create), through the `[userId, pinned, updatedAt]` index. Not cached
 * (rule 9.3): each list is a different search, read only when the user opens or searches the hub.
 */
type Tx = Prisma.TransactionClient;
const L = KNOWLEDGE_LIMITS;
const notFound = () => new DomainError(404, "KNOWLEDGE_NOT_FOUND", "That entry was not found.");

const linkSelect = {
  kind: true,
  goal: { select: { id: true, title: true } },
  lifeProject: { select: { id: true, name: true } },
  task: { select: { id: true, title: true } },
  lifeArea: { select: { id: true, name: true } },
} satisfies Prisma.EntityRelationshipSelect;
const entrySelect = {
  id: true, kind: true, title: true, body: true, tags: true, sourceLabel: true, sourceUrl: true, sensitivity: true, pinned: true, createdAt: true, updatedAt: true,
  links: { select: linkSelect, orderBy: { recordedAt: "asc" }, take: 4 * L.linksPerKind },
} satisfies Prisma.KnowledgeEntrySelect;
type EntryRow = Prisma.KnowledgeEntryGetPayload<{ select: typeof entrySelect }>;

function serialize(row: EntryRow, full: boolean) {
  const links = { goals: [] as Array<{ id: string; title: string }>, projects: [] as Array<{ id: string; name: string }>, tasks: [] as Array<{ id: string; title: string }>, areas: [] as Array<{ id: string; name: string }> };
  for (const link of row.links) {
    if (link.goal) links.goals.push(link.goal);
    if (link.lifeProject) links.projects.push(link.lifeProject);
    if (link.task) links.tasks.push(link.task);
    if (link.lifeArea) links.areas.push(link.lifeArea);
  }
  return {
    id: row.id, kind: row.kind as KnowledgeKind, title: row.title,
    ...(full ? { body: row.body } : {}),
    excerpt: excerpt(row.body, 280),
    tags: row.tags, sourceLabel: row.sourceLabel, sourceUrl: row.sourceUrl,
    sensitivity: row.sensitivity as KnowledgeSensitivity, pinned: row.pinned,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    links,
  };
}
export type KnowledgeEntryDto = ReturnType<typeof serialize>;

// ---------------------------------------------------------------- reads

export async function listKnowledge(userId: string, query: KnowledgeListQuery) {
  const and: Prisma.KnowledgeEntryWhereInput[] = [];
  if (query.q) {
    const words = query.q.toLowerCase();
    and.push({ OR: [
      { title: { contains: query.q, mode: "insensitive" } },
      { body: { contains: query.q, mode: "insensitive" } },
      { sourceLabel: { contains: query.q, mode: "insensitive" } },
      { tags: { has: words.replace(/\s+/g, "-") } },
    ] });
  }
  if (query.goalId) and.push({ links: { some: { userId, kind: KNOWLEDGE_LINK_KINDS.goal, goalId: query.goalId } } });
  if (query.projectId) and.push({ links: { some: { userId, kind: KNOWLEDGE_LINK_KINDS.project, lifeProjectId: query.projectId } } });
  if (query.taskId) and.push({ links: { some: { userId, kind: KNOWLEDGE_LINK_KINDS.task, taskId: query.taskId } } });
  if (query.areaId) and.push({ links: { some: { userId, kind: KNOWLEDGE_LINK_KINDS.area, lifeAreaId: query.areaId } } });
  const where: Prisma.KnowledgeEntryWhereInput = {
    userId,
    ...(query.kind ? { kind: query.kind } : {}),
    ...(query.tag ? { tags: { has: query.tag } } : {}),
    ...(and.length ? { AND: and } : {}),
  };
  const [rows, total, tags] = await Promise.all([
    prisma.knowledgeEntry.findMany({
      where, select: entrySelect,
      orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.limit, take: query.limit,
    }),
    prisma.knowledgeEntry.count({ where }),
    // The user's most used tags, for the filter: one grouped read over their own rows (at most 2,000).
    prisma.$queryRaw<Array<{ tag: string; count: number }>>(Prisma.sql`
      SELECT tag, COUNT(*)::int AS count FROM "KnowledgeEntry", unnest("tags") AS tag
      WHERE "userId" = ${userId} GROUP BY tag ORDER BY count DESC, tag ASC LIMIT 30`),
  ]);
  return {
    entries: rows.map((row) => serialize(row, false)),
    total, page: query.page, limit: query.limit, hasMore: query.page * query.limit < total,
    tags,
  };
}

export async function getKnowledge(userId: string, entryId: string) {
  const row = await prisma.knowledgeEntry.findFirst({ where: { id: entryId, userId }, select: entrySelect });
  if (!row) throw notFound();
  return serialize(row, true);
}

// ---------------------------------------------------------------- writes

/** Every target must be the user's own record; one bounded read per kind. */
async function assertOwnTargets(tx: Tx, userId: string, links: KnowledgeLinks) {
  const [goals, projects, tasks, areas] = await Promise.all([
    links.goalIds.length ? tx.goal.count({ where: { userId, id: { in: links.goalIds } } }) : 0,
    links.projectIds.length ? tx.lifeProject.count({ where: { userId, id: { in: links.projectIds } } }) : 0,
    links.taskIds.length ? tx.task.count({ where: { userId, id: { in: links.taskIds } } }) : 0,
    links.areaIds.length ? tx.lifeArea.count({ where: { userId, id: { in: links.areaIds } } }) : 0,
  ]);
  if (goals !== links.goalIds.length || projects !== links.projectIds.length || tasks !== links.taskIds.length || areas !== links.areaIds.length) {
    throw new DomainError(400, "LINK_NOT_FOUND", "One of the linked goals, projects, tasks or areas was not found.");
  }
}

/** Replaces the entry's links with exactly `links`. The entry has already been read under `userId`. */
async function replaceLinks(tx: Tx, userId: string, entryId: string, links: KnowledgeLinks) {
  await assertOwnTargets(tx, userId, links);
  await tx.entityRelationship.deleteMany({ where: { userId, knowledgeEntryId: entryId } });
  const data: Prisma.EntityRelationshipCreateManyInput[] = [
    ...links.goalIds.map((goalId) => ({ userId, kind: KNOWLEDGE_LINK_KINDS.goal, knowledgeEntryId: entryId, goalId, source: "USER_INPUT" as const })),
    ...links.projectIds.map((lifeProjectId) => ({ userId, kind: KNOWLEDGE_LINK_KINDS.project, knowledgeEntryId: entryId, lifeProjectId, source: "USER_INPUT" as const })),
    ...links.taskIds.map((taskId) => ({ userId, kind: KNOWLEDGE_LINK_KINDS.task, knowledgeEntryId: entryId, taskId, source: "USER_INPUT" as const })),
    ...links.areaIds.map((lifeAreaId) => ({ userId, kind: KNOWLEDGE_LINK_KINDS.area, knowledgeEntryId: entryId, lifeAreaId, source: "USER_INPUT" as const })),
  ];
  if (data.length) await tx.entityRelationship.createMany({ data });
}

export async function createKnowledge(userId: string, input: KnowledgeCreateInput) {
  const id = await serializableTransaction(async (tx) => {
    if (await tx.knowledgeEntry.count({ where: { userId } }) >= L.perUser) {
      throw new DomainError(409, "KNOWLEDGE_LIMIT", `You can keep up to ${L.perUser.toLocaleString("en-US")} entries. Delete some to add more.`);
    }
    await assertPlanRoom(tx, userId, "knowledge");
    const created = await tx.knowledgeEntry.create({
      data: {
        userId, kind: input.kind, title: input.title, body: input.body, tags: input.tags,
        sourceLabel: input.sourceLabel, sourceUrl: input.sourceUrl, sensitivity: input.sensitivity, pinned: input.pinned,
      },
      select: { id: true },
    });
    if (input.links) await replaceLinks(tx, userId, created.id, input.links);
    return created.id;
  });
  return getKnowledge(userId, id);
}

export async function updateKnowledge(userId: string, entryId: string, input: KnowledgeUpdateInput) {
  await serializableTransaction(async (tx) => {
    const entry = await tx.knowledgeEntry.findFirst({ where: { id: entryId, userId }, select: { id: true } });
    if (!entry) throw notFound();
    const { links, ...fields } = input;
    const data = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Prisma.KnowledgeEntryUpdateInput;
    if (Object.keys(data).length) await tx.knowledgeEntry.update({ where: { id: entry.id }, data });
    if (links) {
      await replaceLinks(tx, userId, entry.id, links);
      // A change to links alone still marks the entry as edited.
      if (!Object.keys(data).length) await tx.knowledgeEntry.update({ where: { id: entry.id }, data: { updatedAt: new Date() } });
    }
  });
  return getKnowledge(userId, entryId);
}

/** Deleting an entry removes it and its links (cascade). The records it was linked to are untouched. */
export async function deleteKnowledge(userId: string, entryId: string) {
  const { count } = await prisma.knowledgeEntry.deleteMany({ where: { id: entryId, userId } });
  if (count === 0) throw notFound();
  return { deleted: true };
}

// ---------------------------------------------------------------- Michael's read

type ContextRow = { title: string; kind: KnowledgeKind; tags: string[]; body: string; updatedAt: Date; pinned: boolean };

/**
 * The few entries Michael may read for one question (get_my_context's knowledge section), never the whole hub.
 * Sensitivity is filtered in SQL first (Private never; Personal only for a paid-tier or local provider), and at
 * most 200 candidates are read, each as its first 400 characters. With a question, the memory ranking
 * (`/v1/memory/select`, deterministic word overlap) chooses up to five; when nothing overlaps, only pinned
 * entries are offered, so an unrelated question does not pull in unrelated notes. Without one, pinned then newest.
 * A ranking that cannot be reached never blocks the answer: the SQL order is used instead.
 */
export async function knowledgeForAssistant(userId: string, input: { about: string | null; allowed: readonly KnowledgeSensitivity[]; timeZone: string; now: Date }): Promise<KnowledgeContextSection> {
  const allowed = input.allowed.filter((level) => level !== "SENSITIVE");
  if (allowed.length === 0) return { source: "knowledgeHub", kind: "stated", considered: 0, matchedQuestion: false, items: [] };
  const rows = await prisma.$queryRaw<ContextRow[]>(Prisma.sql`
    SELECT "title", "kind"::text AS "kind", "tags", left("body", ${L.contextExcerptChars + 1}) AS "body", "updatedAt", "pinned"
    FROM "KnowledgeEntry"
    WHERE "userId" = ${userId} AND "sensitivity"::text IN (${Prisma.join(allowed)})
    ORDER BY "pinned" DESC, "updatedAt" DESC, "id" DESC
    LIMIT ${L.candidates}`);
  const item = (row: ContextRow, matched: boolean) => knowledgeContextItem(row, localDateAt(input.timeZone, row.updatedAt), matched);
  const fallback = (rows: ContextRow[]) => rows.slice(0, L.contextItems).map((row) => item(row, false));
  const section = (items: KnowledgeContextSection["items"], matched: boolean): KnowledgeContextSection => ({ source: "knowledgeHub", kind: "stated", considered: rows.length, matchedQuestion: matched, items });
  const about = input.about?.trim().slice(0, L.queryForContextChars) || null;
  if (rows.length === 0 || !about) return section(fallback(rows), false);
  try {
    const items = rows.map((row, index) => ({ ref: `m${index + 1}`, text: candidateText(row), ageDays: Math.max(0, Math.floor((input.now.getTime() - row.updatedAt.getTime()) / 86_400_000)) }));
    const selection = await selectMemories({ product: "lifestyle", query: about, limit: L.contextItems, items });
    if (selection.matchedCount === 0) return section(fallback(rows.filter((row) => row.pinned)), false);
    const byRef = new Map(items.map((candidate, index) => [candidate.ref, rows[index]!]));
    return section(selection.selected.flatMap(({ ref, matched }) => {
      const row = byRef.get(ref);
      return row && matched ? [item(row, true)] : [];
    }), true);
  } catch (error) {
    if (!(error instanceof TaskIntelligenceUnavailableError)) throw error;
    console.error(`[knowledge] Ranking unavailable (${error.code}); using pinned and recent entries.`);
    return section(fallback(rows.filter((row) => row.pinned)), false);
  }
}
