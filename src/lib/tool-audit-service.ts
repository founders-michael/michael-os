import "server-only";

import { prisma } from "@/lib/prisma";
import type { AIAgentContext } from "@/lib/ai/types";
import type { TurnTrace } from "@/lib/intelligence-protocol";
import { toolAuditRows } from "@/lib/tool-audit-model";

/**
 * E7 (PR 3, Feature F): the structured audit of what Michael's tools did, one `AiToolAuditEvent` per tool run,
 * written once per turn in one statement (tool-audit-model.ts decides the rows). The acting user and, for
 * WorkOS, the organization come from the server context the session authorized, never from the model.
 * Best effort: a failed audit write is logged and never fails the reply the user is waiting for.
 */
export async function recordToolAudit(context: Pick<AIAgentContext, "product" | "userId" | "organizationId">, trace: Pick<TurnTrace, "correlationId" | "tools">) {
  const rows = toolAuditRows(context, trace);
  if (rows.length === 0) return 0;
  try { return (await prisma.aiToolAuditEvent.createMany({ data: rows })).count; }
  catch {
    console.error(`[ai-audit] Tool audit rows could not be written (${trace.correlationId}).`);
    return 0;
  }
}
