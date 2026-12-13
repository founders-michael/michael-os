"use client";

import Link from "next/link";
import { useOptimistic, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Link2, Plus, Trash2, Unlink } from "lucide-react";
import type { ProjectDetailDto } from "@/lib/life-project-service";
import type { LifeAreaDto } from "@/lib/life-area-service";
import { setFieldById } from "@/lib/optimistic-update";
import { errorMessage, sendJson } from "@/lib/life-client";
import { projectBody, ProjectProgressBar } from "@/components/life/project-list";

type Milestone = ProjectDetailDto["milestones"][number];
type ProjectTask = ProjectDetailDto["tasks"][number];
const STATUS_LABEL: Record<ProjectDetailDto["status"], string> = { PLANNED: "Planned", ACTIVE: "Active", ON_HOLD: "On hold", COMPLETED: "Completed", ARCHIVED: "Archived" };
const MILESTONE_CHIP: Record<Milestone["state"], { label: (date: string | null) => string; className: string }> = {
  done: { label: () => "Reached", className: "m-chip m-chip-ai" },
  overdue: { label: (date) => `Overdue since ${date}`, className: "m-chip m-chip-hi" },
  due_soon: { label: (date) => `Due ${date}`, className: "m-chip m-chip-warn" },
  upcoming: { label: (date) => `By ${date}`, className: "m-chip" },
  undated: { label: () => "No date", className: "m-chip" },
};

/** One request at a time per screen, then a server refresh so progress and history are recomputed, never guessed. */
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
  return { pending, error, run, startTransition, setError, refresh: router.refresh };
}

function EditProject({ project, areas, goals, onDone }: { project: ProjectDetailDto; areas: LifeAreaDto[]; goals: { id: string; title: string }[]; onDone: () => void }) {
  const [values, setValues] = useState({
    name: project.name, description: project.description ?? "", priority: project.priority, status: project.status === "COMPLETED" || project.status === "ARCHIVED" ? "ACTIVE" as const : project.status,
    startDate: project.startDate ?? "", targetDate: project.targetDate ?? "", estimateHours: project.estimatedMinutes ? String(project.estimatedMinutes / 60) : "",
    goalId: project.goal?.id ?? "", lifeAreaId: project.lifeArea?.id ?? "",
  });
  const mutation = useMutation();
  const set = <K extends keyof typeof values>(key: K, value: (typeof values)[K]) => setValues((current) => ({ ...current, [key]: value }));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // The status field edits only the open states; finishing and archiving are their own buttons.
    const { status, ...body } = projectBody(values);
    mutation.run(() => sendJson(`/api/projects/${project.id}`, "PATCH", project.status === "COMPLETED" || project.status === "ARCHIVED" ? body : { ...body, status }), onDone);
  }
  return <form className="m-card m-life-section" onSubmit={submit} aria-labelledby="edit-project-title">
    <header><h2 id="edit-project-title">Edit project</h2></header>
    <div className="m-life-form">
      <label className="m-life-wide">Name<input className="m-field" required maxLength={160} value={values.name} onChange={(event) => set("name", event.target.value)} /></label>
      <label className="m-life-wide">Description<textarea className="m-field" maxLength={5000} value={values.description} onChange={(event) => set("description", event.target.value)} /></label>
      {project.status !== "COMPLETED" && project.status !== "ARCHIVED" && <label>Status<select className="m-field" value={values.status} onChange={(event) => set("status", event.target.value as typeof values.status)}><option value="ACTIVE">Active</option><option value="PLANNED">Planned</option><option value="ON_HOLD">On hold</option></select></label>}
      <label>Priority<select className="m-field" value={values.priority} onChange={(event) => set("priority", event.target.value as typeof values.priority)}><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option></select></label>
      <label>Start date<input className="m-field" type="date" value={values.startDate} onChange={(event) => set("startDate", event.target.value)} /></label>
      <label>Target date<input className="m-field" type="date" value={values.targetDate} min={values.startDate || undefined} onChange={(event) => set("targetDate", event.target.value)} /></label>
      <label>Estimated effort (hours)<input className="m-field" type="number" min={0.5} max={1600} step={0.5} value={values.estimateHours} onChange={(event) => set("estimateHours", event.target.value)} /></label>
      <label>Goal<select className="m-field" value={values.goalId} onChange={(event) => set("goalId", event.target.value)}><option value="">No goal</option>{goals.map((goal) => <option key={goal.id} value={goal.id}>{goal.title}</option>)}</select></label>
      <label>Life area<select className="m-field" value={values.lifeAreaId} onChange={(event) => set("lifeAreaId", event.target.value)}><option value="">No area</option>{areas.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}</select></label>
    </div>
    {mutation.error && <p className="m-life-error" role="alert">{mutation.error}</p>}
    <div className="m-life-actions"><button className="m-btn m-btn-p" type="submit" disabled={mutation.pending}>{mutation.pending ? "Saving…" : "Save changes"}</button><button className="m-btn m-btn-g" type="button" onClick={onDone} disabled={mutation.pending}>Cancel</button></div>
  </form>;
}

