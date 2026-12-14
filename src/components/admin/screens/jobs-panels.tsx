"use client";

import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Pause, Play, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { DataTable, type DataTablePagination } from "@/components/admin/ui/data-table";
import { Badge, type Tone } from "@/components/admin/ui/primitives";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { Guarded } from "@/components/admin/ui/locked";
import { UrlSelect } from "@/components/admin/ui/filters";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { formatDateTime, formatDuration, formatNumber, formatPercent, formatRelative } from "@/lib/admin/format";
import { SCHEDULED_JOBS, type JobState } from "@/lib/scheduled-jobs-model";
import type { JobOverviewRow, JobRunRow } from "@/lib/admin/jobs-service";

const STATE: Record<JobState, { label: string; tone: Tone }> = { ok: { label: "On time", tone: "ok" }, late: { label: "Late", tone: "bad" }, failing: { label: "Failing", tone: "bad" }, paused: { label: "Paused", tone: "warn" }, never: { label: "Never run", tone: "neutral" } };

type Outcome = { status: "SUCCEEDED" | "FAILED"; processed: number; failed: number; durationMs: number; error: string | null };

/** Says what a manual run did, in the numbers the server returned. */
function announce(name: string, outcome: Outcome) {
  if (outcome.status === "FAILED") toast.error(`${name} failed: ${outcome.error ?? "unknown error"}.`);
  else if (outcome.failed > 0) toast.warning(`${name}: ${outcome.processed} handled, ${outcome.failed} emails refused.`);
  else toast.success(outcome.processed === 0 ? `${name} ran. Nothing was due.` : `${name}: ${outcome.processed} handled.`);
}

