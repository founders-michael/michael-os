import assert from "node:assert/strict";
import test from "node:test";
import { draftProblem, draftStage, wordDiff } from "@/lib/admin/ai-prompt-model";

test("a draft may use only the section's own variables", () => {
  assert.equal(draftProblem("The current date is ${today}.", ["today", "zone"]), null);
  assert.match(draftProblem("Hello ${user_id}", ["today"])!, /no variable called user_id/);
  assert.match(draftProblem("Hello ${user_id}", [])!, /no variables/);
  assert.match(draftProblem("It costs $5", [])!, /\$\$/);
  assert.equal(draftProblem("It costs $$5", []), null);
  assert.match(draftProblem("  ", [])!, /Write/);
  assert.match(draftProblem("x".repeat(8_001), [])!, /under/);
});

test("the diff rebuilds both sides", () => {
  const before = "Be concise, distinguish retrieved facts from recommendations, and do not invent records.";
  const after = "Be brief and kind, distinguish retrieved facts from recommendations, and never invent records.";
  const parts = wordDiff(before, after);
  const side = (kind: "removed" | "added") => parts.filter((part) => part.kind !== kind).map((part) => part.text).join("");
  assert.equal(side("added"), before);
  assert.equal(side("removed"), after);
  assert.ok(parts.some((part) => part.kind === "same" && part.text.includes("retrieved facts")));
  assert.deepEqual(wordDiff("same text", "same text"), [{ text: "same text", kind: "same" }]);
});

test("a draft is live only when the running engine says the same words", () => {
  assert.equal(draftStage({ status: "PROPOSED", text: "New" }, "New"), "live");
  assert.equal(draftStage({ status: "PROPOSED", text: "New" }, "Old"), "proposed");
  assert.equal(draftStage({ status: "PROPOSED", text: "New" }, null), "proposed");
  assert.equal(draftStage({ status: "WITHDRAWN", text: "New" }, "New"), "withdrawn");
});

test("a word at the end still matches when text is added after it", () => {
  assert.deepEqual(wordDiff("a practical assistant.", "a practical assistant. Keep answers short."), [
    { text: "a practical assistant.", kind: "same" },
    { text: " Keep answers short.", kind: "added" },
  ]);
});
