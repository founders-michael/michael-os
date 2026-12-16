import Link from "next/link";
import { requireAdminPage } from "@/lib/admin/admin-context";
import { can } from "@/lib/admin/permissions";
import { aiConfigHistory, liveAiConfig } from "@/lib/admin/ai-service";
import { getAiUsage, getBudget } from "@/lib/admin/ai-usage-service";
import { getPlans } from "@/lib/admin/features-service";
import { liveProductConfig } from "@/lib/admin/product-service";
import { rangeQuery, resolveDateRange } from "@/lib/admin/date-range";
import { formatCost, formatDateTime, formatInr, formatNumber, formatPercent } from "@/lib/admin/format";
import { budgetStage } from "@/lib/ai-config-model";
import { MAX_MEMORIES_PER_OWNER } from "@/lib/memory-validation";
import { entitlementsFor } from "@/lib/plan-limits-model";
import { getPlanCatalog, offeredPlans } from "@/lib/billing-catalog";
import { PageHeader, ScreenLink, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Badge, Callout, Card, EmptyState, Gauge, Kpi, StatusDot } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { ConfigForm, VersionHistory, type ConfigField } from "@/components/admin/ui/config-form";
import { DailySpendChart, PaceChart, TokensChart } from "@/components/admin/screens/ai-charts";
import { CostNote, UsageTable } from "@/components/admin/screens/ai-usage-tables";

export const instant = false;
export const metadata = { title: "AI Usage & Budgets" };

const TABS = [{ key: "spend", label: "Spend" }, { key: "policy", label: "Budget policy" }, { key: "limits", label: "Limits per plan" }, { key: "versions", label: "Versions" }] as const;
type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const BUDGET: ConfigField = { key: "monthlyBudgetInr", type: "number", title: "Monthly budget", description: "For LifestyleOS, on the calendar month in India. 0 means no budget.", min: 0, max: 100_000_000, suffix: "₹" };
const ALERTS: readonly ConfigField[] = [
  { key: "alertFirst", type: "range", title: "First alert", description: "Shown here and in the console's bell for people who set budgets.", min: 5, max: 200, step: 5, suffix: "%" },
  { key: "alertSecond", type: "range", title: "Second alert", description: "Must be above the first.", min: 5, max: 200, step: 5, suffix: "%" },
  { key: "alertThird", type: "range", title: "Third alert", description: "Must be above the second. It can be over 100.", min: 5, max: 200, step: 5, suffix: "%" },
];
const THROTTLE: readonly ConfigField[] = [
  { key: "throttle", type: "switch", title: "Act on the budget", description: "Off: alerts only. On: the steps below happen by themselves, and end when the month does." },
  { key: "economyFreeAt", type: "range", title: "Free plan on the quick model", description: "From this share of the budget, people on Free get the quick-action model for everything. 0 skips this step.", min: 0, max: 200, step: 5, suffix: "%" },
  { key: "economyAt", type: "range", title: "Everyone on the quick model", description: "Plus and Pro too. 0 skips this step.", min: 0, max: 200, step: 5, suffix: "%" },
  { key: "pauseAt", type: "range", title: "Pause Michael", description: "People are told he is back next month. Everything else keeps working. 0 never pauses.", min: 0, max: 200, step: 5, suffix: "%" },
];
const STAGES = { normal: { label: "Normal", tone: "ok" }, economy: { label: "Quick model", tone: "warn" }, paused: { label: "Paused", tone: "bad" } } as const;

