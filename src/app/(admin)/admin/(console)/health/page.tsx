import { requireAdminPage } from "@/lib/admin/admin-context";
import { OPS_PERMISSIONS } from "@/lib/admin/admin-nav";
import { checkLatency, currentHealth, jobStates, openIncidents, recentServerErrors, uptimeHistory, UPTIME_DAYS } from "@/lib/admin/health-service";
import { overallHealth, SERVICES, type ServiceStatus } from "@/lib/service-checks-model";
import type { JobState } from "@/lib/scheduled-jobs-model";
import { sampleServiceMetrics } from "@/lib/admin/mock/infra-mock";
import { formatDateTime, formatNumber, formatPercent, formatRelative, formatTime } from "@/lib/admin/format";
import { PageHeader, ScreenLink } from "@/components/admin/ui/page-header";
import { Badge, Callout, Card, EmptyState, Kpi, SampleBadge, UptimeStrip, type Tone } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { RunChecksButton } from "@/components/admin/screens/ops-actions";
import { CheckLatencyChart, ErrorsChart } from "@/components/admin/screens/ops-charts";

export const instant = false;
export const metadata = { title: "Platform Health" };

const STATUS: Record<ServiceStatus, { label: string; tone: Tone }> = { ok: { label: "Answering", tone: "ok" }, slow: { label: "Slow", tone: "warn" }, down: { label: "Not answering", tone: "bad" }, idle: { label: "Not used lately", tone: "neutral" }, off: { label: "Not set up", tone: "neutral" } };
const JOB_STATE: Record<JobState, { label: string; tone: Tone }> = { ok: { label: "On time", tone: "ok" }, late: { label: "Late", tone: "bad" }, failing: { label: "Failing", tone: "bad" }, paused: { label: "Paused", tone: "warn" }, never: { label: "Never run", tone: "neutral" } };

