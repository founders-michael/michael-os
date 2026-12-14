"use client";

import { useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { Radio, Siren } from "lucide-react";
import { DataTable, type DataTablePagination } from "@/components/admin/ui/data-table";
import { Badge, KeyValue, type Tone } from "@/components/admin/ui/primitives";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { Drawer, UrlDrawer } from "@/components/admin/ui/drawer";
import { Guarded } from "@/components/admin/ui/locked";
import { UrlSearch, UrlSelect } from "@/components/admin/ui/filters";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { INCIDENT_SERVICES, INCIDENT_STATUSES, INCIDENT_STATUS_LABEL, SEVERITIES, SEVERITY_HELP, type IncidentStatus, type Severity } from "@/lib/admin/incident-model";
import { LOG_SOURCES, type LogEvent } from "@/lib/admin/logs-model";
import { formatDateTime, formatDuration, formatRelative } from "@/lib/admin/format";
import type { IncidentDetail, IncidentRow } from "@/lib/admin/incidents-service";

const severityTone = (severity: string): Tone => (severity === "SEV1" || severity === "SEV2" ? "bad" : severity === "SEV3" ? "warn" : "neutral");
const STATUS_TONE: Record<IncidentStatus, Tone> = { INVESTIGATING: "bad", IDENTIFIED: "warn", MONITORING: "info", RESOLVED: "ok" };
type Owner = { id: string; email: string };

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: ReadonlyArray<{ value: string; label: string }> }) {
  const id = useId();
  return <div className="adm-field"><label htmlFor={id}>{label}</label>
    <select id={id} className="adm-select" value={value} onChange={(event) => onChange(event.target.value)}>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
  </div>;
}

export function DeclareIncidentButton({ allowed, owners }: { allowed: boolean; owners: Owner[] }) {
  const router = useRouter();
  const { run } = useAdminAction();
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ title: "", severity: "SEV3" as Severity, service: INCIDENT_SERVICES[0] as string, ownerId: "" });
  return <>
    <Guarded allowed={allowed} permission="ops.incidents" label="Declare incident">
      <button type="button" className="adm-btn adm-btn-primary" onClick={() => setOpen(true)}><Siren aria-hidden="true" />Declare incident</button>
    </Guarded>
    <ConfirmDialog open={open} onOpenChange={setOpen} wide title="Declare an incident" confirmLabel="Declare" requireReason reasonLabel="Impact" reasonHint="What people notice, and roughly how many. No names or content."
      reasonPlaceholder="Reminders are up to 20 minutes late for everyone."
      description="Admins with ops.incidents see it in their inbox until it is resolved."
      onConfirm={async ({ reason }) => {
        if (form.title.trim().length < 8) return "Give a title of at least 8 characters.";
        const result = await run<{ id: string }>("/api/admin/incidents", { body: { title: form.title.trim(), severity: form.severity, service: form.service, ownerId: form.ownerId || null, impact: reason }, success: "Incident declared.", refresh: false });
        if (!result.ok) return result.error;
        setForm((was) => ({ ...was, title: "" }));
        router.push(`/admin/incidents?incident=${result.data.id}`);
        return null;
      }}>
      <div className="adm-field"><label htmlFor={titleId}>Title</label><input id={titleId} className="adm-input" value={form.title} maxLength={160} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="Reminder emails are delayed" /></div>
      <div className="adm-grid adm-grid-3" style={{ gap: 12 }}>
        <Select label="Severity" value={form.severity} onChange={(value) => setForm({ ...form, severity: value as Severity })} options={SEVERITIES.map((value) => ({ value, label: value }))} />
        <Select label="Service" value={form.service} onChange={(value) => setForm({ ...form, service: value })} options={INCIDENT_SERVICES.map((value) => ({ value, label: value }))} />
        <Select label="Owner" value={form.ownerId} onChange={(value) => setForm({ ...form, ownerId: value })} options={[{ value: "", label: "Not assigned" }, ...owners.map((owner) => ({ value: owner.id, label: owner.email }))]} />
      </div>
      <p className="adm-help" style={{ margin: 0 }}>{form.severity}: {SEVERITY_HELP[form.severity]}.</p>
    </ConfirmDialog>
  </>;
}

