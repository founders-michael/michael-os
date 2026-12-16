/** Drafting Michael's instruction in the console: what a draft may contain, and what it changes. Pure, shared by the editor and the server. */

export const MAX_SECTION_CHARS = 8_000;

/** Why the engine would refuse this text, or null. A section may use only the variables it already has, because the engine fills no others. */
export function draftProblem(text: string, placeholders: readonly string[]): string | null {
  const trimmed = text.trim();
  if (!trimmed) return "Write the section's text.";
  if (trimmed.length > MAX_SECTION_CHARS) return `Keep a section under ${MAX_SECTION_CHARS.toLocaleString("en-IN")} characters.`;
  const used = [...trimmed.matchAll(/\$\{([^}]*)\}/g)].map((match) => match[1]!);
  const unknown = used.find((name) => !placeholders.includes(name));
  if (unknown !== undefined) return placeholders.length ? `There is no variable called ${unknown || "that"} here. This section has: ${placeholders.join(", ")}.` : "This section has no variables to use.";
  // Any other $ would be read as a malformed variable; $$ is a literal one.
  if (trimmed.replaceAll("$$", "").replace(/\$\{[^}]*\}/g, "").includes("$")) return "Write $$ for a dollar sign, or ${name} for a variable.";
  return null;
}

/** Four characters a token, as the engine estimates it. For comparing drafts, not for billing. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

export type DiffPart = { text: string; kind: "same" | "removed" | "added" };

/** Word by word: what was removed and what was added, keeping the spaces so either side reads as written. */
export function wordDiff(before: string, after: string): DiffPart[] {
  // Words and the spaces between them are separate tokens, so a word at the end still matches itself.
  const a = before.split(/(\s+)/).filter(Boolean);
  const b = after.split(/(\s+)/).filter(Boolean);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
  const [left, right] = [a.slice(start, endA), b.slice(start, endB)];
  const parts: DiffPart[] = [];
  const push = (text: string, kind: DiffPart["kind"]) => {
    if (!text) return;
    const last = parts.at(-1);
    if (last?.kind === kind) last.text += text; else parts.push({ text, kind });
  };
  push(a.slice(0, start).join(""), "same");
  // Longest common subsequence of the changed middle. Two very long rewrites are shown whole instead.
  if (left.length * right.length > 4_000_000) { push(left.join(""), "removed"); push(right.join(""), "added"); }
  else {
    const table = Array.from({ length: left.length + 1 }, () => new Uint16Array(right.length + 1));
    for (let i = left.length - 1; i >= 0; i--) for (let j = right.length - 1; j >= 0; j--) table[i]![j] = left[i] === right[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    let i = 0, j = 0;
    while (i < left.length || j < right.length) {
      if (i < left.length && j < right.length && left[i] === right[j]) { push(left[i]!, "same"); i += 1; j += 1; }
      else if (i < left.length && (j >= right.length || table[i + 1]![j]! >= table[i]![j + 1]!)) { push(left[i]!, "removed"); i += 1; }
      else { push(right[j]!, "added"); j += 1; }
    }
  }
  push(a.slice(endA).join(""), "same");
  return parts;
}

export type DraftStage = "draft" | "proposed" | "withdrawn" | "live";

/** A proposed draft is live once the running engine's text is the draft's: there is no other way for it to become live. */
export function draftStage(draft: { status: "DRAFT" | "PROPOSED" | "WITHDRAWN"; text: string }, liveText: string | null): DraftStage {
  if (draft.status === "WITHDRAWN") return "withdrawn";
  if (liveText !== null && liveText === draft.text) return "live";
  return draft.status === "PROPOSED" ? "proposed" : "draft";
}

/** "planningRules" reads as "Planning rules". */
export const sectionName = (key: string) => { const words = key.replace(/([A-Z])/g, " $1").toLowerCase().trim(); return words.charAt(0).toUpperCase() + words.slice(1); };
