"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { AlertCircle, BookOpen, Check, LoaderCircle, Lock, Pencil, Pin, PinOff, Plus, Search, Trash2, X } from "lucide-react";
import { KNOWLEDGE_KIND_LABELS, KNOWLEDGE_KINDS, KNOWLEDGE_LIMITS, KNOWLEDGE_SENSITIVITY_LABELS, type KnowledgeKind, type KnowledgeSensitivity } from "@/lib/knowledge-model";
import type { KnowledgeEntryDto } from "@/lib/knowledge-service";
import { IDEMPOTENCY_HEADER } from "@/lib/idempotency-header";
import { rollbackFieldById, setFieldById } from "@/lib/optimistic-update";
import { requestJson } from "@/lib/request-json";
import { notify } from "@/lib/notifications";

/**
 * The Personal Knowledge Hub (PR 3, Feature C): the user's notes, ideas, decisions, research, meeting notes,
 * references, lessons and reflections — searched, tagged and linked to their own goals, projects, tasks and life
 * areas. Saving waits for the server (it assigns the entry); pinning is optimistic and rolls back visibly. Michael
 * reads a few entries chosen for a question, never the hub as a whole, and never a Private one.
 */
type Option = { id: string; title: string };
type Options = { goals: Option[]; projects: Option[]; tasks: Option[]; areas: Option[] };
type Page = { entries: KnowledgeEntryDto[]; total: number; page: number; hasMore: boolean; tags: Array<{ tag: string; count: number }> };
type Filter = { q: string; kind: KnowledgeKind | ""; tag: string; link: { key: "goalId" | "projectId" | "taskId" | "areaId"; id: string; label: string } | null };
type Draft = {
  id: string | null; kind: KnowledgeKind; title: string; body: string; tags: string; sourceLabel: string; sourceUrl: string;
  sensitivity: KnowledgeSensitivity; pinned: boolean; goalIds: string[]; projectIds: string[]; taskIds: string[]; areaIds: string[];
};

const SENSITIVITY_HELP: Record<KnowledgeSensitivity, string> = {
  STANDARD: "Michael may read it when a question is about it.",
  PERSONAL: "Michael reads it only through a paid-tier or local AI provider.",
  SENSITIVE: "Michael never reads it.",
};
const LINK_GROUPS = [
  { key: "goalIds", option: "goals", label: "Goals", filter: "goalId" },
  { key: "projectIds", option: "projects", label: "Projects", filter: "projectId" },
  { key: "taskIds", option: "tasks", label: "Tasks", filter: "taskId" },
  { key: "areaIds", option: "areas", label: "Life areas", filter: "areaId" },
] as const;

const blank = (): Draft => ({ id: null, kind: "NOTE", title: "", body: "", tags: "", sourceLabel: "", sourceUrl: "", sensitivity: "STANDARD", pinned: false, goalIds: [], projectIds: [], taskIds: [], areaIds: [] });
const newKey = () => `knowledge_${crypto.randomUUID().replace(/-/g, "")}`;
const dateLabel = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(new Date(iso));

function queryString(filter: Filter, page: number) {
  const params = new URLSearchParams({ page: String(page), limit: "20" });
  if (filter.q.trim()) params.set("q", filter.q.trim());
  if (filter.kind) params.set("kind", filter.kind);
  if (filter.tag) params.set("tag", filter.tag);
  if (filter.link) params.set(filter.link.key, filter.link.id);
  return params.toString();
}

