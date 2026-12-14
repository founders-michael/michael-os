import { requireAdminPage } from "@/lib/admin/admin-context";
import { can } from "@/lib/admin/permissions";
import { getIncident, incidentOwners, incidentsQuerySchema, incidentSummary, listIncidents } from "@/lib/admin/incidents-service";
import { listLogEvents, logsQuerySchema } from "@/lib/admin/logs-service";
import { rangeQuery, resolveDateRange } from "@/lib/admin/date-range";
import { formatDuration, formatNumber } from "@/lib/admin/format";
import { PageHeader, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Card, Kpi } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { DeclareIncidentButton, IncidentDrawer, IncidentsTable, LogsTable } from "@/components/admin/screens/incidents-panels";

export const instant = false;
export const metadata = { title: "Logs & Incidents" };

const TABS = [{ key: "incidents", label: "Incidents" }, { key: "logs", label: "Logs" }] as const;
type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || undefined;

export default async function AdminIncidentsPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const tab = activeTab(TABS, params.tab);
  const { actor, allowed } = await requireAdminPage({ permission: "ops.incidents", screen: `incidents.${tab}` });
  const range = resolveDateRange(params);
  const keep = Object.fromEntries(new URLSearchParams(rangeQuery(range)));
  const canManage = can(actor, "ops.incidents");
  const owners = allowed ? await incidentOwners() : [];
  const header = <>
    <PageHeader title="Logs & Incidents" description={`What broke, who has it, and the warnings and errors behind it · ${range.label} · IST`} actions={allowed && <DeclareIncidentButton allowed={canManage} owners={owners} />} />
    <Tabs label="Incident sections" basePath="/admin/incidents" active={tab} params={keep} tabs={TABS} />
  </>;
  if (!allowed) return <>{header}<LockedScreen title="Logs & Incidents" permissions={["ops.incidents"]} roleName={actor.roleName} /></>;
  const now = new Date();

  if (tab === "logs") {
    const parsed = logsQuerySchema.safeParse({ page: one(params.page), severity: one(params.severity), source: one(params.source), q: one(params.q) });
    const log = await listLogEvents(parsed.success ? parsed.data : logsQuerySchema.parse({}), range);
    return <>
      {header}
      <div className="adm-grid adm-grid-kpi">
        <Kpi label="Errors" value={formatNumber(log.errors)} hint="Something did not work" />
        <Kpi label="Warnings" value={formatNumber(log.warnings)} hint="Refused, partial or slow" />
      </div>
      <Card flush><LogsTable rows={log.rows} pagination={{ page: log.page, limit: log.limit, total: log.total }} /></Card>
      <p className="adm-muted" style={{ fontSize: 12.5 }}>Built from records LifestyleOS keeps: caught server errors (30 days), job runs (90), service checks (100), Michael&apos;s tool calls and admin actions. The server&apos;s own text output needs a log store and is not shown.</p>
    </>;
  }

  const parsed = incidentsQuerySchema.safeParse({ page: one(params.page), state: one(params.state), severity: one(params.severity) });
  const selectedId = one(params.incident);
  const [summary, list, selected] = await Promise.all([
    incidentSummary(range), listIncidents(parsed.success ? parsed.data : incidentsQuerySchema.parse({}), range),
    selectedId && /^[A-Za-z0-9_-]{1,64}$/.test(selectedId) ? getIncident(selectedId) : null,
  ]);
  return <>
    {header}
    <div className="adm-grid adm-grid-kpi">
      <Kpi label="Open now" value={formatNumber(summary.open)} hint={summary.openSevere ? `${summary.openSevere} at SEV1 or SEV2` : "None severe"} />
      <Kpi label="Declared" value={formatNumber(summary.declared)} hint={range.label} />
      <Kpi label="Time to acknowledge" value={formatDuration(summary.mttaMs)} hint="Mean, from declared to owned" />
      <Kpi label="Time to resolve" value={formatDuration(summary.mttrMs)} hint="Mean, from declared to fixed" />
    </div>
    <Card flush><IncidentsTable rows={list.rows} pagination={{ page: list.page, limit: list.limit, total: list.total }} now={now.toISOString()} /></Card>
    {selected && <IncidentDrawer key={selected.id} incident={selected} owners={owners} canManage={canManage} now={now.toISOString()} />}
  </>;
}
