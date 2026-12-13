"use client";

import Link from "next/link";
import { useOptimistic, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Check, Compass, Plus, Settings2 } from "lucide-react";
import type { LifeOverviewDto } from "@/lib/life-overview-service";
import { LIFE_WIDGETS, LIFE_WIDGET_LABELS, moveWidget, type LifeWidget } from "@/lib/life-overview-model";
import { SUGGESTED_LIFE_AREAS } from "@/lib/life-validation";
import { setFieldById } from "@/lib/optimistic-update";
import { errorMessage, sendJson } from "@/lib/life-client";
import { ProjectProgressBar } from "@/components/life/project-list";

type Area = LifeOverviewDto["areas"][number];

/** Mutations that wait for the server, then reload the overview's server data (counts are the server's). */
function useMutation() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function run(work: () => Promise<unknown>, after?: () => void) {
    setError(null);
    startTransition(async () => {
      try { await work(); after?.(); router.refresh(); }
      catch (cause) { setError(errorMessage(cause)); }
    });
  }
  return { pending, error, setError, run, startTransition, refresh: router.refresh };
}

function Stat({ label, value, tone }: { label: string; value: number | string; tone?: "warn" }) {
  return <div className="m-stat m-life-stat"><span>{label}</span><b className={tone === "warn" ? "m-life-warn" : undefined}>{value}</b></div>;
}

function WidgetFrame({ widget, action, children }: { widget: LifeWidget; action?: React.ReactNode; children: React.ReactNode }) {
  const label = LIFE_WIDGET_LABELS[widget];
  return <section className="m-card m-life-section" aria-labelledby={`widget-${widget}`}>
    <header><h2 id={`widget-${widget}`}>{label.title}</h2>{action}</header>
    {children}
  </section>;
}

function Notices({ overview }: { overview: LifeOverviewDto }) {
  return <WidgetFrame widget="notices">
    {overview.notices.length
      ? <ul className="m-life-list">{overview.notices.map((notice) => <li key={notice.key} className="m-life-item">
          <span className={notice.tone === "warn" ? "m-chip m-chip-warn" : "m-chip m-chip-ai"}>{notice.tone === "warn" ? "Needs attention" : "Worth a look"}</span>
          <div className="m-life-grow"><strong>{notice.text}</strong></div>
          <Link className="m-btn m-btn-sm m-btn-g" href={notice.href}>{notice.action}</Link>
        </li>)}</ul>
      : <p className="m-life-empty">Nothing needs attention right now.</p>}
    <p className="m-life-note">Counted from your own tasks, projects, inbox, habits and areas. No AI model reads this page.</p>
  </WidgetFrame>;
}

