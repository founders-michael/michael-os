import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * At most `limit` rows per owner, in one query for any number of owners (rule 9.1).
 *
 * A batch read capped at `limit × owners` in total lets one owner with many rows fill the cap and push every other
 * owner's rows out — the proactive-alert job would then tell those users that tomorrow is unplanned. Numbering the
 * rows within each owner (`ROW_NUMBER() OVER (PARTITION BY owner ORDER BY …)`) bounds every owner by their own cap
 * instead. `from` and `where` must scope the rows to the batch's owners themselves (a join on a VALUES list of the
 * owners, or `"userId" IN …`); the rows come back in `orderBy` order within each owner.
 */
export function rowsPerOwner<T>(input: { select: Prisma.Sql; from: Prisma.Sql; where: Prisma.Sql; owner: Prisma.Sql; orderBy: Prisma.Sql; limit: number }): Promise<T[]> {
  return prisma.$queryRaw<T[]>(Prisma.sql`
    SELECT ranked.* FROM (
      SELECT ${input.select}, (ROW_NUMBER() OVER (PARTITION BY ${input.owner} ORDER BY ${input.orderBy}))::int AS "ownerRank"
      FROM ${input.from}
      WHERE ${input.where}
    ) AS ranked
    WHERE ranked."ownerRank" <= ${input.limit}
    ORDER BY ranked."ownerRank"`);
}

/** A VALUES list of the owners for `rowsPerOwner`'s `from`, as `o(<columns>)`. */
export function ownersTable(rows: Prisma.Sql[], columns: string[]) {
  return Prisma.sql`(VALUES ${Prisma.join(rows)}) AS o(${Prisma.raw(columns.map((column) => `"${column}"`).join(", "))})`;
}
