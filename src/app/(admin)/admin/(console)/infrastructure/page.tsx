import { requireAdminPage } from "@/lib/admin/admin-context";
import { OPS_PERMISSIONS } from "@/lib/admin/admin-nav";
import { cacheStats, databaseStats, environmentInfo, formatBytes } from "@/lib/admin/infrastructure-service";
import { recentServerErrors } from "@/lib/admin/health-service";
import { sampleDeployments, sampleServiceMetrics } from "@/lib/admin/mock/infra-mock";
import { rangeBuckets } from "@/lib/admin/date-range";
import { formatCompact, formatDateTime, formatDuration, formatNumber, formatPercent } from "@/lib/admin/format";
import { PageHeader, ScreenLink } from "@/components/admin/ui/page-header";
import { Badge, Card, Gauge, KeyValue, Kpi, SampleBadge } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { ErrorsChart, SampleLatencyChart } from "@/components/admin/screens/ops-charts";

export const instant = false;
export const metadata = { title: "Infrastructure" };

const high = (ratio: number) => (ratio > 0.9 ? "bad" as const : ratio > 0.75 ? "warn" as const : "ok" as const);

export default async function AdminInfrastructurePage() {
  const { actor, allowed } = await requireAdminPage({ permission: OPS_PERMISSIONS, screen: "infrastructure" });
  if (!allowed) return <><PageHeader title="Infrastructure" /><LockedScreen title="Infrastructure" permissions={OPS_PERMISSIONS} roleName={actor.roleName} /></>;
  const now = new Date();
  const [database, errors] = await Promise.all([databaseStats(), recentServerErrors(now)]);
  const env = environmentInfo();
  const cache = cacheStats();
  const sample = sampleServiceMetrics("infra", 24);
  const deployments = sampleDeployments(now);
  const hours = rangeBuckets({ from: new Date(now.getTime() - 86_400_000), to: now, bucket: "hour" });
  const connections = database.connections / database.maxConnections;
  const memory = env.rssBytes / env.totalBytes;
  const load = env.load / env.cpus;

  return <>
    <PageHeader title="Infrastructure" description={`The ${env.environment} environment, seen from the server that rendered this page. Other environments have their own console.`} actions={<ScreenLink href="/admin/health">Platform Health</ScreenLink>} />
    <div className="adm-grid adm-grid-kpi">
      <Kpi label="Environment" value={<span style={{ textTransform: "capitalize" }}>{env.environment}</span>} hint={env.region ? `Region ${env.region}` : env.host} />
      <Kpi label="Database size" value={formatBytes(database.size)} hint={`PostgreSQL ${database.version.split(" ")[0]}`} />
      <Kpi label="Server errors, 24 h" value={formatNumber(errors.total)} hint="Caught by the app" />
      <Kpi label="API p95" value={`${sample.p95Ms} ms`} sample hint="Needs request metrics" />
    </div>

    <div className="adm-grid adm-grid-2">
      <Card title="PostgreSQL" description="From the database's own statistics, at most two minutes old">
        <div className="adm-grid adm-grid-2" style={{ marginBottom: 14 }}>
          <Gauge value={connections} label="Connections" detail={`${database.connections} of ${formatNumber(database.maxConnections)}`} tone={high(connections)} />
          <Gauge value={database.hitRatio} label="Reads from memory" detail="Higher is better" tone={database.hitRatio === null ? undefined : database.hitRatio > 0.95 ? "ok" : database.hitRatio > 0.85 ? "warn" : "bad"} />
        </div>
        <KeyValue items={[
          ["Transactions", `${formatCompact(database.committed)} committed, ${formatCompact(database.rolledBack)} rolled back`],
          ["Deadlocks", formatNumber(database.deadlocks)],
        ]} />
      </Card>
      <Card title="This server" description={`${env.cpus} CPUs · up ${formatDuration(env.uptimeMs)}`}>
        <div className="adm-grid adm-grid-2" style={{ marginBottom: 14 }}>
          <Gauge value={Math.min(1, load)} label="CPU load" detail={`${env.load.toFixed(1)} over one minute, whole machine`} tone={high(load)} />
          <Gauge value={memory} label="Memory" detail={`${formatBytes(env.rssBytes)} of ${formatBytes(env.totalBytes)}`} tone={high(memory)} />
        </div>
        <KeyValue items={[
          ["Runtime", `Node ${env.node}, ${env.host}`],
          ["Build", env.commit ? <span key="c" className="adm-mono">{env.commit}{env.branch ? ` · ${env.branch}` : ""}</span> : "Not a hosted build"],
          ["Redis", !cache.configured ? "Not configured: reads go to the database" : cache.hitRatio === null ? "Connected, no reads on this server yet" : `${formatPercent(cache.hitRatio, 0)} of ${formatNumber(cache.hits + cache.misses)} reads served from cache`],
        ]} />
      </Card>
    </div>

    <div className="adm-grid adm-grid-2">
      <Card title="Largest tables" description="LifestyleOS and platform tables; row counts are PostgreSQL's estimates" flush>
        <div className="adm-table-wrap"><table className="adm-table"><caption className="adm-sr">Largest tables</caption>
          <thead><tr><th>Table</th><th className="adm-right">Rows</th><th className="adm-right">Size</th></tr></thead>
          <tbody>{database.tables.map((table) => <tr key={table.name}><td className="adm-mono">{table.name}</td><td className="adm-right adm-num">{formatNumber(table.rows)}</td><td className="adm-right adm-num">{formatBytes(table.size)}</td></tr>)}</tbody>
        </table></div>
      </Card>
      <Card title="Schema changes" description="The newest eight migrations in this database" flush>
        <ul className="adm-list">{database.migrations.map((migration) => <li key={migration.name}>
          <div className="adm-list-main"><strong className="adm-mono" style={{ fontWeight: 400 }}>{migration.name.replace(/^\d+_/, "").replaceAll("_", " ")}</strong><span>{migration.at ? formatDateTime(migration.at) : "Did not finish"}</span></div>
          <Badge tone={migration.at ? "ok" : "bad"} dot>{migration.at ? "Applied" : "Failed"}</Badge>
        </li>)}</ul>
      </Card>
    </div>

    <div className="adm-grid adm-grid-2">
      <Card title="Server errors" description="Per hour, last 24 hours" actions={<ScreenLink href="/admin/incidents?tab=logs">Open logs</ScreenLink>}>
        <ErrorsChart series={errors.series} summary={`${formatNumber(errors.total)} server errors in the last 24 hours.`} height={200} />
      </Card>
      <Card title="API latency" description="p95 per hour" actions={<SampleBadge source="request metrics from the host or an APM" />}>
        <SampleLatencyChart series={hours.map((hour, index) => ({ label: hour.label, p95: sample.latencySeries[index % sample.latencySeries.length]! }))} summary="Sample API latency; no request metrics are collected." />
      </Card>
    </div>

    <Card title="Deployments" description="Connect the host's deployments API to see and roll back real ones; until then nothing here can change production" actions={<SampleBadge source="the host's deployments API" />} flush>
      <div className="adm-table-wrap"><table className="adm-table"><caption className="adm-sr">Sample deployments</caption>
        <thead><tr><th>Change</th><th>Commit</th><th className="adm-hide-sm">Deployed</th><th className="adm-right adm-hide-sm">Build</th><th>Status</th></tr></thead>
        <tbody>{deployments.rows.map((row) => <tr key={row.id}><td>{row.change}</td><td className="adm-mono">{row.commit}</td><td className="adm-hide-sm">{formatDateTime(row.at)}</td><td className="adm-right adm-num adm-hide-sm">{formatDuration(row.seconds * 1000)}</td><td><Badge tone={row.status === "Ready" ? "ok" : "bad"} dot>{row.live ? "Live" : row.status}</Badge></td></tr>)}</tbody>
      </table></div>
    </Card>
  </>;
}
