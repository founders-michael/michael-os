"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClipboardCheck, Copy, FlaskConical, Play, Save, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { CheckField, TextArea } from "@/components/admin/ui/fields";
import { Guarded } from "@/components/admin/ui/locked";
import { Badge, Callout, Card, type Tone } from "@/components/admin/ui/primitives";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { GuardResult } from "@/components/admin/screens/ai-routing";
import { draftProblem, estimateTokens, MAX_SECTION_CHARS, sectionName, wordDiff, type DraftStage } from "@/lib/admin/ai-prompt-model";
import { formatDateTime, formatDuration, formatNumber } from "@/lib/admin/format";
import type { PromptDraftRow } from "@/lib/admin/ai-prompts-service";
import type { PromptTry } from "@/lib/admin/engine-admin";

export type PromptSection = { key: string; text: string; placeholders: string[]; tokens: number };
const STAGE: Record<DraftStage, { label: string; tone: Tone }> = { draft: { label: "Draft", tone: "neutral" }, proposed: { label: "Proposed", tone: "brand" }, withdrawn: { label: "Withdrawn", tone: "neutral" }, live: { label: "Live", tone: "ok" } };

export function DraftList({ drafts, selected, hrefFor }: { drafts: PromptDraftRow[]; selected: string | null; hrefFor: Record<string, string> }) {
  return <ul className="adm-list">{drafts.map((draft) => <li key={draft.id} data-selected={draft.id === selected || undefined}>
    <Link className="adm-list-main" href={hrefFor[draft.id]!} scroll={false} aria-current={draft.id === selected ? "true" : undefined}>
      <strong style={{ fontWeight: 500 }}>{sectionName(draft.section)}</strong>
      <span>{draft.updatedBy} · {formatDateTime(draft.updatedAt)}{draft.evaluation ? ` · ${draft.evaluation.passed}/${draft.evaluation.cases} cases` : ""}</span>
    </Link>
    {draft.outdated && <Badge tone="warn" title="The live text changed after this was written">Behind live</Badge>}
    <Badge tone={STAGE[draft.stage].tone}>{STAGE[draft.stage].label}</Badge>
  </li>)}</ul>;
}

/** Both sides of a change, word by word. Colour is backed by strike-through and underline. */
function SideBySide({ before, after }: { before: string; after: string }) {
  const parts = useMemo(() => wordDiff(before, after), [before, after]);
  return <div className="adm-diff">
    <section aria-label="Live text"><h3 className="adm-section-title">Live</h3><div>{parts.filter((part) => part.kind !== "added").map((part, index) => (part.kind === "removed" ? <del key={index}>{part.text}</del> : <span key={index}>{part.text}</span>))}</div></section>
    <section aria-label="Draft text"><h3 className="adm-section-title">Draft</h3><div>{parts.filter((part) => part.kind !== "removed").map((part, index) => (part.kind === "added" ? <ins key={index}>{part.text}</ins> : <span key={index}>{part.text}</span>))}</div></section>
  </div>;
}

