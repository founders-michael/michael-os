import Link from "next/link";
import { requireAdminPage } from "@/lib/admin/admin-context";
import { can } from "@/lib/admin/permissions";
import { changeRatio, formatNumber, formatPercent } from "@/lib/admin/format";
import { rangeQuery, resolveDateRange } from "@/lib/admin/date-range";
import { AUDIENCE_KEYS } from "@/lib/admin/campaign-model";
import { betaProgrammes, campaignsQuerySchema, deliveriesQuerySchema, getCampaign, getNotificationSummary, getOptInRates, listCampaigns, listDeliveries, listTypes, pendingCampaigns } from "@/lib/admin/notifications-service";
import { sampleEmailEngagement } from "@/lib/admin/mock/email-engagement-mock";
import { PageHeader, ScreenLink, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Card, EmptyState, Kpi } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { BarSeries } from "@/components/admin/ui/charts";
import { CampaignDrawer, CampaignsTable, ComposeButton, ComposeDrawer, DeliveriesTable, OptInTable, TypeDrawer, TypesTable } from "@/components/admin/screens/notifications-panels";

export const instant = false;
export const metadata = { title: "Notifications" };

const TABS = [{ key: "types", label: "Templates" }, { key: "scheduled", label: "Announcements" }, { key: "log", label: "Delivery log" }, { key: "preferences", label: "User preferences" }] as const;
const CHANNELS = [{ key: null, label: "All channels" }, { key: "inApp", label: "In app" }, { key: "email", label: "Email" }, { key: "push", label: "Push" }, { key: "sms", label: "SMS" }] as const;
type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || undefined;

export default async function AdminNotificationsPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const tab = activeTab(TABS, params.tab);
  const { actor, allowed } = await requireAdminPage({ permission: "notify.send", screen: `notifications.${tab}` });
  if (!allowed) return <><PageHeader title="Notifications" /><LockedScreen title="Notifications" permissions={["notify.send"]} roleName={actor.roleName} /></>;

  const now = new Date();
  const range = resolveDateRange(params, now);
  const keep = Object.fromEntries(new URLSearchParams(rangeQuery(range)));
  const channel = CHANNELS.find((item) => item.key === (one(params.channel) ?? null))?.key ?? null;
  const campaignId = tab === "scheduled" ? one(params.campaign) : undefined;
  const composing = one(params.compose) === "new";
  const [summary, pending, campaign, programmes] = await Promise.all([
    getNotificationSummary(range), pendingCampaigns(), campaignId && /^[A-Za-z0-9_-]{1,64}$/.test(campaignId) ? getCampaign(campaignId) : null, composing ? betaProgrammes() : [],
  ]);
  const { now: totals, before } = summary;
  const sample = sampleEmailEngagement();
  const unconnected = channel === "push" || channel === "sms";
  const showApp = channel === null || channel === "inApp";
  const showEmail = channel === null || channel === "email";
  const channelHref = (key: string | null) => `/admin/notifications?${new URLSearchParams({ ...keep, ...(tab === "types" ? {} : { tab }), ...(key ? { channel: key } : {}) })}`;

  return <>
    <PageHeader title="Notifications" description="What LifestyleOS sends, on which channels, and the announcements you write. Nobody's own reminders are shown." actions={<ComposeButton />} />
    <nav className="adm-row" style={{ gap: 6 }} aria-label="Channel">{CHANNELS.map((item) => <Link key={item.label} href={channelHref(item.key)} scroll={false} className="adm-chip" aria-current={item.key === channel ? "true" : undefined}>{item.label}</Link>)}</nav>
    {unconnected ? <Card><EmptyState title={`${channel === "push" ? "Push" : "SMS"} is not connected`}>{channel === "push" ? "The mobile apps register no device for push yet, so nothing can be sent." : "There is no SMS provider, and LifestyleOS does not ask for phone numbers."} Everything goes out in the app and by email.</EmptyState></Card> : <>
      <div className="adm-grid adm-grid-kpi">
        {showApp && <Kpi label="Sent in the app" value={formatNumber(totals.inApp)} delta={changeRatio(totals.inApp, before.inApp)} hint={range.label} />}
        {showApp && <Kpi label="Read in the app" value={totals.inApp ? formatPercent(totals.read / totals.inApp, 0) : "—"} hint={`${formatNumber(totals.read)} opened in the bell`} />}
        {showEmail && <Kpi label="Emails accepted" value={formatNumber(totals.emailAccepted)} delta={changeRatio(totals.emailAccepted, before.emailAccepted)} hint="Taken by Resend" />}
        {showEmail && <Kpi label="Emails failed" value={formatNumber(totals.emailFailed)} inverse delta={changeRatio(totals.emailFailed, before.emailFailed)} hint={totals.emailAttempted ? `${formatPercent(totals.emailFailed / totals.emailAttempted)} of attempts` : "Nothing sent"} />}
        {showEmail && <Kpi label="Opened" value={formatPercent(sample.openRate, 0)} hint={`Needs ${sample.needs}`} sample />}
        {showEmail && <Kpi label="Clicked" value={formatPercent(sample.clickRate, 0)} hint={`Needs ${sample.needs}`} sample />}
        {showEmail && <Kpi label="Bounced" value={formatPercent(sample.bounceRate)} hint={`Needs ${sample.needs}`} sample />}
      </div>
      <Card title="Volume by channel" description={`${range.label}. Email counts every message LifestyleOS sent, verification included.`}>
        <BarSeries data={summary.series} xKey="label" stacked series={[...(showApp ? [{ key: "inApp", label: "In app" }] : []), ...(showEmail ? [{ key: "email", label: "Email" }] : [])]} summary={`${formatNumber(totals.inApp)} in the app and ${formatNumber(totals.emailAccepted)} emails, ${range.label.toLowerCase()}`} />
      </Card>
    </>}
    <Tabs label="Notification sections" basePath="/admin/notifications" active={tab} params={{ ...keep, channel: channel ?? undefined }} tabs={TABS.map((item) => (item.key === "scheduled" && pending ? { ...item, label: `Announcements, ${pending} to approve` } : item))} />
    {tab === "types" && <TypesSection channel={channel === "inApp" || channel === "email" ? channel : null} byKind={summary.byKind} rangeLabel={range.label} selected={one(params.type)} />}
    {tab === "scheduled" && <CampaignsSection params={params} now={now} />}
    {tab === "log" && <LogSection params={params} range={range} showAddresses={can(actor, "users.read")} />}
    {tab === "preferences" && <PreferencesSection />}
    {campaign && <CampaignDrawer key={`${campaign.id}:${campaign.status}`} campaign={campaign} selfId={actor.userId} now={now.toISOString()} />}
    {composing && <ComposeDrawer programmes={programmes} initialAudience={AUDIENCE_KEYS.find((key) => key === one(params.audience)) ?? "everyone"} now={now.toISOString()} />}
  </>;
}

