"use client";

import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { FolderKanban, Plus } from "lucide-react";
import type { ProjectSummaryDto } from "@/lib/life-project-service";
import type { LifeAreaDto } from "@/lib/life-area-service";
import { errorMessage, sendJson } from "@/lib/life-client";
import { getApiJson } from "@/lib/api-query";

const STATUS_LABEL: Record<ProjectSummaryDto["status"], string> = { PLANNED: "Planned", ACTIVE: "Active", ON_HOLD: "On hold", COMPLETED: "Completed", ARCHIVED: "Archived" };

export function ProjectProgressBar({ progress }: { progress: ProjectSummaryDto["progress"] }) {
  return <div className="m-life-progress">
    <div className="m-life-progress-top"><span>Progress</span><span className="m-mono">{progress.percent === null ? "—" : `${progress.percent}%`}</span></div>
    <div className="m-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent ?? undefined} aria-label="Project progress">
      <div className="m-fillbar motion-fill" style={{ width: `${progress.percent ?? 0}%` }} />
    </div>
    <span className="m-life-note">{progress.explanation}</span>
  </div>;
}

export function ProjectCard({ project }: { project: ProjectSummaryDto }) {
  const next = project.nextMilestone;
  return <article className="m-card m-lift m-life-card">
    <div className="m-life-badge-row">
      <span className={project.status === "ACTIVE" ? "m-chip m-chip-ai" : "m-chip"}>{STATUS_LABEL[project.status]}</span>
      {project.priority === "HIGH" && <span className="m-chip m-chip-warn">High priority</span>}
      {project.flags.overdue && <span className="m-chip m-chip-hi">Past target date</span>}
    </div>
    <h2><Link className="m-life-title" href={`/projects/${project.id}`}>{project.name}</Link></h2>
    <div className="m-life-meta">
      {project.lifeArea && <span>{project.lifeArea.name}</span>}
      {project.goal && <span>Goal: {project.goal.title}</span>}
      {project.targetDate && <span>Target {project.targetDate}</span>}
    </div>
    <ProjectProgressBar progress={project.progress} />
    {next && <div className="m-life-meta"><span>Next: {next.title}</span>{next.targetDate && <span className={next.state === "overdue" ? "m-chip m-chip-hi" : next.state === "due_soon" ? "m-chip m-chip-warn" : "m-chip"}>{next.state === "overdue" ? `Overdue since ${next.targetDate}` : `By ${next.targetDate}`}</span>}</div>}
    {(project.flags.overdueTasks > 0 || project.flags.overdueMilestones > 0) && <div className="m-life-meta">
      {project.flags.overdueTasks > 0 && <span className="m-chip m-chip-hi">{project.flags.overdueTasks} overdue task{project.flags.overdueTasks === 1 ? "" : "s"}</span>}
      {project.flags.overdueMilestones > 0 && <span className="m-chip m-chip-hi">{project.flags.overdueMilestones} overdue milestone{project.flags.overdueMilestones === 1 ? "" : "s"}</span>}
    </div>}
  </article>;
}

type ProjectFormValues = { name: string; description: string; priority: "LOW" | "MEDIUM" | "HIGH"; status: "PLANNED" | "ACTIVE" | "ON_HOLD"; startDate: string; targetDate: string; estimateHours: string; goalId: string; lifeAreaId: string };

export function projectBody(values: ProjectFormValues) {
  const hours = Number(values.estimateHours);
  return {
    name: values.name.trim(),
    description: values.description.trim() || null,
    priority: values.priority,
    status: values.status,
    startDate: values.startDate || null,
    targetDate: values.targetDate || null,
    estimatedMinutes: values.estimateHours.trim() && Number.isFinite(hours) && hours > 0 ? Math.round(hours * 60) : null,
    goalId: values.goalId || null,
    lifeAreaId: values.lifeAreaId || null,
  };
}