export default async function AdminAiUsagePage({ searchParams }: PageProps) {
  const params = await searchParams;
  const tab = activeTab(TABS, params.tab);
  const { actor, allowed } = await requireAdminPage({ permission: "ai.read", screen: `ai-usage.${tab}` });
  if (!allowed) return <><PageHeader title="AI Usage & Budgets" /><LockedScreen title="AI Usage & Budgets" permissions={["ai.read"]} roleName={actor.roleName} /></>;
  const range = resolveDateRange(params);
  const canBudget = can(actor, "ai.budget");
  const header = <>
    <PageHeader title="AI Usage & Budgets" description={`What Michael costs in LifestyleOS, and what happens as the month's budget is spent · ${range.label} · IST`} />
    <Tabs label="Usage and budget" basePath="/admin/ai/usage" active={tab} params={Object.fromEntries(new URLSearchParams(rangeQuery(range)))} tabs={TABS} />
  </>;

  if (tab === "policy") {
    const [{ version, values }, budget, catalog] = await Promise.all([liveAiConfig(), getBudget(), getPlanCatalog()]);
    const form = { version, endpoint: "/api/admin/ai/budget", allowed: canBudget, permission: "ai.budget" as const };
    const unpriced = values.models.filter((model) => model.inputInr === null || model.outputInr === null).length;
    return <>
      {header}
      {(values.models.length === 0 || unpriced > 0) && <Callout tone="warn" title="The budget only sees models with a price">{values.models.length === 0 ? "No model has one yet, so spend reads as zero and no alert can fire." : `${unpriced} of ${values.models.length} have none.`} Enter prices on <Link href="/admin/ai/models">Models &amp; Tools</Link>.</Callout>}
      <Card flush title="Right now" description={`${formatCost(budget.spent.inr)} spent this month${budget.budgetInr ? ` of ${formatInr(budget.budgetInr)}` : ""}.`}>
        <div className="adm-row" style={{ gap: 20, padding: "14px 16px", flexWrap: "wrap" }}>{offeredPlans(catalog).map((plan) => { const stage = STAGES[budgetStage(values, budget.spent.inr, plan.isFree)]; return <span key={plan.key} className="adm-row" style={{ gap: 8 }}>{plan.name}<Badge tone={stage.tone} dot>{stage.label}</Badge></span>; })}</div>
      </Card>
      <Card flush title="Budget, alerts and throttling" description={version ? `Live: version ${version}. Published together.` : "Nothing published yet."}>
        <ConfigForm key={version} {...form} fields={[BUDGET, ...ALERTS, ...THROTTLE]} note="Applies within a minute. Roll back from Versions."
          values={{ monthlyBudgetInr: values.monthlyBudgetInr, alertFirst: values.alertFirst, alertSecond: values.alertSecond, alertThird: values.alertThird, throttle: values.throttle, economyFreeAt: values.economyFreeAt, economyAt: values.economyAt, pauseAt: values.pauseAt }} />
      </Card>
      <p className="adm-muted" style={{ fontSize: 12.5 }}>There is no AI work waiting in a queue to put off: every request is a person asking now. Reminders, digests and alerts use no model, so they are never slowed. WorkOS is not counted.</p>
    </>;
  }

  if (tab === "limits") {
    const [plans, product, catalog] = await Promise.all([getPlans(), liveProductConfig(), getPlanCatalog()]);
    return <>
      {header}
      <Card flush title="How much each plan may ask" actions={<ScreenLink href="/admin/features?tab=plans">Change</ScreenLink>}>
        <div className="adm-table-wrap"><table className="adm-table"><caption className="adm-sr">Limits per plan</caption>
          <thead><tr><th>Plan</th><th className="adm-right">Messages a day</th><th className="adm-right">Messages a minute</th><th className="adm-right">Memories kept</th><th>Over the limit</th></tr></thead>
          <tbody>{offeredPlans(catalog).map((plan) => { const limits = entitlementsFor(plans.values, plan.key); return <tr key={plan.key}><td>{plan.name}</td><td className="adm-right adm-num">{limits.michaelDaily === null ? "No limit" : formatNumber(limits.michaelDaily)}</td><td className="adm-right adm-num">{formatNumber(product.values.michaelPerMinute)}</td><td className="adm-right adm-num">{formatNumber(limits.memories ?? MAX_MEMORIES_PER_OWNER)}</td><td className="adm-muted">Michael asks them to wait</td></tr>; })}</tbody>
        </table></div>
      </Card>
      <p className="adm-muted" style={{ fontSize: 12.5 }}>Messages a minute is one number for everyone, on <Link href="/admin/config?tab=limits" style={{ textDecoration: "underline" }}>Product Configuration</Link>. Someone without a subscription is on the free plan.</p>
    </>;
  }

  if (tab === "versions") {
    const history = await aiConfigHistory();
    const missing = (["ai.models", "ai.tools", "ai.budget"] as const).find((permission) => !can(actor, permission));
    return <>{header}<Card title="Versions" description="Budget, routing, models and tools change together here. Rolling back needs the right to change all of them.">{history.length ? <VersionHistory rows={history} endpoint="/api/admin/ai/rollback" allowed={!missing} permission={missing ?? "ai.budget"} /> : <EmptyState title="Nothing published yet">There is no budget, so nothing is ever slowed or paused.</EmptyState>}</Card></>;
  }

  const [usage, budget] = await Promise.all([getAiUsage(range), getBudget()]);
  const today = budget.days[budget.day - 1]?.spend ?? 0;
  return <>
    {header}
    <div className="adm-grid adm-grid-kpi">
      <Kpi label="Spent this month" value={formatCost(budget.spent.inr)} hint={budget.spent.unpricedTokens > 0 ? "Some models have no price" : `Day ${budget.day} of ${budget.daysInMonth}`} />
      <Kpi label="Monthly budget" value={budget.budgetInr ? formatInr(budget.budgetInr) : "Not set"} hint={budget.used === null ? "Nothing is slowed or paused" : `${formatPercent(budget.used, 0)} used`} />
      <Kpi label="Today" value={formatCost(today)} hint={budget.budgetInr ? `Even pace is ${formatCost(budget.budgetInr / budget.daysInMonth)} a day` : "In rupees, IST"} />
      <Kpi label="Cost per active person" value={usage.costPerActive === null ? "—" : formatCost(usage.costPerActive)} hint={usage.costPerActive === null ? "Shown from 50 active people" : range.label} />
    </div>
    <div className="adm-grid adm-grid-main">
      <Card title="This month against the budget" description="Adding up from the 1st"><PaceChart series={budget.days} hasBudget={budget.budgetInr > 0} summary={`${formatCost(budget.spent.inr)} spent by day ${budget.day} of ${budget.daysInMonth}${budget.budgetInr ? `, of ${formatInr(budget.budgetInr)}` : ""}.`} /></Card>
      <Card title="Budget used" actions={<Link className="adm-btn adm-btn-sm" href="/admin/ai/usage?tab=policy">Policy</Link>}>
        {budget.used === null ? <EmptyState title="No budget set">Set one to get alerts as the month is spent.</EmptyState> : <Gauge value={budget.used} label={`${formatCost(budget.spent.inr)} of ${formatInr(budget.budgetInr)}`} tone={budget.used >= 1 ? "bad" : budget.used >= 0.8 ? "warn" : "ok"} detail={budget.forecastInr === null ? "Too early in the month for a forecast" : `On course for ${formatCost(budget.forecastInr)}`} />}
      </Card>
    </div>
    <div className="adm-grid adm-grid-main">
      <Card title="Each day" description="This month"><DailySpendChart series={budget.days} summary={`${formatCost(today)} today.`} /></Card>
      <Card flush title="Alerts" description="The scheduler checks every few minutes">{budget.alerts.length ? <ul className="adm-list">{budget.alerts.map((alert) => <li key={alert.id}><StatusDot tone={alert.percent >= 100 ? "bad" : "warn"} /><span className="adm-list-main"><strong style={{ fontWeight: 500 }}>{alert.percent}% of {formatInr(alert.budgetInr)}</strong><span>{formatInr(alert.spentInr)} spent · {formatDateTime(alert.createdAt)}</span></span></li>)}</ul> : <EmptyState title="No alerts yet">One appears when the month&apos;s spend reaches a percentage you chose.</EmptyState>}</Card>
    </div>
    <Card title="Tokens read and written" description={range.label}><TokensChart series={usage.series} summary={`${formatNumber(usage.totals.inputTokens)} read and ${formatNumber(usage.totals.outputTokens)} written.`} /></Card>
    <Card flush title="By model" description={range.label}><UsageTable dimension="model" rows={usage.byModel} total={usage.cost.inr} /></Card>
    <div className="adm-grid adm-grid-2">
      <Card flush title="By plan"><UsageTable dimension="plan" rows={usage.byPlan} total={usage.cost.inr} planNames={Object.fromEntries((await getPlanCatalog()).map((plan) => [plan.key, plan.name]))} /></Card>
      <Card flush title="By provider"><UsageTable dimension="provider" rows={usage.byProvider} total={usage.cost.inr} /></Card>
    </div>
    <CostNote unpriced={usage.cost.unpricedTokens} />
  </>;
}
