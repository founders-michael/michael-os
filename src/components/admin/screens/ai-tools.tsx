"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { Lock } from "lucide-react";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { DataTable, type DataTablePagination } from "@/components/admin/ui/data-table";
import { UrlDrawer } from "@/components/admin/ui/drawer";
import { UrlSelect } from "@/components/admin/ui/filters";
import { Guarded } from "@/components/admin/ui/locked";
import { Badge, KeyValue, Progress, type Tone } from "@/components/admin/ui/primitives";
import { Switch } from "@/components/admin/ui/switch";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { confirmPhrases } from "@/lib/admin/confirmations";
import { formatDateTime, formatDuration, formatNumber, formatPercent, formatRelative } from "@/lib/admin/format";

export type ToolRow = {
  name: string; label: string; kind: "read" | "draft" | "plan"; detail: string; description: string; parameters: Record<string, unknown>; enabled: boolean;
  calls: number; failed: number; refused: number; avgMs: number; p95Ms: number; lastAt: string | null;
};
export type ToolRunRow = { id: string; tool: string; status: string; durationMs: number; recordedAt: string };

/** Michael has no tool that writes: what he prepares is saved by the person, under their own session. */
const KIND = {
  read: { scope: "Read", tone: "neutral" as Tone, policy: "Runs on its own", why: "It reads the person's own records, inside their own request." },
  draft: { scope: "Draft", tone: "info" as Tone, policy: "The person saves", why: "It fills in a form. Nothing exists until they press Save." },
  plan: { scope: "Plan", tone: "brand" as Tone, policy: "The person approves", why: "It proposes sessions. The calendar changes only with their signed approval." },
};
const STATUS: Record<string, { label: string; tone: Tone }> = {
  COMPLETED: { label: "Completed", tone: "ok" }, FAILED: { label: "Failed", tone: "bad" }, INVALID_ARGUMENTS: { label: "Refused: bad arguments", tone: "warn" }, UNAVAILABLE: { label: "Refused: not allowed", tone: "warn" },
};
const success = (row: ToolRow) => (row.calls ? (row.calls - row.failed - row.refused) / row.calls : null);

/** A switch that asks first. Off needs the typed phrase, because people lose what the tool did. */
function ToolSwitch({ tool, allowed }: { tool: Pick<ToolRow, "name" | "label" | "enabled" | "kind">; allowed: boolean }) {
  const [open, setOpen] = useState(false);
  const { run } = useAdminAction();
  return <>
    <Guarded allowed={allowed} permission="ai.tools" label={`Switch ${tool.label}`}><Switch checked={tool.enabled} onChange={() => setOpen(true)} label={tool.label} /></Guarded>
    <ConfirmDialog open={open} onOpenChange={setOpen} title={`${tool.enabled ? "Switch off" : "Switch on"} “${tool.label}”`} tone={tool.enabled ? "danger" : "primary"} confirmLabel={tool.enabled ? "Switch off" : "Switch on"} phrase={tool.enabled ? confirmPhrases.disableTool(tool.name) : undefined}
      consequences={tool.enabled ? ["Michael is not offered it from the next message on, in LifestyleOS", tool.kind === "read" ? "Asked about this, he says he cannot look it up" : tool.kind === "draft" ? "He can no longer prepare this for people; their own forms still work" : "Asked to plan, he says he cannot; the planner screen still works", "WorkOS is not affected"] : ["Michael can use it from the next message on"]}
      onConfirm={async ({ reason, confirmation }) => {
        const result = await run("/api/admin/ai/tools", { body: { tool: tool.name, enabled: !tool.enabled, reason, confirmation }, success: `${tool.label} is ${tool.enabled ? "off" : "on"}.` });
        return result.ok ? null : result.error;
      }} />
  </>;
}

export function ToolTable({ rows, allowed, hrefFor }: { rows: ToolRow[]; allowed: boolean; hrefFor: Record<string, string> }) {
  const columns = useMemo<ColumnDef<ToolRow, unknown>[]>(() => [
    { id: "label", accessorKey: "label", header: "Tool", cell: ({ row }) => <span className="adm-cell-main"><Link href={hrefFor[row.original.name]!} scroll={false}><strong>{row.original.label}</strong></Link><span className="adm-mono adm-muted" style={{ fontSize: 11.5 }}>{row.original.name}</span></span> },
    { id: "scope", accessorFn: (row) => KIND[row.kind].scope, header: "Scope", cell: ({ row }) => <Badge tone={KIND[row.original.kind].tone}>{KIND[row.original.kind].scope}</Badge> },
    { id: "policy", accessorFn: (row) => KIND[row.kind].policy, header: "Approval", meta: { hideSm: true }, cell: ({ row }) => <span className="adm-row" style={{ gap: 6, fontSize: 13 }} title={KIND[row.original.kind].why}>{row.original.kind !== "read" && <Lock size={13} aria-hidden="true" />}{KIND[row.original.kind].policy}</span> },
    { id: "calls", accessorKey: "calls", header: "Calls", meta: { align: "right" }, cell: ({ row }) => formatNumber(row.original.calls) },
    { id: "success", accessorFn: (row) => success(row) ?? -1, header: "Success", meta: { align: "right" }, cell: ({ row }) => formatPercent(success(row.original)) },
    { id: "avg", accessorKey: "avgMs", header: "Average", meta: { align: "right", hideSm: true }, cell: ({ row }) => (row.original.calls ? formatDuration(row.original.avgMs) : "—") },
    { id: "enabled", enableSorting: false, header: "On", cell: ({ row }) => <ToolSwitch tool={row.original} allowed={allowed} /> },
  ], [allowed, hrefFor]);
  return <DataTable label="Tools" columns={columns} data={rows} getRowId={(row) => row.name} />;
}