async function TypesSection({ channel, byKind, rangeLabel, selected }: { channel: "inApp" | "email" | null; byKind: Record<string, number>; rangeLabel: string; selected?: string }) {
  const rows = await listTypes(byKind);
  const type = rows.find((row) => row.key === selected);
  return <>
    <Card flush title="Types" description="Pause one for everybody, see how it looks, or send yourself a test."><TypesTable rows={rows} channel={channel} rangeLabel={rangeLabel} /></Card>
    {type && <TypeDrawer key={type.key} type={type} />}
  </>;
}

async function CampaignsSection({ params, now }: { params: Awaited<PageProps["searchParams"]>; now: Date }) {
  const parsed = campaignsQuerySchema.safeParse({ page: one(params.page), state: one(params.state) });
  const list = await listCampaigns(parsed.success ? parsed.data : campaignsQuerySchema.parse({}));
  return <Card flush title="Announcements" description="Above 10,000 people, a second admin approves before it goes out."><CampaignsTable rows={list.rows} pagination={{ page: list.page, limit: list.limit, total: list.total }} now={now.toISOString()} /></Card>;
}

async function LogSection({ params, range, showAddresses }: { params: Awaited<PageProps["searchParams"]>; range: ReturnType<typeof resolveDateRange>; showAddresses: boolean }) {
  const parsed = deliveriesQuerySchema.safeParse({ page: one(params.page), outcome: one(params.outcome), via: one(params.via), campaign: one(params.campaign) });
  const log = await listDeliveries(parsed.success ? parsed.data : deliveriesQuerySchema.parse({}), range, showAddresses);
  return <div className="adm-stack">
    {log.failures.length > 0 && <Card title="Why emails failed" description={range.label}><ul className="adm-bars-list">{log.failures.map((item) => <li key={item.reason}><span>{item.reason}</span><strong className="adm-num">{formatNumber(item.count)}</strong></li>)}</ul></Card>}
    <Card flush title="Announcement deliveries" description={`One row per person and channel.${showAddresses ? "" : " Addresses are masked; whole ones need users.read."} Reminders and check-ins are counted above and never listed: who was reminded of what is theirs.`}><DeliveriesTable rows={log.rows} pagination={{ page: log.page, limit: log.limit, total: log.total }} /></Card>
  </div>;
}

async function PreferencesSection() {
  const optIn = await getOptInRates();
  return <>
    <Card flush title="Who accepts what" description={optIn.hidden ? `Shares appear from 50 people up, so they never describe a few. ${formatNumber(optIn.people)} use LifestyleOS now.` : `Of ${formatNumber(optIn.people)} people with LifestyleOS. Somebody who never opened the settings counts with the defaults.`}><OptInTable rows={optIn.rows} /></Card>
    <Card title="Defaults" description="What a new account starts with. Each person changes their own in Settings → Notifications; nobody can be opted in to product news by email."><ScreenLink href="/admin/config?tab=notifications">Change the defaults</ScreenLink></Card>
  </>;
}
