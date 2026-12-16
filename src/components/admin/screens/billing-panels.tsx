"use client";

import { useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Copy, Pause, Play, Plus } from "lucide-react";
import { toast } from "sonner";
import { DataTable } from "@/components/admin/ui/data-table";
import { Donut } from "@/components/admin/ui/charts";
import { SelectField, TextField } from "@/components/admin/ui/fields";
import { Guarded } from "@/components/admin/ui/locked";
import { Badge, type Tone } from "@/components/admin/ui/primitives";
import { SampleConfirm } from "@/components/admin/screens/sample-ui";
import { formatDate, formatInr, formatNumber } from "@/lib/admin/format";
import { couponProblem, REFUND_STATUSES, type Coupon, type Refund, type RefundStatus } from "@/lib/admin/revenue-model";

/**
 * Billing's charts, and the two sections still on sample data: coupons (Razorpay subscriptions take an offer id,
 * not wired yet) and refund requests (refunds are made in the Razorpay Dashboard for now). Plans, subscribers and
 * payments are real: `billing-plans.tsx`.
 */

const REFUND_TONE: Record<RefundStatus, Tone> = { pending: "warn", approved: "ok", rejected: "neutral", escalated: "brand" };

export function MethodsDonut({ data }: { data: Array<{ label: string; value: number }> }) {
  const total = data.reduce((sum, row) => sum + row.value, 0);
  return <Donut data={data} summary={data.map((row) => `${row.label}: ${formatNumber(row.value)} of ${formatNumber(total)} payments`).join("; ") || "No payments in this period"} centre={{ value: formatNumber(total), label: "payments" }} />;
}
export function SubscribersDonut({ data, centreLabel = "people" }: { data: Array<{ label: string; value: number }>; centreLabel?: string }) {
  return <Donut data={data} summary={data.map((row) => `${row.label}: ${formatNumber(row.value)}`).join("; ")} centre={{ value: formatNumber(data.reduce((sum, row) => sum + row.value, 0)), label: centreLabel }} />;
}

export function CouponsPanel({ coupons, canManage, now }: { coupons: Coupon[]; canManage: boolean; now: string }) {
  const [rows, setRows] = useState(coupons);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ code: "", kind: "percent" as "percent" | "flat", value: "20", limit: "", expiresAt: "" });
  const at = new Date(now);
  const stateOf = (row: Coupon): { label: string; tone: Tone } => (row.expiresAt && new Date(row.expiresAt) < at ? { label: "Ended", tone: "neutral" } : row.paused ? { label: "Paused", tone: "warn" } : row.limit !== null && row.redeemed >= row.limit ? { label: "Used up", tone: "neutral" } : { label: "Live", tone: "ok" });
  const columns: ColumnDef<Coupon, unknown>[] = [
    { id: "code", accessorKey: "code", header: "Code", cell: ({ row }) => <span className="adm-row" style={{ gap: 4, flexWrap: "nowrap" }}><strong className="adm-mono">{row.original.code}</strong><button type="button" className="adm-btn adm-btn-ghost adm-btn-sm adm-btn-icon" aria-label={`Copy ${row.original.code}`} onClick={async () => { await navigator.clipboard.writeText(row.original.code); toast.success("Copied."); }}><Copy aria-hidden="true" /></button></span> },
    { id: "value", enableSorting: false, header: "Discount", cell: ({ row }) => (row.original.kind === "percent" ? `${row.original.value}% off` : `${formatInr(row.original.value)} off`) },
    { id: "redeemed", accessorKey: "redeemed", header: "Used", meta: { align: "right" }, cell: ({ row }) => `${formatNumber(row.original.redeemed)}${row.original.limit !== null ? ` of ${formatNumber(row.original.limit)}` : ""}` },
    { id: "ends", enableSorting: false, header: "Ends", meta: { hideSm: true }, cell: ({ row }) => (row.original.expiresAt ? formatDate(row.original.expiresAt) : "No end date") },
    { id: "state", enableSorting: false, header: "State", cell: ({ row }) => <Badge tone={stateOf(row.original).tone} dot>{stateOf(row.original).label}</Badge> },
    { id: "actions", enableSorting: false, header: () => <span className="adm-sr">Actions</span>, cell: ({ row }) => (stateOf(row.original).label === "Ended" ? null : <Guarded allowed={canManage} permission="billing.plans" label={row.original.paused ? "Resume" : "Pause"}><button type="button" className="adm-btn adm-btn-sm" aria-label={`${row.original.paused ? "Resume" : "Pause"} ${row.original.code}`} onClick={() => { setRows(rows.map((item) => (item.code === row.original.code ? { ...item, paused: !item.paused } : item))); toast.info(`Sample only. ${row.original.code} was not changed anywhere.`); }}>{row.original.paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}{row.original.paused ? "Resume" : "Pause"}</button></Guarded>) },
  ];
  return <>
    <DataTable label="Coupons" columns={columns} data={rows} getRowId={(row) => row.code} toolbar={<Guarded allowed={canManage} permission="billing.plans" label="New coupon"><button type="button" className="adm-btn adm-btn-primary adm-btn-sm" onClick={() => setCreating(true)}><Plus aria-hidden="true" />New coupon</button></Guarded>} />
    <SampleConfirm open={creating} onOpenChange={setCreating} title="New coupon" confirmLabel="Create" done="No coupon was created at a gateway." onDone={() => {
      const draft = { code: form.code.trim().toUpperCase(), kind: form.kind, value: Number(form.value), limit: form.limit.trim() ? Number(form.limit) : null, expiresAt: form.expiresAt ? new Date(`${form.expiresAt}T23:59:00+05:30`).toISOString() : null };
      const problem = couponProblem(draft, rows.map((row) => row.code), at);
      if (problem) return problem;
      setRows([{ ...draft, redeemed: 0, paused: false }, ...rows]);
      setForm({ code: "", kind: "percent", value: "20", limit: "", expiresAt: "" });
    }}>
      <div className="adm-grid adm-grid-2" style={{ gap: 12 }}>
        <TextField label="Code" mono value={form.code} onChange={(code) => setForm({ ...form, code: code.toUpperCase() })} maxLength={16} placeholder="NEWYEAR27" autoComplete="off" />
        <SelectField label="Kind" value={form.kind} onChange={(kind) => setForm({ ...form, kind: kind as "percent" | "flat" })} options={[{ value: "percent", label: "Percentage off" }, { value: "flat", label: "Rupees off" }]} />
        <TextField label={form.kind === "percent" ? "Percent" : "Rupees"} value={form.value} onChange={(value) => setForm({ ...form, value })} />
        <TextField label="Most uses" value={form.limit} onChange={(limit) => setForm({ ...form, limit })} placeholder="No limit" />
        <TextField label="Last day" value={form.expiresAt} onChange={(expiresAt) => setForm({ ...form, expiresAt })} placeholder="2027-01-31" help="Year-month-day, until midnight IST. Empty: no end." />
      </div>
    </SampleConfirm>
  </>;
}