function RunButton({ job, name, allowed, retry = false, disabled = false }: { job: string; name: string; allowed: boolean; retry?: boolean; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const { run } = useAdminAction();
  const label = retry ? "Retry" : "Run now";
  return <Guarded allowed={allowed} permission="ops.jobs" label={label}>
    <button type="button" className="adm-btn adm-btn-sm" disabled={disabled} onClick={() => setOpen(true)} aria-label={`${label}: ${name}`}>{retry ? <RotateCcw aria-hidden="true" /> : <Play aria-hidden="true" />}{label}</button>
    <ConfirmDialog open={open} onOpenChange={setOpen} title={`Run ${name.toLowerCase()} now`} confirmLabel="Run now"
      description="It handles whatever is due at this moment, as the scheduler would. Nothing is sent twice."
      onConfirm={async ({ reason }) => {
        const result = await run<Outcome>(`/api/admin/jobs/${job}/run`, { body: { reason } });
        if (!result.ok) return result.error;
        announce(name, result.data);
        return null;
      }} />
  </Guarded>;
}

function PauseButton({ job, allowed }: { job: JobOverviewRow; allowed: boolean }) {
  const [open, setOpen] = useState(false);
  const { run } = useAdminAction();
  if (job.critical) return <Badge title="Cannot be paused">Critical</Badge>;
  const paused = Boolean(job.paused);
  return <Guarded allowed={allowed} permission="ops.jobs" label={paused ? "Resume" : "Pause"}>
    <button type="button" className="adm-btn adm-btn-sm" onClick={() => setOpen(true)} aria-label={`${paused ? "Resume" : "Pause"} ${job.name}`}>{paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}{paused ? "Resume" : "Pause"}</button>
    <ConfirmDialog open={open} onOpenChange={setOpen} tone={paused ? "primary" : "danger"} title={`${paused ? "Resume" : "Pause"} ${job.name.toLowerCase()}`} confirmLabel={paused ? "Resume" : "Pause"}
      description={paused ? "The scheduler runs it again from the next minute." : "The scheduler skips it until someone resumes it."}
      consequences={paused ? [job.whenLate] : ["Nothing from this job reaches users while it is paused", job.whenLate]}
      onConfirm={async ({ reason }) => {
        const result = await run(`/api/admin/jobs/${job.key}/pause`, { body: { paused: !paused, reason }, success: paused ? "Resumed." : "Paused." });
        return result.ok ? null : result.error;
      }} />
  </Guarded>;
}

export function JobsTable({ jobs, canRun, now }: { jobs: JobOverviewRow[]; canRun: boolean; now: string }) {
  const columns = useMemo<ColumnDef<JobOverviewRow, unknown>[]>(() => [
    { id: "name", header: "Job", enableSorting: false, cell: ({ row }) => <span className="adm-cell-main"><strong>{row.original.name}</strong><span style={{ whiteSpace: "normal" }}>{row.original.paused ? `Paused by ${row.original.paused.by}: ${row.original.paused.reason}` : row.original.description}</span></span> },
    { id: "state", header: "State", enableSorting: false, cell: ({ row }) => <Badge tone={STATE[row.original.state].tone} dot>{STATE[row.original.state].label}</Badge> },
    { id: "last", header: "Last run", enableSorting: false, cell: ({ row }) => <span title={formatDateTime(row.original.lastStartedAt)}>{row.original.lastStartedAt ? formatRelative(row.original.lastStartedAt, new Date(now)) : "—"}</span> },
    { accessorKey: "runs", header: "Runs", meta: { align: "right", hideSm: true }, cell: ({ row }) => formatNumber(row.original.runs) },
    { accessorKey: "successRate", header: "Success", meta: { align: "right" }, cell: ({ row }) => formatPercent(row.original.successRate, 2) },
    { accessorKey: "processed", header: "Handled", meta: { align: "right" }, cell: ({ row }) => formatNumber(row.original.processed) },
    { accessorKey: "averageMs", header: "Average", meta: { align: "right", hideSm: true }, cell: ({ row }) => formatDuration(row.original.averageMs) },
    { id: "actions", header: () => <span className="adm-sr">Actions</span>, enableSorting: false, cell: ({ row }) => <span className="adm-row" style={{ justifyContent: "flex-end", flexWrap: "nowrap" }}>
      <RunButton job={row.original.key} name={row.original.name} allowed={canRun} disabled={Boolean(row.original.paused)} /><PauseButton job={row.original} allowed={canRun} />
    </span> },
  ], [canRun, now]);
  return <DataTable label="Scheduled jobs" columns={columns} data={jobs} getRowId={(row) => row.key} />;
}

export function JobRunsTable({ rows, pagination, canRun, failedOnly }: { rows: JobRunRow[]; pagination: DataTablePagination; canRun: boolean; failedOnly: boolean }) {
  const columns = useMemo<ColumnDef<JobRunRow, unknown>[]>(() => [
    { id: "at", header: "Started", enableSorting: false, cell: ({ row }) => <span className="adm-num">{formatDateTime(row.original.startedAt)}</span> },
    { id: "job", header: "Job", enableSorting: false, cell: ({ row }) => <span className="adm-cell-main"><strong>{row.original.name}</strong><span>{row.original.trigger === "MANUAL" ? "Started by an admin" : "Scheduled"}</span></span> },
    { id: "status", header: "Result", enableSorting: false, cell: ({ row }) => row.original.status === "FAILED" ? <Badge tone="bad" dot>Failed</Badge> : row.original.failed > 0 ? <Badge tone="warn" dot>Partly</Badge> : <Badge tone="ok" dot>Done</Badge> },
    { id: "processed", header: "Handled", enableSorting: false, meta: { align: "right" }, cell: ({ row }) => formatNumber(row.original.processed) },
    { id: "failed", header: "Emails refused", enableSorting: false, meta: { align: "right", hideSm: true }, cell: ({ row }) => formatNumber(row.original.failed) },
    { id: "duration", header: "Took", enableSorting: false, meta: { align: "right", hideSm: true }, cell: ({ row }) => formatDuration(row.original.durationMs) },
    { id: "error", header: "Error", enableSorting: false, meta: { hideSm: true }, cell: ({ row }) => row.original.error ? <span className="adm-mono">{row.original.error}</span> : <span className="adm-muted">—</span> },
    { id: "actions", header: () => <span className="adm-sr">Actions</span>, enableSorting: false, cell: ({ row }) => row.original.status === "FAILED" ? <RunButton job={row.original.job} name={row.original.name} allowed={canRun} retry /> : null },
  ], [canRun]);
  return <DataTable label={failedOnly ? "Failed runs" : "Run history"} columns={columns} data={rows} getRowId={(row) => row.id} pagination={pagination} dense
    empty={{ title: failedOnly ? "No failed runs in this range" : "No runs to show in this range", body: "Runs that found nothing due are counted on the Jobs tab, not listed here." }}
    toolbar={<>
      <UrlSelect param="job" label="Job" options={SCHEDULED_JOBS.map((job) => ({ value: job.key, label: job.name }))} />
      {!failedOnly && <UrlSelect param="status" label="Result" options={[{ value: "SUCCEEDED", label: "Done" }, { value: "FAILED", label: "Failed" }]} />}
      <UrlSelect param="trigger" label="Started by" options={[{ value: "SCHEDULE", label: "Schedule" }, { value: "MANUAL", label: "An admin" }]} />
    </>} />;
}
