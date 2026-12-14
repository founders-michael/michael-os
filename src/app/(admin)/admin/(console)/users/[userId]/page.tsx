import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdminPage } from "@/lib/admin/admin-context";
import { can } from "@/lib/admin/permissions";
import { getUserDetail } from "@/lib/admin/users-service";
import { formatDate, formatDateTime, formatNumber, formatRelative, initials } from "@/lib/admin/format";
import { PageHeader, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Avatar, Badge, Callout, Card, EmptyState, KeyValue } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { RevokeSessionButton, UserActions } from "@/components/admin/screens/user-actions";
import { LogDataRequestButton } from "@/components/admin/screens/security-panels";

export const instant = false;
export const metadata = { title: "Account" };

const TABS = [
  { key: "overview", label: "Overview" },
  { key: "sessions", label: "Sessions" },
  { key: "support", label: "Support & privacy" },
  { key: "history", label: "Admin history" },
] as const;

type PageProps = { params: Promise<{ userId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const PROVIDER_LABEL: Record<string, string> = { credential: "Email and password", google: "Google", github: "GitHub" };
const STATUS_TONE = { active: "ok", suspended: "bad", unverified: "warn" } as const;

export default async function AdminUserPage({ params, searchParams }: PageProps) {
  const { actor, allowed } = await requireAdminPage({ permission: "users.read", screen: "user" });
  if (!allowed) return <><PageHeader title="Account" /><LockedScreen title="Users" permissions={["users.read"]} roleName={actor.roleName} /></>;
  const { userId } = await params;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(userId)) notFound();
  const user = await getUserDetail(userId);
  if (!user) notFound();
  const tab = activeTab(TABS, (await searchParams).tab);
  const activeSessions = user.sessions.filter((session) => session.active).length;

  return <>
    <PageHeader title={user.name || user.email} crumbs={[{ href: "/admin/users", label: "Users" }]}
      description={<span className="adm-row" style={{ gap: 8 }}><span>{user.email}</span><Badge tone={STATUS_TONE[user.status]} dot>{user.status}</Badge>{user.adminRole && <Badge tone="brand">{user.adminRole}</Badge>}</span>}
      actions={<UserActions user={{ id: user.id, email: user.email, status: user.status, isAdmin: Boolean(user.adminRole), activeSessions }}
        allowed={{ suspend: can(actor, "users.suspend"), revoke: can(actor, "sessions.revoke"), impersonate: can(actor, "users.impersonate") }} />} />
    {user.suspension && <Callout tone="bad" title={`Suspended ${formatRelative(user.suspension.at)} by ${user.suspension.by}`}>{user.suspension.reason}</Callout>}
    <Tabs label="Account sections" basePath={`/admin/users/${user.id}`} active={tab}
      tabs={TABS.map((item) => item.key === "sessions" ? { ...item, count: activeSessions } : item)} />

    {tab === "overview" && <div className="adm-grid adm-grid-main">
      <div className="adm-stack">
        <Card title="Account">
          <div className="adm-row" style={{ gap: 12, marginBottom: 14 }}><Avatar text={initials(user.name, user.email)} /><div className="adm-cell-main"><strong>{user.name || "—"}</strong><span className="adm-mono">{user.id}</span></div></div>
          <KeyValue items={[
            ["Email", <span key="e">{user.email} {user.emailVerified ? <Badge tone="ok">verified</Badge> : <Badge tone="warn">unverified</Badge>}</span>],
            ["Joined", formatDateTime(user.joinedAt)],
            ["Last active", user.lastActiveAt ? `${formatRelative(user.lastActiveAt)} (${formatDateTime(user.lastActiveAt)})` : "Never"],
            ["Onboarding", user.onboarded ? "Finished" : `Step ${user.onboardingStep}`],
            ["Time zone", user.timeZone ?? "Not set"],
            ["Sign-in", user.signIns.map((item) => PROVIDER_LABEL[item.provider] ?? item.provider).join(", ") || "—"],
            ["Product access", user.access.map((grant) => grant.permission === "LIFESTYLE_OS_ACCESS" ? "LifestyleOS" : "WorkOS").join(", ") || "None"],
            ["AI consent", user.aiConsent ? `Given ${formatDate(user.aiConsent.at)} (${user.aiConsent.provider})` : "Not given"],
          ]} />
        </Card>
      </div>
      <Card title="Activity" description="Counts only. What these records say is private to the user.">
        <div className="adm-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12 }}>
          {([
            ["Tasks", user.counts.tasks], ["Goals", user.counts.goals], ["Habits", user.counts.habits], ["Calendar events", user.counts.calendarEvents],
            ["Life projects", user.counts.projects], ["Inbox captures", user.counts.captures], ["Focus sessions", user.counts.focusSessions], ["Knowledge entries", user.counts.knowledge],
            ["Memories", user.counts.memories], ["Michael conversations", user.counts.conversations], ["Messages to Michael (30 d)", user.counts.aiMessages30d], ["Sign-ins (30 d)", user.counts.signIns30d],
          ] as const).map(([label, value]) => <div key={label} style={{ padding: "10px 12px", borderRadius: 10, background: "rgb(var(--adm-sunken))" }}>
            <div className="adm-muted" style={{ fontSize: 12 }}>{label}</div><strong className="adm-num" style={{ fontSize: 17 }}>{formatNumber(value)}</strong>
          </div>)}
        </div>
      </Card>
    </div>}

    {tab === "sessions" && <Card title="Sessions" description="Device, network and timing. IP addresses are shown to the network only." flush>
      {user.sessions.length === 0 ? <EmptyState title="No sessions">This account is signed out everywhere.</EmptyState> : <div className="adm-table-wrap"><table className="adm-table">
        <caption className="adm-sr">Sessions</caption>
        <thead><tr><th>Device</th><th>Network</th><th>Signed in</th><th>Last seen</th><th>Expires</th><th><span className="adm-sr">Actions</span></th></tr></thead>
        <tbody>{user.sessions.map((session) => <tr key={session.id}>
          <td><span className="adm-cell-main"><strong>{session.device}</strong><span className="adm-mono">…{session.ref}</span></span></td>
          <td className="adm-mono">{session.ip ?? "—"}</td>
          <td>{formatDateTime(session.createdAt)}</td>
          <td>{formatRelative(session.lastSeenAt)}</td>
          <td>{session.active ? formatDate(session.expiresAt) : <Badge>expired</Badge>}</td>
          <td className="adm-right">{session.active && <RevokeSessionButton userId={user.id} sessionId={session.id} label={session.device} allowed={can(actor, "sessions.revoke")} />}</td>
        </tr>)}</tbody>
      </table></div>}
    </Card>}

    {tab === "support" && <div className="adm-grid adm-grid-2">
      <Card title="Support tickets" flush actions={<Link className="adm-btn adm-btn-sm" href={`/admin/support?q=${encodeURIComponent(user.email)}`}>Support</Link>}>
        {user.tickets.length === 0 ? <EmptyState title="No tickets" /> : <ul className="adm-list">{user.tickets.map((ticket) => <li key={ticket.id}>
          <Link className="adm-list-main" href={`/admin/support?ticket=${ticket.id}`}><strong style={{ fontWeight: 500 }}>#{ticket.number} · {ticket.subject}</strong><span>{ticket.priority.toLowerCase()} · {formatRelative(ticket.createdAt)}</span></Link>
          <Badge>{ticket.status.toLowerCase().replace("_", " ")}</Badge>
        </li>)}</ul>}
      </Card>
      <Card title="Data requests" description="DPDP Act 2023 / GDPR" flush actions={<><LogDataRequestButton email={user.email} />{can(actor, "privacy.requests") && <Link className="adm-btn adm-btn-sm" href="/admin/security?tab=privacy">Privacy queue</Link>}</>}>
        {user.dataRequests.length === 0 ? <EmptyState title="No data requests" /> : <ul className="adm-list">{user.dataRequests.map((request) => <li key={request.id}>
          <div className="adm-list-main"><strong style={{ fontWeight: 500 }}>{request.kind.toLowerCase()}</strong><span>Received {formatDate(request.requestedAt)} · due {formatDate(request.dueAt)}{request.scheduledFor ? ` · runs ${formatDate(request.scheduledFor)}` : ""}</span></div>
          <Badge tone={request.status === "COMPLETED" ? "ok" : request.status === "REJECTED" ? "neutral" : "warn"}>{request.status.toLowerCase()}</Badge>
        </li>)}</ul>}
      </Card>
    </div>}

    {tab === "history" && <div className="adm-grid adm-grid-2">
      <Card title="View-as windows" flush>
        {user.impersonations.length === 0 ? <EmptyState title="Never viewed as" /> : <ul className="adm-list">{user.impersonations.map((row) => <li key={row.id}>
          <div className="adm-list-main"><strong style={{ fontWeight: 500 }}>{row.admin}</strong><span>{formatDateTime(row.startedAt)}{row.ticketId ? ` · ${row.ticketId}` : ""} · {row.reason}</span></div>
          <Badge tone={row.endedAt ? "neutral" : "brand"}>{row.endedAt ? "ended" : "open"}</Badge>
        </li>)}</ul>}
      </Card>
      <Card title="Admin actions on this account" flush actions={can(actor, "audit.read") ? <Link className="adm-btn adm-btn-sm" href={`/admin/security?targetId=${user.id}`}>Full log</Link> : undefined}>
        {!can(actor, "audit.read") ? <EmptyState title="Needs audit.read">Admin actions on accounts are part of the audit log.</EmptyState> : user.history.length === 0 ? <EmptyState title="No admin actions in the last year" /> : <ul className="adm-list">{user.history.map((row) => <li key={row.id}>
          <div className="adm-list-main"><strong style={{ fontWeight: 500 }} className="adm-mono">{row.action}</strong><span>{row.actor} · {formatDateTime(row.at)}{row.reason ? ` · ${row.reason}` : ""}</span></div>
          <Badge tone={row.result === "SUCCESS" ? "ok" : row.result === "DENIED" ? "warn" : "bad"}>{row.result.toLowerCase()}</Badge>
        </li>)}</ul>}
      </Card>
    </div>}
  </>;
}
