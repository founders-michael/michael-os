"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, Archive, Check, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { DataTable, type DataTablePagination } from "@/components/admin/ui/data-table";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { Drawer, UrlDrawer } from "@/components/admin/ui/drawer";
import { CheckField, SelectField, TextArea, TextField } from "@/components/admin/ui/fields";
import { UrlSearch, UrlSelect } from "@/components/admin/ui/filters";
import { Guarded } from "@/components/admin/ui/locked";
import { Badge, Callout, KeyValue, type Tone } from "@/components/admin/ui/primitives";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { confirmPhrases } from "@/lib/admin/confirmations";
import { formatDate, formatDateTime, formatNumber } from "@/lib/admin/format";
import { MAX_HIGHLIGHTS, MAX_TRIAL_DAYS, PLAN_KEY_PATTERN, formatRupees, intervalOf, planFieldsSchema, planProblem, yearlySaving, type PlanFields } from "@/lib/billing-model";
import type { AdminPaymentRow, AdminPlan, AdminSubscriptionRow } from "@/lib/admin/billing-admin-service";

type Form = { key: string; name: string; tagline: string; highlights: string; monthlyInr: string; yearlyInr: string; trialDays: string; featured: boolean; available: boolean; limitsFrom: string };

const formOf = (plan: AdminPlan | null): Form => plan ? {
  key: plan.key, name: plan.name, tagline: plan.tagline, highlights: plan.highlights.join("\n"), monthlyInr: String((plan.prices.MONTHLY?.amountPaise ?? 0) / 100), yearlyInr: String((plan.prices.YEARLY?.amountPaise ?? 0) / 100),
  trialDays: String(plan.trialDays), featured: plan.featured, available: plan.available, limitsFrom: "",
} : { key: "", name: "", tagline: "", highlights: "", monthlyInr: "", yearlyInr: "", trialDays: "0", featured: false, available: false, limitsFrom: "" };

const whole = (value: string) => (value.trim() === "" ? 0 : Number(value));

