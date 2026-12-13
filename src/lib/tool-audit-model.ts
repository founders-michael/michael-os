import type { AIAgentContext } from "@/lib/ai/types";
import type { ToolOutcomeStatus, TurnTrace } from "@/lib/intelligence-protocol";

/**
 * E7 (PR 3, Feature F): what one chat turn's trace becomes in the tool audit (`AiToolAuditEvent`). Pure, so the
 * test can show that nothing but a tool's name, how it ended, how long it ran and the turn's correlation id is
 * carried: never an argument, a result or anything the user wrote.
 */
type AuditStatus = "COMPLETED" | "FAILED" | "INVALID_ARGUMENTS" | "UNAVAILABLE";
const STATUS: Record<ToolOutcomeStatus, AuditStatus> = {
  completed: "COMPLETED",
  failed: "FAILED",
  invalid_arguments: "INVALID_ARGUMENTS",
  unavailable: "UNAVAILABLE",
};
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const CORRELATION_ID = /^turn_[0-9a-f]{32}$/;
/** A turn runs at most a few dozen tools; more would be a loop the engine already stops. */
const MAX_ROWS_PER_TURN = 64;

export type ToolAuditRow = {
  userId: string; organizationId: string | null; product: "LIFESTYLE" | "WORK";
  tool: string; status: AuditStatus; durationMs: number; correlationId: string;
};

export function toolAuditRows(context: Pick<AIAgentContext, "product" | "userId" | "organizationId">, trace: Pick<TurnTrace, "correlationId" | "tools">): ToolAuditRow[] {
  if (!CORRELATION_ID.test(trace.correlationId)) return [];
  const product = context.product === "work" ? "WORK" as const : "LIFESTYLE" as const;
  // A WorkOS turn is always authorized for one organization; without it there is nothing to attribute.
  if (product === "WORK" && !context.organizationId) return [];
  return trace.tools.filter((tool) => TOOL_NAME.test(tool.name)).slice(0, MAX_ROWS_PER_TURN).map((tool) => ({
    userId: context.userId,
    organizationId: product === "WORK" ? context.organizationId! : null,
    product,
    tool: tool.name,
    status: STATUS[tool.status],
    durationMs: Math.max(0, Math.round(tool.ms)),
    correlationId: trace.correlationId,
  }));
}
