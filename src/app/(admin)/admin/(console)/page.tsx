import Link from "next/link";
import { Activity, Bot, ShieldAlert, Sparkles, UserPlus, Users } from "lucide-react";
import { requireAdminPage } from "@/lib/admin/admin-context";
import { getDashboard } from "@/lib/admin/dashboard-service";
import { resolveDateRange, rangeQuery } from "@/lib/admin/date-range";
import { changeRatio, formatCompact, formatCost, formatDateTime, formatInrCompact, formatNumber, formatPercent, formatRelative } from "@/lib/admin/format";
import { PageHeader, ScreenLink } from "@/components/admin/ui/page-header";
import { Badge, Card, Delta, EmptyState, Funnel, Kpi, Progress, SampleBadge, StatusDot } from "@/components/admin/ui/primitives";
import { GrowthChart, LatencyChart, MichaelChart, MrrChart, PlanMix } from "@/components/admin/screens/dashboard-charts";

export const instant = false;
export const metadata = { title: "Dashboard" };

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function AdminDashboardPage({ searchParams }: PageProps) {
  const { actor } = await requireAdminPage();
  const params = await searchParams;
  const range = resolveDateRange(params);
  const data = await getDashboard(actor, range);
  const { metrics } = data;
  const labels = metrics.series.slice(-30).map((point) => point.label);
  const toolSuccess = metrics.michael.toolCalls ? 1 - metrics.michael.toolFailures / metrics.michael.toolCalls : null;
  const funnel = metrics.funnel;
  const keep = rangeQuery(range);

  return <>
    <PageHeader title={`Good ${greeting()}, ${actor.name.split(" ")[0]}`} description={`LifestyleOS at a glance · ${range.label} · IST`}
      actions={<Badge tone="brand">{actor.roleName}</Badge>} />

    <div className="adm-grid adm-grid-kpi">
      <Kpi label="Total accounts" icon={<Users size={14} aria-hidden="true" />} value={formatNumber(metrics.totalUsers)}
        hint={`+${formatNumber(metrics.registrations.total)} in period`} delta={changeRatio(metrics.registrations.total, metrics.registrations.previous)} spark={metrics.series.map((point) => point.registrations)} />
      <Kpi label="Active in period" icon={<Activity size={14} aria-hidden="true" />} value={formatNumber(metrics.active.inRange)}
        delta={changeRatio(metrics.active.inRange, metrics.active.previous)} spark={metrics.series.map((point) => point.active)} />
      <Kpi label="DAU / WAU / MAU" value={<span>{formatCompact(metrics.active.dau)}<span className="adm-muted"> / </span>{formatCompact(metrics.active.wau)}<span className="adm-muted"> / </span>{formatCompact(metrics.active.mau)}</span>}
        hint={metrics.active.mau ? `Stickiness ${formatPercent(metrics.active.dau / metrics.active.mau, 0)} (DAU ÷ MAU)` : "No activity in 30 days"} />
      <Kpi label="30-day retention" value={metrics.retention.rate === null ? "—" : formatPercent(metrics.retention.rate)}
        hint={metrics.retention.cohort ? `${formatNumber(metrics.retention.retained)} of ${formatNumber(metrics.retention.cohort)} who joined 30–60 days ago` : "No one joined 30–60 days ago"} />
      <Kpi label="Messages to Michael" icon={<Bot size={14} aria-hidden="true" />} value={formatNumber(metrics.michael.turns)}
        delta={changeRatio(metrics.michael.turns, metrics.michael.previousTurns)} spark={metrics.series.map((point) => point.turns)} />
      <Kpi label="Tool success" icon={<Sparkles size={14} aria-hidden="true" />} value={toolSuccess === null ? "—" : formatPercent(toolSuccess)}
        hint={`${formatNumber(metrics.michael.toolCalls)} calls · ${formatNumber(metrics.michael.toolFailures)} failed`} />
      {data.aiSpend && <Kpi label="Michael this month" value={formatCost(data.aiSpend.inr)} hint={data.aiSpend.used !== null ? `${formatPercent(data.aiSpend.used, 0)} of the budget` : data.aiSpend.unpriced ? "Some models have no price" : "No budget set"} />}
      {data.revenue && <Kpi label="MRR" sample value={formatInrCompact(data.revenue.mrrInr)} delta={data.revenue.mrrChange} spark={data.revenue.mrrSeries} />}
      {data.revenue && <Kpi label="Trial → paid" sample value={formatPercent(data.revenue.trialConversion)} hint={`ARPU ${formatInrCompact(data.revenue.arpuInr)}`} />}
    </div>

    <div className="adm-grid adm-grid-main">
      <Card title="Growth" description="Active accounts and sign-ups per period"
        actions={<Link className="adm-btn adm-btn-sm" href={`/admin/users?${keep}`}>Users</Link>}>
        <GrowthChart series={metrics.series} summary={`Over ${range.label.toLowerCase()}, ${formatNumber(metrics.registrations.total)} sign-ups and ${formatNumber(metrics.active.inRange)} active accounts.`} />
      </Card>
      <Card title="Onboarding funnel" description="Accounts created in this period">
        {funnel.registered === 0
          ? <EmptyState title="No sign-ups in this period" icon={<UserPlus aria-hidden="true" />}>Choose a longer range in the header.</EmptyState>
          : <Funnel label="Onboarding funnel" steps={[
            { label: "Signed up", value: funnel.registered },
            { label: "Verified email", value: funnel.verified },
            { label: "Started onboarding", value: funnel.started },
            { label: "Finished onboarding", value: funnel.completed },
            { label: "Planned something", value: funnel.planned },
            { label: "Talked to Michael", value: funnel.michael },
          ]} />}
      </Card>
    </div>

    <div className="adm-grid adm-grid-main">
      <Card title="Michael" description="LifestyleOS messages and tool calls"
        actions={<ScreenLink href="/admin/ai">AI Control Center</ScreenLink>}>
        <MichaelChart series={metrics.series} summary={`${formatNumber(metrics.michael.turns)} messages and ${formatNumber(metrics.michael.toolCalls)} tool calls in the period.`} />
      </Card>
      <Card title="Feature adoption" description={`Share of all ${formatNumber(metrics.adoption.users)} accounts that have ever used each`}>
        <div style={{ display: "grid", gap: 10 }}>
          {metrics.adoption.features.map((feature) => <div key={feature.key} style={{ display: "grid", gap: 4 }}>
            <div className="adm-between" style={{ fontSize: 13 }}><span>{feature.label}</span><span className="adm-num adm-muted">{formatPercent(feature.share, 0)} · {formatNumber(feature.users)}</span></div>
            <Progress value={feature.share} label={`${feature.label} adoption`} />
          </div>)}
        </div>
      </Card>
    </div>

    <div className="adm-grid adm-grid-3">
      <Card title={<>Service health <SampleBadge source="an APM or uptime monitor" /></>} description="Latency, errors and uptime"
        actions={<ScreenLink href="/admin/health">Health</ScreenLink>}>
        <div className="adm-grid adm-grid-3" style={{ gap: 8, marginBottom: 8 }}>
          <div><div className="adm-muted" style={{ fontSize: 12 }}>Uptime 30 d</div><strong className="adm-num">{formatPercent(data.service.uptime30d, 2)}</strong></div>
          <div><div className="adm-muted" style={{ fontSize: 12 }}>p95</div><strong className="adm-num">{data.service.p95Ms} ms</strong></div>
          <div><div className="adm-muted" style={{ fontSize: 12 }}>Errors</div><strong className="adm-num">{formatPercent(data.service.errorRate, 2)}</strong></div>
        </div>
        <LatencyChart values={data.service.latencySeries} labels={labels} summary="Sample p95 latency trend; not production data." />
      </Card>
      <Card title="Open incidents" actions={<ScreenLink href="/admin/incidents">Incidents</ScreenLink>} flush>
        {data.incidents === null ? <EmptyState title="Needs ops.incidents" icon={<ShieldAlert aria-hidden="true" />}>Incidents are visible to operations roles.</EmptyState>
          : data.incidents.length === 0 ? <EmptyState title="No open incidents">Everything declared has been resolved.</EmptyState>
            : <ul className="adm-list">{data.incidents.map((incident) => <li key={incident.id}>
              <StatusDot tone={incident.severity === "SEV1" || incident.severity === "SEV2" ? "bad" : "warn"} />
              <Link href={`/admin/incidents?incident=${incident.id}`} className="adm-list-main"><strong style={{ fontWeight: 500 }}>{incident.title}</strong><span>{incident.severity} · {incident.service} · {formatRelative(incident.startedAt)}</span></Link>
              <Badge tone="warn">{incident.status.toLowerCase()}</Badge>
            </li>)}</ul>}
      </Card>
      <Card title="Admin activity" actions={data.recentAudit ? <Link className="adm-btn adm-btn-sm" href="/admin/security">Audit log</Link> : undefined} flush>
        {data.recentAudit === null ? <EmptyState title="Needs audit.read" icon={<ShieldAlert aria-hidden="true" />}>The audit log is visible to security roles.</EmptyState>
          : data.recentAudit.length === 0 ? <EmptyState title="No admin actions in this period" />
            : <ul className="adm-list">{data.recentAudit.map((row) => <li key={row.id}>
              <StatusDot tone={row.result === "SUCCESS" ? "ok" : row.result === "DENIED" ? "warn" : "bad"} />
              <div className="adm-list-main"><strong style={{ fontWeight: 500 }} className="adm-mono">{row.action}</strong><span>{row.actor} · {formatDateTime(row.at)}</span></div>
              {row.result !== "SUCCESS" && <Badge tone={row.result === "DENIED" ? "warn" : "bad"}>{row.result.toLowerCase()}</Badge>}
            </li>)}</ul>}
      </Card>
    </div>

    {data.revenue && <div className="adm-grid adm-grid-2">
      <Card title={<>Revenue <SampleBadge source="a payment gateway" /></>} description="Monthly recurring revenue" actions={<ScreenLink href="/admin/billing">Billing</ScreenLink>}>
        <div className="adm-row" style={{ gap: 16, marginBottom: 8 }}>
          <strong className="adm-num" style={{ fontSize: 22 }}>{formatInrCompact(data.revenue.mrrInr)}</strong>
          <Delta ratio={data.revenue.mrrChange} />
          <span className="adm-muted">ARR {formatInrCompact(data.revenue.arrInr)}</span>
        </div>
        <MrrChart values={data.revenue.mrrSeries} labels={labels} summary="Sample MRR trend; not production data." />
      </Card>
      <Card title={<>Plan mix <SampleBadge source="a subscription table" /></>} description="Accounts by plan">
        <PlanMix data={data.revenue.planMix} summary="Sample plan mix; not production data." />
      </Card>
    </div>}
  </>;
}

function greeting() {
  const hour = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(new Date()));
  return hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
}
