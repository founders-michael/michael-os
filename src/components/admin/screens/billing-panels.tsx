"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { Check, Copy, Pause, Pencil, Play, Plus, RotateCcw, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { DataTable, type DataTablePagination } from "@/components/admin/ui/data-table";
import { BarSeries, Donut } from "@/components/admin/ui/charts";
import { UrlDrawer } from "@/components/admin/ui/drawer";
import { CheckField, SelectField, TextArea, TextField } from "@/components/admin/ui/fields";
import { UrlSearch, UrlSelect } from "@/components/admin/ui/filters";
import { Guarded } from "@/components/admin/ui/locked";
import { Badge, Callout, KeyValue, type Tone } from "@/components/admin/ui/primitives";
import { SampleConfirm } from "@/components/admin/screens/sample-ui";
import { formatDate, formatDateTime, formatInr, formatInrCompact, formatNumber, formatPercent } from "@/lib/admin/format";
import { annualSaving, couponProblem, GST_RATE, gstSplit, PAYMENT_STATUSES, REFUND_STATUSES, SUBSCRIPTION_STATUSES, type BillingPlan, type Coupon, type Payment, type PaymentStatus, type Refund, type RefundStatus, type Subscriber, type SubscriptionStatus } from "@/lib/admin/revenue-model";

const SUB_TONE: Record<SubscriptionStatus, Tone> = { active: "ok", trialing: "info", past_due: "bad", cancelling: "warn" };
const PAY_TONE: Record<PaymentStatus, Tone> = { paid: "ok", failed: "bad", refunded: "info", pending: "neutral" };
const REFUND_TONE: Record<RefundStatus, Tone> = { pending: "warn", approved: "ok", rejected: "neutral", escalated: "brand" };
const rupees = (value: number) => formatInrCompact(value);
const entries = (record: Record<string, string>) => Object.entries(record).map(([value, label]) => ({ value, label }));

export function MrrByPlan({ series, summary }: { series: Array<{ label: string; plus: number; pro: number; annual: number }>; summary: string }) {
  return <BarSeries data={series} xKey="label" stacked format={rupees} summary={summary} height={260} series={[{ key: "plus", label: "Plus" }, { key: "pro", label: "Pro" }, { key: "annual", label: "Yearly" }]} />;
}
export function MethodsDonut({ data }: { data: Array<{ label: string; value: number }> }) {
  return <Donut data={data} summary={data.map((row) => `${row.label}: ${row.value} of 100 payments`).join("; ")} centre={{ value: "100", label: "payments" }} />;
}
export function SubscribersDonut({ data }: { data: Array<{ label: string; value: number }> }) {
  return <Donut data={data} summary={data.map((row) => `${row.label}: ${formatNumber(row.value)}`).join("; ")} centre={{ value: formatNumber(data.reduce((sum, row) => sum + row.value, 0)), label: "paying" }} />;
}

type PlanForm = { monthlyInr: string; annualInr: string; trialDays: string; description: string; available: boolean };

