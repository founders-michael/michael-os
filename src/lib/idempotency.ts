import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { decideExisting, IDEMPOTENCY_HEADER, IDEMPOTENCY_RETENTION_DAYS, requestHash, validIdempotencyKey } from "@/lib/idempotency-model";
import { privateJson } from "@/lib/private-api-response";

/**
 * E7 (PR 3, Feature F): retry-safe creates. With no `Idempotency-Key` header the request runs as before, so
 * every existing client (the screens, the mobile apps) is unchanged. With one:
 *
 *  1. the key is reserved for this user, operation and body hash (a unique row; a concurrent duplicate loses the
 *     insert and is answered from the winner's row instead of running);
 *  2. the write runs once; a 2xx response is stored on the row, anything else releases the key so the user can
 *     correct the input and save again;
 *  3. a retry with the same key and body gets the stored response, marked `Idempotent-Replayed: true`.
 *
 * Rows are the user's own (deleted with the account) and pruned after IDEMPOTENCY_RETENTION_DAYS.
 */
export class IdempotencyKeyError extends Error {}

export async function withIdempotency(request: Request, userId: string, operation: string, body: unknown, run: () => Promise<Response>): Promise<Response> {
  const header = request.headers.get(IDEMPOTENCY_HEADER);
  if (header === null) return run();
  if (!validIdempotencyKey(header)) return Response.json({ error: "The Idempotency-Key header must be 16–100 letters, digits, '-' or '_'.", code: "INVALID_IDEMPOTENCY_KEY" }, { status: 400 });
  return runOnce({ userId, key: header, operation, hash: requestHash(body), run });
}

/** The same guarantee for a key the server derives itself (an approval token's nonce). */
export async function runOnce(input: { userId: string; key: string; operation: string; hash: string; run: () => Promise<Response> }, attempt = 0): Promise<Response> {
  const { userId, key, operation, hash } = input;
  let reservationId: string;
  try {
    reservationId = (await prisma.idempotencyRecord.create({ data: { userId, key, operation, requestHash: hash }, select: { id: true } })).id;
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
    const existing = await prisma.idempotencyRecord.findUnique({
      where: { userId_key: { userId, key } },
      select: { operation: true, requestHash: true, responseStatus: true, responseBody: true, createdAt: true },
    });
    // Released between our insert and this read: the earlier attempt failed, so this one may run.
    if (!existing) {
      if (attempt < 2) return runOnce(input, attempt + 1);
      return Response.json({ error: "This is still being saved. Wait a moment before trying again.", code: "IDEMPOTENCY_IN_PROGRESS" }, { status: 409 });
    }
    const decision = decideExisting(existing, operation, hash);
    if (decision.action === "replay") return privateJson(decision.body, { status: decision.status, headers: { "Idempotent-Replayed": "true" } });
    if (decision.action === "refuse") return Response.json({ error: decision.message, code: decision.code }, { status: decision.status });
    return Response.json({ error: "This is still being saved. Wait a moment before trying again.", code: "IDEMPOTENCY_IN_PROGRESS" }, { status: 409 });
  }

  let response: Response;
  try { response = await input.run(); }
  catch (error) {
    await release(reservationId);
    throw error;
  }
  if (response.status >= 200 && response.status < 300) {
    const stored = await response.clone().json().catch(() => null) as Prisma.InputJsonValue | null;
    await prisma.idempotencyRecord.update({
      where: { id: reservationId },
      data: { responseStatus: response.status, responseBody: stored ?? Prisma.JsonNull },
    }).catch(() => console.error("[idempotency] A response could not be stored; a retry will be refused as in progress."));
  } else {
    await release(reservationId);
  }
  return response;
}

async function release(id: string) {
  await prisma.idempotencyRecord.deleteMany({ where: { id, responseStatus: null } }).catch(() => console.error("[idempotency] A reservation could not be released."));
}

/** Reminder job: drops reservations past retention, a bounded batch per run ([createdAt] index). */
export async function pruneIdempotencyRecords(now = new Date()) {
  const before = new Date(now.getTime() - IDEMPOTENCY_RETENTION_DAYS * 86_400_000);
  const rows = await prisma.idempotencyRecord.findMany({ where: { createdAt: { lt: before } }, select: { id: true }, orderBy: { createdAt: "asc" }, take: 1_000 });
  if (rows.length === 0) return 0;
  return (await prisma.idempotencyRecord.deleteMany({ where: { id: { in: rows.map(({ id }) => id) } } })).count;
}
