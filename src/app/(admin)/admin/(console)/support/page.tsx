import { requireAdminPage } from "@/lib/admin/admin-context";
import { can } from "@/lib/admin/permissions";
import { getTicket, listTickets, supportAgents, ticketsQuerySchema, ticketSummary } from "@/lib/admin/support-service";
import { rangeQuery, resolveDateRange } from "@/lib/admin/date-range";
import { formatDuration, formatNumber, formatPercent } from "@/lib/admin/format";
import { PageHeader, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Card, Kpi } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { NewTicketButton, TicketDrawer, TicketsTable } from "@/components/admin/screens/support-panels";

export const instant = false;
export const metadata = { title: "Customer Support" };

const TABS = [{ key: "open", label: "To do" }, { key: "waiting", label: "Waiting on customer" }, { key: "mine", label: "Mine" }, { key: "done", label: "Solved" }, { key: "all", label: "All" }] as const;
type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || undefined;

export default async function AdminSupportPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const view = activeTab(TABS, params.tab);
  const { actor, allowed } = await requireAdminPage({ permission: "users.read", screen: "support" });
  if (!allowed) return <><PageHeader title="Customer Support" /><LockedScreen title="Customer Support" permissions={["users.read"]} roleName={actor.roleName} /></>;
  const range = resolveDateRange(params);
  const keep = Object.fromEntries(new URLSearchParams(rangeQuery(range)));
  const now = new Date();
  const parsed = ticketsQuerySchema.safeParse({ page: one(params.page), view, priority: one(params.priority), category: one(params.category), q: one(params.q) });
  const query = parsed.success ? parsed.data : ticketsQuerySchema.parse({ view });
  const selectedId = one(params.ticket);
  const [summary, list, agents, selected] = await Promise.all([
    ticketSummary(actor, range, now), listTickets(actor, query, now), supportAgents(),
    selectedId && /^[A-Za-z0-9_-]{1,64}$/.test(selectedId) ? getTicket(selectedId, now) : null,
  ]);
  const canManage = can(actor, "support.manage");
  const counts: Record<(typeof TABS)[number]["key"], number | undefined> = { open: summary.open + summary.inProgress, waiting: summary.waiting, mine: summary.mine, done: undefined, all: summary.total };
  return <>
    <PageHeader title="Customer Support" description="What people wrote to support, and our answers. Their tasks, notes and conversations with Michael are never shown." actions={<NewTicketButton allowed={canManage} agents={agents} />} />
    <div className="adm-grid adm-grid-kpi">
      <Kpi label="Open" value={formatNumber(summary.open)} hint={`${formatNumber(summary.inProgress)} in progress`} />
      <Kpi label="High priority" value={formatNumber(summary.high)} hint="Urgent and high, not solved" />
      <Kpi label="Past the time limit" value={formatNumber(summary.late)} hint={summary.late ? "Answer these first" : "None"} />
      <Kpi label="Solved" value={formatNumber(summary.resolved)} hint={range.label} />
      <Kpi label="Solved in time" value={summary.withinLimit === null ? "—" : formatPercent(summary.withinLimit, 0)} hint={summary.resolveMs === null ? "Nothing solved yet" : `${formatDuration(summary.resolveMs)} on average`} />
      <Kpi label="First answer" value={formatDuration(summary.firstResponseMs)} hint="Mean, of those solved" />
    </div>
    <Tabs label="Ticket lists" basePath="/admin/support" active={view} params={keep} tabs={TABS.map((item) => ({ ...item, count: counts[item.key] }))} />
    <Card flush><TicketsTable rows={list.rows} pagination={{ page: list.page, limit: list.limit, total: list.total }} now={now.toISOString()} searching={Boolean(query.q)} /></Card>
    {selected && <TicketDrawer key={selected.id} ticket={selected} agents={agents} canManage={canManage} canViewAs={can(actor, "users.impersonate")} now={now.toISOString()} />}
  </>;
}