export default async function AdminHealthPage() {
  const { actor, allowed } = await requireAdminPage({ permission: OPS_PERMISSIONS, screen: "health" });
  if (!allowed) return <><PageHeader title="Platform Health" /><LockedScreen title="Platform Health" permissions={OPS_PERMISSIONS} roleName={actor.roleName} /></>;

  const now = new Date();
  const [health, uptime, latency, errors, jobs, incidents] = await Promise.all([currentHealth(), uptimeHistory(now), checkLatency(now), recentServerErrors(now), jobStates(now), openIncidents()]);
  const overall = overallHealth(health.checks);
  const answering = health.checks.filter((check) => check.status === "ok" || check.status === "slow").length;
  const judged = health.checks.filter((check) => check.status !== "off" && check.status !== "idle").length;
  const off = health.checks.filter((check) => check.status === "off").length;
  const late = jobs.filter((job) => job.state === "late" || job.state === "failing");
  const sample = sampleServiceMetrics("24h", 24);

  return <>
    <PageHeader title="Platform Health" description={`Live checks, ${formatTime(health.checkedAt)}. Uptime is measured on every scheduler call.`} actions={<RunChecksButton />} />
    <Callout tone={overall.state === "ok" ? "info" : overall.state === "degraded" ? "warn" : "bad"} title={overall.title}>{overall.detail}{late.length > 0 && ` ${late.length} scheduled ${late.length === 1 ? "job is" : "jobs are"} late or failing.`}</Callout>
    <div className="adm-grid adm-grid-kpi">
      <Kpi label="Services answering" value={`${answering} / ${judged}`} hint={off ? `${off} not set up here` : judged < SERVICES.length ? "Email: nothing sent lately" : "Checked live"} />
      <Kpi label="Server errors, 24 h" value={formatNumber(errors.total)} hint="Caught by the app" />
      <Kpi label="Open incidents" value={formatNumber(incidents.length)} hint={incidents.length ? "See below" : "None declared"} />
      <Kpi label="API p95" value={`${sample.p95Ms} ms`} sample hint={`${formatNumber(sample.rpm)} requests a minute`} />
    </div>

    <Card title="Services" description={`Live answer and ${UPTIME_DAYS} days of checks`} flush>
      <ul className="adm-list">
        {uptime.map((service) => {
          const check = health.checks.find((item) => item.key === service.key)!;
          const status = STATUS[check.status];
          return <li key={service.key} className="adm-service">
            <div className="adm-list-main"><strong>{service.name} <span className="adm-muted" style={{ fontWeight: 400 }}>{service.vendor}</span></strong><span>{check.detail}</span></div>
            <UptimeStrip cells={service.cells} label={`${service.name} uptime`} />
            <span className="adm-num adm-service-up">{service.uptime === null ? <span className="adm-muted">no history</span> : formatPercent(service.uptime, 2)}<small>{service.measuredDays} of {UPTIME_DAYS} days</small></span>
            <span className="adm-num adm-muted" style={{ width: 64, textAlign: "right" }}>{check.ms === null ? "—" : `${check.ms} ms`}</span>
            <Badge tone={status.tone} dot>{status.label}</Badge>
          </li>;
        })}
      </ul>
    </Card>

    <div className="adm-grid adm-grid-2">
      <Card title="Answer time" description="Average per hour, last 24 hours, from our own checks">
        {latency.checks === 0 ? <EmptyState title="No checks recorded yet">Each scheduler call writes one.</EmptyState>
          : <CheckLatencyChart series={latency.series} summary={`${formatNumber(latency.checks)} checks in 24 hours, ${formatNumber(latency.failures)} failed.`} />}
      </Card>
      <Card title="Server errors" description="Per hour, last 24 hours" actions={<ScreenLink href="/admin/incidents?tab=logs">Open logs</ScreenLink>}>
        <ErrorsChart series={errors.series} summary={`${formatNumber(errors.total)} server errors in the last 24 hours.`} />
      </Card>
    </div>

    <div className="adm-grid adm-grid-3">
      <Card title="Scheduled jobs" flush actions={<ScreenLink href="/admin/jobs">Background Jobs</ScreenLink>}>
        <ul className="adm-list">{jobs.map((job) => <li key={job.key}>
          <div className="adm-list-main"><strong style={{ fontWeight: 500 }}>{job.name}</strong><span>{job.lastStartedAt ? `Ran ${formatRelative(job.lastStartedAt, now)}` : "No run recorded"}</span></div>
          <Badge tone={JOB_STATE[job.state].tone} dot>{JOB_STATE[job.state].label}</Badge>
        </li>)}</ul>
      </Card>
      <Card title="Open incidents" flush actions={<ScreenLink href="/admin/incidents">Incidents</ScreenLink>}>
        {incidents.length === 0 ? <EmptyState title="No open incidents" /> : <ul className="adm-list">{incidents.map((incident) => <li key={incident.id}>
          <a className="adm-list-main" href={`/admin/incidents?incident=${incident.id}`}><strong style={{ fontWeight: 500 }}>{incident.title}</strong><span>{incident.service} · {formatRelative(incident.startedAt, now)}</span></a>
          <Badge tone={incident.severity === "SEV1" || incident.severity === "SEV2" ? "bad" : "warn"}>{incident.severity}</Badge>
        </li>)}</ul>}
      </Card>
      <Card title="Latest errors" flush>
        {errors.latest.length === 0 ? <EmptyState title="No server errors in 24 hours" /> : <ul className="adm-list">{errors.latest.map((error) => <li key={error.id}>
          <div className="adm-list-main"><strong className="adm-mono" style={{ fontWeight: 500 }}>{error.errorName}</strong><span className="adm-mono">{error.method} {error.route}</span></div>
          <span className="adm-muted" title={formatDateTime(error.occurredAt)}>{formatRelative(error.occurredAt, now)}</span>
        </li>)}</ul>}
      </Card>
    </div>
    <p className="adm-muted" style={{ fontSize: 12.5 }}><SampleBadge source="request metrics from the host or an APM" /> API latency and request rate are samples: no request metrics are collected. Everything else on this page is measured.</p>
  </>;
}