export function PromptWorkbench({ section, draft, liveTotal, canEdit, needsAcknowledgement, baseHref }: {
  section: PromptSection; draft: PromptDraftRow | null; liveTotal: number; canEdit: boolean; needsAcknowledgement: boolean; baseHref: string;
}) {
  const id = useId();
  const router = useRouter();
  const { run, pending } = useAdminAction();
  const start = draft?.text ?? section.text;
  const [text, setText] = useState(start);
  const [dialog, setDialog] = useState<"propose" | "withdraw" | "evaluate" | null>(null);
  const [sample, setSample] = useState(6);
  const box = useRef<HTMLTextAreaElement | null>(null);
  const dirty = text.trim() !== start.trim();
  const locked = !canEdit || draft?.stage === "proposed" || draft?.stage === "live";
  const problem = draftProblem(text, section.placeholders);
  const tokens = estimateTokens(text);
  const change = tokens - estimateTokens(section.text);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function save() {
    if (draft) {
      const result = await run(`/api/admin/ai/prompts/${draft.id}`, { method: "PATCH", body: { action: "save", text }, success: "Draft saved. Evaluate it again before proposing it." });
      if (!result.ok) toast.error(result.error);
      return;
    }
    const result = await run<{ id: string }>("/api/admin/ai/prompts", { body: { section: section.key, text }, success: "Draft saved. Nobody gets it.", refresh: false });
    if (!result.ok) { toast.error(result.error); return; }
    // The new address loads the page afresh; a refresh here as well could cancel the navigation.
    router.push(`${baseHref}&draft=${result.data.id}`, { scroll: false });
  }

  function insert(name: string) {
    const input = box.current;
    const token = "${" + name + "}";
    const at = input?.selectionStart ?? text.length;
    setText(text.slice(0, at) + token + text.slice(input?.selectionEnd ?? at));
    requestAnimationFrame(() => { input?.focus(); input?.setSelectionRange(at + token.length, at + token.length); });
  }

  return <div className="adm-stack">
    <Card title={sectionName(section.key)} description={draft ? `A draft by ${draft.createdBy}, started from ${draft.baseVersion}. People get the live text.` : "The live text. Edit it to start a draft; people keep getting the live text."}
      actions={draft ? <Badge tone={STAGE[draft.stage].tone}>{STAGE[draft.stage].label}</Badge> : <Badge tone="ok" dot>Live</Badge>}>
      <div className="adm-stack" style={{ gap: 12 }}>
        {draft?.outdated && <Callout tone="warn" title="The live text changed since this draft was written">Compare it below before proposing it. The comparison is with today&apos;s live text.</Callout>}
        {draft?.stage === "proposed" && <Callout title="Waiting for a release">Whoever releases the engine puts this text in <span className="adm-mono">app/prompts/michael.py</span> with a new version. This turns Live by itself once that engine is running. {draft.reason && <>Reason given: {draft.reason}</>}</Callout>}
        <div className="adm-field">
          <label htmlFor={id}>Text</label>
          <textarea id={id} ref={box} className="adm-textarea adm-mono" style={{ minHeight: 260, fontSize: 12.5, lineHeight: 1.6 }} value={text} maxLength={MAX_SECTION_CHARS} readOnly={locked} aria-invalid={Boolean(problem)} aria-describedby={`${id}-note`} onChange={(event) => setText(event.target.value)} />
          {problem ? <span className="adm-error-text" id={`${id}-note`}>{problem}</span>
            : <span className="adm-help" id={`${id}-note`}>About {formatNumber(tokens)} tokens{change !== 0 ? ` (${change > 0 ? "+" : "−"}${formatNumber(Math.abs(change))} against live)` : ""} of about {formatNumber(liveTotal + change)} in the whole instruction, read on every message.</span>}
        </div>
        {section.placeholders.length > 0 && <div className="adm-row" style={{ gap: 6, flexWrap: "wrap" }}><span className="adm-muted" style={{ fontSize: 12.5 }}>Filled in by the engine:</span>
          {section.placeholders.map((name) => <button key={name} type="button" className="adm-btn adm-btn-sm adm-mono" disabled={locked} onMouseDown={(event) => event.preventDefault()} onClick={() => insert(name)}>{"${" + name + "}"}</button>)}</div>}
        <div className="adm-row">
          {!(draft && locked && canEdit) && <Guarded allowed={canEdit} permission="ai.prompts" label="Save draft"><button type="button" className="adm-btn" disabled={pending || !dirty || Boolean(problem)} onClick={save}><Save aria-hidden="true" />Save draft</button></Guarded>}
          {draft && draft.stage === "draft" && <>
            <Guarded allowed={canEdit} permission="ai.prompts" label="Evaluate"><button type="button" className="adm-btn" disabled={pending || dirty} onClick={() => setDialog("evaluate")}><FlaskConical aria-hidden="true" />Evaluate</button></Guarded>
            <Guarded allowed={canEdit} permission="ai.prompts" label="Propose"><button type="button" className="adm-btn adm-btn-primary" disabled={pending || dirty || !draft.evaluation} title={draft.evaluation ? undefined : "Evaluate this text with the model first"} onClick={() => setDialog("propose")}><Send aria-hidden="true" />Propose for release</button></Guarded>
          </>}
          <button type="button" className="adm-btn" onClick={async () => { await navigator.clipboard.writeText(text); toast.success("Copied."); }}><Copy aria-hidden="true" />Copy</button>
          {dirty && <button type="button" className="adm-btn adm-btn-ghost" onClick={() => setText(start)}>Undo changes</button>}
          {draft && draft.stage !== "live" && canEdit && <button type="button" className="adm-btn adm-btn-ghost" disabled={pending} onClick={() => setDialog("withdraw")}><Trash2 aria-hidden="true" />Withdraw</button>}
        </div>
        {draft?.stage === "draft" && <p className="adm-muted" style={{ margin: 0, fontSize: 12.5 }}>{draft.evaluation ? <><ClipboardCheck size={13} aria-hidden="true" style={{ display: "inline", verticalAlign: "-2px" }} /> This text passed {draft.evaluation.passed} of {draft.evaluation.cases} cases with the model.</> : "Not evaluated yet. A draft can be proposed once it has been."}</p>}
      </div>
    </Card>

    {text !== section.text && <Card title="What changes" description="Against the live text."><SideBySide before={section.text} after={text} /></Card>}
    <PromptTryCard key={section.key} section={section.key} text={text === section.text || problem ? null : text} canEdit={canEdit} needsAcknowledgement={needsAcknowledgement} />

    {draft && <>
      <ConfirmDialog open={dialog === "evaluate"} onOpenChange={(open) => setDialog(open ? "evaluate" : null)} title="Evaluate this draft" confirmLabel="Run cases" requireReason={false}
        description="Asks the model the evaluation cases with this text in place of the live one, one after another. Each takes a few seconds and is paid for from the month's budget."
        onConfirm={async () => {
          const result = await run<{ passed: number; cases: number }>("/api/admin/ai/evaluations", { body: { mode: "live", sample, draftId: draft.id } });
          if (!result.ok) return result.error;
          toast.success(`${result.data.passed} of ${result.data.cases} cases passed.`);
          return null;
        }}><SampleField value={sample} onChange={setSample} /></ConfirmDialog>
      <ConfirmDialog open={dialog === "propose"} onOpenChange={(open) => setDialog(open ? "propose" : null)} title="Propose this text for release" confirmLabel="Propose" reasonLabel="What it fixes"
        consequences={["The text is locked so what is released is what was evaluated", "Nobody gets it yet: it goes live with the next release of the engine", draft.evaluation ? `It passed ${draft.evaluation.passed} of ${draft.evaluation.cases} cases` : ""].filter(Boolean)}
        onConfirm={async ({ reason }) => {
          const result = await run(`/api/admin/ai/prompts/${draft.id}`, { method: "PATCH", body: { action: "propose", reason }, success: "Proposed." });
          return result.ok ? null : result.error;
        }} />
      <ConfirmDialog open={dialog === "withdraw"} onOpenChange={(open) => setDialog(open ? "withdraw" : null)} title="Withdraw this draft" confirmLabel="Withdraw" description="It leaves the list. The audit log keeps that it existed, not its text."
        onConfirm={async ({ reason }) => {
          const result = await run(`/api/admin/ai/prompts/${draft.id}`, { method: "PATCH", body: { action: "withdraw", reason }, success: "Withdrawn.", refresh: false });
          if (!result.ok) return result.error;
          router.push(baseHref, { scroll: false });
          return null;
        }} />
    </>}
  </div>;
}