function AreaManager({ areas, onDone }: { areas: Area[]; onDone: () => void }) {
  const mutation = useMutation();
  const [optimistic, rename] = useOptimistic(areas, (current: Area[], change: { id: string; name: string }) => setFieldById(current, change.id, "name", change.name));
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const missing = SUGGESTED_LIFE_AREAS.filter((suggestion) => !areas.some((area) => area.name.toLowerCase() === suggestion.toLowerCase()));
  const open = optimistic.filter((area) => !area.archived);

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) return;
    // The server assigns the id, so the new area appears once it exists (rule 9.5).
    mutation.run(() => sendJson("/api/life-areas", "POST", { name: name.trim() }), () => setName(""));
  }
  function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || !editing.name.trim()) return;
    const change = { id: editing.id, name: editing.name.trim() };
    setEditing(null);
    mutation.setError(null);
    mutation.startTransition(async () => {
      rename(change);
      try { await sendJson(`/api/life-areas/${change.id}`, "PATCH", { name: change.name }); mutation.refresh(); }
      catch (cause) { mutation.setError(`The area was not renamed: ${errorMessage(cause)}`); }
    });
  }
  function move(area: Area, direction: -1 | 1) {
    const index = open.findIndex((item) => item.id === area.id);
    const neighbour = open[index + direction];
    if (!neighbour) return;
    mutation.run(() => sendJson(`/api/life-areas/${area.id}`, "PATCH", { position: neighbour.position }));
  }

  return <div className="m-life-manage">
    <form className="m-life-actions" onSubmit={add}>
      <label className="m-sr-only" htmlFor="new-area">New life area</label>
      <input id="new-area" className="m-field m-life-inline" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} placeholder="Add an area, like Family" />
      <button className="m-btn m-btn-sm" type="submit" disabled={mutation.pending || !name.trim()}><Plus size={14} aria-hidden="true" /> Add</button>
      <button className="m-btn m-btn-sm m-btn-g" type="button" onClick={onDone}>Done</button>
    </form>
    {missing.length > 0 && <div className="m-life-badge-row" aria-label="Suggested areas">
      {missing.map((suggestion) => <button key={suggestion} type="button" className="m-chip m-life-chip-btn" disabled={mutation.pending} onClick={() => mutation.run(() => sendJson("/api/life-areas/suggestions", "POST", { names: [suggestion] }))}><Plus size={12} aria-hidden="true" /> {suggestion}</button>)}
    </div>}
    <ul className="m-life-list">{optimistic.map((area) => {
      const index = open.findIndex((item) => item.id === area.id);
      return <li key={area.id} className={`m-life-item${area.archived ? " m-life-done" : ""}`}>
        {editing?.id === area.id
          ? <form className="m-life-grow m-life-actions" onSubmit={saveName}>
              <label className="m-sr-only" htmlFor={`rename-${area.id}`}>Rename {area.name}</label>
              <input id={`rename-${area.id}`} className="m-field m-life-inline" maxLength={60} value={editing.name} autoFocus onChange={(event) => setEditing({ id: area.id, name: event.target.value })} />
              <button className="m-btn m-btn-sm" type="submit" disabled={!editing.name.trim()}>Save</button>
              <button className="m-btn m-btn-sm m-btn-g" type="button" onClick={() => setEditing(null)}>Cancel</button>
            </form>
          : <div className="m-life-grow"><strong>{area.name}</strong><span className="m-life-note">{area.archived ? "Archived" : `${area.activeGoals} active goal${area.activeGoals === 1 ? "" : "s"} · ${area.openProjects} open project${area.openProjects === 1 ? "" : "s"}`}</span></div>}
        {editing?.id !== area.id && (confirming === area.id
          ? <span className="m-life-actions"><span className="m-life-note">Its goals and projects stay, without an area.</span>
              <button type="button" className="m-btn m-btn-sm" onClick={() => mutation.run(() => sendJson(`/api/life-areas/${area.id}`, "DELETE"), () => setConfirming(null))}>Delete</button>
              <button type="button" className="m-btn m-btn-sm m-btn-g" onClick={() => setConfirming(null)}>Keep</button></span>
          : <span className="m-life-actions">
              {!area.archived && <>
                <button type="button" className="m-btn m-btn-g m-ibtn" aria-label={`Move ${area.name} up`} disabled={mutation.pending || index <= 0} onClick={() => move(area, -1)}><ArrowUp size={14} aria-hidden="true" /></button>
                <button type="button" className="m-btn m-btn-g m-ibtn" aria-label={`Move ${area.name} down`} disabled={mutation.pending || index < 0 || index >= open.length - 1} onClick={() => move(area, 1)}><ArrowDown size={14} aria-hidden="true" /></button>
                <button type="button" className="m-btn m-btn-sm m-btn-g" onClick={() => setEditing({ id: area.id, name: area.name })}>Rename</button>
              </>}
              <button type="button" className="m-btn m-btn-sm m-btn-g" disabled={mutation.pending} onClick={() => mutation.run(() => sendJson(`/api/life-areas/${area.id}`, "PATCH", { archived: !area.archived }))}>{area.archived ? "Restore" : "Archive"}</button>
              <button type="button" className="m-btn m-btn-sm m-btn-g" onClick={() => setConfirming(area.id)}>Delete</button>
            </span>)}
      </li>;
    })}</ul>
    {mutation.error && <p className="m-life-error" role="alert">{mutation.error}</p>}
  </div>;
}