/** Someone who may change plans publishes; anyone else who can see them proposes the same change. */
export function PlanCards({ plans, canChange }: { plans: BillingPlan[]; canChange: boolean }) {
  const [rows, setRows] = useState(plans);
  const [editing, setEditing] = useState<BillingPlan | null>(null);
  const [form, setForm] = useState<PlanForm | null>(null);
  const [proposed, setProposed] = useState<string[]>([]);
  const open = (plan: BillingPlan) => { setEditing(plan); setForm({ monthlyInr: String(plan.monthlyInr), annualInr: String(plan.annualInr), trialDays: String(plan.trialDays), description: plan.description, available: plan.available }); };
  const monthly = Number(form?.monthlyInr), annual = Number(form?.annualInr), trial = Number(form?.trialDays);
  return <>
    <div className="adm-grid adm-grid-3">{rows.map((plan) => <article key={plan.key} className="adm-card adm-feature" data-off={!plan.available || undefined} aria-labelledby={`plan-${plan.key}`}>
      <div className="adm-between"><h3 id={`plan-${plan.key}`}>{plan.name}</h3><span className="adm-row" style={{ gap: 6 }}>{proposed.includes(plan.key) && <Badge tone="brand">Change proposed</Badge>}<Badge tone={plan.available ? "ok" : "warn"} dot>{plan.available ? "On sale" : "Hidden"}</Badge></span></div>
      <div><strong className="adm-num" style={{ fontSize: 22, fontWeight: 600 }}>{formatInr(plan.monthlyInr)}</strong><span className="adm-muted"> a month</span></div>
      <p className="adm-muted">{plan.monthlyInr === 0 ? "No payment needed" : <>{formatInr(plan.annualInr)} a year, {formatPercent(annualSaving(plan.monthlyInr, plan.annualInr), 0)} less. Both include {GST_RATE * 100}% GST.</>}</p>
      <p>{plan.description}</p>
      <ul className="adm-bars-list">{plan.includes.map((line) => <li key={line} style={{ justifyContent: "flex-start", gap: 8 }}><Check size={14} className="adm-matrix-yes" aria-hidden="true" style={{ flex: "none", marginTop: 3 }} />{line}</li>)}</ul>
      <div className="adm-between" style={{ marginTop: "auto" }}><span className="adm-muted" style={{ fontSize: 12.5 }}>{formatNumber(plan.subscribers)} people{plan.trialDays ? ` · ${plan.trialDays}-day trial` : ""}</span>
        <button type="button" className="adm-btn adm-btn-sm" onClick={() => open(plan)} aria-label={`${canChange ? "Edit" : "Propose a change to"} ${plan.name}`}><Pencil aria-hidden="true" />{canChange ? "Edit" : "Propose a change"}</button></div>
    </article>)}</div>
    {editing && form && <SampleConfirm open wide onOpenChange={(next) => { if (!next) setEditing(null); }} title={`${canChange ? "Change" : "Propose a change to"} ${editing.name}`} confirmLabel={canChange ? "Publish price" : "Send proposal"} done={canChange ? "No price changed." : "No proposal was sent."}
      description={canChange ? "New subscribers pay the new price. People already subscribed keep theirs until they are told and agree." : "Changing plans needs billing.plans. Your change would go to someone who holds it."}
      onDone={() => {
        if (!(monthly >= 0 && annual >= 0) || !Number.isInteger(trial) || trial < 0 || trial > 60) return "Prices are rupees; a trial is 0 to 60 days.";
        if (!form.description.trim()) return "Write a description.";
        if (canChange) setRows(rows.map((row) => (row.key === editing.key ? { ...row, monthlyInr: monthly, annualInr: annual, trialDays: trial, description: form.description.trim(), available: form.available } : row)));
        else setProposed([...new Set([...proposed, editing.key])]);
      }}>
      <div className="adm-grid adm-grid-3" style={{ gap: 12 }}>
        <TextField label="₹ a month, with GST" value={form.monthlyInr} onChange={(monthlyInr) => setForm({ ...form, monthlyInr })} disabled={editing.key === "free"} help={monthly > 0 ? `${formatInr(gstSplit(monthly, true).taxable, { decimals: true })} + ${formatInr(gstSplit(monthly, true).gst, { decimals: true })} GST` : undefined} />
        <TextField label="₹ a year, with GST" value={form.annualInr} onChange={(annualInr) => setForm({ ...form, annualInr })} disabled={editing.key === "free"} help={annualSaving(monthly, annual) > 0 ? `${formatPercent(annualSaving(monthly, annual), 0)} less than monthly` : undefined} />
        <TextField label="Trial days" value={form.trialDays} onChange={(trialDays) => setForm({ ...form, trialDays })} disabled={editing.key === "free"} />
      </div>
      <TextArea label="Description" value={form.description} onChange={(description) => setForm({ ...form, description })} rows={2} maxLength={160} />
      <CheckField label="On sale" help="Hidden keeps it for people who have it." checked={form.available} disabled={editing.key === "free"} onChange={(available) => setForm({ ...form, available })} />
    </SampleConfirm>}
  </>;
}

