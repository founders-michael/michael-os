"use client";

import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Ban, BadgeCheck, CheckCheck } from "lucide-react";
import { toast } from "sonner";
import { LineTrend } from "@/components/admin/ui/charts";
import { DataTable } from "@/components/admin/ui/data-table";
import { CheckField, TextField } from "@/components/admin/ui/fields";
import { Guarded } from "@/components/admin/ui/locked";
import { Badge, Callout, type Tone } from "@/components/admin/ui/primitives";
import { SampleConfirm } from "@/components/admin/screens/sample-ui";
import { formatDate, formatInr, formatNumber, formatPercent } from "@/lib/admin/format";
import { approvableRewards, referralRulesProblem, type FlaggedReferrer, type Payout, type ReferralRules, type Referrer, type Reward } from "@/lib/admin/revenue-model";

export function ReferralGrowth({ series, summary }: { series: Array<{ label: string; joined: number; paid: number }>; summary: string }) {
  return <LineTrend data={series} xKey="label" summary={summary} height={250} series={[{ key: "joined", label: "Joined with a code" }, { key: "paid", label: "Went on to pay" }]} />;
}

export function ReferrersTable({ rows }: { rows: Referrer[] }) {
  const columns = useMemo<ColumnDef<Referrer, unknown>[]>(() => [
    { id: "name", accessorKey: "name", header: "Person", cell: ({ row }) => <span className="adm-row" style={{ gap: 8 }}>{row.original.name}{row.original.flagged && <Badge tone="warn">Being checked</Badge>}</span> },
    { id: "joined", accessorKey: "joined", header: "Joined", meta: { align: "right" }, cell: ({ row }) => formatNumber(row.original.joined) },
    { id: "paid", accessorKey: "paid", header: "Paid", meta: { align: "right" }, cell: ({ row }) => formatNumber(row.original.paid) },
    { id: "rate", accessorFn: (row) => (row.joined ? row.paid / row.joined : 0), header: "Rate", meta: { align: "right", hideSm: true }, cell: ({ row }) => formatPercent(row.original.joined ? row.original.paid / row.original.joined : null, 0) },
    { id: "earned", accessorKey: "earnedInr", header: "Earned", meta: { align: "right" }, cell: ({ row }) => formatInr(row.original.earnedInr) },
  ], []);
  return <DataTable label="Top referrers" columns={columns} data={rows} getRowId={(row) => row.id} />;
}

const REWARD_STATE: Record<Reward["status"], { label: string; tone: Tone }> = { pending: { label: "Waiting", tone: "warn" }, approved: { label: "Approved", tone: "ok" }, held: { label: "Held", tone: "bad" } };

/** Rewards past the hold period. Flagged ones cannot be ticked, and bulk approval leaves them out even if they were. */
export function RewardsTable({ rewards, canApprove }: { rewards: Reward[]; canApprove: boolean }) {
  const [rows, setRows] = useState(rewards);
  const [batch, setBatch] = useState<{ rows: Reward[]; clear: () => void } | null>(null);
  const plan = batch ? approvableRewards(batch.rows) : null;
  const columns: ColumnDef<Reward, unknown>[] = [
    { id: "name", accessorKey: "referrer", header: "Person", cell: ({ row }) => row.original.referrer },
    { id: "people", accessorKey: "joinedPeople", header: "Friends who paid", meta: { align: "right" }, cell: ({ row }) => formatNumber(row.original.joinedPeople) },
    { id: "amount", accessorKey: "amountInr", header: "Reward", meta: { align: "right" }, cell: ({ row }) => formatInr(row.original.amountInr) },
    { id: "since", accessorKey: "since", header: "Earned", meta: { hideSm: true }, cell: ({ row }) => formatDate(row.original.since) },
    { id: "status", enableSorting: false, header: "Status", cell: ({ row }) => <Badge tone={REWARD_STATE[row.original.status].tone} dot title={row.original.flagged ? "Flagged: decide it on Fraud checks" : undefined}>{REWARD_STATE[row.original.status].label}</Badge> },
  ];
  return <>
    <DataTable label="Rewards" columns={columns} data={rows} getRowId={(row) => row.id} selectable={canApprove} canSelect={(row) => row.status === "pending" && !row.flagged}
      toolbar={canApprove ? <button type="button" className="adm-btn adm-btn-sm" disabled={!rows.some((row) => row.status === "pending")} onClick={() => setBatch({ rows, clear: () => undefined })}><CheckCheck aria-hidden="true" />Approve all that can be</button> : <Guarded allowed={false} permission="billing.refund" label="Approve rewards"><span /></Guarded>}
      bulkActions={(selected, clear) => <button type="button" className="adm-btn adm-btn-primary adm-btn-sm" onClick={() => setBatch({ rows: selected, clear })}>Approve selected</button>} />
    {batch && plan && <SampleConfirm open onOpenChange={(open) => { if (!open) setBatch(null); }} title={`Approve ${plan.approve.length} ${plan.approve.length === 1 ? "reward" : "rewards"}`} confirmLabel="Approve" done="No reward was paid."
      consequences={[`${formatInr(plan.totalInr)} goes into the next payout`, ...(plan.skipped ? [`${plan.skipped} left out: flagged, held or already approved`] : [])]}
      onDone={() => {
        if (plan.approve.length === 0) return "None of these can be approved.";
        const ids = new Set(plan.approve.map((row) => row.id));
        setRows(rows.map((row) => (ids.has(row.id) ? { ...row, status: "approved" } : row)));
        batch.clear();
      }} />}
  </>;
}

