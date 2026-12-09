import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * The retrying Serializable wrapper of rule 4, shared by the LifestyleOS core services (PR 2 onward). Postgres
 * aborts the losing transaction of a race instead of blocking it, so a race surfaces as a serialization conflict,
 * not a unique violation; up to three attempts let the loser re-read and refuse on its own guard.
 */
export const SERIALIZABLE_OPTIONS = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 10_000 } as const;
export const SERIALIZABLE_ATTEMPTS = 3;

/** P2034, or SQLSTATE 40001 as the Neon driver adapter reports it (the same check as project-milestone-service). */
export function isSerializationConflict(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return true;
  const message = error instanceof Error ? error.message : "";
  return message.includes("40001") || message.includes("could not serialize access") || message.includes("TransactionWriteConflict");
}

export async function serializableTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(work, SERIALIZABLE_OPTIONS);
    } catch (error) {
      if (!isSerializationConflict(error) || attempt >= SERIALIZABLE_ATTEMPTS) throw error;
    }
  }
}
