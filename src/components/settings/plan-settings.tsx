"use client";

/**
 * Settings → Plan & billing: the plans on offer, the person's own plan, checkout and their payments.
 *
 * Nothing here is optimistic: every change waits for the server, because the claim is that money moved or a
 * plan changed (rule 9.5). Checkout is Razorpay's own window (it collects card and UPI details; this page never
 * sees them), or, on a development server without keys, a test checkout that moves no money.
 */
import { useId, useState } from "react";
import { Check, CreditCard, LoaderCircle, ReceiptText, Sparkles } from "lucide-react";
import AppDialog from "@/components/ui/app-dialog";
import { requestJson } from "@/lib/request-json";
import { notify } from "@/lib/notifications";
import { FEATURES } from "@/lib/features";
import { PLAN_LIMITS } from "@/lib/plan-limits-model";
import { formatBillingDate, formatRupees, intervalOf, yearlySaving, type BillingInterval } from "@/lib/billing-model";
import type { BillingPlanView, Checkout, MyBilling } from "@/lib/billing-service";

type RazorpayResponse = { razorpay_payment_id: string; razorpay_subscription_id: string; razorpay_signature: string };
type RazorpayInstance = { open: () => void; on: (event: "payment.failed", handler: () => void) => void };
type RazorpayCtor = new (options: Record<string, unknown>) => RazorpayInstance;
declare global { interface Window { Razorpay?: RazorpayCtor } }

const CHECKOUT_SCRIPT = "https://checkout.razorpay.com/v1/checkout.js";

/** Razorpay's checkout library, loaded only when someone pays. */
function loadRazorpay(): Promise<RazorpayCtor> {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = CHECKOUT_SCRIPT;
    script.async = true;
    script.onload = () => (window.Razorpay ? resolve(window.Razorpay) : reject(new Error("checkout")));
    script.onerror = () => reject(new Error("checkout"));
    document.head.appendChild(script);
  });
}

const PAYMENT_WORDS = { CAPTURED: "Paid", FAILED: "Failed", REFUNDED: "Refunded" } as const;

function limitLines(plan: BillingPlanView) {
  const lines = PLAN_LIMITS.flatMap((limit) => {
    const value = plan.limits[limit.key];
    if (value === null) return [];
    return [limit.key === "michaelDaily" ? `Michael: ${value.toLocaleString("en-IN")} messages a day` : `Up to ${value.toLocaleString("en-IN")} ${limit.unit}`];
  });
  const without = FEATURES.filter((feature) => plan.limits.without.includes(feature.key)).map((feature) => feature.name);
  return { lines, without };
}

