"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Inbox, LoaderCircle, RotateCcw, Sparkles } from "lucide-react";
import type { CaptureDto } from "@/lib/capture-service";
import { CAPTURE_KIND_LABELS, CAPTURE_KINDS, captureFields, linkTargets, missingFor, retargetValues, type CaptureKind, type CaptureValues } from "@/lib/capture-model";
import { CAPTURE_TEXT_MAX, type CaptureView } from "@/lib/capture-validation";
import type { DraftFieldSpec } from "@/lib/ai/draft-model";
import { getApiJson } from "@/lib/api-query";
import { errorMessage, sendJson } from "@/lib/life-client";

type Option = { id: string; title: string };
type ListState = { captures: CaptureDto[]; loaded: boolean; hasMore: boolean; page: number };
type Counts = Record<CaptureView, number>;
type LinkChoice = { goalId: string } | { projectId: string } | null;

const VIEWS: Array<{ view: CaptureView; label: string }> = [
  { view: "inbox", label: "Inbox" }, { view: "kept", label: "Kept" }, { view: "converted", label: "Converted" }, { view: "dismissed", label: "Dismissed" },
];
const WEEKDAYS = [{ value: 1, label: "Mon" }, { value: 2, label: "Tue" }, { value: 3, label: "Wed" }, { value: 4, label: "Thu" }, { value: 5, label: "Fri" }, { value: 6, label: "Sat" }, { value: 7, label: "Sun" }];

function viewOf(status: CaptureDto["status"]): CaptureView {
  if (status === "KEPT") return "kept";
  if (status === "CONVERTED") return "converted";
  if (status === "DISMISSED") return "dismissed";
  return "inbox";
}

/** How the suggestion came about, said plainly: who read the words, and why the rules answered when they did. */
function sourceLine(capture: CaptureDto): string | null {
  if (capture.source === "user") return "Edited by you.";
  if (capture.source === "model") return "Michael suggested this. Check it before converting.";
  if (capture.source !== "rules") return null;
  switch (capture.fallback) {
    case "MODEL_UNAVAILABLE": return "Michael's model wasn't reachable, so the built-in rules suggested this.";
    case "MODEL_INVALID": return "Michael's model gave an unusable answer, so the built-in rules suggested this.";
    case "RATE_LIMITED": return "Michael is busy right now, so the built-in rules suggested this.";
    case "PROVIDER_TERMS": return "The AI provider's terms weren't confirmed for this capture, so the built-in rules suggested this.";
    default: return "Suggested by the built-in rules. No AI model read this capture.";
  }
}

function statusChip(capture: CaptureDto, reading: boolean) {
  if (reading) return <span className="m-chip m-chip-ai">Michael is reading…</span>;
  switch (capture.status) {
    case "NEW": return <span className="m-chip">Not organised yet</span>;
    case "INTERPRETED": return <span className="m-chip m-chip-ai">Suggested: {capture.kind ? CAPTURE_KIND_LABELS[capture.kind] : "—"}</span>;
    case "NEEDS_INPUT": return <span className="m-chip m-chip-warn">Needs details</span>;
    case "FAILED": return <span className="m-chip m-chip-hi">Couldn&apos;t read it</span>;
    case "KEPT": return <span className="m-chip">Kept note</span>;
    case "CONVERTED": return <span className="m-chip m-chip-ai">Became a {capture.converted ? CAPTURE_KIND_LABELS[capture.converted.kind].toLowerCase() : "record"}</span>;
    default: return <span className="m-chip">Dismissed</span>;
  }
}

