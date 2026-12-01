import "server-only";

import { prisma } from "@/lib/prisma";
import type { ReplyReportCreateInput } from "@/lib/ai-reply-report-validation";

/**
 * Reports of Michael's replies (S9): the only writer of `AiReplyReport`. A report is stored for the team to read with
 * `npm run report:replies`; nothing is sent anywhere. Each user may file a bounded number a day, so the table cannot
 * be flooded from one account.
 */

export const DAILY_REPORT_LIMIT = 30;

export class ReplyReportError extends Error {
  constructor(public readonly status: 404 | 429, public readonly code: string, message: string) {
    super(message);
    this.name = "ReplyReportError";
  }
}

export async function createReplyReport(userId: string, input: ReplyReportCreateInput) {
  if (input.conversationId) {
    const owned = await prisma.aiConversation.findFirst({ where: { id: input.conversationId, userId }, select: { id: true } });
    if (!owned) throw new ReplyReportError(404, "CONVERSATION_NOT_FOUND", "Conversation not found.");
  }
  const recent = await prisma.aiReplyReport.count({ where: { userId, createdAt: { gte: new Date(Date.now() - 86_400_000) } } });
  if (recent >= DAILY_REPORT_LIMIT) throw new ReplyReportError(429, "REPORT_LIMIT_REACHED", "You've sent a lot of reports today. Please try again tomorrow.");
  const report = await prisma.aiReplyReport.create({
    data: {
      userId,
      product: input.product === "lifestyle" ? "LIFESTYLE" : "WORK",
      conversationId: input.conversationId ?? null,
      reason: input.reason,
      note: input.note ?? null,
      reply: input.reply,
      message: input.message ?? null,
    },
    select: { id: true, createdAt: true },
  });
  return { id: report.id, createdAt: report.createdAt.toISOString() };
}