const FLAG: Record<FlaggedReferrer["status"], { label: string; tone: Tone }> = { review: { label: "To check", tone: "warn" }, cleared: { label: "Cleared", tone: "ok" }, blocked: { label: "Blocked", tone: "bad" } };

export function FlaggedReferrers({ people, canDecide }: { people: FlaggedReferrer[]; canDecide: boolean }) {
  const [rows, setRows] = useState(people);
  const [target, setTarget] = useState<{ row: FlaggedReferrer; to: "cleared" | "blocked" } | null>(null);
  return <>
    <ul className="adm-list">{rows.map((row) => <li key={row.id} style={{ flexWrap: "wrap" }}>
      <span className="adm-list-main" style={{ flexBasis: 220 }}><strong style={{ fontWeight: 500 }}>{row.name}</strong><span>{row.signals.join(", ")} · {row.joined} joined · {formatInr(row.heldInr)} held</span></span>
      <Badge tone={FLAG[row.status].tone} dot>{FLAG[row.status].label}</Badge>
      {row.status === "review" && <Guarded allowed={canDecide} permission="billing.refund" label="Decide"><span className="adm-row" style={{ gap: 6 }}>
        <button type="button" className="adm-btn adm-btn-sm" aria-label={`Clear ${row.name}`} onClick={() => setTarget({ row, to: "cleared" })}><BadgeCheck aria-hidden="true" />Clear</button>
        <button type="button" className="adm-btn adm-btn-sm" aria-label={`Block ${row.name}`} onClick={() => setTarget({ row, to: "blocked" })}><Ban aria-hidden="true" />Block</button>
      </span></Guarded>}
    </li>)}</ul>
    {target && <SampleConfirm open onOpenChange={(open) => { if (!open) setTarget(null); }} title={`${target.to === "cleared" ? "Clear" : "Block"} ${target.row.name}`} tone={target.to === "blocked" ? "danger" : "primary"} confirmLabel={target.to === "cleared" ? "Clear" : "Block"} phrase={target.to === "blocked" ? "BLOCK REFERRER" : undefined} done="Nobody was cleared or blocked."
      consequences={target.to === "cleared" ? [`${formatInr(target.row.heldInr)} can be approved`, "The same signals will flag them again if they repeat"] : ["Their code stops working", `${formatInr(target.row.heldInr)} is not paid`, "Their LifestyleOS account is not touched, and neither are their friends'"]}
      onDone={() => { setRows(rows.map((row) => (row.id === target.row.id ? { ...row, status: target.to } : row))); }} />}
  </>;
}

const PAYOUT: Record<Payout["status"], { label: string; tone: Tone }> = { paid: { label: "Paid", tone: "ok" }, processing: { label: "Processing", tone: "info" }, failed: { label: "Failed", tone: "bad" } };