function Milestones({ project }: { project: ProjectDetailDto }) {
  const mutation = useMutation();
  const [optimistic, toggleOptimistic] = useOptimistic(project.milestones, (current: Milestone[], change: { id: string; status: Milestone["status"] }) => setFieldById(current, change.id, "status", change.status));
  const [title, setTitle] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);

  function toggle(milestone: Milestone) {
    const status = milestone.status === "COMPLETED" ? "PENDING" : "COMPLETED";
    mutation.setError(null);
    // Shown at once; if the server refuses, the transition ends without a refresh and the row reverts, with the reason shown.
    mutation.startTransition(async () => {
      toggleOptimistic({ id: milestone.id, status });
      try { await sendJson(`/api/projects/${project.id}/milestones/${milestone.id}`, "PATCH", { status }); mutation.refresh(); }
      catch (cause) { mutation.setError(`${milestone.title} was not updated: ${errorMessage(cause)}`); }
    });
  }
  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim()) return;
    mutation.run(() => sendJson(`/api/projects/${project.id}/milestones`, "POST", { title: title.trim(), targetDate: targetDate || null }), () => { setTitle(""); setTargetDate(""); });
  }
  return <section className="m-card m-life-section" aria-labelledby="milestones-title">
    <header><h2 id="milestones-title">Milestones</h2><span className="m-life-note">{project.progress.milestones.done} of {project.progress.milestones.total} reached</span></header>
    {optimistic.length ? <ul className="m-life-list">{optimistic.map((milestone) => {
      const chip = MILESTONE_CHIP[milestone.status === "COMPLETED" ? "done" : milestone.state];
      return <li key={milestone.id} className={`m-life-item${milestone.status === "COMPLETED" ? " m-life-done" : ""}`}>
        <button type="button" className={`m-check${milestone.status === "COMPLETED" ? " m-check-on" : ""}`} aria-pressed={milestone.status === "COMPLETED"} aria-label={`${milestone.status === "COMPLETED" ? "Reopen" : "Mark reached"}: ${milestone.title}`} onClick={() => toggle(milestone)} disabled={mutation.pending}>{milestone.status === "COMPLETED" && <Check size={13} aria-hidden="true" />}</button>
        <div className="m-life-grow"><strong>{milestone.title}</strong>{milestone.description && <span className="m-life-note">{milestone.description}</span>}</div>
        <span className={chip.className}>{chip.label(milestone.targetDate)}</span>
        {confirming === milestone.id
          ? <span className="m-life-actions"><button type="button" className="m-btn m-btn-sm" onClick={() => mutation.run(() => sendJson(`/api/projects/${project.id}/milestones/${milestone.id}`, "DELETE"), () => setConfirming(null))}>Delete</button><button type="button" className="m-btn m-btn-sm m-btn-g" onClick={() => setConfirming(null)}>Keep</button></span>
          : <button type="button" className="m-btn m-btn-g m-ibtn" aria-label={`Delete milestone ${milestone.title}`} onClick={() => setConfirming(milestone.id)}><Trash2 size={15} aria-hidden="true" /></button>}
      </li>;
    })}</ul> : <p className="m-life-empty">No milestones yet. Milestones mark the checkpoints on the way, like “Complete React revision”.</p>}
    <form className="m-life-form" onSubmit={add}>
      <label>New milestone<input className="m-field" maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Complete JavaScript revision" /></label>
      <label>Target date<input className="m-field" type="date" value={targetDate} onChange={(event) => setTargetDate(event.target.value)} /></label>
      <div className="m-life-actions m-life-wide"><button className="m-btn m-btn-sm" type="submit" disabled={mutation.pending || !title.trim()}><Plus size={14} aria-hidden="true" /> Add milestone</button></div>
    </form>
    {mutation.error && <p className="m-life-error" role="alert">{mutation.error}</p>}
  </section>;
}

