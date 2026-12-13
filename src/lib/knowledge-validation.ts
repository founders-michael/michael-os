import { z } from "zod";
import { KNOWLEDGE_KINDS, KNOWLEDGE_LIMITS, normalizeTags } from "@/lib/knowledge-model";

/** Knowledge Hub requests (PR 3, Feature C). Strict: an unknown field is refused, and no request names an owner. */
const L = KNOWLEDGE_LIMITS;
const id = z.string().trim().min(1).max(64);
const ids = z.array(id).max(L.linksPerKind).transform((values) => [...new Set(values)]);
const tags = z.array(z.string().max(80)).max(30).transform(normalizeTags);
const sourceUrl = z.string().trim().max(L.sourceUrlChars).refine((value) => {
  try { const url = new URL(value); return url.protocol === "https:" || url.protocol === "http:"; } catch { return false; }
}, "Use a web address starting with http:// or https://.");

export const knowledgeLinksSchema = z.object({
  goalIds: ids.default([]), projectIds: ids.default([]), taskIds: ids.default([]), areaIds: ids.default([]),
}).strict();

const fields = {
  kind: z.enum(KNOWLEDGE_KINDS),
  title: z.string().trim().min(1, "Give the entry a title.").max(L.titleChars),
  body: z.string().trim().min(1, "Write something in the entry.").max(L.bodyChars, `At most ${L.bodyChars.toLocaleString("en-US")} characters.`),
  tags,
  sourceLabel: z.string().trim().max(L.sourceLabelChars).nullable(),
  sourceUrl: sourceUrl.nullable(),
  sensitivity: z.enum(["STANDARD", "PERSONAL", "SENSITIVE"]),
  pinned: z.boolean(),
};

export const knowledgeCreateSchema = z.object({
  kind: fields.kind.default("NOTE"),
  title: fields.title,
  body: fields.body,
  tags: tags.default([]),
  sourceLabel: fields.sourceLabel.optional().transform((value) => value || null),
  sourceUrl: fields.sourceUrl.optional().transform((value) => value || null),
  sensitivity: fields.sensitivity.default("STANDARD"),
  pinned: fields.pinned.default(false),
  links: knowledgeLinksSchema.optional(),
}).strict();

export const knowledgeUpdateSchema = z.object({
  kind: fields.kind.optional(),
  title: fields.title.optional(),
  body: fields.body.optional(),
  tags: tags.optional(),
  sourceLabel: fields.sourceLabel.optional().transform((value) => (value === undefined ? undefined : value || null)),
  sourceUrl: z.union([sourceUrl, z.literal("")]).nullable().optional().transform((value) => (value === undefined ? undefined : value || null)),
  sensitivity: fields.sensitivity.optional(),
  pinned: fields.pinned.optional(),
  links: knowledgeLinksSchema.optional(),
}).strict().refine((value) => Object.values(value).some((field) => field !== undefined), "Change at least one field.");

export const knowledgeListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000).default(1),
  limit: z.coerce.number().int().min(1).max(L.listPageMax).default(20),
  q: z.string().trim().max(L.queryChars).optional().transform((value) => value || undefined),
  kind: z.enum(KNOWLEDGE_KINDS).optional(),
  tag: z.string().trim().max(L.tagChars).optional().transform((value) => (value ? normalizeTags([value])[0] : undefined)),
  goalId: id.optional(), projectId: id.optional(), taskId: id.optional(), areaId: id.optional(),
}).strict();

export type KnowledgeCreateInput = z.infer<typeof knowledgeCreateSchema>;
export type KnowledgeUpdateInput = z.infer<typeof knowledgeUpdateSchema>;
export type KnowledgeListQuery = z.infer<typeof knowledgeListQuerySchema>;