function capturedAt(iso: string) {
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

function FieldInput({ field, value, disabled, onChange, idPrefix }: { field: DraftFieldSpec; value: unknown; disabled: boolean; onChange: (value: unknown) => void; idPrefix: string }) {
  const id = `${idPrefix}-${field.name}`;
  const label = <>{field.label}{field.required && <span aria-hidden="true"> *</span>}</>;
  if (field.type === "weekdays") {
    const days = Array.isArray(value) ? value as number[] : [];
    return <div className="m-life-wide m-capture-field">
      <span id={id}>{label}</span>
      <div className="m-capture-days" role="group" aria-labelledby={id}>
        {WEEKDAYS.map((day) => {
          const on = days.includes(day.value);
          return <button key={day.value} type="button" className={on ? "m-btn m-btn-sm m-on" : "m-btn m-btn-sm m-btn-g"} aria-pressed={on} disabled={disabled}
            onClick={() => onChange(on ? days.filter((item) => item !== day.value) : [...days, day.value].sort((a, b) => a - b))}>{day.label}</button>;
        })}
      </div>
    </div>;
  }
  const wide = field.type === "textarea" || field.name === "title" || field.name === "name";
  return <label className={wide ? "m-life-wide" : undefined} htmlFor={id}>
    <span>{label}</span>
    {field.type === "textarea"
      ? <textarea id={id} className="m-field" rows={2} maxLength={field.maxLength} disabled={disabled} value={typeof value === "string" ? value : ""} onChange={(event) => onChange(event.target.value)} />
      : field.type === "select"
        ? <select id={id} className="m-field" disabled={disabled} value={typeof value === "string" ? value : ""} onChange={(event) => onChange(event.target.value || undefined)}>
            <option value="">Choose…</option>
            {field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        : field.type === "number"
          ? <input id={id} className="m-field" type="number" min={field.min} max={field.max} disabled={disabled} value={typeof value === "number" ? value : ""}
              onChange={(event) => onChange(event.target.value === "" ? undefined : Number(event.target.value))} aria-describedby={field.unit ? `${id}-unit` : undefined} />
          : <input id={id} className="m-field" disabled={disabled} type={field.type === "date" ? "date" : field.type === "time" ? "time" : "text"}
              {...(field.type === "text" ? { maxLength: field.maxLength, placeholder: field.placeholder } : {})}
              value={typeof value === "string" ? value : ""} onChange={(event) => onChange(event.target.value)} />}
    {field.type === "number" && field.unit && <span className="m-life-note" id={`${id}-unit`}>In {field.unit}</span>}
  </label>;
}

function linkValue(link: LinkChoice) {
  if (!link) return "";
  return "goalId" in link ? `goal:${link.goalId}` : `project:${link.projectId}`;
}

function OpenCapture({ capture, reading, goals, projects, timeZone, onUpdated, onConverted, onMove, onDelete, onInterpret }: {
  capture: CaptureDto; reading: boolean; goals: Option[]; projects: Option[]; timeZone: string;
  onUpdated: (capture: CaptureDto) => void; onConverted: (capture: CaptureDto) => void;
  onMove: (capture: CaptureDto, action: "keep" | "dismiss") => void; onDelete: (capture: CaptureDto) => void; onInterpret: (capture: CaptureDto) => void;
}) {
  const initialKind: CaptureKind = capture.kind ?? "TASK";
  const [kind, setKind] = useState<CaptureKind>(initialKind);
  const [values, setValues] = useState<CaptureValues>(() => capture.kind ? capture.values : retargetValues(initialKind, {}, capture.text, timeZone));
  const [link, setLink] = useState<LinkChoice>(() => capture.link ? (capture.link.kind === "goal" ? { goalId: capture.link.id } : { projectId: capture.link.id }) : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const prefix = `capture-${capture.id}`;
  const fields = captureFields(kind, values);
  const missing = kind === "NOTE" ? [] : missingFor(kind, values, timeZone);
  const targets = linkTargets(kind);
  const validLink = link && (("goalId" in link && targets.includes("goal")) || ("projectId" in link && targets.includes("project"))) ? link : null;
  const disabled = busy || reading;
  const source = sourceLine(capture);

  function changeKind(next: CaptureKind) {
    setKind(next);
    setValues((current) => retargetValues(next, current, capture.text, timeZone));
    setError(null);
  }

  async function convert(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    if (kind === "NOTE") { onMove(capture, "keep"); return; }
    setBusy(true);
    setError(null);
    try {
      // Waits for the server: the claim is that a record now exists (rule 9.5), so nothing is shown as done before it is.
      const result = await sendJson<{ capture: CaptureDto; created: boolean }>(`/api/captures/${capture.id}/convert`, "POST", { kind, values, link: validLink });
      if (result) onConverted(result.capture);
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }

  async function saveEdit() {
    if (disabled) return;
    setBusy(true);
    setError(null);
    try {
      const result = await sendJson<{ capture: CaptureDto }>(`/api/captures/${capture.id}`, "PATCH", { kind, values, link: validLink });
      if (result) onUpdated(result.capture);
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }

  return <article className="m-card m-life-card m-capture" aria-labelledby={`${prefix}-text`}>
    <div className="m-life-badge-row">{statusChip(capture, reading)}<span className="m-life-note">{capturedAt(capture.createdAt)}</span></div>
    <p className="m-capture-text" id={`${prefix}-text`}>{capture.text}</p>
    {source && !reading && <p className="m-life-note"><Sparkles size={12} aria-hidden="true" /> {source}</p>}
    {capture.status === "FAILED" && !reading && <p className="m-life-error" role="status">Michael couldn&apos;t read this right now. Try again, or choose what it is yourself below.</p>}
    {capture.questions.length > 0 && !reading && <ul className="m-capture-questions" aria-label="Michael's questions">{capture.questions.map((question) => <li key={question}>{question}</li>)}</ul>}

    <form className="m-life-form" onSubmit={convert} aria-label={`Organise “${capture.text.slice(0, 60)}”`}>
      <label className="m-life-wide" htmlFor={`${prefix}-kind`}><span>What is it?</span>
        <select id={`${prefix}-kind`} className="m-field" value={kind} disabled={disabled} onChange={(event) => changeKind(event.target.value as CaptureKind)}>
          {CAPTURE_KINDS.map((option) => <option key={option} value={option}>{CAPTURE_KIND_LABELS[option]}</option>)}
        </select>
      </label>
      {fields.map((field) => <FieldInput key={`${kind}-${field.name}`} field={field} value={values[field.name]} disabled={disabled} idPrefix={prefix}
        onChange={(value) => setValues((current) => ({ ...current, [field.name]: value }))} />)}
      {targets.length > 0 && (goals.length > 0 || (targets.includes("project") && projects.length > 0)) && <label className="m-life-wide" htmlFor={`${prefix}-link`}><span>Part of</span>
        <select id={`${prefix}-link`} className="m-field" disabled={disabled} value={linkValue(validLink)} onChange={(event) => {
          const [type, id] = event.target.value.split(":");
          setLink(!id ? null : type === "goal" ? { goalId: id } : { projectId: id });
        }}>
          <option value="">Nothing</option>
          {goals.length > 0 && <optgroup label="Goals">{goals.map((goal) => <option key={goal.id} value={`goal:${goal.id}`}>{goal.title}</option>)}</optgroup>}
          {targets.includes("project") && projects.length > 0 && <optgroup label="Projects">{projects.map((project) => <option key={project.id} value={`project:${project.id}`}>{project.title}</option>)}</optgroup>}
        </select>
      </label>}
      {kind === "CALENDAR_EVENT" && <p className="m-life-note m-life-wide">Times are in {timeZone}.</p>}
      {kind === "REMINDER" && <p className="m-life-note m-life-wide">A reminder becomes a task due that day, with a reminder at that time.</p>}
      {missing.length > 0 && <p className="m-life-note m-life-wide" role="status">Still needed: {missing.join(", ")}</p>}
      {error && <p className="m-life-error m-life-wide" role="alert">{error}</p>}
      {confirmingDelete
        ? <div className="m-life-actions m-life-wide" role="group" aria-label="Confirm delete">
            <span className="m-life-note">Delete these words? Anything they already became stays.</span>
            <button className="m-btn m-btn-sm" type="button" onClick={() => onDelete(capture)}>Delete</button>
            <button className="m-btn m-btn-sm m-btn-g" type="button" onClick={() => setConfirmingDelete(false)}>Cancel</button>
          </div>
        : <div className="m-life-actions m-life-wide">
            <button className="m-btn m-btn-p" type="submit" disabled={disabled || missing.length > 0}>
              {busy ? <><LoaderCircle size={15} className="m-spin" aria-hidden="true" /> Saving…</> : kind === "NOTE" ? "Keep note" : `Create ${CAPTURE_KIND_LABELS[kind].toLowerCase()}`}
            </button>
            {kind !== "NOTE" && <button className="m-btn m-btn-g" type="button" disabled={disabled} onClick={() => onMove(capture, "keep")}>Keep as note</button>}
            <button className="m-btn m-btn-g" type="button" disabled={disabled} onClick={() => void saveEdit()}>Save for later</button>
            <button className="m-btn m-btn-g" type="button" disabled={disabled} onClick={() => onInterpret(capture)}>{reading ? <><LoaderCircle size={15} className="m-spin" aria-hidden="true" /> Reading…</> : capture.status === "NEW" || capture.status === "FAILED" ? "Ask Michael" : "Ask Michael again"}</button>
            <button className="m-btn m-btn-g" type="button" disabled={disabled} onClick={() => onMove(capture, "dismiss")}>Dismiss</button>
            <button className="m-btn m-btn-g" type="button" disabled={disabled} onClick={() => setConfirmingDelete(true)}>Delete</button>
          </div>}
    </form>
  </article>;
}

function ClosedCapture({ capture, onRestore, onDelete }: { capture: CaptureDto; onRestore: (capture: CaptureDto) => void; onDelete: (capture: CaptureDto) => void }) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  return <li className="m-life-item m-capture-closed">
    <div className="m-life-grow">
      <strong>{capture.text}</strong>
      <div className="m-life-meta">
        {statusChip(capture, false)}
        <span>{capturedAt(capture.createdAt)}</span>
        {capture.converted && (capture.converted.available
          ? <Link href={capture.converted.href}>Open in {capture.converted.label}</Link>
          : <span>The {CAPTURE_KIND_LABELS[capture.converted.kind].toLowerCase()} it became was since deleted.</span>)}
      </div>
    </div>
    {confirmingDelete
      ? <div className="m-life-actions" role="group" aria-label="Confirm delete">
          <button className="m-btn m-btn-sm" type="button" onClick={() => onDelete(capture)}>Delete</button>
          <button className="m-btn m-btn-sm m-btn-g" type="button" onClick={() => setConfirmingDelete(false)}>Cancel</button>
        </div>
      : <div className="m-life-actions">
          {capture.status !== "CONVERTED" && <button className="m-btn m-btn-sm m-btn-g" type="button" onClick={() => onRestore(capture)}><RotateCcw size={14} aria-hidden="true" /> Back to inbox</button>}
          <button className="m-btn m-btn-sm m-btn-g" type="button" onClick={() => setConfirmingDelete(true)} aria-label={`Delete “${capture.text.slice(0, 60)}”`}>Delete</button>
        </div>}
  </li>;
}

const emptyList = (): ListState => ({ captures: [], loaded: false, hasMore: false, page: 1 });
type InboxState = { lists: Record<CaptureView, ListState>; counts: Counts };
const VIEW_KEYS: CaptureView[] = ["inbox", "kept", "converted", "dismissed"];

export default function CaptureInbox({ initial, goals, projects, timeZone }: {
  initial: { captures: CaptureDto[]; hasMore: boolean; counts: Counts }; goals: Option[]; projects: Option[]; timeZone: string;
}) {
  const [view, setView] = useState<CaptureView>("inbox");
  // Lists and counts change together in one update, so a count never moves without its row.
  const [state, setState] = useState<InboxState>(() => ({
    lists: { inbox: { captures: initial.captures, loaded: true, hasMore: initial.hasMore, page: 1 }, kept: emptyList(), converted: emptyList(), dismissed: emptyList() },
    counts: initial.counts,
  }));
  const [reading, setReading] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; href?: string; label?: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const { lists, counts } = state;

  /** Places a capture the server returned in the list its status belongs to, and moves the counts with it. */
  function place(capture: CaptureDto) {
    setState((current) => {
      let from: CaptureView | null = null;
      const next = { ...current.lists };
      for (const key of VIEW_KEYS) {
        if (next[key].captures.some((item) => item.id === capture.id)) from = key;
        next[key] = { ...next[key], captures: next[key].captures.filter((item) => item.id !== capture.id) };
      }
      const to = viewOf(capture.status);
      if (next[to].loaded) next[to] = { ...next[to], captures: [capture, ...next[to].captures] };
      const moved: CaptureView | null = from;
      const nextCounts = moved === to ? current.counts : { ...current.counts, ...(moved ? { [moved]: Math.max(0, current.counts[moved] - 1) } : {}), [to]: current.counts[to] + 1 };
      return { lists: next, counts: nextCounts };
    });
  }

  /** Optimistically takes a capture out of its list (rule 9.5); returns how to put it back if the server refuses. */
  function remove(capture: CaptureDto) {
    const from = viewOf(capture.status);
    let index = -1;
    setState((current) => {
      index = current.lists[from].captures.findIndex((item) => item.id === capture.id);
      if (index < 0) return current;
      return {
        lists: { ...current.lists, [from]: { ...current.lists[from], captures: current.lists[from].captures.filter((item) => item.id !== capture.id) } },
        counts: { ...current.counts, [from]: Math.max(0, current.counts[from] - 1) },
      };
    });
    return () => setState((current) => {
      if (index < 0 || current.lists[from].captures.some((item) => item.id === capture.id)) return current;
      const captures = [...current.lists[from].captures];
      captures.splice(Math.min(index, captures.length), 0, capture);
      return { lists: { ...current.lists, [from]: { ...current.lists[from], captures } }, counts: { ...current.counts, [from]: current.counts[from] + 1 } };
    });
  }

  async function interpret(capture: CaptureDto) {
    setReading((current) => new Set(current).add(capture.id));
    try {
      const result = await sendJson<{ capture: CaptureDto }>(`/api/captures/${capture.id}/interpret`, "POST", {});
      if (result) place(result.capture);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setReading((current) => { const next = new Set(current); next.delete(capture.id); return next; });
    }
  }

  async function submitCapture(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const words = text.trim();
    if (!words) return;
    setError(null);
    setNotice(null);
    // The id comes from the server, so the row is shown as saving until it has one (rule 9.5): never a guessed record.
    setSaving((current) => [words, ...current]);
    setText("");
    try {
      const result = await sendJson<{ capture: CaptureDto }>("/api/captures", "POST", { text: words });
      if (result) {
        place(result.capture);
        void interpret(result.capture);
      }
    } catch (cause) {
      setError(`Not saved: ${errorMessage(cause)}`);
      setText((current) => current || words);
    } finally {
      setSaving((current) => { const index = current.indexOf(words); return index < 0 ? current : [...current.slice(0, index), ...current.slice(index + 1)]; });
      inputRef.current?.focus();
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submitCapture();
    }
  }

  async function move(capture: CaptureDto, action: "keep" | "dismiss" | "restore") {
    setError(null);
    setNotice(null);
    const putBack = remove(capture);
    try {
      const result = await sendJson<{ capture: CaptureDto }>(`/api/captures/${capture.id}/status`, "POST", { action });
      if (result) {
        place(result.capture);
        setNotice({ text: action === "keep" ? "Kept as a note." : action === "dismiss" ? "Dismissed. You can bring it back from Dismissed." : "Back in your inbox." });
      }
    } catch (cause) {
      putBack();
      setError(`Not changed: ${errorMessage(cause)}`);
    }
  }

  async function erase(capture: CaptureDto) {
    setError(null);
    setNotice(null);
    const putBack = remove(capture);
    try {
      await sendJson(`/api/captures/${capture.id}`, "DELETE");
      setNotice({ text: "Deleted." });
    } catch (cause) {
      putBack();
      setError(`Not deleted: ${errorMessage(cause)}`);
    }
  }

  function converted(capture: CaptureDto) {
    place(capture);
    const kind = capture.converted ? CAPTURE_KIND_LABELS[capture.converted.kind].toLowerCase() : "record";
    setNotice({ text: `Created a ${kind}.`, href: capture.converted?.href, label: capture.converted ? `Open ${capture.converted.label}` : undefined });
  }

  async function load(target: CaptureView, page: number) {
    setLoading(true);
    setError(null);
    try {
      const result = await getApiJson<{ captures: CaptureDto[]; hasMore: boolean; counts: Counts }>(`/api/captures?view=${target}&page=${page}&limit=30`);
      setState((current) => ({
        lists: { ...current.lists, [target]: {
          captures: page === 1 ? result.captures : [...current.lists[target].captures, ...result.captures.filter((item) => !current.lists[target].captures.some((known) => known.id === item.id))],
          loaded: true, hasMore: result.hasMore, page,
        } },
        counts: result.counts,
      }));
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setLoading(false); }
  }

  function show(target: CaptureView) {
    setView(target);
    setNotice(null);
    if (!lists[target].loaded) void load(target, 1);
  }

  const list = lists[view];
  return <main className="m-page">
    <header className="m-page-head">
      <div className="m-page-head-copy">
        <div className="m-eyebrow">Your life</div>
        <h1 className="m-display">Inbox</h1>
        <p className="m-muted">Write anything down as it comes to you. Michael suggests what it is; you decide what it becomes.</p>
      </div>
    </header>

    <form className="m-card m-capture-box" onSubmit={submitCapture}>
      <label htmlFor="capture-text" className="m-eyebrow">Capture</label>
      <textarea id="capture-text" ref={inputRef} className="m-field" rows={2} maxLength={CAPTURE_TEXT_MAX} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown}
        placeholder="Call the dentist tomorrow at 10 · Run three times a week · Learn Spanish by June" aria-describedby="capture-hint" />
      <div className="m-life-actions">
        <button className="m-btn m-btn-p" type="submit" disabled={!text.trim()}>Capture</button>
        <span className="m-life-note" id="capture-hint">Enter to save, Shift+Enter for a new line. Nothing becomes a task, event or goal until you confirm it.</span>
      </div>
    </form>

    <div className="m-life-filters">
      <div className="m-seg" role="group" aria-label="Which captures">
        {VIEWS.map((item) => <button key={item.view} type="button" className={view === item.view ? "m-on" : ""} aria-pressed={view === item.view} onClick={() => show(item.view)}>
          {item.label}{counts[item.view] > 0 && <span className="m-mono"> {counts[item.view]}</span>}
        </button>)}
      </div>
    </div>

    <div aria-live="polite">
      {notice && <p className="m-life-note m-capture-notice" role="status">{notice.text}{notice.href && notice.label && <> <Link href={notice.href}>{notice.label}</Link></>}</p>}
    </div>
    {error && <p className="m-life-error" role="alert">{error}</p>}

    {view === "inbox" && saving.length > 0 && <ul className="m-life-list" aria-label="Saving">
      {saving.map((words, index) => <li key={`${index}-${words}`} className="m-life-item"><LoaderCircle size={15} className="m-spin" aria-hidden="true" /><div className="m-life-grow"><strong>{words}</strong><span className="m-life-note">Saving…</span></div></li>)}
    </ul>}

    {!list.loaded && loading ? <p className="m-muted">Loading…</p>
      : list.captures.length === 0 && !(view === "inbox" && saving.length)
        ? <div className="m-life-empty"><Inbox size={20} aria-hidden="true" /><span>{view === "inbox" ? "Your inbox is clear. Capture a thought above and Michael will suggest where it belongs." : view === "kept" ? "No kept notes." : view === "converted" ? "Nothing converted yet." : "Nothing dismissed."}</span></div>
        : view === "inbox"
          ? <div className="m-capture-stack">{list.captures.map((item) => <OpenCapture key={`${item.id}:${item.updatedAt}`} capture={item} reading={reading.has(item.id)} goals={goals} projects={projects} timeZone={timeZone}
              onUpdated={place} onConverted={converted} onMove={(target, action) => void move(target, action)} onDelete={(target) => void erase(target)} onInterpret={(target) => void interpret(target)} />)}</div>
          : <ul className="m-life-list">{list.captures.map((item) => <ClosedCapture key={item.id} capture={item} onRestore={(target) => void move(target, "restore")} onDelete={(target) => void erase(target)} />)}</ul>}
    {list.hasMore && <button className="m-btn m-btn-g" type="button" disabled={loading} onClick={() => void load(view, list.page + 1)}>{loading ? "Loading…" : "Show more"}</button>}
  </main>;
}