export function SubscribersTable({ rows, pagination, canManage }: { rows: Subscriber[]; pagination: DataTablePagination; canManage: boolean }) {
  const [ending, setEnding] = useState<Record<string, boolean>>({});
  const [target, setTarget] = useState<Subscriber | null>(null);
  const statusOf = (row: Subscriber): SubscriptionStatus => (row.id in ending ? (ending[row.id] ? "cancelling" : "active") : row.status);
  const columns: ColumnDef<Subscriber, unknown>[] = [
    { id: "name", enableSorting: false, header: "Subscriber", cell: ({ row }) => <span className="adm-cell-main"><strong>{row.original.name}</strong><span className="adm-muted" style={{ fontSize: 12 }}>{row.original.email}</span></span> },
    { id: "plan", enableSorting: false, header: "Plan", cell: ({ row }) => `${row.original.plan === "plus" ? "Plus" : "Pro"}, ${row.original.cycle === "annual" ? "yearly" : "monthly"}` },
    { id: "status", enableSorting: false, header: "Status", cell: ({ row }) => <Badge tone={SUB_TONE[statusOf(row.original)]} dot>{SUBSCRIPTION_STATUSES[statusOf(row.original)]}</Badge> },
    { id: "amount", enableSorting: false, header: "Pays", meta: { align: "right" }, cell: ({ row }) => formatInr(row.original.amountInr) },
    { id: "since", enableSorting: false, header: "Since", meta: { hideSm: true }, cell: ({ row }) => formatDate(row.original.since) },
    { id: "renews", enableSorting: false, header: "Next date", meta: { hideSm: true }, cell: ({ row }) => formatDate(row.original.renewsAt) },
    { id: "actions", enableSorting: false, header: () => <span className="adm-sr">Actions</span>, cell: ({ row }) => <Guarded allowed={canManage} permission="billing.refund" label={statusOf(row.original) === "cancelling" ? "Keep" : "Cancel"}>
      <button type="button" className="adm-btn adm-btn-sm" onClick={() => setTarget(row.original)} aria-label={`${statusOf(row.original) === "cancelling" ? "Keep" : "Cancel"} the subscription of ${row.original.name}`}>{statusOf(row.original) === "cancelling" ? "Keep" : "Cancel"}</button></Guarded> },
  ];
  const stopping = target && statusOf(target) !== "cancelling";
  return <>
    <DataTable label="Subscribers" columns={columns} data={rows} getRowId={(row) => row.id} pagination={pagination} toolbar={<><UrlSearch label="Search subscribers" placeholder="Name or email" /><UrlSelect param="status" label="Status" options={entries(SUBSCRIPTION_STATUSES)} /><UrlSelect param="plan" label="Plan" options={[{ value: "plus", label: "Plus" }, { value: "pro", label: "Pro" }]} /></>} empty={{ title: "No subscriber matches" }} />
    {target && <SampleConfirm open onOpenChange={(next) => { if (!next) setTarget(null); }} title={stopping ? `Cancel ${target.name}'s plan` : `Keep ${target.name}'s plan`} tone={stopping ? "danger" : "primary"} confirmLabel={stopping ? "Cancel at period end" : "Keep plan"} done={stopping ? "No subscription was cancelled." : "No subscription was changed."}
      consequences={stopping ? [`They keep the plan until ${formatDate(target.renewsAt)}, which is paid for`, "Then they move to Free; nothing they saved is deleted", "No refund is made by this"] : ["It renews as before"]}
      onDone={() => { setEnding({ ...ending, [target.id]: Boolean(stopping) }); }} />}
  </>;
}

export function PaymentsTable({ rows, pagination, hrefFor }: { rows: Payment[]; pagination: DataTablePagination; hrefFor: Record<string, string> }) {
  const columns = useMemo<ColumnDef<Payment, unknown>[]>(() => [
    { id: "invoice", enableSorting: false, header: "Invoice", cell: ({ row }) => <Link className="adm-mono" href={hrefFor[row.original.id]!} scroll={false}>{row.original.invoice}</Link> },
    { id: "who", enableSorting: false, header: "Subscriber", cell: ({ row }) => <span className="adm-cell-main"><span>{row.original.subscriber}</span><span className="adm-muted" style={{ fontSize: 12 }}>{row.original.plan}</span></span> },
    { id: "amount", enableSorting: false, header: "Amount", meta: { align: "right" }, cell: ({ row }) => formatInr(row.original.amountInr) },
    { id: "method", enableSorting: false, header: "Method", meta: { hideSm: true }, cell: ({ row }) => row.original.method },
    { id: "status", enableSorting: false, header: "Status", cell: ({ row }) => <Badge tone={PAY_TONE[row.original.status]} dot title={row.original.failure ?? undefined}>{PAYMENT_STATUSES[row.original.status]}</Badge> },
    { id: "at", enableSorting: false, header: "When", meta: { hideSm: true }, cell: ({ row }) => formatDateTime(row.original.at) },
  ], [hrefFor]);
  return <DataTable label="Transactions" columns={columns} data={rows} getRowId={(row) => row.id} pagination={pagination} toolbar={<><UrlSearch label="Search transactions" placeholder="Name or invoice" /><UrlSelect param="status" label="Status" options={entries(PAYMENT_STATUSES)} /><UrlSelect param="method" label="Method" options={["UPI", "Card", "Net banking", "Wallet"].map((value) => ({ value, label: value }))} /></>} empty={{ title: "No transaction matches" }} />;
}

