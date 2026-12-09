import "server-only";

/**
 * Life Areas (PR 2, Feature B/C): the parts of life a user chose to track. Every query is scoped by userId
 * (CLAUDE.md rule 2); writes are Serializable with a bounded retry on P2034 (rule 4). Uncached: the list is at
 * most LIFE_AREA_LIMIT rows read on the screens that edit it, and stale names would mislead.
 */
import { Prisma } from "@/generated/prisma/client";
import { DomainError } from "@/lib/domain-error";
import { prisma } from "@/lib/prisma";
import { LIFE_AREA_LIMIT, type LifeAreaCreateInput, type LifeAreaUpdateInput } from "@/lib/life-validation";
import { invalidateCacheTags } from "@/lib/server-cache";
import { lifestyleInvalidationTags } from "@/lib/resource-cache";

export class LifeAreaError extends DomainError {}

export type LifeAreaDto = { id: string; name: string; position: number; archived: boolean; activeGoals: number; openProjects: number };

type Tx = Prisma.TransactionClient;
const SERIALIZABLE = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 10_000 } as const;

async function serializable<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(work, SERIALIZABLE);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new LifeAreaError(409, "AREA_EXISTS", "You already have an area with that name.");
      const conflict = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034";
      if (!conflict || attempt >= 3) throw error;
    }
  }
}

const areaSelect = {
  id: true, name: true, position: true, archivedAt: true,
  _count: { select: { goals: { where: { status: "ACTIVE" as const } }, projects: { where: { status: { in: ["PLANNED", "ACTIVE", "ON_HOLD"] as ("PLANNED" | "ACTIVE" | "ON_HOLD")[] } } } } },
} as const;

function toDto(row: Prisma.LifeAreaGetPayload<{ select: typeof areaSelect }>): LifeAreaDto {
  return { id: row.id, name: row.name, position: row.position, archived: Boolean(row.archivedAt), activeGoals: row._count.goals, openProjects: row._count.projects };
}

export async function listLifeAreas(userId: string, options: { includeArchived?: boolean } = {}) {
  const rows = await prisma.lifeArea.findMany({
    where: { userId, ...(options.includeArchived ? {} : { archivedAt: null }) },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    // Bounded: at most LIFE_AREA_LIMIT active areas, plus as many archived.
    take: LIFE_AREA_LIMIT * 2,
    select: areaSelect,
  });
  return rows.map(toDto);
}

async function nextPosition(tx: Tx, userId: string) {
  const last = await tx.lifeArea.aggregate({ where: { userId }, _max: { position: true } });
  return (last._max.position ?? -1) + 1;
}

async function assertRoom(tx: Tx, userId: string, adding: number) {
  const active = await tx.lifeArea.count({ where: { userId, archivedAt: null } });
  if (active + adding > LIFE_AREA_LIMIT) throw new LifeAreaError(409, "AREA_LIMIT", `You can keep up to ${LIFE_AREA_LIMIT} life areas. Archive one first.`);
}

export async function createLifeArea(userId: string, input: LifeAreaCreateInput) {
  return serializable(async (tx) => {
    await assertRoom(tx, userId, 1);
    const created = await tx.lifeArea.create({ data: { userId, name: input.name, position: await nextPosition(tx, userId) }, select: areaSelect });
    return toDto(created);
  });
}

/** Adds the chosen suggestions the user does not already have (by name), in order; returns the full list. */
export async function addSuggestedLifeAreas(userId: string, names: readonly string[]) {
  await serializable(async (tx) => {
    const existing = new Set((await tx.lifeArea.findMany({ where: { userId }, select: { name: true }, take: LIFE_AREA_LIMIT * 2 })).map(({ name }) => name.toLowerCase()));
    const fresh = [...new Set(names)].filter((name) => !existing.has(name.toLowerCase()));
    if (!fresh.length) return;
    await assertRoom(tx, userId, fresh.length);
    const start = await nextPosition(tx, userId);
    await tx.lifeArea.createMany({ data: fresh.map((name, index) => ({ userId, name, position: start + index })) });
  });
  return listLifeAreas(userId);
}

export async function updateLifeArea(userId: string, areaId: string, input: LifeAreaUpdateInput) {
  return serializable(async (tx) => {
    const current = await tx.lifeArea.findFirst({ where: { id: areaId, userId }, select: { id: true, archivedAt: true } });
    if (!current) return null;
    if (input.archived === false && current.archivedAt) await assertRoom(tx, userId, 1);
    await tx.lifeArea.updateMany({
      where: { id: areaId, userId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.position !== undefined ? { position: input.position } : {}),
        ...(input.archived !== undefined ? { archivedAt: input.archived ? current.archivedAt ?? new Date() : null } : {}),
      },
    });
    const updated = await tx.lifeArea.findFirst({ where: { id: areaId, userId }, select: areaSelect });
    return updated ? toDto(updated) : null;
  });
}

/** Deletes the area; its goals and projects stay, without an area (cleared in the same transaction). */
export async function deleteLifeArea(userId: string, areaId: string) {
  const deleted = await serializable(async (tx) => {
    const current = await tx.lifeArea.findFirst({ where: { id: areaId, userId }, select: { id: true } });
    if (!current) return false;
    await tx.goal.updateMany({ where: { userId, lifeAreaId: areaId }, data: { lifeAreaId: null } });
    await tx.lifeProject.updateMany({ where: { userId, lifeAreaId: areaId }, data: { lifeAreaId: null } });
    await tx.lifeArea.deleteMany({ where: { id: areaId, userId } });
    return true;
  });
  // Cached goals carry the old lifeAreaId (rule 9.3).
  if (deleted) await invalidateCacheTags(lifestyleInvalidationTags.goalMutation(userId));
  return deleted;
}
