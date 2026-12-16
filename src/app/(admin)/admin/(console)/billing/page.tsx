import { requireAdminPage } from "@/lib/admin/admin-context";
import { can } from "@/lib/admin/permissions";
import { rangeQuery, resolveDateRange } from "@/lib/admin/date-range";
import { formatNumber, formatPercent } from "@/lib/admin/format";
import { sampleBilling } from "@/lib/admin/mock/billing-mock";
import { billingOverview, gatewayStatus, listAdminPlans, listPayments, listSubscriptions, SUBSCRIBER_FILTERS } from "@/lib/admin/billing-admin-service";
import { formatRupees, METHOD_NAMES } from "@/lib/billing-model";
import { getPlanCatalog } from "@/lib/billing-catalog";
import { PageHeader, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Card, Kpi, SampleBadge } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { SampleNotice } from "@/components/admin/screens/sample-ui";
import { CouponsPanel, MethodsDonut, RefundsTable, SubscribersDonut } from "@/components/admin/screens/billing-panels";
import { PlansManager, RealPaymentDrawer, RealPaymentsTable, SubscriptionsTable } from "@/components/admin/screens/billing-plans";

export const instant = false;
export const metadata = { title: "Subscriptions & Billing" };

const TABS = [{ key: "overview", label: "Overview" }, { key: "plans", label: "Plans" }, { key: "subscribers", label: "Subscribers" }, { key: "transactions", label: "Transactions" }, { key: "coupons", label: "Coupons" }, { key: "refunds", label: "Refunds" }] as const;
type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || undefined;
const pageOf = (value: string | undefined) => Math.min(1000, Math.max(1, Math.trunc(Number(value)) || 1));
const SAMPLE_NEEDS = "Razorpay offers and refunds wired into MichaelOS";