export function RefundsTable({ refunds, canDecide }: { refunds: Refund[]; canDecide: boolean }) {
  const [rows, setRows] = useState(refunds);
  const [target, setTarget] = useState<{ row: Refund; to: Exclude<RefundStatus, "pending"> } | null>(null);
  const columns: ColumnDef<Refund, unknown>[] = [
    { id: "invoice", enableSorting: false, header: "Invoice", cell: ({ row }) => <span className="adm-cell-main"><span className="adm-mono">{row.original.invoice}</span><span className="adm-muted" style={{ fontSize: 12 }}>{row.original.subscriber}</span></span> },
    { id: "amount", accessorKey: "amountInr", header: "Amount", meta: { align: "right" }, cell: ({ row }) => formatInr(row.original.amountInr) },
    { id: "reason", enableSorting: false, header: "Reason", cell: ({ row }) => row.original.reason },
    { id: "by", enableSorting: false, header: "Asked by", meta: { hideSm: true }, cell: ({ row }) => `${row.original.requestedBy}, ${formatDate(row.original.requestedAt)}` },
    { id: "status", enableSorting: false, header: "Status", cell: ({ row }) => <Badge tone={REFUND_TONE[row.original.status]} dot>{REFUND_STATUSES[row.original.status]}</Badge> },
    { id: "actions", enableSorting: false, header: () => <span className="adm-sr">Actions</span>, cell: ({ row }) => {
      const item = row.original;
      if (item.status !== "pending") return null;
      return <span className="adm-row" style={{ gap: 6, flexWrap: "nowrap" }}>{canDecide ? <>
        <button type="button" className="adm-btn adm-btn-sm" aria-label={`Approve the refund of ${item.invoice}`} onClick={() => setTarget({ row: item, to: "approved" })}>Approve</button>
        <button type="button" className="adm-btn adm-btn-ghost adm-btn-sm" aria-label={`Reject the refund of ${item.invoice}`} onClick={() => setTarget({ row: item, to: "rejected" })}>Reject</button>
      </> : <button type="button" className="adm-btn adm-btn-sm" aria-label={`Escalate the refund of ${item.invoice}`} onClick={() => setTarget({ row: item, to: "escalated" })}>Escalate to Finance</button>}</span>;
    } },
  ];
  const words = target && { approved: { title: "Approve this refund", label: "Approve", lines: [`${formatInr(target.row.amountInr)} goes back the way it was paid, in 5 to 7 working days`, "The plan ends today"] }, rejected: { title: "Reject this refund", label: "Reject", lines: ["The person is told, with your reason", "They can ask support again"] }, escalated: { title: "Escalate to Finance", label: "Escalate", lines: ["Someone with billing.refund decides", "You cannot approve it yourself: your role does not include it"] } }[target.to];
  return <>
    <DataTable label="Refunds" columns={columns} data={rows} getRowId={(row) => row.id} />
    {target && words && <SampleConfirm open onOpenChange={(next) => { if (!next) setTarget(null); }} title={words.title} tone={target.to === "approved" ? "danger" : "primary"} confirmLabel={words.label} consequences={words.lines} done={target.to === "approved" ? "No money moved." : "Nobody was told."} onDone={() => { setRows(rows.map((row) => (row.id === target.row.id ? { ...row, status: target.to } : row))); }} />}
  </>;
}
