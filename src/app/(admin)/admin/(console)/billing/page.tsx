import { requireAdminPage } from "@/lib/admin/admin-context";
import { can } from "@/lib/admin/permissions";
import { rangeQuery, resolveDateRange } from "@/lib/admin/date-range";
import { formatInr, formatInrCompact, formatNumber, formatPercent } from "@/lib/admin/format";
import { sampleBilling } from "@/lib/admin/mock/billing-mock";
import type { BillingSource } from "@/lib/admin/revenue-model";
import { PageHeader, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Card, Kpi, Progress, SampleBadge } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { SampleNotice } from "@/components/admin/screens/sample-ui";
import { CouponsPanel, MethodsDonut, MrrByPlan, PaymentDrawer, PaymentsTable, PlanCards, RefundsTable, SubscribersDonut, SubscribersTable } from "@/components/admin/screens/billing-panels";

export const instant = false;
export const metadata = { title: "Subscriptions & Billing" };

const TABS = [{ key: "overview", label: "Overview" }, { key: "plans", label: "Plans" }, { key: "subscribers", label: "Subscribers" }, { key: "transactions", label: "Transactions" }, { key: "coupons", label: "Coupons" }, { key: "refunds", label: "Refunds" }] as const;
type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || undefined;
const NEEDS = "a payment gateway (Razorpay), its webhooks and our own subscription, payment and refund tables";
/* MOCK: replace with real source — the one line to change when billing exists. */
const billing: BillingSource = sampleBilling;
const LIMIT = 15;

/** One page of a list, with its pager. */
function pageOf<T>(rows: readonly T[], value: string | undefined) {
  const page = Math.min(Math.max(1, Math.trunc(Number(value)) || 1), Math.max(1, Math.ceil(rows.length / LIMIT)));
  return { rows: rows.slice((page - 1) * LIMIT, page * LIMIT), pagination: { page, limit: LIMIT, total: rows.length } };
}

