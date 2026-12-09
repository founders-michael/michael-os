import { z } from "zod";
import { CAPTURE_KINDS } from "@/lib/capture-model";
import { recordId } from "@/lib/goal-validation";

/** Unresolved captures one person may hold: the inbox is a queue to clear, not an archive (rule 3). */
export const CAPTURE_OPEN_LIMIT = 500;
export const CAPTURE_TEXT_MAX = 1000;
export const CAPTURE_LIST_LIMIT_MAX = 50;

export const CAPTURE_VIEWS = ["inbox", "kept", "converted", "dismissed"] as const;
export type CaptureView = (typeof CAPTURE_VIEWS)[number];

export const captureCreateSchema = z.object({
  text: z.string().trim().min(1, "Write something to capture.").max(CAPTURE_TEXT_MAX, `Keep a capture under ${CAPTURE_TEXT_MAX} characters.`),
}).strict();

export const captureListQuerySchema = z.object({
  view: z.enum(CAPTURE_VIEWS).default("inbox"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(CAPTURE_LIST_LIMIT_MAX).default(30),
}).strict();

/** A preview's values as the form sends them: a bounded bag the kind's own specs then normalize and validate. */
const captureValue = z.union([
  z.string().max(5000),
  z.number().finite(),
  z.array(z.number().int().min(1).max(7)).max(7),
  z.null(),
]);
const captureValues = z.record(z.string().regex(/^[a-zA-Z]{1,40}$/), captureValue).refine((values) => Object.keys(values).length <= 12, "Too many fields.");

/** The goal or project the user chose to attach (each checked against their own records), or none. */
const captureLink = z.union([
  z.object({ goalId: recordId }).strict(),
  z.object({ projectId: recordId }).strict(),
  z.null(),
]);

/** The user's edit of the suggestion: their own kind, values and link replace Michael's. */
export const captureUpdateSchema = z.object({
  kind: z.enum(CAPTURE_KINDS),
  values: captureValues,
  link: captureLink.default(null),
}).strict();

/** Converting confirms exactly what the user saw in the preview, so the edit and the conversion cannot race. */
export const captureConvertSchema = captureUpdateSchema.refine((value) => value.kind !== "NOTE", { path: ["kind"], message: "Keep a note in the inbox instead of converting it." });

export const captureInterpretSchema = z.object({
  /** The unpaid-tier data terms, acknowledged for this request (as for a category suggestion). */
  dataUseAcknowledged: z.boolean().default(false),
}).strict();

export type CaptureCreateInput = z.infer<typeof captureCreateSchema>;
export type CaptureListQuery = z.infer<typeof captureListQuerySchema>;
export type CaptureUpdateInput = z.infer<typeof captureUpdateSchema>;
export type CaptureInterpretInput = z.infer<typeof captureInterpretSchema>;

/** Keep (as a note), dismiss, or restore to the inbox. */
export const captureStatusSchema = z.object({ action: z.enum(["keep", "dismiss", "restore"]) }).strict();
