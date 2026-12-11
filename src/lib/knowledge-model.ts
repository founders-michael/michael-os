/**
 * The Personal Knowledge Hub (PR 3, Feature C): notes, ideas, decisions, research, meeting notes, references,
 * lessons and reflections the user writes, tagged and linked to their goals, projects, tasks and life areas.
 * Pure: limits, tag rules, excerpts and the shape Michael reads. The service (knowledge-service.ts) owns every
 * read and write; links are `EntityRelationship` rows of the KNOWLEDGE_ABOUT_* kinds (§10.4), never a second
 * link table.
 *
 * It is not a memory system: MemoryItem holds short notes written *for Michael*; the hub holds the user's own
 * material, and Michael reads at most a few entries chosen for one question (get_my_context's knowledge
 * section), never the whole hub.
 */
export const KNOWLEDGE_KINDS = ["NOTE", "IDEA", "DECISION", "RESEARCH", "MEETING", "REFERENCE", "LESSON", "REFLECTION"] as const;
export type KnowledgeKind = (typeof KNOWLEDGE_KINDS)[number];
export const KNOWLEDGE_KIND_LABELS: Record<KnowledgeKind, string> = {
  NOTE: "Note", IDEA: "Idea", DECISION: "Decision", RESEARCH: "Research", MEETING: "Meeting notes",
  REFERENCE: "Reference", LESSON: "Lesson", REFLECTION: "Reflection",
};
export const KNOWLEDGE_SENSITIVITY_LABELS = { STANDARD: "Standard", PERSONAL: "Personal", SENSITIVE: "Private" } as const;
export type KnowledgeSensitivity = keyof typeof KNOWLEDGE_SENSITIVITY_LABELS;

export const KNOWLEDGE_LIMITS = {
  titleChars: 160, bodyChars: 20_000, tags: 10, tagChars: 32, sourceLabelChars: 160, sourceUrlChars: 500,
  /** Links of each kind on one entry. */
  linksPerKind: 10,
  /** Entries per user: also what bounds a search, which scans only this user's rows (rule 3). */
  perUser: 2_000,
  listPageMax: 50,
  queryChars: 100,
  /** What Michael may read for one question: at most this many entries, each as an excerpt. */
  contextItems: 5,
  contextExcerptChars: 400,
  /** Candidates ranked for a question (the memory-selection contract's limits). */
  candidates: 200,
  candidateChars: 280,
  queryForContextChars: 200,
} as const;

export const KNOWLEDGE_LINK_KINDS = {
  goal: "KNOWLEDGE_ABOUT_GOAL", project: "KNOWLEDGE_ABOUT_PROJECT", task: "KNOWLEDGE_ABOUT_TASK", area: "KNOWLEDGE_ABOUT_AREA",
} as const;
export type KnowledgeLinkTarget = keyof typeof KNOWLEDGE_LINK_KINDS;
export type KnowledgeLinks = { goalIds: string[]; projectIds: string[]; taskIds: string[]; areaIds: string[] };

/** Tags as stored: lower case, no leading "#", inner spaces as hyphens, unique, in the order given, at most 10. */
export function normalizeTags(tags: readonly string[]) {
  const seen = new Set<string>();
  for (const raw of tags) {
    const tag = raw.trim().replace(/^#+/, "").toLowerCase().replace(/\s+/g, "-").slice(0, KNOWLEDGE_LIMITS.tagChars).replace(/-+$/, "");
    if (tag) seen.add(tag);
    if (seen.size === KNOWLEDGE_LIMITS.tags) break;
  }
  return [...seen];
}

/** The start of a body on one line, cut at a word boundary, with "…" when shortened. */
export function excerpt(body: string, max: number) {
  const flat = body.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** What the deterministic ranking reads of an entry: its title, tags and the start of its body. */
export function candidateText(entry: { title: string; tags: readonly string[]; body: string }) {
  return excerpt(`${entry.title}. ${entry.tags.join(" ")}. ${entry.body}`, KNOWLEDGE_LIMITS.candidateChars);
}

export type KnowledgeContextItem = {
  title: string;
  type: Lowercase<KnowledgeKind>;
  tags: string[];
  excerpt: string;
  updatedOn: string;
  aboutThisQuestion: boolean;
};
export type KnowledgeContextSection = {
  source: "knowledgeHub"; kind: "stated";
  /** Entries Michael was allowed to consider (private ones never count). */
  considered: number;
  matchedQuestion: boolean;
  items: KnowledgeContextItem[];
};

export function knowledgeContextItem(entry: { title: string; kind: KnowledgeKind; tags: readonly string[]; body: string }, updatedOn: string, aboutThisQuestion: boolean): KnowledgeContextItem {
  return {
    title: entry.title.slice(0, KNOWLEDGE_LIMITS.titleChars),
    type: entry.kind.toLowerCase() as Lowercase<KnowledgeKind>,
    tags: entry.tags.slice(0, KNOWLEDGE_LIMITS.tags),
    excerpt: excerpt(entry.body, KNOWLEDGE_LIMITS.contextExcerptChars),
    updatedOn,
    aboutThisQuestion,
  };
}