function NewProjectDialog({ areas, goals, onClose }: { areas: LifeAreaDto[]; goals: { id: string; title: string }[]; onClose: () => void }) {
  const router = useRouter();
  const [values, setValues] = useState<ProjectFormValues>({ name: "", description: "", priority: "MEDIUM", status: "ACTIVE", startDate: "", targetDate: "", estimateHours: "", goalId: "", lifeAreaId: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof ProjectFormValues>(key: K, value: ProjectFormValues[K]) => setValues((current) => ({ ...current, [key]: value }));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const result = await sendJson<{ project: { id: string } }>("/api/projects", "POST", projectBody(values));
      if (result) router.push(`/projects/${result.project.id}`);
    } catch (cause) {
      setError(errorMessage(cause));
      setSaving(false);
    }
  }

  return <div className="m-life-dialog" role="dialog" aria-modal="true" aria-labelledby="new-project-title" onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
    <form className="m-card" onSubmit={submit}>
      <div><div className="m-eyebrow">New project</div><h2 className="m-h2" id="new-project-title">What are you working towards?</h2></div>
      <div className="m-life-form">
        <label className="m-life-wide">Name<input className="m-field" required maxLength={160} value={values.name} onChange={(event) => set("name", event.target.value)} placeholder="Prepare for senior frontend interviews" autoFocus /></label>
        <label className="m-life-wide">Description<textarea className="m-field" maxLength={5000} value={values.description} onChange={(event) => set("description", event.target.value)} /></label>
        <label>Status<select className="m-field" value={values.status} onChange={(event) => set("status", event.target.value as ProjectFormValues["status"])}><option value="ACTIVE">Active</option><option value="PLANNED">Planned</option><option value="ON_HOLD">On hold</option></select></label>
        <label>Priority<select className="m-field" value={values.priority} onChange={(event) => set("priority", event.target.value as ProjectFormValues["priority"])}><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option></select></label>
        <label>Start date<input className="m-field" type="date" value={values.startDate} onChange={(event) => set("startDate", event.target.value)} /></label>
        <label>Target date<input className="m-field" type="date" value={values.targetDate} min={values.startDate || undefined} onChange={(event) => set("targetDate", event.target.value)} /></label>
        <label>Estimated effort (hours)<input className="m-field" type="number" min={0.5} max={1600} step={0.5} value={values.estimateHours} onChange={(event) => set("estimateHours", event.target.value)} /></label>
        <label>Goal<select className="m-field" value={values.goalId} onChange={(event) => set("goalId", event.target.value)}><option value="">No goal</option>{goals.map((goal) => <option key={goal.id} value={goal.id}>{goal.title}</option>)}</select></label>
        <label>Life area<select className="m-field" value={values.lifeAreaId} onChange={(event) => set("lifeAreaId", event.target.value)}><option value="">No area</option>{areas.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}</select></label>
      </div>
      {error && <p className="m-life-error" role="alert">{error}</p>}
      <div className="m-life-actions"><button className="m-btn m-btn-p" type="submit" disabled={saving || !values.name.trim()}>{saving ? "Creating…" : "Create project"}</button><button className="m-btn m-btn-g" type="button" onClick={onClose} disabled={saving}>Cancel</button></div>
    </form>
  </div>;
}

export default function ProjectList({ initialProjects, areas, goals }: { initialProjects: ProjectSummaryDto[]; areas: LifeAreaDto[]; goals: { id: string; title: string }[] }) {
  const [view, setView] = useState<"open" | "completed" | "archived">("open");
  const [areaFilter, setAreaFilter] = useState("");
  const [archived, setArchived] = useState<ProjectSummaryDto[] | null>(null);
  const [loadingArchived, setLoadingArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  async function showArchived() {
    setView("archived");
    if (archived) return;
    setLoadingArchived(true);
    setError(null);
    try { setArchived((await getApiJson<{ projects: ProjectSummaryDto[] }>("/api/projects?status=ARCHIVED&limit=100")).projects); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setLoadingArchived(false); }
  }

  const visible = useMemo(() => {
    const source = view === "archived" ? archived ?? [] : initialProjects.filter((project) => (view === "completed") === (project.status === "COMPLETED"));
    return areaFilter ? source.filter((project) => project.lifeArea?.id === areaFilter) : source;
  }, [view, archived, initialProjects, areaFilter]);

  return <main className="m-page">
    <header className="m-page-head">
      <div className="m-page-head-copy"><div className="m-eyebrow">Your life</div><h1 className="m-display">Projects</h1><p className="m-muted">The bigger pieces of work between a goal and its tasks, each with milestones, linked tasks and progress measured from them.</p></div>
      <button className="m-btn m-btn-p" type="button" onClick={() => setCreating(true)}><Plus size={16} aria-hidden="true" /> New project</button>
    </header>
    <div className="m-life-filters">
      <div className="m-seg" role="group" aria-label="Which projects">
        <button type="button" className={view === "open" ? "m-on" : ""} aria-pressed={view === "open"} onClick={() => setView("open")}>In progress</button>
        <button type="button" className={view === "completed" ? "m-on" : ""} aria-pressed={view === "completed"} onClick={() => setView("completed")}>Completed</button>
        <button type="button" className={view === "archived" ? "m-on" : ""} aria-pressed={view === "archived"} onClick={showArchived}>Archived</button>
      </div>
      {areas.length > 0 && <label className="m-life-meta">Life area<select className="m-field" style={{ width: "auto", minHeight: 36 }} value={areaFilter} onChange={(event) => setAreaFilter(event.target.value)}><option value="">All areas</option>{areas.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}</select></label>}
    </div>
    {error && <p className="m-life-error" role="alert">{error}</p>}
    {loadingArchived ? <p className="m-muted">Loading archived projects…</p>
      : visible.length ? <div className="m-life-grid">{visible.map((project) => <ProjectCard key={project.id} project={project} />)}</div>
        : <div className="m-life-empty"><FolderKanban size={20} aria-hidden="true" /><span>{view === "open" ? "No projects in progress. A project groups the milestones and tasks behind something you want to finish." : view === "completed" ? "No completed projects yet." : "No archived projects."}</span>{view === "open" && <button className="m-btn m-btn-sm" type="button" onClick={() => setCreating(true)}>Create your first project</button>}</div>}
    {creating && <NewProjectDialog areas={areas} goals={goals} onClose={() => setCreating(false)} />}
  </main>;
}