export default async function AdminBillingPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const tab = activeTab(TABS, params.tab);
  const { actor, allowed } = await requireAdminPage({ permission: "billing.read", screen: `billing.${tab}` });
  if (!allowed) return <><PageHeader title="Subscriptions & Billing" /><LockedScreen title="Subscriptions & Billing" permissions={["billing.read"]} roleName={actor.roleName} /></>;
  const range = resolveDateRange(params);
  const keep = Object.fromEntries(new URLSearchParams(rangeQuery(range)));
  const canRefund = can(actor, "billing.refund"), canPlans = can(actor, "billing.plans");
  const q = one(params.q)?.toLowerCase() ?? "";
  const status = one(params.status);
  const header = <>
    <PageHeader title="Subscriptions & Billing" description={`Plans, payments and refunds for LifestyleOS · ${range.label} · IST`} actions={billing.sample ? <SampleBadge source={NEEDS} /> : undefined} />
    {billing.sample && <SampleNotice needs={NEEDS} what="LifestyleOS does not take payments yet, so everyone is on Free." />}
    <Tabs label="Billing sections" basePath="/admin/billing" active={tab} params={keep} tabs={TABS} />
  </>;

  if (tab === "plans") return <>{header}<PlanCards plans={billing.plans()} canChange={canPlans} /></>;

  if (tab === "subscribers") {
    const plan = one(params.plan);
    const found = billing.subscribers().filter((row) => (!q || row.name.toLowerCase().includes(q) || row.email.includes(q)) && (!status || row.status === status) && (!plan || row.plan === plan));
    return <>{header}<Card flush><SubscribersTable {...pageOf(found, one(params.page))} canManage={canRefund} /></Card></>;
  }

  if (tab === "transactions") {
    const all = billing.payments();
    const method = one(params.method);
    const found = all.filter((row) => (!q || row.subscriber.toLowerCase().includes(q) || row.invoice.toLowerCase().includes(q)) && (!status || row.status === status) && (!method || row.method === method));
    const view = pageOf(found, one(params.page));
    const query = new URLSearchParams(Object.entries({ ...keep, tab, q, status, method, page: one(params.page) }).filter((entry): entry is [string, string] => Boolean(entry[1])));
    const selected = all.find((row) => row.id === one(params.payment));
    return <>
      {header}
      <Card flush><PaymentsTable {...view} hrefFor={Object.fromEntries(view.rows.map((row) => [row.id, `/admin/billing?${query}&payment=${row.id}`]))} /></Card>
      {selected && <PaymentDrawer key={selected.id} payment={selected} canRefund={canRefund} />}
    </>;
  }

  if (tab === "coupons") return <>{header}<Card flush><CouponsPanel coupons={billing.coupons()} canManage={canPlans} now={new Date().toISOString()} /></Card></>;
  if (tab === "refunds") return <>{header}<Card flush title="Refund requests" description={canRefund ? "Approving one sends the money back. You cannot approve your own." : "Finance decides. You can escalate one that cannot wait."}><RefundsTable refunds={billing.refunds()} canDecide={canRefund} /></Card></>;

  const data = billing.overview(range.key);
  const { movement } = data;
  const steps = [
    { label: "Started the period", value: movement.opening, sign: "" }, { label: "New subscribers", value: movement.added, sign: "+" }, { label: "Upgrades", value: movement.upgraded, sign: "+" },
    { label: "Downgrades", value: movement.downgraded, sign: "−" }, { label: "Cancelled", value: movement.lost, sign: "−" }, { label: "Now", value: movement.closing, sign: "" },
  ];
  return <>
    {header}
    <div className="adm-grid adm-grid-kpi">
      <Kpi label="MRR" sample value={formatInrCompact(data.mrrInr)} delta={data.mrrChange} />
      <Kpi label="ARR" sample value={formatInrCompact(data.arrInr)} hint="Twelve times MRR" />
      <Kpi label="Paying" sample value={formatNumber(data.subscribers)} hint={`${formatInr(data.arpuInr)} each a month`} />
      <Kpi label="Monthly churn" sample value={formatPercent(data.churnRate)} hint="Of last month's revenue" />
      <Kpi label="On trial" sample value={formatNumber(data.trials)} hint={`${formatPercent(data.trialConversion, 0)} go on to pay`} />
      <Kpi label="Failed payments" sample value={formatNumber(data.failedPayments)} hint={range.label} />
    </div>
    <div className="adm-grid adm-grid-main">
      <Card title={<>MRR by plan <SampleBadge source={NEEDS} /></>} description="The last twelve months"><MrrByPlan series={data.mrrByPlan} summary="Sample monthly recurring revenue by plan; not production data." /></Card>
      <Card title={<>Who pays for what <SampleBadge source={NEEDS} /></>}><SubscribersDonut data={data.planMix} /></Card>
    </div>
    <div className="adm-grid adm-grid-3">
      <Card title={<>How MRR moved <SampleBadge source={NEEDS} /></>} description={range.label}><div style={{ display: "grid", gap: 10 }}>{steps.map((step) => <div key={step.label} className="adm-cost-row"><div className="adm-between"><span>{step.label}</span><span className="adm-num">{step.sign}{formatInrCompact(step.value)}</span></div><Progress value={step.value} max={movement.closing} tone={step.sign === "−" ? "bad" : step.sign === "+" ? "ok" : undefined} label={step.label} /></div>)}</div></Card>
      <Card title={<>How people pay <SampleBadge source={NEEDS} /></>}><MethodsDonut data={data.methods} /></Card>
      <Card flush title={<>Why payments fail <SampleBadge source={NEEDS} /></>}><div className="adm-table-wrap"><table className="adm-table"><caption className="adm-sr">Failed payments by reason (sample)</caption><thead><tr><th>Reason</th><th className="adm-right">Failed</th><th className="adm-right">Paid later</th></tr></thead><tbody>{data.failures.map((row) => <tr key={row.reason}><td>{row.reason}</td><td className="adm-right adm-num">{formatNumber(row.count)}</td><td className="adm-right adm-num">{formatPercent(row.count ? row.recovered / row.count : null, 0)}</td></tr>)}</tbody></table></div></Card>
    </div>
  </>;
}