function Tasks({ project, unassignedTasks }: { project: ProjectDetailDto; unassignedTasks: { id: string; title: string }[] }) {
  const mutation = useMutation();
  const [optimistic, setOptimistic] = useOptimistic(project.tasks, (current: ProjectTask[], change: { id: string; status: ProjectTask["status"] }) => setFieldById(current, change.id, "status", change.status));
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [estimate, setEstimate] = useState("");
  const [linkId, setLinkId] = useState("");

  function toggle(task: ProjectTask) {
    const status = task.status === "COMPLETED" ? "TODO" : "COMPLETED";
    mutation.setError(null);
    mutation.startTransition(async () => {
      setOptimistic({ id: task.id, status });
      try { await sendJson(`/api/tasks/${task.id}`, "PATCH", { status }); mutation.refresh(); }
      catch (cause) { mutation.setError(`${task.title} was not updated: ${errorMessage(cause)}`); }
    });
  }
  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim()) return;
    const minutes = Number(estimate);
    mutation.run(() => sendJson("/api/tasks", "POST", {
      title: title.trim(), priority: "MEDIUM", projectId: project.id, dueDate: dueDate || null,
      ...(estimate.trim() && Number.isFinite(minutes) && minutes >= 5 ? { estimatedDurationMinutes: Math.round(minutes) } : {}),
    }), () => { setTitle(""); setDueDate(""); setEstimate(""); });
  }
  return <section className="m-card m-life-section" aria-labelledby="tasks-title">
    <header><h2 id="tasks-title">Tasks</h2><span className="m-life-note">{project.progress.tasks.done} of {project.progress.tasks.total} done</span></header>
    {optimistic.length ? <ul className="m-life-list">{optimistic.map((task) => <li key={task.id} className={`m-life-item${task.status === "COMPLETED" ? " m-life-done" : ""}`}>
      <button type="button" className={`m-check${task.status === "COMPLETED" ? " m-check-on" : ""}`} aria-pressed={task.status === "COMPLETED"} aria-label={`${task.status === "COMPLETED" ? "Reopen" : "Complete"}: ${task.title}`} onClick={() => toggle(task)} disabled={mutation.pending}>{task.status === "COMPLETED" && <Check size={13} aria-hidden="true" />}</button>
      <div className="m-life-grow"><strong>{task.title}</strong><span className="m-life-meta">{task.dueDate && <span>{task.overdue ? `Overdue (was due ${task.dueDate})` : `Due ${task.dueDate}`}</span>}{task.estimatedDurationMinutes && <span>{task.estimatedDurationMinutes} min</span>}{task.priority === "HIGH" && <span>High priority</span>}</span></div>
      {task.overdue && <span className="m-chip m-chip-hi">Overdue</span>}
      <button type="button" className="m-btn m-btn-g m-ibtn" aria-label={`Remove ${task.title} from this project`} title="Remove from project (the task is kept)" onClick={() => mutation.run(() => sendJson(`/api/tasks/${task.id}`, "PATCH", { projectId: null }))}><Unlink size={15} aria-hidden="true" /></button>
    </li>)}</ul> : <p className="m-life-empty">No tasks in this project yet. Add one below, or move an existing task in.</p>}
    {project.tasksTruncated && <p className="m-life-note">Showing the first {project.tasks.length} tasks; progress counts all of them.</p>}
    <form className="m-life-form" onSubmit={add}>
      <label>New task<input className="m-field" maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Study closures" /></label>
      <label>Due date<input className="m-field" type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></label>
      <label>Estimate (minutes)<input className="m-field" type="number" min={5} max={1440} step={5} value={estimate} onChange={(event) => setEstimate(event.target.value)} /></label>
      <div className="m-life-actions m-life-wide"><button className="m-btn m-btn-sm" type="submit" disabled={mutation.pending || !title.trim()}><Plus size={14} aria-hidden="true" /> Add task</button></div>
    </form>
    {unassignedTasks.length > 0 && <div className="m-life-form">
      <label>Move an existing task in<select className="m-field" value={linkId} onChange={(event) => setLinkId(event.target.value)}><option value="">Choose a task</option>{unassignedTasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}</select></label>
      <div className="m-life-actions" style={{ alignSelf: "end" }}><button className="m-btn m-btn-sm" type="button" disabled={mutation.pending || !linkId} onClick={() => mutation.run(() => sendJson(`/api/tasks/${linkId}`, "PATCH", { projectId: project.id }), () => setLinkId(""))}><Link2 size={14} aria-hidden="true" /> Add to project</button></div>
    </div>}
    {mutation.error && <p className="m-life-error" role="alert">{mutation.error}</p>}
  </section>;
}

