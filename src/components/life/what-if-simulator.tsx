"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertCircle, Check, FlaskConical, LoaderCircle, MessageCircle, Plus, Trash2, X } from "lucide-react";
import { hours, MAX_COMMITMENTS, MAX_SCENARIOS, SCENARIO_HORIZON_WEEKS, type Scenario } from "@/lib/scenario-model";
import type { ScenarioRun } from "@/lib/scenario-service";
import { requestJson } from "@/lib/request-json";
import { notify } from "@/lib/notifications";

/**
 * The What-if Life Simulator (PR 3, Feature B). The user asks, confirms the assumptions Michael read (or types
 * their own), and simulates up to three scenarios side by side. Simulating changes nothing. Only "Make this my
 * plan", after a preview and an explicit confirmation, creates projects — and only for the scenario that was
 * simulated, with its signed approval; editing an assumption discards the results so a stale answer can't be saved.
 */
type DraftCommitment = { title: string; hours: string; weeks: string; startWeek: string };
type DraftScenario = { label: string; commitments: DraftCommitment[] };
type Interpretation = { assumptions: Scenario; questions: string[]; source: "MODEL" | "RULES"; fallback: string | null };
type Result = ScenarioRun["results"][number];

const blankCommitment = (startWeek: string): DraftCommitment => ({ title: "", hours: "", weeks: "12", startWeek });
const draftOf = (scenario: Scenario): DraftScenario => ({
  label: scenario.label,
  commitments: scenario.commitments.map((item) => ({ title: item.title, hours: String(Math.round((item.minutesPerWeek / 60) * 100) / 100), weeks: String(item.weeks), startWeek: item.startWeek })),
});