export function PaymentDrawer({ payment, canRefund }: { payment: Payment; canRefund: boolean }) {
  const [dialog, setDialog] = useState<"retry" | "refund" | null>(null);
  const [state, setState] = useState<"retried" | "requested" | null>(null);
  const gst = gstSplit(payment.amountInr, payment.intraState);
  return <UrlDrawer param="payment" title={<span className="adm-mono">{payment.invoice}</span>} description={`${payment.subscriber} · ${formatDateTime(payment.at)}`}
    footer={payment.status === "failed" ? <Guarded allowed={canRefund} permission="billing.refund" label="Retry payment"><button type="button" className="adm-btn adm-btn-primary" disabled={state === "retried"} onClick={() => setDialog("retry")}><RotateCcw aria-hidden="true" />{state === "retried" ? "Retry shown" : "Retry payment"}</button></Guarded>
      : payment.status === "paid" ? <button type="button" className="adm-btn" disabled={state === "requested"} onClick={() => setDialog("refund")}><Undo2 aria-hidden="true" />{state === "requested" ? "Request shown" : "Request a refund"}</button> : undefined}>
    <div className="adm-row" style={{ gap: 8 }}><Badge tone={PAY_TONE[payment.status]} dot>{PAYMENT_STATUSES[payment.status]}</Badge>{payment.failure && <span>{payment.failure}</span>}</div>
    <KeyValue items={[["Plan", payment.plan], ["Method", payment.method], ["Billed in", payment.state], ["Account", payment.email]]} />
    <section><h3 className="adm-section-title">What was charged</h3><KeyValue items={[
      ["Before tax", <span key="t" className="adm-num">{formatInr(gst.taxable, { decimals: true })}</span>],
      ...(payment.intraState ? [["CGST 9%", <span key="c" className="adm-num">{formatInr(gst.cgst, { decimals: true })}</span>] as const, ["SGST 9%", <span key="s" className="adm-num">{formatInr(gst.sgst, { decimals: true })}</span>] as const] : [["IGST 18%", <span key="i" className="adm-num">{formatInr(gst.igst, { decimals: true })}</span>] as const]),
      ["Total", <strong key="a" className="adm-num">{formatInr(gst.total, { decimals: true })}</strong>],
    ]} /><p className="adm-help" style={{ marginTop: 8 }}>{payment.intraState ? "Same state as the seller, so GST is split in two." : "Another state, so GST is integrated."}</p></section>
    <Callout tone="neutral">Card numbers, UPI ids and bank details stay with the payment gateway. This console will never hold or show them.</Callout>
    <SampleConfirm open={dialog === "retry"} onOpenChange={(open) => setDialog(open ? "retry" : null)} title="Retry this payment" confirmLabel="Retry" done="Nobody was charged." consequences={[`${payment.subscriber} would be asked for ${formatInr(payment.amountInr)} again by ${payment.method}`, "They can refuse it; the plan waits three days"]} onDone={() => setState("retried")} />
    <SampleConfirm open={dialog === "refund"} onOpenChange={(open) => setDialog(open ? "refund" : null)} title="Request a refund" confirmLabel="Send request" done="No request was sent." consequences={[`${formatInr(payment.amountInr)} back to the way it was paid`, "Someone with billing.refund decides, never the person who asked"]} onDone={() => setState("requested")} />
  </UrlDrawer>;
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