export function IncidentsTable({ rows, pagination, now }: { rows: IncidentRow[]; pagination: DataTablePagination; now: string }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const columns = useMemo<ColumnDef<IncidentRow, unknown>[]>(() => [
    { id: "title", header: "Incident", enableSorting: false, cell: ({ row }) => {
      const next = new URLSearchParams(params.toString()); next.set("incident", row.original.id);
      return <Link href={`${pathname}?${next.toString()}`} scroll={false} className="adm-cell-main"><strong>{row.original.title}</strong><span>{row.original.service}</span></Link>;
    } },
    { id: "severity", header: "Severity", enableSorting: false, cell: ({ row }) => <Badge tone={severityTone(row.original.severity)} title={SEVERITY_HELP[row.original.severity]}>{row.original.severity}</Badge> },
    { id: "status", header: "Status", enableSorting: false, cell: ({ row }) => <Badge tone={STATUS_TONE[row.original.status]} dot>{INCIDENT_STATUS_LABEL[row.original.status]}</Badge> },
    { id: "owner", header: "Owner", enableSorting: false, meta: { hideSm: true }, cell: ({ row }) => row.original.owner ?? <span className="adm-muted">Not assigned</span> },
    { id: "started", header: "Started", enableSorting: false, cell: ({ row }) => <span title={formatDateTime(row.original.startedAt)}>{formatRelative(row.original.startedAt, new Date(now))}</span> },
    { id: "lasted", header: "Lasted", enableSorting: false, meta: { align: "right", hideSm: true }, cell: ({ row }) => formatDuration(new Date(row.original.resolvedAt ?? now).getTime() - new Date(row.original.startedAt).getTime()) },
  ], [now, params, pathname]);
  return <DataTable label="Incidents" columns={columns} data={rows} getRowId={(row) => row.id} pagination={pagination}
    empty={{ title: "No incidents in this range", body: "Declare one when something is broken for users, so there is one place to follow it." }}
    toolbar={<>
      <UrlSelect param="state" label="State" options={[{ value: "open", label: "Open" }, { value: "resolved", label: "Resolved" }]} />
      <UrlSelect param="severity" label="Severity" options={SEVERITIES.map((value) => ({ value, label: value }))} />
    </>} />;
}

/** One incident: what happened, who has it, every update, and the form that adds the next one. */
export function IncidentDrawer({ incident, owners, canManage, now }: { incident: IncidentDetail; owners: Owner[]; canManage: boolean; now: string }) {
  const { run, pending } = useAdminAction();
  const noteId = useId();
  const resolutionId = useId();
  // Only what this admin changed; everything else follows the incident as it refreshes.
  const [edit, setEdit] = useState<{ status?: IncidentStatus; severity?: Severity; ownerId?: string; note: string; resolution?: string }>({ note: "" });
  const form = { status: edit.status ?? incident.status, severity: edit.severity ?? incident.severity, ownerId: edit.ownerId ?? incident.ownerId ?? "", note: edit.note, resolution: edit.resolution ?? incident.resolution ?? "" };
  const [error, setError] = useState<string | null>(null);
  const resolving = form.status === "RESOLVED";
  return <UrlDrawer param="incident" title={incident.title} description={<span className="adm-row" style={{ marginTop: 6 }}><Badge tone={severityTone(incident.severity)}>{incident.severity}</Badge><Badge tone={STATUS_TONE[incident.status]} dot>{INCIDENT_STATUS_LABEL[incident.status]}</Badge><span>{incident.service}</span></span>}>
    <KeyValue items={[
      ["Impact", incident.impact],
      ["Started", `${formatDateTime(incident.startedAt)} (${formatRelative(incident.startedAt, new Date(now))})`],
      ["Acknowledged", incident.acknowledgedAt ? `after ${formatDuration(new Date(incident.acknowledgedAt).getTime() - new Date(incident.startedAt).getTime())}` : "Not yet"],
      ["Resolved", incident.resolvedAt ? `after ${formatDuration(new Date(incident.resolvedAt).getTime() - new Date(incident.startedAt).getTime())}` : "Not yet"],
      ["Owner", incident.owner ?? "Not assigned"],
      ["Declared by", incident.declaredBy ?? "—"],
      ...(incident.resolution ? [["Resolution", incident.resolution] as const] : []),
    ]} />
    {canManage && <form className="adm-stack" style={{ gap: 12 }} onSubmit={async (event) => {
      event.preventDefault();
      setError(null);
      const result = await run(`/api/admin/incidents/${incident.id}`, { method: "PATCH", body: { note: edit.note.trim(), status: edit.status, severity: edit.severity, ownerId: edit.ownerId === undefined ? undefined : edit.ownerId || null, resolution: resolving ? form.resolution.trim() : undefined }, success: resolving && incident.status !== "RESOLVED" ? "Incident resolved." : "Update posted." });
      if (result.ok) setEdit({ note: "" }); else setError(result.error);
    }}>
      <h3 className="adm-section-title" style={{ marginBottom: -4 }}>Post an update</h3>
      <div className="adm-grid adm-grid-3" style={{ gap: 12 }}>
        <Select label="Status" value={form.status} onChange={(value) => setEdit({ ...edit, status: value as IncidentStatus })} options={INCIDENT_STATUSES.map((value) => ({ value, label: INCIDENT_STATUS_LABEL[value] }))} />
        <Select label="Severity" value={form.severity} onChange={(value) => setEdit({ ...edit, severity: value as Severity })} options={SEVERITIES.map((value) => ({ value, label: value }))} />
        <Select label="Owner" value={form.ownerId} onChange={(value) => setEdit({ ...edit, ownerId: value })} options={[{ value: "", label: "Not assigned" }, ...owners.map((owner) => ({ value: owner.id, label: owner.email }))]} />
      </div>
      <div className="adm-field"><label htmlFor={noteId}>What changed</label><textarea id={noteId} className="adm-textarea" value={form.note} maxLength={1000} onChange={(event) => setEdit({ ...edit, note: event.target.value })} placeholder="What was found or done. No user names or content." /></div>
      {resolving && <div className="adm-field"><label htmlFor={resolutionId}>Resolution</label><textarea id={resolutionId} className="adm-textarea" value={form.resolution} maxLength={1000} onChange={(event) => setEdit({ ...edit, resolution: event.target.value })} placeholder="What fixed it, and what stops it happening again." /></div>}
      {error && <p className="adm-error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
      <div><button type="submit" className="adm-btn adm-btn-primary" disabled={pending || form.note.trim().length < 4 || (resolving && form.resolution.trim().length < 10)}>{pending ? "Posting…" : resolving && incident.status !== "RESOLVED" ? "Resolve incident" : "Post update"}</button></div>
    </form>}
    <section>
      <h3 className="adm-section-title">Timeline</h3>
      <ol className="adm-timeline" style={{ padding: 0 }}>{incident.updates.map((update) => <li key={update.id} data-tone={STATUS_TONE[update.status as IncidentStatus] === "bad" ? "bad" : STATUS_TONE[update.status as IncidentStatus] === "ok" ? "ok" : "warn"}>
        <p><strong>{INCIDENT_STATUS_LABEL[update.status as IncidentStatus]}</strong> {update.note}</p>
        <time dateTime={update.at}>{formatDateTime(update.at)} · {update.by}</time>
      </li>)}</ol>
    </section>
  </UrlDrawer>;
}

const sourceLabel = (value: string) => LOG_SOURCES.find((source) => source.value === value)?.label ?? value;

/** Re-reads the page every ten seconds while on, and stops while the tab is hidden. */
function LiveTail() {
  const router = useRouter();
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, 10_000);
    return () => clearInterval(timer);
  }, [on, router]);
  return <button type="button" className={`adm-btn adm-btn-sm ${on ? "adm-btn-primary" : ""}`} aria-pressed={on} onClick={() => setOn(!on)}><Radio aria-hidden="true" />{on ? "Live, every 10 s" : "Live tail"}</button>;
}