export default async function AdminBillingPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const tab = activeTab(TABS, params.tab);
  const { actor, allowed } = await requireAdminPage({ permission: "billing.read", screen: `billing.${tab}` });
  if (!allowed) return <><PageHeader title="Subscriptions & Billing" /><LockedScreen title="Subscriptions & Billing" permissions={["billing.read"]} roleName={actor.roleName} /></>;
  const range = resolveDateRange(params);
  const keep = Object.fromEntries(new URLSearchParams(rangeQuery(range)));
  const canRefund = can(actor, "billing.refund"), canPlans = can(actor, "billing.plans");
  const q = one(params.q)?.trim().slice(0, 120);
  const status = one(params.status);
  const sampleTab = tab === "coupons" || tab === "refunds";
  const header = <>
    <PageHeader title="Subscriptions & Billing" description={`Plans, subscribers and payments for LifestyleOS · ${range.label} · IST · prices include 18% GST`} actions={sampleTab ? <SampleBadge source={SAMPLE_NEEDS} /> : undefined} />
    {sampleTab && <SampleNotice needs={SAMPLE_NEEDS} what={tab === "coupons" ? "Coupons are not offered at checkout yet." : "Refunds are made in the Razorpay Dashboard for now; a refunded payment shows under Transactions."} />}
    <Tabs label="Billing sections" basePath="/admin/billing" active={tab} params={keep} tabs={TABS} />
  </>;

  if (tab === "plans") {
    const plans = await listAdminPlans();
    return <>{header}<div style={{ display: "grid", gap: 16 }}><PlansManager plans={plans} canChange={canPlans} gateway={gatewayStatus()} /></div></>;
  }

  if (tab === "subscribers") {
    const plan = one(params.plan);
    const [list, plans] = await Promise.all([
      listSubscriptions({ q, status, plan: plan && /^[a-z][a-z0-9-]{1,11}$/.test(plan) ? plan : undefined, page: pageOf(one(params.page)) }),
      getPlanCatalog().then((catalog) => catalog.filter((item) => !item.isFree)),
    ]);
    return <>{header}<Card flush><SubscriptionsTable {...list} canManage={canRefund}
      filters={Object.entries(SUBSCRIBER_FILTERS).map(([value, filter]) => ({ value, label: filter.label }))} plans={plans.map((item) => ({ value: item.key, label: item.name }))} /></Card></>;
  }

  if (tab === "transactions") {
    const method = one(params.method);
    const list = await listPayments({ q, status, method: method && METHOD_NAMES.includes(method) ? method : undefined, page: pageOf(one(params.page)) });
    const query = new URLSearchParams(Object.entries({ ...keep, tab, q, status, method, page: one(params.page) }).filter((entry): entry is [string, string] => Boolean(entry[1])));
    const selectedId = one(params.payment);
    const selected = list.rows.find((row) => row.id === selectedId);
    return <>
      {header}
      <Card flush><RealPaymentsTable {...list} methods={METHOD_NAMES} hrefFor={Object.fromEntries(list.rows.map((row) => [row.id, `/admin/billing?${query}&payment=${row.id}`]))} /></Card>
      {selected && <RealPaymentDrawer key={selected.id} payment={selected} />}
    </>;
  }

  if (tab === "coupons") return <>{header}<Card flush><CouponsPanel coupons={sampleBilling.coupons()} canManage={canPlans} now={new Date().toISOString()} /></Card></>;
  if (tab === "refunds") return <>{header}<Card flush title={<>Refund requests <SampleBadge source={SAMPLE_NEEDS} /></>} description={canRefund ? "Approving one sends the money back. You cannot approve your own." : "Finance decides. You can escalate one that cannot wait."}><RefundsTable refunds={sampleBilling.refunds()} canDecide={canRefund} /></Card></>;

  const data = await billingOverview(range);
  const gateway = gatewayStatus();
  return <>
    {header}
    {!gateway.name && <p className="adm-muted" style={{ margin: 0 }}>No payment gateway is set on this server, so nobody can subscribe yet. See Plans.</p>}
    <div className="adm-grid adm-grid-kpi">
      <Kpi label="MRR" value={formatRupees(data.mrrPaise)} hint="Yearly plans count a twelfth" />
      <Kpi label="ARR" value={formatRupees(data.arrPaise)} hint="Twelve times MRR" />
      <Kpi label="Paying" value={formatNumber(data.paying)} hint={data.arpuPaise !== null ? `${formatRupees(data.arpuPaise)} each a month` : "Nobody pays yet"} />
      <Kpi label="On trial" value={formatNumber(data.trials)} hint="Not charged until the trial ends" />
      <Kpi label="Collected" value={formatRupees(data.collectedPaise)} hint={`${formatNumber(data.payments)} ${data.payments === 1 ? "payment" : "payments"} · ${range.label}`} />
      <Kpi label="Failed payments" value={formatNumber(data.failedPayments)} hint={data.refundedPaise ? `${formatRupees(data.refundedPaise)} refunded` : range.label} />
    </div>
    <div className="adm-grid adm-grid-3">
      <Card title="Who is on which plan" description="Now; free is everyone with LifestyleOS and no subscription"><SubscribersDonut data={data.planMix} /></Card>
      <Card title="MRR by plan" description="Now">{data.mrrByPlan.length ? <ul className="adm-bars-list">{data.mrrByPlan.map((row) => <li key={row.label}><span>{row.label}</span><span className="adm-num">{formatRupees(row.value * 100)}</span></li>)}</ul> : <p className="adm-muted">No paid plan yet.</p>}</Card>
      <Card title="Movement" description={range.label}><ul className="adm-bars-list">
        <li><span>New subscriptions</span><span className="adm-num">{formatNumber(data.started)}</span></li>
        <li><span>Plan changes booked</span><span className="adm-num">{formatNumber(data.changes)}</span></li>
        <li><span>Cancelled</span><span className="adm-num">{formatNumber(data.cancelled)}</span></li>
        <li><span>Churn</span><span className="adm-num">{formatPercent(data.churn)}</span></li>
      </ul></Card>
    </div>
    <div className="adm-grid adm-grid-2">
      <Card title="How people pay" description={range.label}>{data.methods.length ? <MethodsDonut data={data.methods} /> : <p className="adm-muted">No payments in this period.</p>}</Card>
      <Card flush title="Why payments fail" description={range.label}><div className="adm-table-wrap"><table className="adm-table"><caption className="adm-sr">Failed payments by reason</caption><thead><tr><th>Reason</th><th className="adm-right">Failed</th></tr></thead>
        <tbody>{data.failures.length ? data.failures.map((row) => <tr key={row.reason}><td>{row.reason}</td><td className="adm-right adm-num">{formatNumber(row.count)}</td></tr>) : <tr><td colSpan={2} className="adm-muted">No failed payments in this period.</td></tr>}</tbody></table></div></Card>
    </div>
  </>;
}