export function PayoutsTable({ rows }: { rows: Payout[] }) {
  const columns = useMemo<ColumnDef<Payout, unknown>[]>(() => [
    { id: "batch", accessorKey: "batch", header: "Payout", cell: ({ row }) => row.original.batch },
    { id: "people", accessorKey: "people", header: "People", meta: { align: "right" }, cell: ({ row }) => formatNumber(row.original.people) },
    { id: "amount", accessorKey: "amountInr", header: "Amount", meta: { align: "right" }, cell: ({ row }) => formatInr(row.original.amountInr) },
    { id: "method", enableSorting: false, header: "As", meta: { hideSm: true }, cell: ({ row }) => row.original.method },
    { id: "at", accessorKey: "at", header: "Date", meta: { hideSm: true }, cell: ({ row }) => formatDate(row.original.at) },
    { id: "status", enableSorting: false, header: "Status", cell: ({ row }) => <Badge tone={PAYOUT[row.original.status].tone} dot>{PAYOUT[row.original.status].label}</Badge> },
  ], []);
  return <DataTable label="Payouts" columns={columns} data={rows} getRowId={(row) => row.id} />;
}

const NUMBERS = [
  { key: "referrerInr", label: "Reward for the person who invites, in rupees", help: "Paid once per friend who pays." },
  { key: "friendDiscountPercent", label: "Discount for the friend, percent", help: "Off their first payment." },
  { key: "holdDays", label: "Hold, in days", help: "Longer than the refund window, so nobody is rewarded for a payment that went back." },
  { key: "monthlyCapInr", label: "Most one person can earn in a month, in rupees", help: "Above this, friends still get their discount." },
  { key: "minimumPayoutInr", label: "Smallest payout, in rupees", help: "Less than this waits for the next one." },
] as const;

export function ReferralRulesForm({ rules, canChange }: { rules: ReferralRules; canChange: boolean }) {
  const [live, setLive] = useState(rules);
  const textOf = (from: ReferralRules) => Object.fromEntries(NUMBERS.map((field) => [field.key, String(from[field.key])])) as Record<(typeof NUMBERS)[number]["key"], string>;
  const [text, setText] = useState(() => textOf(rules));
  const [enabled, setEnabled] = useState(rules.enabled);
  const [open, setOpen] = useState(false);
  const next: ReferralRules = { referrerInr: Number(text.referrerInr), friendDiscountPercent: Number(text.friendDiscountPercent), holdDays: Number(text.holdDays), monthlyCapInr: Number(text.monthlyCapInr), minimumPayoutInr: Number(text.minimumPayoutInr), enabled };
  const problem = NUMBERS.some((field) => !text[field.key].trim() || !Number.isFinite(next[field.key])) ? "Every field needs a number." : referralRulesProblem(next);
  const changed = NUMBERS.filter((field) => next[field.key] !== live[field.key]).map((field) => `${field.label}: ${live[field.key]} → ${next[field.key]}`).concat(enabled !== live.enabled ? [`The programme: ${live.enabled ? "on" : "off"} → ${enabled ? "on" : "off"}`] : []);
  return <div className="adm-stack" style={{ gap: 14 }}>
    <CheckField label="The programme is on" help="Off stops new codes and new rewards. Rewards already earned are still paid." checked={enabled} disabled={!canChange} onChange={setEnabled} />
    <div className="adm-grid adm-grid-2" style={{ gap: 14 }}>{NUMBERS.map((field) => <TextField key={field.key} label={field.label} help={field.help} value={text[field.key]} disabled={!canChange} onChange={(value) => setText({ ...text, [field.key]: value })} />)}</div>
    {problem && changed.length > 0 && <Callout tone="warn">{problem}</Callout>}
    <div className="adm-row">
      <Guarded allowed={canChange} permission="billing.plans" label="Publish rules"><button type="button" className="adm-btn adm-btn-primary" disabled={changed.length === 0 || Boolean(problem)} onClick={() => setOpen(true)}>Review and publish</button></Guarded>
      {changed.length > 0 && <button type="button" className="adm-btn" onClick={() => { setText(textOf(live)); setEnabled(live.enabled); toast.info("Back to the published rules."); }}>Discard</button>}
    </div>
    <SampleConfirm open={open} onOpenChange={setOpen} title="Publish the referral rules" confirmLabel="Publish" consequences={[...changed, "Applies to friends who join from now on"]} done="No rule was changed." onDone={() => { setLive(next); }} />
  </div>;
}