export function LogsTable({ rows, pagination }: { rows: LogEvent[]; pagination: DataTablePagination }) {
  const [selected, setSelected] = useState<LogEvent | null>(null);
  const columns = useMemo<ColumnDef<LogEvent, unknown>[]>(() => [
    { id: "at", header: "When", enableSorting: false, cell: ({ row }) => <span className="adm-num">{formatDateTime(row.original.at)}</span> },
    { id: "severity", header: "Severity", enableSorting: false, cell: ({ row }) => <Badge tone={row.original.severity === "error" ? "bad" : "warn"} dot>{row.original.severity === "error" ? "Error" : "Warning"}</Badge> },
    { id: "source", header: "Source", enableSorting: false, meta: { hideSm: true }, cell: ({ row }) => sourceLabel(row.original.source) },
    { id: "what", header: "What", enableSorting: false, cell: ({ row }) => <span className="adm-cell-main"><strong className="adm-mono">{row.original.title}</strong><span className="adm-mono">{row.original.detail}</span></span> },
    { id: "open", header: () => <span className="adm-sr">Details</span>, enableSorting: false, cell: ({ row }) => <button type="button" className="adm-btn adm-btn-ghost adm-btn-sm" onClick={() => setSelected(row.original)} aria-label={`Details of ${row.original.title}`}>Details</button> },
  ], []);
  return <>
    <DataTable label="Operations log" columns={columns} data={rows} getRowId={(row) => row.id} pagination={pagination} dense
      empty={{ title: "No warnings or errors match", body: "Widen the date range in the header or clear a filter." }}
      toolbar={<>
        <UrlSelect param="severity" label="Severity" options={[{ value: "error", label: "Errors" }, { value: "warning", label: "Warnings" }]} />
        <UrlSelect param="source" label="Source" options={LOG_SOURCES} />
        <UrlSearch param="q" label="Search the log" placeholder="Route, job, tool or error" />
        <span className="adm-spacer" />
        <LiveTail />
      </>} />
    <Drawer open={selected !== null} onClose={() => setSelected(null)} title={<span className="adm-mono">{selected?.title}</span>} description={selected ? `${sourceLabel(selected.source)} · ${formatDateTime(selected.at)}` : undefined}>
      {selected && <>
        <KeyValue items={[
          ["Severity", <Badge key="s" tone={selected.severity === "error" ? "bad" : "warn"} dot>{selected.severity === "error" ? "Error" : "Warning"}</Badge>],
          ["Detail", <span key="d" className="adm-mono">{selected.detail}</span>],
          ...(selected.ref ? [[selected.source === "console" ? "Audit record" : "Digest", <span key="r" className="adm-mono">{selected.ref}</span>] as const] : []),
        ]} />
        {selected.source === "app" && <section>
          <h3 className="adm-section-title">Where it was thrown</h3>
          {selected.frames.length ? <pre className="adm-code">{selected.frames.join("\n")}</pre> : <p className="adm-muted">No stack was available.</p>}
          <p className="adm-help">The error&apos;s message and the page&apos;s address are not stored, because they can hold what a person typed. The digest matches the line in the server&apos;s own output.</p>
        </section>}
      </>}
    </Drawer>
  </>;
}
