import { requireAdminPage } from "@/lib/admin/admin-context";
import { can } from "@/lib/admin/permissions";
import { jobOverview, jobRunsQuerySchema, listJobRuns } from "@/lib/admin/jobs-service";
import { rangeQuery, resolveDateRange } from "@/lib/admin/date-range";
import { formatNumber, formatPercent } from "@/lib/admin/format";
import { PageHeader, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Callout, Card, Kpi } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { SCHEDULER_LATE_MINUTES } from "@/lib/scheduled-jobs-model";
import { JobRunsTable, JobsTable } from "@/components/admin/screens/jobs-panels";
import { JobThroughputChart } from "@/components/admin/screens/ops-charts";

export const instant = false;
export const metadata = { title: "Background Jobs" };

const TABS = [{ key: "jobs", label: "Jobs" }, { key: "failed", label: "Failed" }, { key: "history", label: "History" }] as const;
type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || undefined;

export default async function AdminJobsPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const tab = activeTab(TABS, params.tab);
  const { actor, allowed } = await requireAdminPage({ permission: "ops.jobs", screen: `jobs.${tab}` });
  const range = resolveDateRange(params);
  const header = <>
    <PageHeader title="Background Jobs" description={`Reminders, digests, check-ins, alerts and upkeep, run by one scheduler · ${range.label} · IST`} />
    <Tabs label="Job sections" basePath="/admin/jobs" active={tab} params={Object.fromEntries(new URLSearchParams(rangeQuery(range)))} tabs={TABS} />
  </>;
  if (!allowed) return <>{header}<LockedScreen title="Background Jobs" permissions={["ops.jobs"]} roleName={actor.roleName} /></>;
  const canRun = can(actor, "ops.jobs");

  if (tab === "jobs") {
    const now = new Date();
    const { jobs, throughput } = await jobOverview(range, now);
    const runs = jobs.reduce((sum, job) => sum + job.runs, 0);
    const failures = jobs.reduce((sum, job) => sum + job.failures, 0);
    const handled = jobs.reduce((sum, job) => sum + job.processed, 0);
    const late = jobs.filter((job) => job.state === "late" || job.state === "never");
    const paused = jobs.filter((job) => job.paused).length;
    return <>
      {header}
      {late.length === jobs.length && <Callout tone="bad" title="The scheduler is not calling">No job has started in the last {SCHEDULER_LATE_MINUTES} minutes. Check that the host&apos;s cron calls the reminder endpoint with CRON_SECRET.</Callout>}
      <div className="adm-grid adm-grid-kpi">
        <Kpi label="Handled" value={formatNumber(handled)} hint="Sends and clean-ups" />
        <Kpi label="Runs" value={formatNumber(runs)} hint="Most find nothing due" />
        <Kpi label="Success rate" value={formatPercent(runs ? (runs - failures) / runs : null, 2)} hint={`${formatNumber(failures)} failed`} />
        <Kpi label="Paused" value={formatNumber(paused)} hint={paused ? "Skipped by the scheduler" : "Nothing paused"} />
      </div>
      <Card flush><JobsTable jobs={jobs} canRun={canRun} now={now.toISOString()} /></Card>
      <Card title="Handled over time" description={range.label}>
        <JobThroughputChart series={throughput} summary={`${formatNumber(handled)} sends and clean-ups in ${range.label.toLowerCase()}.`} />
      </Card>
      <p className="adm-muted" style={{ fontSize: 12.5 }}>There is no queue to inspect: each job claims the work that is due in one short run, so nothing waits in &ldquo;running&rdquo; and there is nothing to cancel.</p>
    </>;
  }

  const parsed = jobRunsQuerySchema.safeParse({ page: one(params.page), job: one(params.job), trigger: one(params.trigger), status: tab === "failed" ? "FAILED" : one(params.status) });
  const runs = await listJobRuns(parsed.success ? parsed.data : jobRunsQuerySchema.parse(tab === "failed" ? { status: "FAILED" } : {}), range);
  return <>
    {header}
    <Card flush><JobRunsTable rows={runs.rows} pagination={{ page: runs.page, limit: runs.limit, total: runs.total }} canRun={canRun} failedOnly={tab === "failed"} /></Card>
  </>;
}