export default function PlanSettings({ initial, timeZone }: { initial: MyBilling; timeZone: string }) {
  const id = useId();
  const [data, setData] = useState(initial);
  const [interval, setBillingInterval] = useState<BillingInterval>(initial.subscription?.interval ?? "MONTHLY");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [review, setReview] = useState<Checkout | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const date = (iso: string | null) => (iso ? formatBillingDate(iso, timeZone) : "");
  const sub = data.subscription;
  const current = data.plans.find((plan) => plan.key === data.onPlan) ?? null;
  const anyYearly = data.plans.some((plan) => !plan.isFree && (plan.yearlyPaise ?? 0) > 0);
  const bestSaving = Math.max(0, ...data.plans.map((plan) => yearlySaving(plan.monthlyPaise ?? 0, plan.yearlyPaise ?? 0)));

  async function refresh(page = data.payments.pagination.page) {
    const result = await requestJson<MyBilling>(`/api/billing?page=${page}`);
    if (result.ok) setData(result.data);
    return result;
  }

  async function choose(plan: BillingPlanView) {
    if (plan.isFree) { setCancelling(true); return; }
    setBusy(plan.key); setError("");
    const result = await requestJson<Checkout>("/api/billing/checkout", { method: "POST", body: JSON.stringify({ plan: plan.key, interval }) });
    setBusy(null);
    if (!result.ok) { setError(result.error); return; }
    setReview(result.data);
  }

  async function pay(checkout: Checkout) {
    setReview(null);
    setBusy(checkout.subscriptionId); setError("");
    let Razorpay: RazorpayCtor;
    try { Razorpay = await loadRazorpay(); }
    catch { setBusy(null); setError("Checkout could not open. Check your connection, then try again. Nothing was charged."); return; }
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--m-accent").trim();
    const window_ = new Razorpay({
      key: checkout.checkoutKey, subscription_id: checkout.gatewaySubscriptionId, name: "LifestyleOS",
      description: `${checkout.planName}, ${intervalOf(checkout.interval).label.toLowerCase()}`, ...(accent ? { theme: { color: accent } } : {}),
      handler: async (response: RazorpayResponse) => {
        const confirmed = await requestJson<MyBilling>("/api/billing/checkout/confirm", { method: "POST", body: JSON.stringify({ subscriptionId: checkout.subscriptionId, paymentId: response.razorpay_payment_id, signature: response.razorpay_signature }) });
        setBusy(null);
        if (!confirmed.ok) { setError(confirmed.error); await refresh(); return; }
        setData(confirmed.data);
        notify.success(checkout.kind === "switch" ? `${checkout.planName} starts on ${date(checkout.startsAt)}` : `You're on ${checkout.planName}`);
      },
      modal: { ondismiss: () => setBusy(null) },
    });
    window_.on("payment.failed", () => setError("The payment didn't go through. Nothing changed; you can try again or use another method."));
    window_.open();
  }

  async function testOutcome(checkout: Checkout, outcome: "paid" | "failed") {
    setBusy(`test-${outcome}`); setError("");
    const result = await requestJson<MyBilling>("/api/billing/checkout/test", { method: "POST", body: JSON.stringify({ subscriptionId: checkout.subscriptionId, outcome }) });
    setBusy(null);
    if (!result.ok) { setError(result.error); return; }
    setData(result.data);
    setReview(null);
    if (outcome === "failed") { setError("The test payment failed, as asked. Nothing changed."); return; }
    notify.success(checkout.kind === "switch" ? `${checkout.planName} starts on ${date(checkout.startsAt)}` : `You're on ${checkout.planName}`);
  }

  async function cancel() {
    setBusy("cancel"); setError("");
    const result = await requestJson<MyBilling>("/api/billing/cancel", { method: "POST" });
    setBusy(null);
    if (!result.ok) { setError(result.error); return; }
    setData(result.data);
    setCancelling(false);
    notify.success("Subscription cancelled");
  }

  function action(plan: BillingPlanView) {
    const price = interval === "MONTHLY" ? plan.monthlyPaise : plan.yearlyPaise;
    const onIt = data.onPlan === plan.key;
    if (plan.isFree) {
      if (onIt) return { label: "Your plan", disabled: true };
      if (sub?.cancelAtPeriodEnd && !data.scheduled) return { label: `From ${date(sub.periodEnd)}`, disabled: true };
      return { label: `Go back to ${plan.name}`, disabled: false };
    }
    if (onIt && sub && sub.interval === interval && !sub.cancelAtPeriodEnd) return { label: "Your plan", disabled: true };
    if (plan.retired) return { label: "No longer offered", disabled: true };
    if (!price) return { label: `Not offered ${interval === "MONTHLY" ? "monthly" : "yearly"}`, disabled: true };
    if (data.scheduled?.planKey === plan.key && data.scheduled.interval === interval) return { label: `Starts ${date(data.scheduled.startsAt)}`, disabled: true };
    if (!data.gateway) return { label: "Opening soon", disabled: true };
    if (sub?.entitles && sub.periodEnd && new Date(sub.periodEnd) > new Date()) return { label: onIt ? `Keep ${plan.name}` : `Switch on ${date(sub.periodEnd)}`, disabled: false };
    if (!sub && !data.hadTrial && plan.trialDays > 0) return { label: `Start ${plan.trialDays}-day free trial`, disabled: false };
    return { label: `Choose ${plan.name}`, disabled: false };
  }

  return <div className="m-settings-stack m-billing">
    <section className="settings-section" aria-labelledby={`${id}-current`}>
      <div className="settings-section-heading">
        <span className="settings-section-icon"><CreditCard size={17} aria-hidden="true" /></span>
        <div><h2 id={`${id}-current`}>Your plan</h2><p>Prices include GST. Card and UPI details stay with Razorpay; MichaelOS never sees them.</p></div>
      </div>
      <div className="m-billing-current">
        <div>
          <strong className="m-billing-current-name">{current?.name ?? "Free"}</strong>
          {sub ? <span className={`m-chip${sub.status === "PENDING" || sub.status === "HALTED" ? " m-chip-warn" : sub.cancelAtPeriodEnd ? "" : " m-chip-ai"}`}>{sub.label}</span> : <span className="m-chip">No subscription</span>}
        </div>
        {sub && <p className="m-billing-current-detail">
          {sub.entitles && sub.trialEndsAt && sub.status === "AUTHENTICATED"
            ? `Free until ${date(sub.trialEndsAt)}, then ${formatRupees(sub.amountPaise)} a ${intervalOf(sub.interval).per}.`
            : sub.cancelAtPeriodEnd ? `Ends on ${date(sub.periodEnd)}. You won't be charged again.`
            : sub.status === "PENDING" ? "Your last payment didn't go through. Razorpay is retrying; your plan continues for now."
            : sub.status === "HALTED" ? "Payments stopped after several tries, so you're on the free plan. Choose a plan to start again."
            : `${formatRupees(sub.amountPaise)} a ${intervalOf(sub.interval).per}${sub.periodEnd ? `, renews on ${date(sub.periodEnd)}` : ""}.`}
          {sub.keptPrice && !sub.cancelAtPeriodEnd ? " You keep the price you signed up at." : ""}
        </p>}
        {data.scheduled && <p className="m-billing-current-detail">{data.scheduled.planName}, {intervalOf(data.scheduled.interval).label.toLowerCase()}, starts on {date(data.scheduled.startsAt)} at {formatRupees(data.scheduled.amountPaise)} a {intervalOf(data.scheduled.interval).per}. Changed your mind? Choose {current?.name} again.</p>}
        {sub && (sub.entitles || sub.status === "PENDING" || sub.status === "HALTED") && (!sub.cancelAtPeriodEnd || data.scheduled) && <div><button type="button" className="m-btn m-btn-sm" onClick={() => setCancelling(true)} disabled={busy !== null}>Cancel subscription</button></div>}
      </div>
      {!data.gateway && <p className="m-settings-hint">Paid plans aren&apos;t open yet. Everything on your current plan keeps working.</p>}
      {data.gateway?.name === "test" && <p className="m-settings-hint">Test payments: this server has no payment keys, so checkout is a test and no money moves.</p>}
    </section>

    <section className="settings-section" aria-labelledby={`${id}-plans`}>
      <div className="settings-section-heading m-billing-plans-head">
        <span className="settings-section-icon"><Sparkles size={17} aria-hidden="true" /></span>
        <div><h2 id={`${id}-plans`}>Plans</h2><p>Change or cancel whenever you like. A change between paid plans starts when your current period ends.</p></div>
        {anyYearly && <div className="m-seg" role="group" aria-label="How often to pay">
          {(["MONTHLY", "YEARLY"] as const).map((key) => <button key={key} type="button" className={interval === key ? "m-on" : ""} aria-pressed={interval === key} onClick={() => setBillingInterval(key)}>
            {intervalOf(key).label}{key === "YEARLY" && bestSaving >= 0.05 ? ` · save up to ${Math.round(bestSaving * 100)}%` : ""}
          </button>)}
        </div>}
      </div>
      <ul className="m-billing-grid" aria-label="Plans">
        {data.plans.map((plan) => {
          const price = plan.isFree ? 0 : interval === "MONTHLY" ? plan.monthlyPaise : plan.yearlyPaise;
          const { lines, without } = limitLines(plan);
          const act = action(plan);
          const saving = interval === "YEARLY" ? yearlySaving(plan.monthlyPaise ?? 0, plan.yearlyPaise ?? 0) : 0;
          return <li key={plan.key} className={`m-card m-billing-plan${plan.featured ? " m-billing-featured" : ""}${data.onPlan === plan.key ? " m-billing-on" : ""}`} aria-labelledby={`${id}-${plan.key}`}>
            <div className="m-billing-plan-head">
              <h3 id={`${id}-${plan.key}`}>{plan.name}</h3>
              {data.onPlan === plan.key ? <span className="m-chip m-chip-ai">Current</span> : plan.featured ? <span className="m-chip m-chip-ai">Recommended</span> : null}
            </div>
            {plan.tagline && <p className="m-muted m-billing-tagline">{plan.tagline}</p>}
            <p className="m-billing-price">
              {price ? <><strong>{formatRupees(price)}</strong><span> / {intervalOf(interval).per}</span></> : plan.isFree ? <strong>Free</strong> : <span className="m-muted">Not offered {interval === "MONTHLY" ? "monthly" : "yearly"}</span>}
            </p>
            {saving >= 0.05 && <p className="m-billing-note">{Math.round(saving * 100)}% less than paying monthly</p>}
            {!plan.isFree && plan.trialDays > 0 && !data.hadTrial && !sub && <p className="m-billing-note">{plan.trialDays} days free first</p>}
            <ul className="m-billing-includes">
              {[...plan.highlights, ...lines].map((line) => <li key={line}><Check size={14} aria-hidden="true" />{line}</li>)}
              {without.length > 0 && <li className="m-muted">Doesn&apos;t include {without.join(", ")}</li>}
            </ul>
            <button type="button" className={`m-btn ${!act.disabled && !plan.isFree ? "m-btn-p" : ""} m-billing-choose`} disabled={act.disabled || busy !== null} onClick={() => void choose(plan)} aria-describedby={`${id}-${plan.key}`}>
              {busy === plan.key ? <LoaderCircle className="spin" size={15} aria-hidden="true" /> : null}{act.label}
            </button>
          </li>;
        })}
      </ul>
      {error && <p className="settings-error" role="alert">{error}</p>}
    </section>

    <section className="settings-section" aria-labelledby={`${id}-payments`}>
      <div className="settings-section-heading">
        <span className="settings-section-icon"><ReceiptText size={17} aria-hidden="true" /></span>
        <div><h2 id={`${id}-payments`}>Payments</h2><p>Razorpay emails a receipt for each payment.</p></div>
      </div>
      {data.payments.rows.length === 0 ? <p className="m-settings-hint">No payments yet.</p> : <>
        <div className="m-billing-table-wrap"><table className="m-billing-table">
          <caption className="sr-only">Your payments, newest first</caption>
          <thead><tr><th scope="col">Date</th><th scope="col">Plan</th><th scope="col" className="m-billing-num">Amount</th><th scope="col">Method</th><th scope="col">Status</th></tr></thead>
          <tbody>{data.payments.rows.map((payment) => <tr key={payment.id}>
            <td>{date(payment.createdAt)}</td>
            <td>{payment.planName}, {intervalOf(payment.interval).label.toLowerCase()}</td>
            <td className="m-billing-num">{formatRupees(payment.amountPaise)}</td>
            <td>{payment.method ?? "—"}</td>
            <td><span className={`m-chip${payment.status === "FAILED" ? " m-chip-hi" : payment.status === "REFUNDED" ? "" : " m-chip-ai"}`}>{PAYMENT_WORDS[payment.status]}</span>{payment.failureReason ? <span className="m-billing-reason"> {payment.failureReason}</span> : null}</td>
          </tr>)}</tbody>
        </table></div>
        {data.payments.pagination.total > data.payments.pagination.limit && <nav className="m-billing-pager" aria-label="Payment pages">
          <button type="button" className="m-btn m-btn-sm" disabled={data.payments.pagination.page <= 1 || busy !== null} onClick={() => void refresh(data.payments.pagination.page - 1)}>Newer</button>
          <span className="m-muted">Page {data.payments.pagination.page.toLocaleString("en-IN")} of {Math.ceil(data.payments.pagination.total / data.payments.pagination.limit).toLocaleString("en-IN")}</span>
          <button type="button" className="m-btn m-btn-sm" disabled={data.payments.pagination.page * data.payments.pagination.limit >= data.payments.pagination.total || busy !== null} onClick={() => void refresh(data.payments.pagination.page + 1)}>Older</button>
        </nav>}
      </>}
    </section>

    <AppDialog open={review !== null} onOpenChange={(open) => { if (!open) setReview(null); }} title={review ? (review.kind === "switch" ? `Switch to ${review.planName}` : `${review.planName}, ${intervalOf(review.interval).label.toLowerCase()}`) : ""} kicker="Review" closeDisabled={busy !== null && busy.startsWith("test-")}>
      {review && <div className="m-billing-dialog">
        <p>{review.kind === "switch"
          ? `${review.planName} starts on ${date(review.startsAt)}, when your current period ends. You approve the payment now and pay ${formatRupees(review.amountPaise)} then, and every ${intervalOf(review.interval).per} after until you cancel.`
          : review.trialDays > 0
            ? `Free for ${review.trialDays} days. You approve the payment now and pay ${formatRupees(review.amountPaise)} on ${date(review.startsAt)}, then every ${intervalOf(review.interval).per} until you cancel. Cancel before then and you pay nothing.`
            : `You pay ${formatRupees(review.amountPaise)} now, then every ${intervalOf(review.interval).per} until you cancel.`}</p>
        <p className="m-muted">GST included. Cancel any time in this page; you keep the plan until the end of what you paid for.</p>
        {review.gateway === "test"
          ? <><p className="m-billing-test" role="note">Test checkout: this server has no payment keys, so no money moves.</p>
            <div className="m-billing-dialog-actions">
              <button type="button" className="m-btn" disabled={busy !== null} onClick={() => void testOutcome(review, "failed")}>{busy === "test-failed" && <LoaderCircle className="spin" size={15} aria-hidden="true" />}Fail the payment</button>
              <button type="button" className="m-btn m-btn-p" disabled={busy !== null} onClick={() => void testOutcome(review, "paid")}>{busy === "test-paid" && <LoaderCircle className="spin" size={15} aria-hidden="true" />}Approve test payment</button>
            </div></>
          : <div className="m-billing-dialog-actions">
            <button type="button" className="m-btn" onClick={() => setReview(null)}>Not now</button>
            <button type="button" className="m-btn m-btn-p" onClick={() => void pay(review)}>Continue to payment</button>
          </div>}
      </div>}
    </AppDialog>

    <AppDialog open={cancelling} onOpenChange={(open) => { if (busy !== "cancel") setCancelling(open); }} title="Cancel subscription" closeDisabled={busy === "cancel"}>
      <div className="m-billing-dialog">
        <p>{!sub ? "" : sub.status === "AUTHENTICATED" && sub.trialEndsAt
          ? "Your trial ends now and you won't be charged."
          : sub.status !== "ACTIVE" ? "Your subscription ends now. You won't be charged again."
          : sub.cancelAtPeriodEnd ? `Your plan already ends on ${date(sub.periodEnd)}.`
          : `You keep ${current?.name ?? "your plan"} until ${date(sub.periodEnd)}, then move to the free plan. You won't be charged again.`}
          {data.scheduled ? ` Your switch to ${data.scheduled.planName} is withdrawn too.` : ""}</p>
        <p className="m-muted">What you&apos;ve saved stays. If the free plan has lower limits, you keep what you have but can&apos;t add more past them.</p>
        <div className="m-billing-dialog-actions">
          <button type="button" className="m-btn" disabled={busy === "cancel"} onClick={() => setCancelling(false)}>Keep my plan</button>
          <button type="button" className="m-btn m-btn-p" disabled={busy === "cancel"} onClick={() => void cancel()}>{busy === "cancel" && <LoaderCircle className="spin" size={15} aria-hidden="true" />}Cancel subscription</button>
        </div>
      </div>
    </AppDialog>
  </div>;
}