function Notes({ project }: { project: ProjectDetailDto }) {
  const mutation = useMutation();
  const [notes, setNotes] = useState(project.notes ?? "");
  const changed = notes !== (project.notes ?? "");
  return <section className="m-card m-life-section" aria-labelledby="notes-title">
    <header><h2 id="notes-title">Notes</h2><Link className="m-life-note" href={`/knowledge?projectId=${encodeURIComponent(project.id)}`}>Knowledge entries about this project</Link></header>
    <textarea className="m-field" aria-labelledby="notes-title" maxLength={10000} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Links, decisions, anything worth keeping with this project." />
    <div className="m-life-actions"><button className="m-btn m-btn-sm" type="button" disabled={!changed || mutation.pending} onClick={() => mutation.run(() => sendJson(`/api/projects/${project.id}`, "PATCH", { notes: notes.trim() || null }))}>{mutation.pending ? "Saving…" : "Save notes"}</button></div>
    {mutation.error && <p className="m-life-error" role="alert">{mutation.error}</p>}
  </section>;
}

export default function ProjectDetail({ project, areas, goals, unassignedTasks }: { project: ProjectDetailDto; areas: LifeAreaDto[]; goals: { id: string; title: string }[]; unassignedTasks: { id: string; title: string }[] }) {
  const router = useRouter();
  const mutation = useMutation();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const finished = project.status === "COMPLETED" || project.status === "ARCHIVED";

  function setStatus(status: ProjectDetailDto["status"]) {
    mutation.run(() => sendJson(`/api/projects/${project.id}`, "PATCH", { status }));
  }
  function remove() {
    mutation.run(async () => { await sendJson(`/api/projects/${project.id}`, "DELETE"); router.push("/projects"); });
  }

  return <main className="m-page">
    <Link className="m-btn m-btn-g m-btn-sm" href="/projects" style={{ alignSelf: "flex-start" }}><ArrowLeft size={14} aria-hidden="true" /> All projects</Link>
    <header className="m-page-head">
      <div className="m-page-head-copy">
        <div className="m-life-badge-row"><span className={project.status === "ACTIVE" ? "m-chip m-chip-ai" : "m-chip"}>{STATUS_LABEL[project.status]}</span>{project.priority === "HIGH" && <span className="m-chip m-chip-warn">High priority</span>}{project.flags.overdue && <span className="m-chip m-chip-hi">Past its target date ({project.targetDate})</span>}</div>
        <h1 className="m-display">{project.name}</h1>
        {project.description && <p className="m-muted">{project.description}</p>}
        <div className="m-life-meta">
          {project.lifeArea && <span>Life area: {project.lifeArea.name}</span>}
          {project.goal ? <span>Goal: <Link href="/goals" className="m-settings-inline-link">{project.goal.title}</Link></span> : <span>Not linked to a goal</span>}
          {project.startDate && <span>Started {project.startDate}</span>}
          {project.targetDate && <span>{project.flags.daysToTarget !== null && project.flags.daysToTarget >= 0 ? `Target ${project.targetDate} · ${project.flags.daysToTarget} day${project.flags.daysToTarget === 1 ? "" : "s"} left` : `Target ${project.targetDate}`}</span>}
          {project.estimatedMinutes && <span>Estimated {Math.round(project.estimatedMinutes / 6) / 10} h</span>}
        </div>
      </div>
      <div className="m-life-actions">
        {!finished && <button className="m-btn m-btn-sm" type="button" onClick={() => setStatus("COMPLETED")} disabled={mutation.pending}><Check size={14} aria-hidden="true" /> Mark completed</button>}
        {finished && <button className="m-btn m-btn-sm" type="button" onClick={() => setStatus("ACTIVE")} disabled={mutation.pending}>Reopen</button>}
        {project.status !== "ARCHIVED" && <button className="m-btn m-btn-sm m-btn-g" type="button" onClick={() => setStatus("ARCHIVED")} disabled={mutation.pending}>Archive</button>}
        <button className="m-btn m-btn-sm" type="button" onClick={() => setEditing((value) => !value)}>{editing ? "Close editor" : "Edit"}</button>
        {confirmDelete
          ? <span className="m-life-actions"><span className="m-life-note">Delete the project and its milestones? Its tasks are kept.</span><button className="m-btn m-btn-sm" type="button" onClick={remove} disabled={mutation.pending}>Delete project</button><button className="m-btn m-btn-sm m-btn-g" type="button" onClick={() => setConfirmDelete(false)}>Keep it</button></span>
          : <button className="m-btn m-btn-sm m-btn-g" type="button" onClick={() => setConfirmDelete(true)}><Trash2 size={14} aria-hidden="true" /> Delete</button>}
      </div>
    </header>
    {mutation.error && <p className="m-life-error" role="alert">{mutation.error}</p>}
    {editing && <EditProject project={project} areas={areas} goals={goals} onDone={() => setEditing(false)} />}
    <div className="m-life-columns">
      <div style={{ display: "flex", flexDirection: "column", gap: 20, minWidth: 0 }}>
        <section className="m-card m-life-section" aria-label="Progress"><ProjectProgressBar progress={project.progress} />
          {(project.flags.overdueTasks > 0 || project.flags.overdueMilestones > 0) && <div className="m-life-meta">{project.flags.overdueTasks > 0 && <span className="m-chip m-chip-hi">{project.flags.overdueTasks} overdue task{project.flags.overdueTasks === 1 ? "" : "s"}</span>}{project.flags.overdueMilestones > 0 && <span className="m-chip m-chip-hi">{project.flags.overdueMilestones} overdue milestone{project.flags.overdueMilestones === 1 ? "" : "s"}</span>}</div>}
        </section>
        <Milestones project={project} />
        <Tasks project={project} unassignedTasks={unassignedTasks} />
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 20, minWidth: 0 }}>
        <Notes project={project} />
        <section className="m-card m-life-section" aria-labelledby="history-title">
          <header><h2 id="history-title">History</h2></header>
          {project.history.length ? <ul className="m-life-history">{project.history.map((entry, index) => <li key={`${entry.at}-${index}`}><span>{entry.label}</span><time dateTime={entry.at}>{new Date(entry.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time></li>)}</ul> : <p className="m-life-note">Nothing recorded yet.</p>}
        </section>
      </div>
    </div>
  </main>;
}
