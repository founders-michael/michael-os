import "server-only";

import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getCached, invalidateCacheTags } from "@/lib/server-cache";
import { cacheTtlSeconds, lifestyleInvalidationTags, resourceCacheTags } from "@/lib/resource-cache";
import { adminTransaction, writeAudit } from "@/lib/admin/audit-service";
import { AdminError, adminRefusal } from "@/lib/admin/admin-errors";
import { confirmPhrases, phraseMatches, reasonSchema } from "@/lib/admin/confirmations";
import { MIN_SEGMENT_SIZE } from "@/lib/admin/segment-size";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { RequestMeta } from "@/lib/admin/request-meta";

/**
 * How much people have asked Michael to remember, and erasing it for someone who asks. Counts only: no query in
 * this file selects a memory's text or a person's My Context, and there is no screen that could show them.
 */
export const memoryOverview = () => getCached({
  namespace: "admin", scope: "platform", query: "memory-overview", tags: [resourceCacheTags.adminMetrics()], ttlSeconds: cacheTtlSeconds.adminMetrics,
  compute: async () => {
    const now = new Date();
    const [[counts], [people], consents, [deletions]] = await Promise.all([
      prisma.$queryRaw<Array<{ current: number; owners: number; standard: number; personal: number; sensitive: number; expired: number; expiring: number; older: number; last30: number }>>(Prisma.sql`
        SELECT COUNT(*) FILTER (WHERE "supersededAt" IS NULL)::int AS current, COUNT(DISTINCT "userId") FILTER (WHERE "supersededAt" IS NULL)::int AS owners,
          COUNT(*) FILTER (WHERE "supersededAt" IS NULL AND "sensitivity" = 'STANDARD')::int AS standard,
          COUNT(*) FILTER (WHERE "supersededAt" IS NULL AND "sensitivity" = 'PERSONAL')::int AS personal,
          COUNT(*) FILTER (WHERE "supersededAt" IS NULL AND "sensitivity" = 'SENSITIVE')::int AS sensitive,
          COUNT(*) FILTER (WHERE "supersededAt" IS NULL AND "expiresAt" <= ${now})::int AS expired,
          COUNT(*) FILTER (WHERE "supersededAt" IS NULL AND "expiresAt" > ${now})::int AS expiring,
          COUNT(*) FILTER (WHERE "supersededAt" IS NOT NULL)::int AS older,
          COUNT(*) FILTER (WHERE "supersedesId" IS NULL AND "recordedAt" >= ${new Date(now.getTime() - 30 * 86_400_000)})::int AS last30
        FROM "MemoryItem" WHERE "userId" IS NOT NULL`),
      prisma.$queryRaw<Array<{ accounts: number; wrote: number; either: number }>>(Prisma.sql`
        SELECT (SELECT COUNT(*) FROM "UserProfile" WHERE "onboardingCompleted")::int AS accounts, (SELECT COUNT(*) FROM "UserContext" WHERE LENGTH("summary") > 0)::int AS wrote,
          (SELECT COUNT(*) FROM (SELECT "userId" FROM "UserContext" WHERE LENGTH("summary") > 0 UNION SELECT "userId" FROM "MemoryItem" WHERE "userId" IS NOT NULL AND "supersededAt" IS NULL) AS any_context)::int AS either`),
      prisma.aiConsent.groupBy({ by: ["provider"], _count: { _all: true } }),
      prisma.$queryRaw<Array<{ done: number; onTime: number; open: number }>>(Prisma.sql`
        SELECT COUNT(*) FILTER (WHERE "completedAt" IS NOT NULL)::int AS done, COUNT(*) FILTER (WHERE "completedAt" <= "dueAt")::int AS "onTime", COUNT(*) FILTER (WHERE "status"::text NOT IN ('COMPLETED', 'REJECTED'))::int AS open
        FROM "DataSubjectRequest" WHERE "kind" = 'DELETION' AND "requestedAt" >= ${new Date(now.getTime() - 365 * 86_400_000)}`),
    ]);
    return {
      memories: counts!, accounts: people!.accounts, wroteContext: people!.wrote, peopleWithContext: people!.either,
      // An average over a few people is close to one person's own count.
      perPerson: counts!.owners >= MIN_SEGMENT_SIZE ? counts!.current / counts!.owners : null,
      consents: consents.map((row) => ({ provider: row.provider, people: row._count._all })), deletions: deletions!,
    };
  },
});

export const memoryPurgeSchema = z.object({ email: z.email("Enter the account's email.").max(320), reference: z.string().trim().min(3, "Give the ticket or request it came with.").max(80), reason: reasonSchema, confirmation: z.string().max(80) }).strict();

/** Erases everything one person asked Michael to remember, every version, and their My Context, at once. Their other records stay. */
export async function purgeMemories(actor: AdminSessionActor, input: z.infer<typeof memoryPurgeSchema>, meta: RequestMeta) {
  const phrase = confirmPhrases.purgeMemories();
  if (!phraseMatches(input.confirmation, phrase)) throw new AdminError(400, "ADMIN_CONFIRMATION_REQUIRED", `Type ${phrase} to confirm.`);
  const { userId, ...erased } = await adminTransaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { email: input.email.toLowerCase() }, select: { id: true } });
    if (!user) throw adminRefusal.notFound("An account with that email");
    const [memories, context] = [await tx.memoryItem.deleteMany({ where: { userId: user.id } }), await tx.userContext.deleteMany({ where: { userId: user.id } })];
    if (memories.count + context.count === 0) throw adminRefusal.conflict("This account has nothing for Michael to remember.");
    await writeAudit(tx, {
      actor: { userId: actor.userId, email: actor.email, roleKey: actor.roleKey }, action: "ai.memory.purge", category: "privacy", result: "SUCCESS", targetType: "user", targetId: user.id, reason: input.reason,
      details: { reference: input.reference, memoryVersions: memories.count, context: context.count > 0 }, meta,
    });
    return { userId: user.id, memories: memories.count, context: context.count > 0 };
  });
  await invalidateCacheTags([...lifestyleInvalidationTags.memoryMutation(userId), resourceCacheTags.adminMetrics()]);
  return erased;
}
