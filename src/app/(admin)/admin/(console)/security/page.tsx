import { requireAdminPage } from "@/lib/admin/admin-context";
import { can, type AdminPermission } from "@/lib/admin/permissions";
import { auditQuerySchema, listAuditLog } from "@/lib/admin/audit-service";
import { dsrQuerySchema, listDataRequests } from "@/lib/admin/dsr-service";
import { listAdminSessions, mfaPosture, signInActivity } from "@/lib/admin/security-service";
import { rangeQuery, resolveDateRange } from "@/lib/admin/date-range";
import { formatDateTime, formatNumber, formatRelative } from "@/lib/admin/format";
import { PageHeader, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Badge, Callout, Card, EmptyState, Kpi } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { AuditTable, EndAdminSessionButton, PrivacyQueue } from "@/components/admin/screens/security-panels";
import { SignInChart } from "@/components/admin/screens/security-charts";

export const instant = false;
export const metadata = { title: "Security & Audit" };

const TABS = [
  { key: "audit", label: "Audit log" },
  { key: "sessions", label: "Admin sessions" },
  { key: "signins", label: "Sign-ins" },
  { key: "privacy", label: "Data requests" },
] as const;
const TAB_PERMISSION: Record<(typeof TABS)[number]["key"], AdminPermission> = { audit: "audit.read", sessions: "audit.read", signins: "audit.read", privacy: "privacy.requests" };

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default async function AdminSecurityPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const tab = activeTab(TABS, params.tab);
  const { actor, allowed } = await requireAdminPage({ permission: TAB_PERMISSION[tab], screen: `security.${tab}` });
  const range = resolveDateRange(params);
  const keep = Object.fromEntries(new URLSearchParams(rangeQuery(range)));
  const header = <>
    <PageHeader title="Security & Audit" description={`The tamper-evident admin log, who is in the console, sign-ins and data requests · ${range.label} · IST`} />
    <Tabs label="Security sections" basePath="/admin/security" active={tab} params={keep} tabs={TABS} />
  </>;
  if (!allowed) return <>{header}<LockedScreen title={TABS.find((item) => item.key === tab)!.label} permissions={[TAB_PERMISSION[tab]]} roleName={actor.roleName} /></>;

  if (tab === "audit") {
    const parsed = auditQuerySchema.safeParse({
      from: range.from.toISOString(), to: range.to.toISOString(), page: one(params.page) || undefined,
      category: one(params.category) || undefined, result: one(params.result) || undefined, action: one(params.action) || undefined, targetId: one(params.targetId) || undefined,
    });
    const query = parsed.success ? parsed.data : auditQuerySchema.parse({ from: range.from.toISOString(), to: range.to.toISOString() });
    const [log, posture] = await Promise.all([listAuditLog(query), mfaPosture()]);
    const exportQuery = new URLSearchParams(Object.entries({ from: log.range.from, to: log.range.to, page: String(query.page), category: query.category, result: query.result, action: query.action, targetId: query.targetId })
      .filter((entry): entry is [string, string] => Boolean(entry[1])));
    return <>
      {header}
      <div className="adm-grid adm-grid-kpi">
        <Kpi label="Records in range" value={formatNumber(log.total)} hint={query.category || query.result || query.action || query.targetId ? "Filtered" : "All categories"} />
        <Kpi label="Admins with MFA" value={`${posture.enrolled} / ${posture.admins}`} hint={posture.pending ? `${posture.pending} not enrolled yet` : "Everyone enrolled"} />
        <Kpi label="Locked MFA factors" value={formatNumber(posture.locked)} hint="Five wrong codes lock a factor for 15 minutes" />
      </div>
      {parsed.success ? null : <Callout tone="warn" title="A filter was not valid">It was ignored. Showing every record in the range.</Callout>}
      <Card flush>
        <AuditTable rows={log.rows.map((row) => ({ ...row, result: row.result }))} pagination={{ page: log.page, limit: log.limit, total: log.total }}
          exportHref={`/api/admin/audit/export?${exportQuery.toString()}`} />
      </Card>
      <p className="adm-muted" style={{ fontSize: 12.5 }}>Every record links to the one before it by SHA-256. Rows cannot be edited or deleted: the database refuses it. Verify re-hashes the newest 5,000 records.</p>
    </>;
  }

  if (tab === "sessions") {
    const sessions = await listAdminSessions();
    return <>
      {header}
      <Card title="Console sessions" description="Admins who passed MFA on a sign-in that has not expired. A console session lasts at most 12 hours." flush>
        {sessions.length === 0 ? <EmptyState title="No one is signed in to the console" /> : <div className="adm-table-wrap"><table className="adm-table">
          <caption className="adm-sr">Console sessions</caption>
          <thead><tr><th>Admin</th><th>Device</th><th className="adm-hide-sm">Network</th><th>MFA passed</th><th className="adm-hide-sm">Ends</th><th><span className="adm-sr">Actions</span></th></tr></thead>
          <tbody>{sessions.map((session) => <tr key={session.sessionId}>
            <td><span className="adm-cell-main"><strong>{session.email}</strong><span>{session.role}</span></span></td>
            <td>{session.device}</td>
            <td className="adm-mono adm-hide-sm">{session.ip ?? "—"}</td>
            <td title={formatDateTime(session.verifiedAt)}>{formatRelative(session.verifiedAt)}</td>
            <td className="adm-hide-sm">{formatDateTime(session.expiresAt)}</td>
            <td className="adm-right"><EndAdminSessionButton sessionId={session.sessionId} label={session.email} allowed={can(actor, "sessions.revoke")} own={session.sessionId === actor.sessionId} /></td>
          </tr>)}</tbody>
        </table></div>}
      </Card>
    </>;
  }

  if (tab === "signins") {
    const activity = await signInActivity(range);
    return <>
      {header}
      <div className="adm-grid adm-grid-kpi">
        <Kpi label="Sessions started" value={formatNumber(activity.total)} hint="Still active; ended sessions are deleted" />
        <Kpi label="Denied admin attempts" value={formatNumber(activity.deniedAdminAttempts)} hint="Refusals recorded in the audit log" />
      </div>
      <Callout tone="info" title="A floor, not a count">The auth library deletes a session when someone signs out or it expires, so sign-ins that already ended are not here. A full sign-in history needs its own log.</Callout>
      <div className="adm-grid adm-grid-main">
        <Card title="Sessions started" description={range.label}>
          <SignInChart series={activity.series} summary={`${formatNumber(activity.total)} sessions started in ${range.label.toLowerCase()} that are still active.`} />
        </Card>
        <Card title="Latest" description="Device and network only" flush>
          {activity.recent.length === 0 ? <EmptyState title="No sessions started in this range" /> : <ul className="adm-list">{activity.recent.map((item) => <li key={`${item.userId}-${item.ref}`}>
            <a className="adm-list-main" href={`/admin/users/${item.userId}?tab=sessions`}><strong style={{ fontWeight: 500 }}>{item.email}</strong><span>{item.device} · <span className="adm-mono">{item.ip ?? "—"}</span></span></a>
            <span className="adm-muted" title={formatDateTime(item.at)}>{formatRelative(item.at)}</span>
          </li>)}</ul>}
        </Card>
      </div>
    </>;
  }

  const parsed = dsrQuerySchema.safeParse({ status: one(params.status) || undefined, page: one(params.page) || undefined });
  const requests = await listDataRequests(parsed.success ? parsed.data : dsrQuerySchema.parse({}));
  const now = new Date();
  const overdue = requests.rows.filter((row) => !row.completedAt && row.status !== "SCHEDULED" && new Date(row.dueAt) < now).length;
  return <>
    {header}
    <Callout tone="neutral" title="DPDP Act 2023 / GDPR">Answer within 30 days. Verify the requester holds the account, then another admin approves. An approved deletion waits out the grace period before it can run, and needs the typed phrase. Content is never opened to answer a request.</Callout>
    {overdue > 0 && <Callout tone="bad" title={`${overdue} overdue on this page`}>Past the 30-day response window.</Callout>}
    <Card flush>
      <PrivacyQueue rows={requests.rows} pagination={{ page: requests.page, limit: requests.limit, total: requests.total }} actorId={actor.userId} canAdvance={can(actor, "privacy.requests")} now={now.toISOString()} />
    </Card>
    <p className="adm-muted" style={{ fontSize: 12.5 }}><Badge>Not built</Badge> The console tracks export requests but does not assemble the export file; mark one done once it has been sent.</p>
  </>;
}