export function ToolCards({ rows, allowed, hrefFor }: { rows: ToolRow[]; allowed: boolean; hrefFor: Record<string, string> }) {
  return <div className="adm-grid adm-grid-3">{rows.map((row) => <article key={row.name} className="adm-card adm-feature" data-off={!row.enabled || undefined} aria-labelledby={`tool-${row.name}`}>
    <div className="adm-between" style={{ alignItems: "flex-start" }}><h3 id={`tool-${row.name}`}>{row.label}</h3><ToolSwitch tool={row} allowed={allowed} /></div>
    <div className="adm-row" style={{ gap: 6 }}><Badge tone={KIND[row.kind].tone}>{KIND[row.kind].scope}</Badge><Badge>{KIND[row.kind].policy}</Badge></div>
    <p className="adm-muted">{row.detail}</p>
    <div style={{ display: "grid", gap: 4, marginTop: "auto" }}>
      <div className="adm-between" style={{ fontSize: 12.5 }}><span className="adm-muted">{row.calls ? `${formatNumber(row.calls)} calls` : "Not used in this period"}</span>{row.calls > 0 && <span className="adm-num">{formatPercent(success(row))}</span>}</div>
      {row.calls > 0 && <Progress value={success(row) ?? 0} tone={(success(row) ?? 1) < 0.9 ? "warn" : "ok"} label={`${row.label}: share of calls that worked`} />}
    </div>
    <div><Link className="adm-btn adm-btn-sm" href={hrefFor[row.name]!} scroll={false} aria-label={`Details of ${row.label}`}>Details</Link></div>
  </article>)}</div>;
}

export function ToolDrawer({ tool, runs, rangeLabel, allowed }: { tool: ToolRow; runs: ToolRunRow[]; rangeLabel: string; allowed: boolean }) {
  return <UrlDrawer param="tool" title={tool.label} description={<span className="adm-mono">{tool.name}</span>} wide>
    <div className="adm-between"><div className="adm-row" style={{ gap: 6 }}><Badge tone={KIND[tool.kind].tone}>{KIND[tool.kind].scope}</Badge><Badge>{KIND[tool.kind].policy}</Badge><Badge tone={tool.enabled ? "ok" : "warn"} dot>{tool.enabled ? "On" : "Off"}</Badge></div><ToolSwitch tool={tool} allowed={allowed} /></div>
    <p style={{ margin: 0 }}>{tool.detail}</p>
    <section><h3 className="adm-section-title">Permissions</h3><KeyValue items={[
      ["Reads", "Only the records of the person asking, in LifestyleOS"],
      ["Writes", "Nothing. No tool of Michael's can"],
      ["Approval", `${KIND[tool.kind].policy}. ${KIND[tool.kind].why}`],
      ["Checked by", "The person's own session and plan, on every call"],
    ]} /></section>
    <section><h3 className="adm-section-title">What the model is told</h3><p className="adm-ink2" style={{ margin: 0, fontSize: 13 }}>{tool.description}</p></section>
    <section><h3 className="adm-section-title">Arguments it may send</h3><pre className="adm-code" tabIndex={0} aria-label="JSON schema of the arguments">{JSON.stringify(tool.parameters, null, 2)}</pre></section>
    <section><h3 className="adm-section-title">Latest runs, {rangeLabel.toLowerCase()}</h3>
      {runs.length === 0 ? <p className="adm-muted" style={{ margin: 0 }}>None in this period.</p> : <ul className="adm-bars-list">{runs.map((run) => <li key={run.id}><span>{formatDateTime(run.recordedAt)}</span><span className="adm-row" style={{ gap: 8 }}><Badge tone={STATUS[run.status]?.tone}>{STATUS[run.status]?.label ?? run.status}</Badge><span className="adm-num adm-muted">{formatDuration(run.durationMs)}</span></span></li>)}</ul>}
      <p className="adm-help" style={{ marginTop: 8 }}>Arguments, results and who asked are never shown. Arguments and results are not stored at all.</p>
    </section>
  </UrlDrawer>;
}

export function ToolRunsTable({ rows, pagination, labels, now }: { rows: ToolRunRow[]; pagination: DataTablePagination; labels: Record<string, string>; now: string }) {
  const at = useMemo(() => new Date(now), [now]);
  const columns = useMemo<ColumnDef<ToolRunRow, unknown>[]>(() => [
    { id: "when", enableSorting: false, header: "When", cell: ({ row }) => <span title={formatDateTime(row.original.recordedAt)}>{formatRelative(row.original.recordedAt, at)}</span> },
    { id: "tool", enableSorting: false, header: "Tool", cell: ({ row }) => labels[row.original.tool] ?? row.original.tool },
    { id: "status", enableSorting: false, header: "Result", cell: ({ row }) => <Badge tone={STATUS[row.original.status]?.tone}>{STATUS[row.original.status]?.label ?? row.original.status}</Badge> },
    { id: "arguments", enableSorting: false, header: "Arguments", meta: { hideSm: true }, cell: () => <span className="adm-muted">Not stored</span> },
    { id: "time", enableSorting: false, header: "Took", meta: { align: "right" }, cell: ({ row }) => formatDuration(row.original.durationMs) },
  ], [at, labels]);
  return <DataTable label="Tool runs" columns={columns} data={rows} getRowId={(row) => row.id} pagination={pagination}
    toolbar={<><UrlSelect param="name" label="Tool" options={Object.entries(labels).map(([value, label]) => ({ value, label }))} /><UrlSelect param="status" label="Result" options={Object.entries(STATUS).map(([value, item]) => ({ value, label: item.label }))} /></>}
    empty={{ title: "No tool ran in this period", body: "Runs appear here as people ask Michael about their day." }} />;
}