/** The form as the server's fields, or what is wrong with it. */
function fieldsOf(form: Form, isFree: boolean): { fields: PlanFields } | { error: string } {
  const parsed = planFieldsSchema.safeParse({
    name: form.name, tagline: form.tagline, highlights: form.highlights.split("\n").map((line) => line.trim()).filter(Boolean),
    monthlyInr: whole(form.monthlyInr), yearlyInr: whole(form.yearlyInr), trialDays: whole(form.trialDays), featured: form.featured, available: form.available,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the fields." };
  const problem = planProblem(parsed.data, isFree);
  return problem ? { error: problem } : { fields: parsed.data };
}

function priceLine(plan: AdminPlan) {
  if (plan.isFree) return "No price";
  const parts = (["MONTHLY", "YEARLY"] as const).flatMap((interval) => plan.prices[interval] ? [`${formatRupees(plan.prices[interval]!.amountPaise)} a ${intervalOf(interval).per}`] : []);
  return parts.join(" · ") || "No price set";
}

/** Plans as admins manage them: add, edit, price, order, retire, restore. Every change asks for a reason. */
export function PlansManager({ plans, canChange, gateway }: { plans: AdminPlan[]; canChange: boolean; gateway: { name: string | null; razorpay: boolean; webhook: boolean } }) {
  const { run } = useAdminAction();
  const [editing, setEditing] = useState<AdminPlan | "new" | null>(null);
  const [retiring, setRetiring] = useState<AdminPlan | null>(null);
  const [restoring, setRestoring] = useState<AdminPlan | null>(null);
  const [order, setOrder] = useState<string[] | null>(null);
  const [savingOrder, setSavingOrder] = useState(false);
  const shown = order ? order.map((id) => plans.find((plan) => plan.id === id)!).filter(Boolean) : plans;
  const move = (index: number, by: -1 | 1) => {
    const next = [...(order ?? plans.map((plan) => plan.id))];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    setOrder(next);
  };
  const deleting = retiring ? retiring.everSubscribed === 0 : false;

  return <>
    {!gateway.name && <Callout tone="warn" title="Nobody can pay yet">Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET (and RAZORPAY_WEBHOOK_SECRET for renewals) to take payments. Until then people see paid plans as opening soon. You can still prepare them here.</Callout>}
    {gateway.name === "test" && <Callout tone="info" title="Test payments on this server">There are no Razorpay keys here, so checkout is a test that moves no money. Production never uses it.</Callout>}
    {gateway.name === "razorpay" && !gateway.webhook && <Callout tone="warn" title="Renewals are not heard">RAZORPAY_WEBHOOK_SECRET is not set, so renewals, failed payments and cancellations at Razorpay do not reach MichaelOS. The scheduled upkeep job asks Razorpay about any subscription whose period ended without word from it.</Callout>}
    <div className="adm-between" style={{ flexWrap: "wrap", gap: 8 }}>
      <p className="adm-muted" style={{ margin: 0 }}>Prices include 18% GST. A new price applies to new subscriptions; people already subscribed keep theirs. Limits and features per plan are on <Link href="/admin/features?tab=plans" style={{ textDecoration: "underline" }}>Plan entitlements</Link>.</p>
      <div className="adm-row" style={{ gap: 8 }}>
        {order ? <>
          <button type="button" className="adm-btn" onClick={() => setOrder(null)}>Discard order</button>
          <button type="button" className="adm-btn adm-btn-primary" onClick={() => setSavingOrder(true)}>Save order</button>
        </> : <Guarded allowed={canChange} permission="billing.plans" label="Add a plan"><button type="button" className="adm-btn adm-btn-primary" onClick={() => setEditing("new")}><Plus aria-hidden="true" />Add a plan</button></Guarded>}
      </div>
    </div>
    <ul className="adm-grid adm-grid-3" style={{ listStyle: "none", padding: 0, margin: 0 }} aria-label="Plans, in the order people see them">
      {shown.map((plan, index) => <li key={plan.id} className="adm-card adm-feature" data-off={plan.retired || !plan.available || undefined} aria-labelledby={`plan-${plan.key}`}>
        <div className="adm-between" style={{ alignItems: "flex-start", gap: 8 }}>
          <h3 id={`plan-${plan.key}`} style={{ overflowWrap: "anywhere" }}>{plan.name} <span className="adm-mono adm-muted" style={{ fontSize: 12, fontWeight: 400 }}>{plan.key}</span></h3>
          <span className="adm-row" style={{ gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
            {plan.isFree && <Badge tone="info">Default</Badge>}
            {plan.featured && <Badge tone="brand">Recommended</Badge>}
            <Badge tone={plan.retired ? "neutral" : plan.available ? "ok" : "warn"} dot>{plan.retired ? "Retired" : plan.available ? "Offered" : "Hidden"}</Badge>
          </span>
        </div>
        <div><strong className="adm-num" style={{ fontSize: 18, fontWeight: 600 }}>{priceLine(plan)}</strong></div>
        {!plan.isFree && plan.prices.MONTHLY && plan.prices.YEARLY && yearlySaving(plan.prices.MONTHLY.amountPaise, plan.prices.YEARLY.amountPaise) > 0 &&
          <p className="adm-muted" style={{ margin: 0 }}>Yearly is {Math.round(yearlySaving(plan.prices.MONTHLY.amountPaise, plan.prices.YEARLY.amountPaise) * 100)}% less than monthly{plan.trialDays ? ` · ${plan.trialDays}-day trial` : ""}</p>}
        {plan.tagline && <p style={{ margin: 0 }}>{plan.tagline}</p>}
        {plan.highlights.length > 0 && <ul className="adm-bars-list">{plan.highlights.map((line) => <li key={line} style={{ justifyContent: "flex-start", gap: 8 }}><Check size={14} className="adm-matrix-yes" aria-hidden="true" style={{ flex: "none", marginTop: 3 }} />{line}</li>)}</ul>}
        <KeyValue items={plan.isFree ? [["People", "Everyone without a subscription"]] : [
          ["Paying", formatNumber(plan.subscribers)], ["On a trial", formatNumber(plan.trials)], ["MRR", formatRupees(plan.mrrPaise)],
          ...(plan.onOlderPrice ? [["On an older price", formatNumber(plan.onOlderPrice)] as const] : []),
        ]} />
        <div className="adm-between" style={{ marginTop: "auto", gap: 8, flexWrap: "wrap" }}>
          {order ? <span className="adm-row" style={{ gap: 6 }}>
            <button type="button" className="adm-btn adm-btn-sm adm-btn-icon" disabled={index === 0} onClick={() => move(index, -1)} aria-label={`Move ${plan.name} earlier`}><ArrowUp aria-hidden="true" /></button>
            <button type="button" className="adm-btn adm-btn-sm adm-btn-icon" disabled={index === shown.length - 1} onClick={() => move(index, 1)} aria-label={`Move ${plan.name} later`}><ArrowDown aria-hidden="true" /></button>
          </span> : <Guarded allowed={canChange} permission="billing.plans" label={`Reorder plans`}><button type="button" className="adm-btn adm-btn-sm adm-btn-ghost" onClick={() => setOrder(plans.map((item) => item.id))} aria-label="Change the order of plans">Reorder</button></Guarded>}
          <span className="adm-row" style={{ gap: 6 }}>
            {!plan.isFree && (plan.retired
              ? <Guarded allowed={canChange} permission="billing.plans" label={`Restore ${plan.name}`}><button type="button" className="adm-btn adm-btn-sm" onClick={() => setRestoring(plan)} aria-label={`Restore ${plan.name}`}><RotateCcw aria-hidden="true" />Restore</button></Guarded>
              : <Guarded allowed={canChange} permission="billing.plans" label={`Retire ${plan.name}`}><button type="button" className="adm-btn adm-btn-sm adm-btn-danger" onClick={() => setRetiring(plan)} aria-label={`${plan.everSubscribed ? "Retire" : "Delete"} ${plan.name}`}>{plan.everSubscribed ? <Archive aria-hidden="true" /> : <Trash2 aria-hidden="true" />}{plan.everSubscribed ? "Retire" : "Delete"}</button></Guarded>)}
            <Guarded allowed={canChange} permission="billing.plans" label={`Edit ${plan.name}`}><button type="button" className="adm-btn adm-btn-sm" onClick={() => setEditing(plan)} aria-label={`Edit ${plan.name}`}><Pencil aria-hidden="true" />Edit</button></Guarded>
          </span>
        </div>
      </li>)}
    </ul>

    {editing && <PlanEditor key={editing === "new" ? "new" : editing.id} plan={editing === "new" ? null : editing} plans={plans} onClose={() => setEditing(null)} />}

    <ConfirmDialog open={retiring !== null} onOpenChange={(open) => { if (!open) setRetiring(null); }} tone="danger"
      title={retiring ? `${deleting ? "Delete" : "Retire"} ${retiring.name}` : ""} confirmLabel={deleting ? "Delete plan" : "Retire plan"}
      phrase={retiring ? (deleting ? confirmPhrases.deletePlan(retiring.key) : confirmPhrases.retirePlan(retiring.key)) : undefined}
      consequences={retiring ? (deleting
        ? ["Nobody ever subscribed to it, so it is deleted with its prices and limits", "It can't be undone; its key is free to use again"]
        : [`People choosing a plan no longer see it`, `${formatNumber(retiring.subscribers + retiring.trials)} people on it keep it, at their price, until they change or cancel`, "Its limits stay for them; restore it any time"]) : []}
      onConfirm={async ({ reason, confirmation }) => {
        const result = await run(`/api/admin/billing/plans/${retiring!.id}`, { method: "DELETE", body: { reason, confirmation }, success: `${retiring!.name} ${deleting ? "deleted" : "retired"}.` });
        return result.ok ? null : result.error;
      }} />
    <ConfirmDialog open={restoring !== null} onOpenChange={(open) => { if (!open) setRestoring(null); }} title={restoring ? `Restore ${restoring.name}` : ""} confirmLabel="Restore"
      consequences={["It comes back hidden: switch Offered on when people should see it again"]}
      onConfirm={async ({ reason }) => {
        const result = await run(`/api/admin/billing/plans/${restoring!.id}/restore`, { body: { reason }, success: `${restoring!.name} restored.` });
        return result.ok ? null : result.error;
      }} />
    <ConfirmDialog open={savingOrder} onOpenChange={setSavingOrder} title="Save the order of plans" confirmLabel="Save order"
      consequences={[`People see: ${shown.map((plan) => plan.name).join(", ")}`]}
      onConfirm={async ({ reason }) => {
        const result = await run("/api/admin/billing/plans/order", { method: "PUT", body: { order: shown.map((plan) => plan.id), reason }, success: "Order saved." });
        if (result.ok) setOrder(null);
        return result.ok ? null : result.error;
      }} />
  </>;
}

/** Adding or editing one plan, in a drawer; saving asks for a reason and lists what changes. */
function PlanEditor({ plan, plans, onClose }: { plan: AdminPlan | null; plans: AdminPlan[]; onClose: () => void }) {
  const { run } = useAdminAction();
  const [form, setForm] = useState<Form>(() => formOf(plan));
  const [confirming, setConfirming] = useState(false);
  const isFree = plan?.isFree ?? false;
  const checked = fieldsOf(form, isFree);
  const keyError = !plan && form.key && !PLAN_KEY_PATTERN.test(form.key.trim().toLowerCase()) ? "2 to 12 small letters, numbers or hyphens, starting with a letter." : !plan && plans.some((item) => item.key === form.key.trim().toLowerCase()) ? "A plan already has this key." : null;
  const initial = formOf(plan);
  const changes = ((): string[] => {
    if (!plan) return [];
    const lines: string[] = [];
    if (form.name !== initial.name) lines.push(`Name: ${initial.name} → ${form.name}`);
    if (form.monthlyInr !== initial.monthlyInr) lines.push(`Monthly: ₹${initial.monthlyInr} → ₹${whole(form.monthlyInr)}${whole(form.monthlyInr) === 0 ? " (not offered)" : ""}`);
    if (form.yearlyInr !== initial.yearlyInr) lines.push(`Yearly: ₹${initial.yearlyInr} → ₹${whole(form.yearlyInr)}${whole(form.yearlyInr) === 0 ? " (not offered)" : ""}`);
    if (form.trialDays !== initial.trialDays) lines.push(`Trial: ${initial.trialDays} → ${whole(form.trialDays)} days`);
    if (form.available !== initial.available) lines.push(form.available ? "Offered to people choosing a plan" : "Hidden from people choosing a plan");
    if (form.featured !== initial.featured) lines.push(form.featured ? "Shown as recommended (instead of any other)" : "No longer recommended");
    if (form.tagline !== initial.tagline) lines.push("Tagline");
    if (form.highlights !== initial.highlights) lines.push("What the card lists");
    return lines;
  })();
  const priceChanged = plan && (form.monthlyInr !== initial.monthlyInr || form.yearlyInr !== initial.yearlyInr);
  const ready = "fields" in checked && !keyError && (plan ? changes.length > 0 : form.key.trim() !== "");
  const set = (change: Partial<Form>) => setForm((was) => ({ ...was, ...change }));

  return <Drawer open onClose={onClose} wide title={plan ? `Edit ${plan.name}` : "Add a plan"} description={plan ? <span className="adm-mono">{plan.key}</span> : "It starts hidden unless you offer it."}
    footer={<><button type="button" className="adm-btn" onClick={onClose}>Cancel</button><button type="button" className="adm-btn adm-btn-primary" disabled={!ready} onClick={() => setConfirming(true)}>{plan ? "Review and save" : "Review and add"}</button></>}>
    {!plan && <TextField label="Key" mono value={form.key} onChange={(key) => set({ key })} maxLength={12} placeholder="promax" error={keyError} help="Fixed once made: limits, usage and the gateway refer to it." />}
    <TextField label="Name" value={form.name} onChange={(name) => set({ name })} maxLength={40} placeholder="Pro Max" />
    <TextField label="Tagline" value={form.tagline} onChange={(tagline) => set({ tagline })} maxLength={160} placeholder="For the whole household." />
    <div className="adm-grid adm-grid-3" style={{ gap: 12 }}>
      <TextField label="₹ a month, GST included" value={form.monthlyInr} onChange={(monthlyInr) => set({ monthlyInr })} disabled={isFree} help={isFree ? "The free plan has no price." : "0 means not offered monthly."} />
      <TextField label="₹ a year, GST included" value={form.yearlyInr} onChange={(yearlyInr) => set({ yearlyInr })} disabled={isFree} help={!isFree && whole(form.monthlyInr) > 0 && whole(form.yearlyInr) > 0 ? `${Math.round(yearlySaving(whole(form.monthlyInr) * 100, whole(form.yearlyInr) * 100) * 100)}% less than monthly` : "0 means not offered yearly."} />
      <TextField label="Free trial, days" value={form.trialDays} onChange={(trialDays) => set({ trialDays })} disabled={isFree} help={`0 to ${MAX_TRIAL_DAYS}. Only someone's first subscription gets one.`} />
    </div>
    <TextArea label="What the card lists" value={form.highlights} onChange={(highlights) => set({ highlights })} rows={4} placeholder={"Everything in Pro\nFamily sharing"} help={`One line each, at most ${MAX_HIGHLIGHTS}. Limits from Plan entitlements are added below them.`} />
    <CheckField label="Offered" help={isFree ? "The free plan is always offered." : "Off hides it from people choosing a plan; anyone on it keeps it."} checked={form.available} disabled={isFree || Boolean(plan?.retired)} onChange={(available) => set({ available })} />
    <CheckField label="Recommended" help="Highlighted on the plans page. Only one plan is." checked={form.featured} onChange={(featured) => set({ featured })} />
    {!plan && <SelectField label="Start its limits from" value={form.limitsFrom} onChange={(limitsFrom) => set({ limitsFrom })} options={[{ value: "", label: "No limits" }, ...plans.map((item) => ({ value: item.key, label: item.name }))]} help="A copy, published as a new version of the plan limits. Change them after on Plan entitlements." />}
    {"error" in checked && (plan ? changes.length > 0 : form.name !== "") && <p className="adm-error-text" role="alert">{checked.error}</p>}
    <ConfirmDialog open={confirming} onOpenChange={setConfirming} title={plan ? `Save ${form.name}` : `Add ${form.name}`} confirmLabel={plan ? "Save" : "Add plan"}
      description={priceChanged ? `New subscriptions pay the new price. ${formatNumber((plan?.subscribers ?? 0) + (plan?.trials ?? 0))} people already on ${plan?.name} keep the price they signed up at.` : undefined}
      consequences={plan ? changes : [
        `${form.name} (${form.key.trim().toLowerCase()}): ${[whole(form.monthlyInr) ? `₹${whole(form.monthlyInr)} a month` : null, whole(form.yearlyInr) ? `₹${whole(form.yearlyInr)} a year` : null].filter(Boolean).join(", ")}`,
        form.available ? "Offered to people choosing a plan straight away" : "Hidden until you switch Offered on",
        form.limitsFrom ? `Limits copied from ${plans.find((item) => item.key === form.limitsFrom)?.name}` : "No limits until you set some",
      ]}
      onConfirm={async ({ reason }) => {
        if (!("fields" in checked)) return checked.error;
        const result = plan
          ? await run(`/api/admin/billing/plans/${plan.id}`, { method: "PATCH", body: { ...checked.fields, reason, expectedUpdatedAt: plan.updatedAt }, success: `${checked.fields.name} saved.` })
          : await run("/api/admin/billing/plans", { body: { ...checked.fields, key: form.key.trim().toLowerCase(), limitsFrom: form.limitsFrom || null, reason }, success: `${checked.fields.name} added.` });
        if (result.ok) onClose();
        return result.ok ? null : result.error;
      }} />
  </Drawer>;
}

// ---------------------------------------------------------------- subscribers and payments

const STATUS_TONE: Record<string, Tone> = { ACTIVE: "ok", AUTHENTICATED: "info", PENDING: "warn", HALTED: "bad", CANCELLED: "neutral", COMPLETED: "neutral", EXPIRED: "neutral", CREATED: "neutral" };

export function SubscriptionsTable({ rows, pagination, canManage, filters, plans }: { rows: AdminSubscriptionRow[]; pagination: DataTablePagination; canManage: boolean; filters: Array<{ value: string; label: string }>; plans: Array<{ value: string; label: string }> }) {
  const { run } = useAdminAction();
  const [target, setTarget] = useState<AdminSubscriptionRow | null>(null);
  const columns = useMemo<ColumnDef<AdminSubscriptionRow, unknown>[]>(() => [
    { id: "name", enableSorting: false, header: "Subscriber", cell: ({ row }) => <span className="adm-cell-main"><Link href={`/admin/users/${row.original.userId}`}><strong>{row.original.name}</strong></Link><span className="adm-muted" style={{ fontSize: 12 }}>{row.original.email}</span></span> },
    { id: "plan", enableSorting: false, header: "Plan", cell: ({ row }) => <span className="adm-cell-main"><span>{row.original.plan}, {intervalOf(row.original.interval).label.toLowerCase()}</span>{row.original.olderPrice && <span className="adm-muted" style={{ fontSize: 12 }}>Older price</span>}</span> },
    { id: "status", enableSorting: false, header: "Status", cell: ({ row }) => <Badge tone={STATUS_TONE[row.original.status] ?? "neutral"} dot>{row.original.label}</Badge> },
    { id: "amount", enableSorting: false, header: "Pays", meta: { align: "right" }, cell: ({ row }) => formatRupees(row.original.amountPaise) },
    { id: "since", enableSorting: false, header: "Since", meta: { hideSm: true }, cell: ({ row }) => formatDate(row.original.since) },
    { id: "renews", enableSorting: false, header: "Next date", meta: { hideSm: true }, cell: ({ row }) => (row.original.renewsAt ? formatDate(row.original.renewsAt) : "—") },
    { id: "actions", enableSorting: false, header: () => <span className="adm-sr">Actions</span>, cell: ({ row }) => row.original.cancellable ? <Guarded allowed={canManage} permission="billing.refund" label="Cancel">
      <button type="button" className="adm-btn adm-btn-sm" onClick={() => setTarget(row.original)} aria-label={`Cancel the subscription of ${row.original.name}`}>Cancel</button></Guarded> : null },
  ], [canManage]);
  const trial = target?.status === "AUTHENTICATED";
  return <>
    <DataTable label="Subscribers" columns={columns} data={rows} getRowId={(row) => row.id} pagination={pagination}
      toolbar={<><UrlSearch label="Search subscribers" placeholder="Name or email" /><UrlSelect param="status" label="Status" options={filters} /><UrlSelect param="plan" label="Plan" options={plans} /></>}
      empty={{ title: "No subscriber matches", body: "Someone without a subscription is on the free plan and is not listed here." }} />
    <ConfirmDialog open={target !== null} onOpenChange={(open) => { if (!open) setTarget(null); }} tone="danger" title={target ? `Cancel ${target.name}'s subscription` : ""} confirmLabel={trial ? "End trial now" : "Cancel at period end"}
      consequences={target ? (trial ? ["The trial ends now; they are never charged", "They move to the free plan; nothing they saved is deleted"] : [`They keep ${target.plan} until ${target.renewsAt ? formatDate(target.renewsAt) : "the end of the paid period"}, which is paid for`, "Then they move to the free plan; nothing they saved is deleted", "No refund is made by this: refund in the Razorpay Dashboard if one is owed"]) : []}
      onConfirm={async ({ reason }) => {
        const result = await run(`/api/admin/billing/subscriptions/${target!.id}/cancel`, { body: { reason }, success: "Subscription cancelled." });
        return result.ok ? null : result.error;
      }} />
  </>;
}

const PAYMENT_TONE: Record<string, Tone> = { CAPTURED: "ok", FAILED: "bad", REFUNDED: "info" };
const PAYMENT_WORDS: Record<string, string> = { CAPTURED: "Paid", FAILED: "Failed", REFUNDED: "Refunded" };

export function RealPaymentsTable({ rows, pagination, hrefFor, methods }: { rows: AdminPaymentRow[]; pagination: DataTablePagination; hrefFor: Record<string, string>; methods: string[] }) {
  const columns = useMemo<ColumnDef<AdminPaymentRow, unknown>[]>(() => [
    { id: "id", enableSorting: false, header: "Payment", cell: ({ row }) => <Link className="adm-mono" href={hrefFor[row.original.id]!} scroll={false}>{row.original.gatewayPaymentId}</Link> },
    { id: "who", enableSorting: false, header: "Subscriber", cell: ({ row }) => <span className="adm-cell-main"><span>{row.original.name ?? "A deleted account"}</span><span className="adm-muted" style={{ fontSize: 12 }}>{row.original.planName}, {intervalOf(row.original.interval).label.toLowerCase()}</span></span> },
    { id: "amount", enableSorting: false, header: "Amount", meta: { align: "right" }, cell: ({ row }) => formatRupees(row.original.amountPaise) },
    { id: "method", enableSorting: false, header: "Method", meta: { hideSm: true }, cell: ({ row }) => row.original.method ?? "—" },
    { id: "status", enableSorting: false, header: "Status", cell: ({ row }) => <Badge tone={PAYMENT_TONE[row.original.status] ?? "neutral"} dot title={row.original.failureReason ?? undefined}>{PAYMENT_WORDS[row.original.status]}</Badge> },
    { id: "at", enableSorting: false, header: "When", meta: { hideSm: true }, cell: ({ row }) => formatDateTime(row.original.createdAt) },
  ], [hrefFor]);
  return <DataTable label="Transactions" columns={columns} data={rows} getRowId={(row) => row.id} pagination={pagination}
    toolbar={<><UrlSearch label="Search transactions" placeholder="Name, email or payment id" /><UrlSelect param="status" label="Status" options={Object.entries(PAYMENT_WORDS).map(([value, label]) => ({ value, label }))} /><UrlSelect param="method" label="Method" options={methods.map((value) => ({ value, label: value }))} /></>}
    empty={{ title: "No payments yet", body: "Payments appear here as Razorpay reports them." }} />;
}

/** One payment: amounts and states only. GST is included in the amount; the split by state is on Razorpay's invoice. */
export function RealPaymentDrawer({ payment }: { payment: AdminPaymentRow }) {
  const gst = payment.amountPaise - Math.round(payment.amountPaise / 1.18);
  return <UrlDrawer param="payment" title={<span className="adm-mono">{payment.gatewayPaymentId}</span>} description={`${payment.name ?? "A deleted account"} · ${formatDateTime(payment.createdAt)}`}>
    <div className="adm-row" style={{ gap: 8 }}><Badge tone={PAYMENT_TONE[payment.status] ?? "neutral"} dot>{PAYMENT_WORDS[payment.status]}</Badge>{payment.failureReason && <span>{payment.failureReason}</span>}</div>
    <KeyValue items={[
      ["Plan", `${payment.planName}, ${intervalOf(payment.interval).label.toLowerCase()}`], ["Method", payment.method ?? "—"], ["Account", payment.email ?? "Deleted; the payment is kept for tax records"],
      ["Amount", <strong key="a" className="adm-num">{formatRupees(payment.amountPaise)}</strong>], ["Of which GST (18%)", <span key="g" className="adm-num">{formatRupees(gst)}</span>],
      ["Gateway", payment.gateway === "test" ? "Test checkout (no money moved)" : "Razorpay"],
    ]} />
    <Callout tone="neutral">Refunds are made in the Razorpay Dashboard for now; this payment shows as refunded when Razorpay reports it. Card numbers, UPI ids and bank details stay with Razorpay and are never held here.</Callout>
  </UrlDrawer>;
}
