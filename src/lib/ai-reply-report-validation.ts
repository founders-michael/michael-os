import { z } from "zod";

export const REPLY_REPORT_REASONS = ["WRONG", "OFFENSIVE", "FALSE_SAVE_CLAIM", "OTHER"] as const;

/** A report of one reply, as the user saw it. The conversation, when named, must be the user's own. */
export const replyReportCreateSchema = z.object({
  product: z.enum(["lifestyle", "work"]),
  conversationId: z.string().trim().min(1).max(40).optional(),
  reason: z.enum(REPLY_REPORT_REASONS),
  note: z.string().trim().max(1000).optional().transform((value) => (value ? value : undefined)),
  reply: z.string().trim().min(1).max(16_000),
  message: z.string().trim().max(8_000).optional().transform((value) => (value ? value : undefined)),
}).strict();

export type ReplyReportCreateInput = z.infer<typeof replyReportCreateSchema>;
