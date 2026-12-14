import "server-only";

import { prisma } from "@/lib/prisma";
import { serverErrorRecord } from "@/lib/server-error-model";

const MAX_PER_MINUTE = 30;
let windowStart = 0;
let inWindow = 0;

/** Stores one server error for the console's log (instrumentation's onRequestError). At most 30 a minute per process, so a failure loop cannot fill the table. */
export async function recordServerError(error: unknown, request: { method?: string }, context: { routePath?: string; routeType?: string }) {
  const record = serverErrorRecord(error, request, context);
  if (!record) return;
  const now = Date.now();
  if (now - windowStart > 60_000) { windowStart = now; inWindow = 0; }
  if (++inWindow > MAX_PER_MINUTE) return;
  try { await prisma.serverErrorEvent.create({ data: record, select: { id: true } }); }
  catch { console.error("[errors] A server error could not be recorded."); }
}