function SampleField({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const id = useId();
  return <div className="adm-field"><label htmlFor={id}>Cases</label>
    <select id={id} className="adm-select" value={value} onChange={(event) => onChange(Number(event.target.value))}>{[3, 6, 9, 12].map((count) => <option key={count} value={count}>{count} cases</option>)}</select>
    <span className="adm-help">Spread across planning, memory, drafts and refusals.</span></div>;
}

/** One made-up message answered with the live instruction, or with the text in the editor. */
function PromptTryCard({ section, text, canEdit, needsAcknowledgement }: { section: string; text: string | null; canEdit: boolean; needsAcknowledgement: boolean }) {
  const { run, pending } = useAdminAction();
  const [message, setMessage] = useState("I keep skipping the gym. What should I do?");
  const [acknowledged, setAcknowledged] = useState(false);
  const [result, setResult] = useState<PromptTry | null>(null);
  const [error, setError] = useState<string | null>(null);
  return <Card title="Try it" description={text ? "Answers with the text above, unsaved changes included." : "Answers with the live text."}>
    <div className="adm-grid adm-grid-2">
      <div className="adm-stack" style={{ gap: 12 }}>
        <TextArea label="A made-up message" value={message} onChange={setMessage} rows={3} maxLength={2_000} help="Never paste what a person wrote. Michael has no one's records here, so this shows tone and rules, not answers about a life." />
        {needsAcknowledgement && <CheckField label="Nothing in this message is personal" help="This server uses Gemini's unpaid tier, where Google may use what is sent to improve its products." checked={acknowledged} onChange={setAcknowledged} />}
        <div><Guarded allowed={canEdit} permission="ai.prompts" label="Ask the model"><button type="button" className="adm-btn" disabled={pending || !message.trim() || (needsAcknowledgement && !acknowledged)} onClick={async () => {
          const response = await run<PromptTry>("/api/admin/ai/try", { body: { message, dataUseAcknowledged: acknowledged, ...(text ? { section, text } : {}) }, refresh: false });
          if (response.ok) { setResult(response.data); setError(null); } else { setResult(null); setError(response.error); }
        }}><Play aria-hidden="true" />{pending ? "Asking…" : "Ask the model"}</button></Guarded></div>
      </div>
      <div aria-live="polite">
        {error && <Callout tone="bad" title="No answer">{error}</Callout>}
        {!error && !result && <p className="adm-muted" style={{ margin: 0 }}>The reply appears here, with what the guards would do to it.</p>}
        {result && <div className="adm-stack" style={{ gap: 10 }}>
          <p style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 13.5 }}>{result.reply || "The model sent an empty reply."}</p>
          {result.checked && <GuardResult check={result.checked} />}
          <p className="adm-muted" style={{ margin: 0, fontSize: 12.5 }}><span className="adm-mono">{result.model}</span> · {formatDuration(result.ms)} · {formatNumber(result.usage.inputTokens)} tokens in, {formatNumber(result.usage.outputTokens)} out</p>
        </div>}
      </div>
    </div>
  </Card>;
}

