import "server-only";

/**
 * The one milestone system: a milestone belongs to exactly one goal or one Life Project (CHECK
 * "GoalMilestone_one_owner"). Every read and write is scoped through the owner, which is looked up under the
 * caller's userId first (CLAUDE.md rule 2): a milestone id alone never reaches another user's row.
 */
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { MilestoneCreateInput, MilestoneUpdateInput } from "@/lib/goal-validation";

export type MilestoneOwner = { kind: "goal"; goalId: string } | { kind: "project"; projectId: string };

type Tx = Prisma.TransactionClient;

const SERIALIZABLE = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 10_000 } as const;

function ownerWhere(owner: MilestoneOwner) {
  return owner.kind === "goal" ? { goalId: owner.goalId } : { projectId: owner.projectId };
}

async function ownerBelongsTo(tx: Tx, userId: string, owner: MilestoneOwner) {
  const found = owner.kind === "goal"
    ? await tx.goal.findFirst({ where: { id: owner.goalId, userId }, select: { id: true } })
    : await tx.lifeProject.findFirst({ where: { id: owner.projectId, userId }, select: { id: true } });
  return Boolean(found);
}

function dateOnly(value: string | null | undefined) {
  return value ? new Date(`${value}T00:00:00.000Z`) : null;
}

/** Retried on a serialization conflict, so a lost race re-reads and fails on its own guard (rule 4). */
async function serializable<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(work, SERIALIZABLE);
    } catch (error) {
      const conflict = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034";
      if (!conflict || attempt >= 3) throw error;
    }
  }
}

export async function createMilestone(userId: string, owner: MilestoneOwner, input: MilestoneCreateInput) {
  return serializable(async (tx) => {
    if (!(await ownerBelongsTo(tx, userId, owner))) return null;
    const last = await tx.goalMilestone.aggregate({ where: ownerWhere(owner), _max: { position: true } });
    return tx.goalMilestone.create({ data: {
      ...ownerWhere(owner),
      title: input.title,
      description: input.description ?? null,
      targetDate: dateOnly(input.targetDate),
      position: (last._max.position ?? -1) + 1,
    } });
  });
}

export async function updateMilestone(userId: string, owner: MilestoneOwner, milestoneId: string, input: MilestoneUpdateInput) {
  return serializable(async (tx) => {
    if (!(await ownerBelongsTo(tx, userId, owner))) return null;
    const scope = { id: milestoneId, ...ownerWhere(owner) };
    const current = await tx.goalMilestone.findFirst({ where: scope });
    if (!current) return null;
    const data: Prisma.GoalMilestoneUpdateManyMutationInput = {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.targetDate !== undefined ? { targetDate: dateOnly(input.targetDate) } : {}),
      ...(input.status !== undefined ? { status: input.status, completedAt: input.status === "COMPLETED" ? new Date() : null } : {}),
    };
    if (input.position !== undefined && input.position !== current.position) {
      // Reorder by rewriting positions in two passes (all moved clear of 0..n first), so the order never
      // passes through a duplicate. One statement per pass: the new order is a CASE over the sibling ids.
      const siblings = await tx.goalMilestone.findMany({ where: ownerWhere(owner), orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true } });
      const newPosition = Math.min(input.position, siblings.length - 1);
      const ordered = siblings.filter(({ id }) => id !== milestoneId).map(({ id }) => id);
      ordered.splice(newPosition, 0, milestoneId);
      await tx.goalMilestone.updateMany({ where: ownerWhere(owner), data: { position: { increment: 10001 } } });
      // Typed explicitly: an untyped parameter in a CASE result is text, and "position" is an integer.
      const cases = Prisma.join(ordered.map((id, position) => Prisma.sql`WHEN ${id} THEN CAST(${position} AS INTEGER)`), " ");
      await tx.$executeRaw`UPDATE "GoalMilestone" SET "position" = CASE "id" ${cases} END WHERE "id" IN (${Prisma.join(ordered)})`;
    }
    if (Object.keys(data).length > 0) await tx.goalMilestone.updateMany({ where: scope, data });
    return tx.goalMilestone.findFirst({ where: scope });
  });
}

export async function deleteMilestone(userId: string, owner: MilestoneOwner, milestoneId: string) {
  return serializable(async (tx) => {
    if (!(await ownerBelongsTo(tx, userId, owner))) return false;
    const deleted = await tx.goalMilestone.deleteMany({ where: { id: milestoneId, ...ownerWhere(owner) } });
    return deleted.count > 0;
  });
}
