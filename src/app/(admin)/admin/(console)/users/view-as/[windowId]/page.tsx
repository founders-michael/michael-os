import Link from "next/link";
import { EyeOff } from "lucide-react";
import { currentRequestMeta, requireAdminPage } from "@/lib/admin/admin-context";
import { getViewAs } from "@/lib/admin/users-service";
import { formatDateTime, formatNumber, formatRelative } from "@/lib/admin/format";
import { PageHeader } from "@/components/admin/ui/page-header";
import { Badge, Callout, Card, EmptyState, KeyValue } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";

export const instant = false;
export const metadata = { title: "View as user" };

type PageProps = { params: Promise<{ windowId: string }> };

const STATUS_LABEL: Record<string, string> = { TODO: "To do", IN_PROGRESS: "In progress", COMPLETED: "Completed", ACTIVE: "Active", PAUSED: "Paused", ARCHIVED: "Archived", ACHIEVED: "Achieved", ABANDONED: "Abandoned" };

/**
 * What the account would see, as states and counts. Read-only by
 * construction: the page renders no control that changes anything, and the
 * data it reads (getViewAs) selects no titles, notes, messages or memories.
 */
export default async function ViewAsPage({ params }: PageProps) {
  const { actor, allowed } = await requireAdminPage({ permission: "users.impersonate", screen: "view-as" });
  if (!allowed) return <><PageHeader title="View as user" /><LockedScreen title="View as user" permissions={["users.impersonate"]} roleName={actor.roleName} /></>;
  const { windowId } = await params;
  const view = /^[A-Za-z0-9_-]{1,128}$/.test(windowId) ? await getViewAs(actor, windowId, await currentRequestMeta()) : null;
  if (!view) return <>
    <PageHeader title="View as user" crumbs={[{ href: "/admin/users", label: "Users" }]} />
    <Card><EmptyState title="This view-as window has ended" icon={<EyeOff aria-hidden="true" />}>Windows last at most 15 minutes. Start a new one from the account page, with a reason.</EmptyState></Card>
  </>;
  const { user, state, window } = view;
  const section = (label: string, counts: Record<string, number>) => <Card title={label}>
    {Object.keys(counts).length === 0 ? <p className="adm-muted" style={{ margin: 0 }}>None yet.</p>
      : <KeyValue items={Object.entries(counts).map(([status, count]) => [STATUS_LABEL[status] ?? status, formatNumber(count)] as const)} />}
  </Card>;
  return <>
    <PageHeader title={`Viewing as ${user.name || user.email}`} crumbs={[{ href: "/admin/users", label: "Users" }, { href: `/admin/users/${user.id}`, label: user.email }]}
      description={`Read-only · ends ${formatRelative(window.expiresAt)} · ${window.ticketId ? `${window.ticketId} · ` : ""}${window.reason}`}
      actions={<Link className="adm-btn" href={`/admin/users/${user.id}`}>Back to account</Link>} />
    <Callout tone="info" title="Private content stays hidden">You see what state the account is in — counts, statuses, settings — not what the user wrote. Every view is recorded in the audit log.</Callout>
    <div className="adm-grid adm-grid-kpi">
      {([["Due this week", state.dueThisWeek], ["Overdue", state.overdue], ["Events this week", state.eventsThisWeek], ["Unread notifications", state.unreadNotifications], ["Messages to Michael (30 d)", user.counts.aiMessages30d], ["Memories", user.counts.memories]] as const).map(([label, value]) =>
        <div className="adm-card adm-kpi" key={label}><span className="adm-kpi-label">{label}</span><span className="adm-kpi-value adm-num">{formatNumber(value)}</span></div>)}
    </div>
    <div className="adm-grid adm-grid-3">
      {section("Tasks", state.tasks)}
      {section("Goals", state.goals)}
      {section("Habits", state.habits)}
    </div>
    <div className="adm-grid adm-grid-2">
      <Card title="Setup">
        <KeyValue items={[
          ["Onboarding", user.onboarded ? "Finished" : `Step ${user.onboardingStep}`],
          ["Time zone", user.timeZone ?? "Not set"],
          ["AI consent", user.aiConsent ? `Given (${user.aiConsent.provider})` : "Not given — Michael will ask first"],
          ["Email verified", user.emailVerified ? "Yes" : "No — sign-in is blocked until verified"],
          ["Last active", user.lastActiveAt ? formatDateTime(user.lastActiveAt) : "Never"],
        ]} />
      </Card>
      <Card title="Notifications">
        {state.notifications ? <div className="adm-row" style={{ gap: 6 }}>
          {Object.entries(state.notifications).map(([key, on]) => <Badge key={key} tone={on ? "ok" : "neutral"}>{key.replace(/([A-Z])/g, " $1").toLowerCase()}: {on ? "on" : "off"}</Badge>)}
        </div> : <p className="adm-muted" style={{ margin: 0 }}>Default settings (everything on).</p>}
      </Card>
    </div>
  </>;
}