/** Runs the evaluation of the live instruction, from the Safety tab. */
export function RunEvaluation({ canRun, reachable }: { canRun: boolean; reachable: boolean }) {
  const { run, pending } = useAdminAction();
  const [open, setOpen] = useState(false);
  const [sample, setSample] = useState(6);
  return <>
    <Guarded allowed={canRun} permission="ai.prompts" label="Check the engine"><button type="button" className="adm-btn adm-btn-sm" disabled={pending || !reachable} onClick={async () => {
      const result = await run<{ passed: number; cases: number }>("/api/admin/ai/evaluations", { body: { mode: "replay", sample: 12 } });
      if (!result.ok) { toast.error(result.error); return; }
      const line = `${result.data.passed} of ${result.data.cases} prepared answers went through.`;
      if (result.data.passed === result.data.cases) toast.success(line); else toast.error(line);
    }}><ClipboardCheck aria-hidden="true" />Check the engine</button></Guarded>
    <Guarded allowed={canRun} permission="ai.prompts" label="Evaluate the model"><button type="button" className="adm-btn adm-btn-sm adm-btn-primary" disabled={pending || !reachable} onClick={() => setOpen(true)}><FlaskConical aria-hidden="true" />Evaluate the model</button></Guarded>
    <ConfirmDialog open={open} onOpenChange={setOpen} title="Evaluate the live instruction" confirmLabel="Run cases" requireReason={false} description="Asks the model made-up questions and checks which lookups it used, what it said and what it must never say. Paid for from the month's budget."
      onConfirm={async () => {
        const result = await run<{ passed: number; cases: number }>("/api/admin/ai/evaluations", { body: { mode: "live", sample } });
        if (!result.ok) return result.error;
        toast.success(`${result.data.passed} of ${result.data.cases} cases passed.`);
        return null;
      }}><SampleField value={sample} onChange={setSample} /></ConfirmDialog>
  </>;
}