export default function KnowledgeHub({ initial, options, initialFilter }: { initial: Page; options: Options; initialFilter: Filter }) {
  const [page, setPage] = useState(initial);
  const [filter, setFilter] = useState(initialFilter);
  const [search, setSearch] = useState(initialFilter.q);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [draftError, setDraftError] = useState("");
  const [deleting, setDeleting] = useState<KnowledgeEntryDto | null>(null);
  const idempotencyKey = useRef(newKey());

  async function load(next: Filter, pageNumber = 1) {
    setLoading(true); setError("");
    const result = await requestJson<Page>(`/api/knowledge?${queryString(next, pageNumber)}`);
    setLoading(false);
    if (!result.ok) { setError(result.error); return; }
    setPage((current) => (pageNumber === 1 ? result.data : { ...result.data, entries: [...current.entries, ...result.data.entries] }));
  }
  function applyFilter(change: Partial<Filter>) {
    const next = { ...filter, ...change };
    setFilter(next);
    void load(next);
  }

  async function openEditor(entry?: KnowledgeEntryDto) {
    setDraftError(""); idempotencyKey.current = newKey();
    if (!entry) { setDraft(blank()); return; }
    const result = await requestJson<{ entry: KnowledgeEntryDto & { body: string } }>(`/api/knowledge/${encodeURIComponent(entry.id)}`);
    if (!result.ok) { notify.error("Couldn't open the entry", result.error); return; }
    const full = result.data.entry;
    setDraft({
      id: full.id, kind: full.kind, title: full.title, body: full.body, tags: full.tags.join(", "), sourceLabel: full.sourceLabel ?? "", sourceUrl: full.sourceUrl ?? "",
      sensitivity: full.sensitivity, pinned: full.pinned,
      goalIds: full.links.goals.map(({ id }) => id), projectIds: full.links.projects.map(({ id }) => id), taskIds: full.links.tasks.map(({ id }) => id), areaIds: full.links.areas.map(({ id }) => id),
    });
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft) return;
    setSaving(true); setDraftError("");
    const body = {
      kind: draft.kind, title: draft.title, body: draft.body, tags: draft.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
      sourceLabel: draft.sourceLabel.trim() || null, sourceUrl: draft.sourceUrl.trim() || null, sensitivity: draft.sensitivity, pinned: draft.pinned,
      links: { goalIds: draft.goalIds, projectIds: draft.projectIds, taskIds: draft.taskIds, areaIds: draft.areaIds },
    };
    const result = draft.id
      ? await requestJson<{ entry: KnowledgeEntryDto }>(`/api/knowledge/${encodeURIComponent(draft.id)}`, { method: "PATCH", body: JSON.stringify(body) })
      : await requestJson<{ entry: KnowledgeEntryDto }>("/api/knowledge", { method: "POST", body: JSON.stringify(body), headers: { [IDEMPOTENCY_HEADER]: idempotencyKey.current } });
    setSaving(false);
    if (!result.ok) { setDraftError(result.error); return; }
    notify.success(draft.id ? "Entry saved" : "Entry added");
    setDraft(null);
    void load(filter);
  }

  async function togglePin(entry: KnowledgeEntryDto) {
    const next = !entry.pinned;
    setPage((current) => ({ ...current, entries: setFieldById(current.entries, entry.id, "pinned", next) }));
    const result = await requestJson<{ entry: KnowledgeEntryDto }>(`/api/knowledge/${encodeURIComponent(entry.id)}`, { method: "PATCH", body: JSON.stringify({ pinned: next }) });
    if (!result.ok) {
      setPage((current) => ({ ...current, entries: rollbackFieldById(current.entries, entry.id, "pinned", next, entry.pinned) }));
      notify.error(next ? "Not pinned" : "Still pinned", result.error);
    }
  }

  async function remove(entry: KnowledgeEntryDto) {
    const result = await requestJson<{ deleted: true }>(`/api/knowledge/${encodeURIComponent(entry.id)}`, { method: "DELETE" });
    setDeleting(null);
    if (!result.ok) { notify.error("Not deleted", result.error); return; }
    notify.success("Entry deleted");
    setPage((current) => ({ ...current, total: current.total - 1, entries: current.entries.filter(({ id }) => id !== entry.id) }));
  }

  const toggleLink = (key: (typeof LINK_GROUPS)[number]["key"], id: string) => setDraft((current) => {
    if (!current) return current;
    const list = current[key];
    if (list.includes(id)) return { ...current, [key]: list.filter((value) => value !== id) };
    return list.length >= KNOWLEDGE_LIMITS.linksPerKind ? current : { ...current, [key]: [...list, id] };
  });

  return <main className="m-page">
    <header className="m-page-head">
      <div className="m-page-head-copy"><div className="m-eyebrow"><BookOpen size={13} aria-hidden="true" /> Knowledge</div><h1 className="m-display">What you know, in one place</h1>
        <p className="m-muted">Notes, ideas, decisions, research, meeting notes, references, lessons and reflections, linked to the goals, projects, tasks and areas they are about. When you ask Michael about something, he reads a few related entries — never the whole hub, and never one marked Private.</p></div>
      <button className="m-btn m-btn-p" type="button" onClick={() => void openEditor()}><Plus size={15} aria-hidden="true" />New entry</button>
    </header>

    <section className="m-card m-life-section" aria-label="Search and filters">
      <form className="m-knowledge-filters" role="search" onSubmit={(event) => { event.preventDefault(); applyFilter({ q: search }); }}>
        <label className="m-knowledge-search"><Search size={15} aria-hidden="true" /><span className="m-sr-only">Search entries</span>
          <input className="m-field" type="search" value={search} maxLength={KNOWLEDGE_LIMITS.queryChars} placeholder="Search titles, text, sources and tags" onChange={(event) => setSearch(event.target.value)} /></label>
        <label><span className="m-sr-only">Kind</span><select className="m-field" value={filter.kind} onChange={(event) => applyFilter({ kind: event.target.value as KnowledgeKind | "" })}>
          <option value="">All kinds</option>{KNOWLEDGE_KINDS.map((kind) => <option key={kind} value={kind}>{KNOWLEDGE_KIND_LABELS[kind]}</option>)}</select></label>
        <button className="m-btn" type="submit" disabled={loading}>{loading ? <LoaderCircle className="m-spin" size={15} aria-hidden="true" /> : null}Search</button>
      </form>
      {(page.tags.length > 0 || filter.tag || filter.link) && <div className="m-knowledge-chips" aria-label="Filters">
        {filter.link && <button className="m-chip m-chip-ai" type="button" onClick={() => applyFilter({ link: null })}>About {filter.link.label} <X size={12} aria-label="Clear" /></button>}
        {page.tags.map(({ tag, count }) => <button key={tag} type="button" className={`m-chip ${filter.tag === tag ? "m-chip-ai" : ""}`} aria-pressed={filter.tag === tag} onClick={() => applyFilter({ tag: filter.tag === tag ? "" : tag })}>#{tag} <small>{count}</small></button>)}
      </div>}
    </section>

    {error && <p className="m-life-error" role="alert"><AlertCircle size={14} aria-hidden="true" /> {error}</p>}

    <section aria-label="Entries" aria-busy={loading}>
      <p className="m-muted m-knowledge-count">{page.total === 1 ? "1 entry" : `${page.total} entries`}{filter.q || filter.kind || filter.tag || filter.link ? " match" : ""}</p>
      {page.entries.length === 0 ? <div className="m-card m-life-section"><p className="m-muted">{filter.q || filter.kind || filter.tag || filter.link ? "Nothing matches. Try other words or clear a filter." : "Nothing here yet. Add a note, an idea or a decision you want to keep."}</p></div>
        : <ul className="m-knowledge-list">{page.entries.map((entry) => <li key={entry.id} className="m-card m-knowledge-entry">
          <div className="m-knowledge-entry-head">
            <span className="m-chip">{KNOWLEDGE_KIND_LABELS[entry.kind]}</span>
            {entry.sensitivity === "SENSITIVE" && <span className="m-chip" title={SENSITIVITY_HELP.SENSITIVE}><Lock size={12} aria-hidden="true" />Private</span>}
            <h2>{entry.title}</h2>
            <div className="m-knowledge-actions">
              <button className="m-btn m-btn-sm" type="button" aria-pressed={entry.pinned} aria-label={entry.pinned ? `Unpin ${entry.title}` : `Pin ${entry.title}`} onClick={() => void togglePin(entry)}>{entry.pinned ? <PinOff size={14} aria-hidden="true" /> : <Pin size={14} aria-hidden="true" />}</button>
              <button className="m-btn m-btn-sm" type="button" aria-label={`Edit ${entry.title}`} onClick={() => void openEditor(entry)}><Pencil size={14} aria-hidden="true" /></button>
              <button className="m-btn m-btn-sm" type="button" aria-label={`Delete ${entry.title}`} onClick={() => setDeleting(entry)}><Trash2 size={14} aria-hidden="true" /></button>
            </div>
          </div>
          <p className="m-knowledge-excerpt">{entry.excerpt}</p>
          <div className="m-knowledge-meta">
            {entry.tags.map((tag) => <button key={tag} type="button" className="m-knowledge-tag" onClick={() => applyFilter({ tag })}>#{tag}</button>)}
            {entry.links.goals.map((goal) => <button key={goal.id} type="button" className="m-chip" onClick={() => applyFilter({ link: { key: "goalId", id: goal.id, label: goal.title } })}>Goal: {goal.title}</button>)}
            {entry.links.projects.map((project) => <Link key={project.id} className="m-chip" href={`/projects/${project.id}`}>Project: {project.name}</Link>)}
            {entry.links.tasks.map((task) => <button key={task.id} type="button" className="m-chip" onClick={() => applyFilter({ link: { key: "taskId", id: task.id, label: task.title } })}>Task: {task.title}</button>)}
            {entry.links.areas.map((area) => <button key={area.id} type="button" className="m-chip" onClick={() => applyFilter({ link: { key: "areaId", id: area.id, label: area.name } })}>Area: {area.name}</button>)}
            <small className="m-muted">{entry.pinned ? "Pinned · " : ""}Edited {dateLabel(entry.updatedAt)}{entry.sourceLabel ? ` · ${entry.sourceLabel}` : ""}</small>
            {entry.sourceUrl && <a className="m-knowledge-source" href={entry.sourceUrl} target="_blank" rel="noopener noreferrer nofollow">Source</a>}
          </div>
        </li>)}</ul>}
      {page.hasMore && <button className="m-btn m-knowledge-more" type="button" disabled={loading} onClick={() => void load(filter, page.page + 1)}>{loading ? <LoaderCircle className="m-spin" size={15} aria-hidden="true" /> : null}Show more</button>}
    </section>

    {draft && <div className="m-life-dialog" role="dialog" aria-modal="true" aria-labelledby="knowledge-editor-title" onKeyDown={(event) => { if (event.key === "Escape" && !saving) setDraft(null); }}>
      <form className="m-card" onSubmit={(event) => void save(event)}>
        <h2 id="knowledge-editor-title">{draft.id ? "Edit entry" : "New entry"}</h2>
        <div className="m-life-form">
          <label>Kind<select className="m-field" value={draft.kind} onChange={(event) => setDraft({ ...draft, kind: event.target.value as KnowledgeKind })}>
            {KNOWLEDGE_KINDS.map((kind) => <option key={kind} value={kind}>{KNOWLEDGE_KIND_LABELS[kind]}</option>)}</select></label>
          <label className="m-life-wide">Title<input className="m-field" required autoFocus value={draft.title} maxLength={KNOWLEDGE_LIMITS.titleChars} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
          <label className="m-life-wide">Text<textarea className="m-field m-knowledge-body" required rows={8} value={draft.body} maxLength={KNOWLEDGE_LIMITS.bodyChars} onChange={(event) => setDraft({ ...draft, body: event.target.value })} /></label>
          <label className="m-life-wide">Tags<input className="m-field" value={draft.tags} placeholder="health, sleep, research" onChange={(event) => setDraft({ ...draft, tags: event.target.value })} /><small className="m-muted">Separate with commas; up to {KNOWLEDGE_LIMITS.tags}.</small></label>
          <label>Source<input className="m-field" value={draft.sourceLabel} maxLength={KNOWLEDGE_LIMITS.sourceLabelChars} placeholder="Book, person, meeting…" onChange={(event) => setDraft({ ...draft, sourceLabel: event.target.value })} /></label>
          <label>Link<input className="m-field" type="url" value={draft.sourceUrl} maxLength={KNOWLEDGE_LIMITS.sourceUrlChars} placeholder="https://" onChange={(event) => setDraft({ ...draft, sourceUrl: event.target.value })} /></label>
          <label>Who may read it<select className="m-field" value={draft.sensitivity} onChange={(event) => setDraft({ ...draft, sensitivity: event.target.value as KnowledgeSensitivity })}>
            {(Object.keys(KNOWLEDGE_SENSITIVITY_LABELS) as KnowledgeSensitivity[]).map((level) => <option key={level} value={level}>{KNOWLEDGE_SENSITIVITY_LABELS[level]}</option>)}</select>
            <small className="m-muted">{SENSITIVITY_HELP[draft.sensitivity]}</small></label>
          <label className="m-knowledge-check"><input type="checkbox" checked={draft.pinned} onChange={(event) => setDraft({ ...draft, pinned: event.target.checked })} />Pin to the top</label>
        </div>
        <fieldset className="m-knowledge-links"><legend>About</legend>
          {LINK_GROUPS.map((group) => options[group.option].length > 0 && <details key={group.key}>
            <summary>{group.label} {draft[group.key].length > 0 && <span className="m-chip">{draft[group.key].length}</span>}</summary>
            <ul>{options[group.option].map((option) => <li key={option.id}><label className="m-knowledge-check">
              <input type="checkbox" checked={draft[group.key].includes(option.id)} disabled={!draft[group.key].includes(option.id) && draft[group.key].length >= KNOWLEDGE_LIMITS.linksPerKind} onChange={() => toggleLink(group.key, option.id)} />{option.title}</label></li>)}</ul>
          </details>)}
        </fieldset>
        {draftError && <p className="m-life-error" role="alert"><AlertCircle size={14} aria-hidden="true" /> {draftError}</p>}
        <div className="m-whatif-actions">
          <button className="m-btn m-btn-p" type="submit" disabled={saving}>{saving ? <LoaderCircle className="m-spin" size={15} aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}{draft.id ? "Save changes" : "Add entry"}</button>
          <button className="m-btn" type="button" disabled={saving} onClick={() => setDraft(null)}>Cancel</button>
        </div>
      </form>
    </div>}

    {deleting && <div className="m-life-dialog" role="dialog" aria-modal="true" aria-labelledby="knowledge-delete-title" onKeyDown={(event) => { if (event.key === "Escape") setDeleting(null); }}>
      <div className="m-card">
        <h2 id="knowledge-delete-title">Delete “{deleting.title}”?</h2>
        <p className="m-muted">The entry and its links are removed for good. The goals, projects, tasks and areas it was linked to stay as they are.</p>
        <div className="m-whatif-actions">
          <button className="m-btn m-btn-p" type="button" autoFocus onClick={() => void remove(deleting)}><Trash2 size={15} aria-hidden="true" />Delete</button>
          <button className="m-btn" type="button" onClick={() => setDeleting(null)}>Cancel</button>
        </div>
      </div>
    </div>}
  </main>;
}