/** Hours a week to whole quarter hours; null when it is not a usable number. */
function minutesOf(value: string) {
  const parsed = Number(value);
  if (!value.trim() || !Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.round((parsed * 60) / 15) * 15;
}

function scenarioOf(draft: DraftScenario): Scenario | string {
  if (!draft.label.trim()) return "Name each scenario.";
  const commitments = [];
  for (const item of draft.commitments) {
    const minutesPerWeek = minutesOf(item.hours);
    const weeks = Number(item.weeks);
    if (!item.title.trim()) return "Name each commitment.";
    if (minutesPerWeek === null || minutesPerWeek < 15 || minutesPerWeek > 4200) return `${item.title}: give between a quarter hour and 70 hours a week.`;
    if (!Number.isInteger(weeks) || weeks < 1 || weeks > 52) return `${item.title}: give between 1 and 52 weeks.`;
    commitments.push({ title: item.title.trim(), minutesPerWeek, weeks, startWeek: item.startWeek });
  }
  return commitments.length ? { label: draft.label.trim(), commitments } : "Add at least one commitment.";
}

function weekLabel(weekStart: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${weekStart}T12:00:00Z`));
}

const fallbackText: Record<string, string> = {
  RATE_LIMITED: "Michael is busy right now, so the built-in rules read your question.",
  PROVIDER_TERMS: "The AI provider's terms weren't confirmed, so the built-in rules read your question.",
};

export default function WhatIfSimulator({ thisWeek }: { thisWeek: string }) {
  const weeks = Array.from({ length: SCENARIO_HORIZON_WEEKS }, (_, index) => {
    const date = new Date(`${thisWeek}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + index * 7);
    return date.toISOString().slice(0, 10);
  });
  const [question, setQuestion] = useState("");
  const [drafts, setDrafts] = useState<DraftScenario[]>([]);
  const [readNote, setReadNote] = useState<{ questions: string[]; note: string } | null>(null);
  const [run, setRun] = useState<(ScenarioRun & { scenarios: Scenario[] }) | null>(null);
  const [busy, setBusy] = useState<"interpret" | "simulate" | "commit" | null>(null);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState<number | null>(null);
  const [committed, setCommitted] = useState<Array<{ id: string; name: string; weeks: number }> | null>(null);

  /** Any edit discards the results: an approval covers exactly the scenario that was simulated. */
  function edit(next: DraftScenario[]) { setDrafts(next); setRun(null); setCommitted(null); }
  function editScenario(index: number, change: (draft: DraftScenario) => DraftScenario) { edit(drafts.map((draft, at) => (at === index ? change(draft) : draft))); }
  function editCommitment(index: number, at: number, change: Partial<DraftCommitment>) {
    editScenario(index, (draft) => ({ ...draft, commitments: draft.commitments.map((item, position) => (position === at ? { ...item, ...change } : item)) }));
  }

  async function interpret(event: React.FormEvent) {
    event.preventDefault();
    if (question.trim().length < 3) return;
    setBusy("interpret"); setError("");
    const result = await requestJson<Interpretation>("/api/scenarios/interpret", { method: "POST", body: JSON.stringify({ text: question }) });
    setBusy(null);
    if (!result.ok) { setError(result.error); return; }
    const { assumptions, questions, source, fallback } = result.data;
    const draft = assumptions.commitments.length ? draftOf(assumptions) : { label: assumptions.label, commitments: [blankCommitment(thisWeek)] };
    edit(drafts.length >= MAX_SCENARIOS ? [...drafts.slice(0, MAX_SCENARIOS - 1), draft] : [...drafts, draft]);
    setReadNote({ questions, note: fallback ? fallbackText[fallback] ?? "The built-in rules read your question." : source === "MODEL" ? "Michael read these assumptions from your question. Check them before simulating." : "The built-in rules read these assumptions. Check them before simulating." });
    setQuestion("");
  }

  async function simulate() {
    const parsed = drafts.map(scenarioOf);
    const invalid = parsed.find((item): item is string => typeof item === "string");
    if (invalid) { setError(invalid); return; }
    const scenarios = parsed as Scenario[];
    setBusy("simulate"); setError(""); setCommitted(null);
    const result = await requestJson<ScenarioRun>("/api/scenarios/simulate", { method: "POST", body: JSON.stringify({ scenarios }) });
    setBusy(null);
    if (!result.ok) { setError(result.error); return; }
    setRun({ ...result.data, scenarios });
  }

  async function commit(result: Result) {
    setBusy("commit"); setError("");
    const response = await requestJson<{ committed: { projects: Array<{ id: string; name: string; weeks: number }> } }>("/api/scenarios/commit", { method: "POST", body: JSON.stringify({ token: result.approval.token }) });
    setBusy(null); setConfirming(null);
    if (!response.ok) { setError(response.error); notify.error("Not saved", response.error); return; }
    setCommitted(response.data.committed.projects);
    notify.success("Saved as your plan", `${response.data.committed.projects.length === 1 ? "One project was" : `${response.data.committed.projects.length} projects were`} created with weekly time.`);
  }

  function tryAlternative(scenario: Scenario) {
    if (drafts.length < MAX_SCENARIOS) edit([...drafts, draftOf(scenario)]);
  }

  return <main className="m-page">
    <header className="m-page-head">
      <div className="m-page-head-copy"><div className="m-eyebrow"><FlaskConical size={13} aria-hidden="true" /> What if</div><h1 className="m-display">Try a change before you make it</h1>
        <p className="m-muted">Ask what a new commitment would do to your next {SCENARIO_HORIZON_WEEKS} weeks. You confirm the assumptions, then see the time it needs, the time you have, what it conflicts with and what would slip. Simulating changes nothing; a scenario becomes your plan only when you confirm it.</p></div>
    </header>

    <section className="m-card m-life-section" aria-labelledby="whatif-ask-title">
      <header><h2 id="whatif-ask-title">Ask</h2></header>
      <form className="m-whatif-ask" onSubmit={(event) => void interpret(event)}>
        <label className="m-life-grow"><span className="m-sr-only">Your what-if</span>
          <input className="m-field" value={question} maxLength={500} placeholder="What if I start learning Spanish, 4 hours a week for 3 months?" onChange={(event) => setQuestion(event.target.value)} /></label>
        <button className="m-btn m-btn-p" type="submit" disabled={busy !== null || question.trim().length < 3}>{busy === "interpret" ? <LoaderCircle className="m-spin" size={15} aria-hidden="true" /> : null}Read assumptions</button>
        <button className="m-btn" type="button" disabled={busy !== null || drafts.length >= MAX_SCENARIOS} onClick={() => edit([...drafts, { label: `Scenario ${drafts.length + 1}`, commitments: [blankCommitment(thisWeek)] }])}><Plus size={15} aria-hidden="true" />Enter my own</button>
      </form>
      {readNote && <div className="m-forecast-note" role="status"><p className="m-forecast-small">{readNote.note}</p>
        {readNote.questions.length > 0 && <ul>{readNote.questions.map((item) => <li key={item}>{item}</li>)}</ul>}</div>}
    </section>

    {drafts.length > 0 && <section className="m-card m-life-section" aria-labelledby="whatif-assumptions-title">
      <header><h2 id="whatif-assumptions-title">Assumptions</h2><small className="m-muted">Up to {MAX_SCENARIOS} scenarios, {MAX_COMMITMENTS} commitments each</small></header>
      <div className="m-whatif-scenarios">{drafts.map((draft, index) => <fieldset key={index} className="m-whatif-scenario">
        <legend className="m-sr-only">Scenario {index + 1}</legend>
        <div className="m-whatif-row">
          <label className="m-life-grow">Scenario<input className="m-field" value={draft.label} maxLength={80} onChange={(event) => editScenario(index, (current) => ({ ...current, label: event.target.value }))} /></label>
          <button className="m-btn m-btn-sm" type="button" aria-label={`Remove scenario ${draft.label}`} onClick={() => edit(drafts.filter((_, at) => at !== index))}><Trash2 size={14} aria-hidden="true" /></button>
        </div>
        {draft.commitments.map((item, at) => <div key={at} className="m-whatif-row m-whatif-commitment">
          <label className="m-life-grow">Commitment<input className="m-field" value={item.title} maxLength={80} onChange={(event) => editCommitment(index, at, { title: event.target.value })} /></label>
          <label>Hours a week<input className="m-field" inputMode="decimal" value={item.hours} onChange={(event) => editCommitment(index, at, { hours: event.target.value })} /></label>
          <label>For weeks<input className="m-field" inputMode="numeric" value={item.weeks} onChange={(event) => editCommitment(index, at, { weeks: event.target.value })} /></label>
          <label>Starting<select className="m-field" value={item.startWeek} onChange={(event) => editCommitment(index, at, { startWeek: event.target.value })}>
            {(weeks.includes(item.startWeek) ? weeks : [item.startWeek, ...weeks]).map((week) => <option key={week} value={week}>Week of {weekLabel(week)}</option>)}</select></label>
          {draft.commitments.length > 1 && <button className="m-btn m-btn-sm" type="button" aria-label={`Remove ${item.title || "commitment"}`} onClick={() => editScenario(index, (current) => ({ ...current, commitments: current.commitments.filter((_, position) => position !== at) }))}><X size={14} aria-hidden="true" /></button>}
        </div>)}
        {draft.commitments.length < MAX_COMMITMENTS && <button className="m-btn m-btn-sm m-whatif-add" type="button" onClick={() => editScenario(index, (current) => ({ ...current, commitments: [...current.commitments, blankCommitment(thisWeek)] }))}><Plus size={14} aria-hidden="true" />Add a commitment</button>}
      </fieldset>)}</div>
      {error && <p className="m-life-error" role="alert"><AlertCircle size={14} aria-hidden="true" /> {error}</p>}
      <div className="m-whatif-actions">
        <button className="m-btn m-btn-p" type="button" disabled={busy !== null} onClick={() => void simulate()}>{busy === "simulate" ? <LoaderCircle className="m-spin" size={15} aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}Confirm and simulate</button>
        <small className="m-muted">Reads your availability, calendar, habits and saved project time. Writes nothing.</small>
      </div>
    </section>}
    {drafts.length === 0 && error && <p className="m-life-error" role="alert"><AlertCircle size={14} aria-hidden="true" /> {error}</p>}

    {run && <>
      {run.results.length > 1 && <section className="m-card m-life-section" aria-labelledby="whatif-compare-title">
        <header><h2 id="whatif-compare-title">Side by side</h2></header>
        <div className="m-whatif-table-wrap"><table className="m-whatif-table">
          <thead><tr><th scope="col">Scenario</th><th scope="col">Fits</th><th scope="col">Most extra a week</th><th scope="col">Weeks over</th><th scope="col">Short by</th><th scope="col">Projects</th><th scope="col">Goals</th><th scope="col">Tasks likely to slip</th></tr></thead>
          <tbody>{run.comparison.map((row, index) => <tr key={index}><th scope="row">{row.label}</th><td>{row.fits ? "Yes" : "No"}</td><td>{row.peakAdditional}</td><td>{row.weeksOverCapacity}</td><td>{row.shortfall}</td><td>{row.projectsAffected}</td><td>{row.goalsAffected}</td><td>{row.tasksLikelyDeferred}</td></tr>)}</tbody>
        </table></div>
      </section>}

      <div className="m-whatif-results">{run.results.map((result, index) => <section key={index} className="m-card m-life-section" aria-label={result.label}>
        <header><h2>{result.label}</h2><span className={`m-chip m-forecast-status ${result.fits ? "" : "m-forecast-behind"}`}>{result.fits ? "Fits" : run.horizon.capacityConfigured ? "Over capacity" : "No availability set"}</span></header>
        <dl className="m-forecast-evidence">
          <div><dt>Extra time needed</dt><dd>Up to {hours(result.peakAdditionalMinutes)} a week · {hours(result.totalAdditionalMinutes)} over {run.horizon.weeks} weeks</dd></div>
          <div><dt>Free time you have <span className="m-forecast-kind m-forecast-kind-estimated">Estimate</span></dt><dd>{hours(result.totalFreeMinutes)} over {run.horizon.weeks} weeks</dd></div>
          <div><dt>Short by <span className="m-forecast-kind m-forecast-kind-estimated">Estimate</span></dt><dd>{result.totalShortfallMinutes ? `${hours(result.totalShortfallMinutes)} across ${result.weeksOverCapacity} ${result.weeksOverCapacity === 1 ? "week" : "weeks"}` : "Nothing"}</dd></div>
        </dl>
        {result.conflicts.length > 0 && <div><h3 className="m-forecast-h">Conflicts</h3><ul className="m-forecast-list">{result.conflicts.map((item) => <li key={item}>{item}</li>)}</ul></div>}
        {result.tradeOffs.length > 0 && <div><h3 className="m-forecast-h">Trade-offs</h3><ul className="m-forecast-list">{result.tradeOffs.map((item) => <li key={item}>{item}</li>)}</ul></div>}
        {result.goalsAffected.length > 0 && <div><h3 className="m-forecast-h">Goals affected</h3><ul className="m-forecast-list">{result.goalsAffected.map((goal) => <li key={goal.id}><Link href="/goals">{goal.title}</Link></li>)}</ul></div>}
        {result.tasksLikelyDeferred.length > 0 && <div><h3 className="m-forecast-h">Tasks likely to slip</h3><ul className="m-forecast-list">{result.tasksLikelyDeferred.map((task, at) => <li key={`${task.title}-${at}`}>{task.title} <small className="m-muted">({task.project}{task.dueDate ? `, due ${task.dueDate}` : ""})</small></li>)}</ul></div>}
        {result.alternatives.length > 0 && <div><h3 className="m-forecast-h">Alternatives</h3><ul className="m-whatif-alternatives">{result.alternatives.map((alternative) => <li key={alternative.key}>
          <div className="m-life-grow"><strong>{alternative.label}</strong> {alternative.fits && <span className="m-chip">Fits</span>}<small className="m-muted">{alternative.description}</small></div>
          <button className="m-btn m-btn-sm" type="button" disabled={drafts.length >= MAX_SCENARIOS} title={drafts.length >= MAX_SCENARIOS ? `Remove a scenario to compare another (at most ${MAX_SCENARIOS}).` : undefined} onClick={() => tryAlternative(alternative.scenario)}>Compare this</button></li>)}</ul></div>}
        {result.notes.map((note) => <p key={note} className="m-muted m-forecast-small">{note}</p>)}
        <div className="m-whatif-actions">
          <button className="m-btn m-btn-p" type="button" disabled={busy !== null || committed !== null} onClick={() => setConfirming(index)}>Make this my plan…</button>
          <Link className="m-btn" href={`/assistant?prompt=${encodeURIComponent(result.explainPrompt)}`}><MessageCircle size={15} aria-hidden="true" />Explain with Michael</Link>
        </div>
      </section>)}</div>
    </>}

    {committed && <section className="m-card m-life-section" role="status" aria-labelledby="whatif-done-title">
      <header><h2 id="whatif-done-title">Saved as your plan</h2></header>
      <ul className="m-forecast-list">{committed.map((project) => <li key={project.id}><Link href={`/projects/${project.id}`}>{project.name}</Link> — weekly time saved for {project.weeks} {project.weeks === 1 ? "week" : "weeks"}</li>)}</ul>
      <p className="m-muted m-forecast-small">Your other projects keep the time they had. Adjust any week in <Link href="/plan">Plan ahead</Link>.</p>
    </section>}

    {run && confirming !== null && run.results[confirming] && <div className="m-life-dialog" role="dialog" aria-modal="true" aria-labelledby="whatif-confirm-title" onKeyDown={(event) => { if (event.key === "Escape") setConfirming(null); }}>
      <div className="m-card">
        <h2 id="whatif-confirm-title">Make “{run.results[confirming].label}” your plan?</h2>
        <p className="m-muted">This creates:</p>
        <ul className="m-forecast-list">{run.scenarios[confirming].commitments.map((item, at) => <li key={at}>
          A project “{item.title}”, active from the week of {weekLabel(item.startWeek)} for {item.weeks} {item.weeks === 1 ? "week" : "weeks"}, estimated at {hours(item.minutesPerWeek * item.weeks)}, with {hours(item.minutesPerWeek)} saved for it each week.</li>)}</ul>
        {!run.results[confirming].fits && <p className="m-life-error"><AlertCircle size={14} aria-hidden="true" /> It does not fit your free time. Nothing else is changed for you: the trade-offs above are yours to make in Plan ahead.</p>}
        <p className="m-muted m-forecast-small">Your other projects, tasks and calendar are not changed.</p>
        <div className="m-whatif-actions">
          <button className="m-btn m-btn-p" type="button" autoFocus disabled={busy === "commit"} onClick={() => void commit(run.results[confirming])}>{busy === "commit" ? <LoaderCircle className="m-spin" size={15} aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}Confirm</button>
          <button className="m-btn" type="button" disabled={busy === "commit"} onClick={() => setConfirming(null)}>Cancel</button>
        </div>
      </div>
    </div>}
  </main>;
}