function Areas({ overview }: { overview: LifeOverviewDto }) {
  const [managing, setManaging] = useState(false);
  const open = overview.areas.filter((area) => !area.archived);
  return <WidgetFrame widget="areas" action={!managing && <button type="button" className="m-btn m-btn-sm m-btn-g" onClick={() => setManaging(true)}>Manage areas</button>}>
    {managing ? <AreaManager areas={overview.areas} onDone={() => setManaging(false)} />
      : open.length
        ? <div className="m-life-area-grid">{open.map((area) => <div key={area.id} className="m-life-area">
            <strong>{area.name}</strong>
            <span className="m-life-note">{area.activeGoals} goal{area.activeGoals === 1 ? "" : "s"} · {area.openProjects} project{area.openProjects === 1 ? "" : "s"}</span>
            {area.goalProgress !== null && <div className="m-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={area.goalProgress} aria-label={`${area.name}: average goal progress`}><div className="m-fillbar motion-fill" style={{ width: `${area.goalProgress}%` }} /></div>}
          </div>)}</div>
        : <div className="m-life-empty"><Compass size={20} aria-hidden="true" /><span>Life areas group your goals and projects, like Career or Health. Add the ones that matter to you.</span><button className="m-btn m-btn-sm" type="button" onClick={() => setManaging(true)}>Choose areas</button></div>}
    {!managing && overview.goalsWithoutArea > 0 && open.length > 0 && <p className="m-life-note">{overview.goalsWithoutArea} active goal{overview.goalsWithoutArea === 1 ? " has" : "s have"} no area. <Link href="/goals">Assign on Goals</Link></p>}
  </WidgetFrame>;
}

function Tasks({ overview }: { overview: LifeOverviewDto }) {
  return <WidgetFrame widget="tasks" action={<Link className="m-btn m-btn-sm m-btn-g" href="/tasks">Open tasks</Link>}>
    <div className="m-life-kpis">
      <Stat label="Due today" value={overview.tasks.dueToday} />
      <Stat label="Overdue" value={overview.tasks.overdue} tone={overview.tasks.overdue > 0 ? "warn" : undefined} />
      <Stat label="Open" value={overview.tasks.outstanding} />
    </div>
  </WidgetFrame>;
}

function Goals({ overview }: { overview: LifeOverviewDto }) {
  const { summary, recent } = overview.goals;
  return <WidgetFrame widget="goals" action={<Link className="m-btn m-btn-sm m-btn-g" href="/goals">Open goals</Link>}>
    <div className="m-life-kpis"><Stat label="Active" value={summary.active} /><Stat label="Target this week" value={summary.approaching} /><Stat label="Completed" value={summary.completed} /></div>
    {recent.length > 0 && <ul className="m-life-list">{recent.map((goal) => <li key={goal.id} className="m-life-item">
      <div className="m-life-grow"><strong>{goal.title}</strong>
        <div className="m-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={goal.progress} aria-label={`${goal.title} progress`}><div className="m-fillbar motion-fill" style={{ width: `${goal.progress}%` }} /></div>
      </div>
      <span className="m-mono">{goal.progress}%</span>
    </li>)}</ul>}
  </WidgetFrame>;
}

function Projects({ overview }: { overview: LifeOverviewDto }) {
  const { open, shown } = overview.projects;
  return <WidgetFrame widget="projects" action={<Link className="m-btn m-btn-sm m-btn-g" href="/projects">{open > shown.length ? `All ${open} projects` : "Open projects"}</Link>}>
    {shown.length
      ? <ul className="m-life-list">{shown.map((project) => <li key={project.id} className="m-life-item m-life-project-row">
          <div className="m-life-grow"><Link className="m-life-title" href={`/projects/${project.id}`}><strong>{project.name}</strong></Link><ProjectProgressBar progress={project.progress} /></div>
          {project.flags.overdue && <span className="m-chip m-chip-hi">Past target</span>}
        </li>)}</ul>
      : <p className="m-life-empty">No open projects. <Link href="/projects">Start one</Link></p>}
  </WidgetFrame>;
}

function Habits({ overview }: { overview: LifeOverviewDto }) {
  const { summary, today } = overview.habits;
  return <WidgetFrame widget="habits" action={<Link className="m-btn m-btn-sm m-btn-g" href="/habits">Open habits</Link>}>
    <div className="m-life-kpis"><Stat label="Today" value={`${summary.completedToday} of ${summary.scheduledToday}`} /><Stat label="Active habits" value={summary.active} /></div>
    {today.length > 0 && <ul className="m-life-list">{today.map((habit) => <li key={habit.id} className={`m-life-item${habit.completedToday ? " m-life-done" : ""}`}>
      {habit.completedToday ? <Check size={15} aria-label="Done today" /> : <span className="m-life-dot" aria-label="Not done yet" />}
      <div className="m-life-grow"><strong>{habit.title}</strong></div>
      <span className="m-life-note">{habit.currentStreak} day streak</span>
    </li>)}</ul>}
  </WidgetFrame>;
}

function InboxWidget({ overview }: { overview: LifeOverviewDto }) {
  return <WidgetFrame widget="inbox" action={<Link className="m-btn m-btn-sm m-btn-g" href="/inbox">Open inbox</Link>}>
    <div className="m-life-kpis"><Stat label="Waiting" value={overview.inbox.open} /><Stat label="Need a detail" value={overview.inbox.needsInput} tone={overview.inbox.needsInput > 0 ? "warn" : undefined} /></div>
  </WidgetFrame>;
}

const RENDER: Record<LifeWidget, (props: { overview: LifeOverviewDto }) => React.ReactNode> = {
  notices: Notices, areas: Areas, tasks: Tasks, goals: Goals, projects: Projects, habits: Habits, inbox: InboxWidget,
};

function Customise({ layout, onSave, onCancel, pending }: { layout: LifeWidget[]; onSave: (layout: LifeWidget[]) => void; onCancel: () => void; pending: boolean }) {
  const [draft, setDraft] = useState<LifeWidget[]>(layout);
  const hidden = LIFE_WIDGETS.filter((widget) => !draft.includes(widget));
  return <section className="m-card m-life-section" aria-labelledby="customise-title">
    <header><h2 id="customise-title">Customise your overview</h2><span className="m-life-note">Choose what to show and in what order.</span></header>
    <ul className="m-life-list">
      {draft.map((widget, index) => <li key={widget} className="m-life-item">
        <div className="m-life-grow"><strong>{LIFE_WIDGET_LABELS[widget].title}</strong><span className="m-life-note">{LIFE_WIDGET_LABELS[widget].description}</span></div>
        <button type="button" className="m-btn m-btn-g m-ibtn" aria-label={`Move ${LIFE_WIDGET_LABELS[widget].title} up`} disabled={index === 0} onClick={() => setDraft(moveWidget(draft, widget, -1))}><ArrowUp size={14} aria-hidden="true" /></button>
        <button type="button" className="m-btn m-btn-g m-ibtn" aria-label={`Move ${LIFE_WIDGET_LABELS[widget].title} down`} disabled={index === draft.length - 1} onClick={() => setDraft(moveWidget(draft, widget, 1))}><ArrowDown size={14} aria-hidden="true" /></button>
        <button type="button" className="m-btn m-btn-sm m-btn-g" disabled={draft.length === 1} onClick={() => setDraft(draft.filter((item) => item !== widget))}>Hide</button>
      </li>)}
      {hidden.map((widget) => <li key={widget} className="m-life-item m-life-done">
        <div className="m-life-grow"><strong>{LIFE_WIDGET_LABELS[widget].title}</strong><span className="m-life-note">Hidden</span></div>
        <button type="button" className="m-btn m-btn-sm m-btn-g" onClick={() => setDraft([...draft, widget])}>Show</button>
      </li>)}
    </ul>
    <div className="m-life-actions">
      <button type="button" className="m-btn m-btn-p" disabled={pending} onClick={() => onSave(draft)}>Save layout</button>
      <button type="button" className="m-btn m-btn-g" disabled={pending} onClick={() => setDraft([...LIFE_WIDGETS])}>Show everything</button>
      <button type="button" className="m-btn m-btn-g" disabled={pending} onClick={onCancel}>Cancel</button>
    </div>
  </section>;
}

export default function LifeOverview({ overview }: { overview: LifeOverviewDto }) {
  const mutation = useMutation();
  // The layout is the person's own preference, so it changes at once; a refusal reverts it with the reason (rule 9.5).
  const [layout, setLayout] = useOptimistic(overview.layout, (_current: LifeWidget[], next: LifeWidget[]) => next);
  const [customising, setCustomising] = useState(false);

  function save(next: LifeWidget[]) {
    setCustomising(false);
    mutation.setError(null);
    mutation.startTransition(async () => {
      setLayout(next);
      try { await sendJson("/api/life/overview/widgets", "PUT", { widgets: next }); mutation.refresh(); }
      catch (cause) { mutation.setError(`Your layout was not saved: ${errorMessage(cause)}`); }
    });
  }

  return <main className="m-page">
    <header className="m-page-head">
      <div className="m-page-head-copy"><div className="m-eyebrow">Your life</div><h1 className="m-display">Life overview</h1><p className="m-muted">Every part of your life in one place: what is moving, what is waiting and what needs you.</p></div>
      {!customising && <button className="m-btn m-btn-g" type="button" onClick={() => setCustomising(true)}><Settings2 size={16} aria-hidden="true" /> Customise</button>}
    </header>
    {mutation.error && <p className="m-life-error" role="alert">{mutation.error}</p>}
    {customising && <Customise layout={layout} pending={mutation.pending} onSave={save} onCancel={() => setCustomising(false)} />}
    <div className="m-life-widgets">{layout.map((widget) => {
      const Widget = RENDER[widget];
      return <Widget key={widget} overview={overview} />;
    })}</div>
  </main>;
}
