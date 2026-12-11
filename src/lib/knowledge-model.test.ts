import assert from "node:assert/strict";
import test from "node:test";
import { candidateText, excerpt, KNOWLEDGE_LIMITS, knowledgeContextItem, normalizeTags } from "./knowledge-model";
import { knowledgeCreateSchema, knowledgeListQuerySchema, knowledgeUpdateSchema } from "./knowledge-validation";
import { buildPersonalContext } from "./personal-context-model";

test("tags are stored lower case, without '#', hyphenated, unique and at most ten", () => {
  assert.deepEqual(normalizeTags(["#Sleep", "sleep", " Deep Work ", "", "###"]), ["sleep", "deep-work"]);
  assert.equal(normalizeTags(Array.from({ length: 15 }, (_, index) => `tag${index}`)).length, KNOWLEDGE_LIMITS.tags);
  assert.ok(normalizeTags(["x".repeat(50)])[0]!.length <= KNOWLEDGE_LIMITS.tagChars);
});

test("an excerpt is one line, cut at a word, marked when shortened", () => {
  assert.equal(excerpt("Short\n\nnote", 100), "Short note");
  const long = excerpt("word ".repeat(200), 50);
  assert.ok(long.length <= 50 && long.endsWith("…") && !long.includes("  "));
  assert.ok(candidateText({ title: "Sleep", tags: ["health"], body: "a ".repeat(500) }).length <= KNOWLEDGE_LIMITS.candidateChars);
});

test("Michael's item carries the entry's words only: no id, no source address, no sensitivity", () => {
  const item = knowledgeContextItem({ title: "Move", kind: "DECISION", tags: ["home"], body: "We chose the flat by the park." }, "2026-12-01", true);
  assert.deepEqual(Object.keys(item).sort(), ["aboutThisQuestion", "excerpt", "tags", "title", "type", "updatedOn"]);
  assert.equal(item.type, "decision");
  assert.ok(knowledgeContextItem({ title: "Long", kind: "NOTE", tags: [], body: "z ".repeat(2_000) }, "2026-12-01", false).excerpt.length <= KNOWLEDGE_LIMITS.contextExcerptChars);
});

test("the context carries at most five entries and the hub's section only when asked for", () => {
  const knowledge = { source: "knowledgeHub" as const, kind: "stated" as const, considered: 900, matchedQuestion: false, items: Array.from({ length: 8 }, (_, index) => knowledgeContextItem({ title: `Note ${index}`, kind: "NOTE", tags: [], body: "Text" }, "2026-12-01", false)) };
  const now = new Date("2026-12-08T08:35:00.000Z");
  const built = buildPersonalContext({ now, timeZone: "Asia/Kolkata", sections: ["knowledge"], knowledge });
  assert.deepEqual(built.sections, ["knowledge"]);
  assert.equal(built.knowledge!.items.length, 5);
  assert.equal(built.knowledge!.considered, 200);
  assert.equal(buildPersonalContext({ now, timeZone: "Asia/Kolkata", sections: ["about"], knowledge }).knowledge, undefined);
});

test("validation: strict shapes, http(s) sources, bounded links, no owner field", () => {
  const ok = { title: "Sleep research", body: "Eight hours.", tags: ["#Health"], sourceUrl: "https://example.org/sleep" };
  const parsed = knowledgeCreateSchema.parse(ok);
  assert.deepEqual(parsed.tags, ["health"]);
  assert.equal(parsed.kind, "NOTE");
  assert.equal(parsed.sensitivity, "STANDARD");
  assert.equal(knowledgeCreateSchema.safeParse({ ...ok, sourceUrl: "javascript:alert(1)" }).success, false);
  assert.equal(knowledgeCreateSchema.safeParse({ ...ok, userId: "someone-else" }).success, false);
  assert.equal(knowledgeCreateSchema.safeParse({ ...ok, body: "x".repeat(KNOWLEDGE_LIMITS.bodyChars + 1) }).success, false);
  assert.equal(knowledgeCreateSchema.safeParse({ ...ok, links: { goalIds: Array.from({ length: 11 }, (_, index) => `g${index}`) } }).success, false);
  assert.equal(knowledgeUpdateSchema.safeParse({}).success, false, "an empty edit is refused");
  assert.equal(knowledgeUpdateSchema.parse({ sourceUrl: "" }).sourceUrl, null, "clearing a source is allowed");
  assert.equal(knowledgeListQuerySchema.safeParse({ limit: "51" }).success, false);
  assert.equal(knowledgeListQuerySchema.parse({ tag: "#Deep Work" }).tag, "deep-work");
});
