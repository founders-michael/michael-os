import Link from "next/link";
import { EyeOff } from "lucide-react";
import { requireAdminPage } from "@/lib/admin/admin-context";
import { ENGAGEMENT_PERMISSIONS } from "@/lib/admin/admin-nav";
import { can } from "@/lib/admin/permissions";
import { rangeQuery, resolveDateRange, type DateRange } from "@/lib/admin/date-range";
import { changeRatio, formatDate, formatNumber, formatPercent } from "@/lib/admin/format";
import { getAdoption, getEngagementOverview, getEngagementSummary, getFunnels, getRetention, getSegments, inactiveQuerySchema, listInactive } from "@/lib/admin/engagement-service";
import { INACTIVE_DAYS } from "@/lib/admin/engagement-model";
import { MIN_SEGMENT_SIZE } from "@/lib/admin/segment-size";
import { PageHeader, ScreenLink, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Callout, Card, CohortHeatmap, EmptyState, Funnel, Kpi, Progress, SampleBadge } from "@/components/admin/ui/primitives";
import { LockedScreen, RequestAccess } from "@/components/admin/ui/locked";
import { ActivityChart, HabitWeekdayChart, InactiveTable, RetentionChart, TaskChart } from "@/components/admin/screens/engagement-panels";

const OVERVIEW = { key: "overview", label: "Overview" } as const;
const FUNNELS = { key: "funnels", label: "Funnels" } as const;
const REST = [{ key: "retention", label: "Retention" }, { key: "adoption", label: "Feature adoption" }, { key: "segments", label: "Segments" }] as const;
const PLANS_SOURCE = "a payment gateway and a subscription table";

/** Why a number is missing, in the same words everywhere. */
const tooFew = (count: number, what: string) => (count ? `Fewer than ${MIN_SEGMENT_SIZE} ${what}` : `No ${what}`);

function Rate({ rate, base, part, what, before, label, inverse }: { rate: number | null; base: number; part: number; what: string; before?: number | null; label: string; inverse?: boolean }) {
  return <Kpi label={label} value={rate === null ? "—" : formatPercent(rate)} inverse={inverse}
    delta={rate !== null && before != null ? changeRatio(rate, before) : undefined}
    hint={rate === null ? tooFew(base, what) : `${formatNumber(part)} of ${formatNumber(base)} ${what}`} />;
}

/** One screen for two entries: Engagement opens on the overview, Analytics on the funnels. */
export async function EngagementScreen({ params, variant }: { params: Record<string, string | string[] | undefined>; variant: "engagement" | "analytics" }) {
  const title = variant === "analytics" ? "Analytics" : "User Engagement";
  const basePath = `/admin/${variant}`;
  const { actor, allowed } = await requireAdminPage({ permission: ENGAGEMENT_PERMISSIONS, screen: variant });
  if (!allowed) return <><PageHeader title={title} /><LockedScreen title={title} permissions={ENGAGEMENT_PERMISSIONS} roleName={actor.roleName} /></>;
  const tabs = variant === "analytics" ? [FUNNELS, OVERVIEW, ...REST] : [OVERVIEW, FUNNELS, ...REST];
  const tab = activeTab(tabs, params.tab);
  const range = resolveDateRange(params);
  const keep = Object.fromEntries(new URLSearchParams(rangeQuery(range)));
  const [summary, panel] = await Promise.all([getEngagementSummary(range), renderTab(tab, range, params, can(actor, "users.read"))]);
  const { windows, before, retention, churn } = summary;
  return <>
    <PageHeader title={title} description={`Who uses LifestyleOS, how often, and where people stop · ${range.label} · IST`} />
    <div className="adm-grid adm-grid-kpi">
      <Kpi label="Active today" value={formatNumber(windows.dau)} delta={changeRatio(windows.dau, before.dau)} hint={windows.mau ? `${formatPercent(windows.dau / windows.mau, 0)} of the month's` : undefined} />
      <Kpi label="Active this week" value={formatNumber(windows.wau)} delta={changeRatio(windows.wau, before.wau)} />
      <Kpi label="Active this month" value={formatNumber(windows.mau)} delta={changeRatio(windows.mau, before.mau)} />
      <Rate label="30-day retention" rate={retention.rate} base={retention.cohort} part={retention.retained} what="joined 30–60 days ago" />
      <Rate label="Monthly churn" inverse rate={churn.rate} base={churn.base} part={churn.lost} what="were active the month before" />
      <Rate label="Activation" rate={summary.activation.rate} base={summary.activation.base} part={summary.activation.part} what="new accounts" before={summary.activation.before} />
      <Rate label="Setup finished" rate={summary.onboarding.rate} base={summary.onboarding.base} part={summary.onboarding.part} what="new accounts" before={summary.onboarding.before} />
      <Kpi label="Free to paid" sample value={formatPercent(summary.conversion)} hint="No plans are sold yet" />
    </div>
    <Tabs label={`${title} views`} basePath={basePath} active={tab} params={keep} tabs={tabs} />
    {panel}
    <Callout tone="neutral">Totals for the whole platform are shown as they are. A group of people, or a rate about one, appears only from {MIN_SEGMENT_SIZE} accounts up, so nobody can be picked out of it.</Callout>
  </>;
}

async function renderTab(tab: string, range: DateRange, params: Record<string, string | string[] | undefined>, canReadUsers: boolean) {
  if (tab === "funnels") return <Funnels range={range} />;
  if (tab === "retention") return <Retention />;
  if (tab === "adoption") return <Adoption range={range} />;
  if (tab === "segments") return <Segments params={params} canReadUsers={canReadUsers} />;
  return <Overview range={range} />;
}

function SegmentBars({ total, rows }: Awaited<ReturnType<typeof getSegments>>) {
  return <div style={{ display: "grid", gap: 12 }}>
    {rows.map((row) => <div key={row.key} style={{ display: "grid", gap: 4 }}>
      <div className="adm-between" style={{ fontSize: 13 }}><span>{row.label}</span><span className="adm-num adm-muted">{row.count === null ? "Too few to show" : `${formatNumber(row.count)}${total ? ` · ${formatPercent(row.count / total, 0)}` : ""}`}</span></div>
      {row.count !== null && <Progress value={row.count} max={total} label={row.label} />}
    </div>)}
  </div>;
}

async function Overview({ range }: { range: DateRange }) {
  const [{ series, segments }, funnels] = await Promise.all([getEngagementOverview(range), getFunnels(range)]);
  const signUps = series.reduce((sum, point) => sum + point.registrations, 0);
  return <>
    <div className="adm-grid adm-grid-main">
      <Card title="Activity" description="Accounts that did something, signed in or joined, per period">
        <ActivityChart series={series} summary={`${formatNumber(signUps)} sign-ups over ${range.label.toLowerCase()}. The most active period had ${formatNumber(Math.max(0, ...series.map((point) => point.active)))} active accounts.`} />
      </Card>
      <Card title="Who they are" description={`All ${formatNumber(segments.total)} accounts, by how often they came in the last 28 days`}><SegmentBars {...segments} /></Card>
    </div>
    <Card title={<>From free to paid <SampleBadge source={PLANS_SOURCE} /></>} description="What this will measure once plans are sold"><Funnel label="Sample upgrade funnel" steps={funnels.upgrade} /></Card>
  </>;
}

async function Funnels({ range }: { range: DateRange }) {
  const { registration, activation, upgrade, dropOffs } = await getFunnels(range);
  const joined = registration[0]?.value ?? 0;
  const none = <EmptyState title="Nobody joined in this period">Choose a longer range in the header.</EmptyState>;
  return <>
    <div className="adm-grid adm-grid-2">
      <Card title="Registration" description="Accounts created in this period">{joined ? <Funnel label="Registration funnel" steps={registration} /> : none}</Card>
      <Card title="Activation" description="Of those, the ones who finished setup. Coming back needs a week, so recent accounts count against the last step.">{activation[0]?.value ? <Funnel label="Activation funnel" steps={activation} /> : none}</Card>
    </div>
    <div className="adm-grid adm-grid-2">
      <Card title="Where people stop" description="The steps that lose the most people">
        {dropOffs.length === 0
          ? <EmptyState title="Not enough people yet" icon={<EyeOff aria-hidden="true" />}>A step is judged once {MIN_SEGMENT_SIZE} accounts have reached it.</EmptyState>
          : <ul className="adm-list">{dropOffs.map((step) => <li key={`${step.from}-${step.to}`}>
            <div className="adm-list-main"><strong style={{ fontWeight: 500 }}>{step.from} → {step.to}</strong><span>{formatNumber(step.lost)} of {formatNumber(step.reached)} went no further</span></div>
            <strong className="adm-num">{formatPercent(step.rate, 0)}</strong>
          </li>)}</ul>}
      </Card>
      <Card title={<>Upgrade <SampleBadge source={PLANS_SOURCE} /></>} description="Plans are not sold yet"><Funnel label="Sample upgrade funnel" steps={upgrade} /></Card>
    </div>
  </>;
}

async function Retention() {
  const { weeks, cohorts, curve } = await getRetention();
  return <>
    <Card title="Retention by sign-up week" description="Share of each week's new accounts that were active in each week after. Always the last ten weeks, whatever the date range.">
      {cohorts.length === 0 ? <EmptyState title="Nobody joined in the last ten weeks" />
        : <CohortHeatmap label="Weekly retention cohorts" periods={Array.from({ length: weeks }, (_, week) => `W${week}`)}
          rows={cohorts.map((cohort) => ({ ...cohort, cohort: formatDate(`${cohort.cohort}T00:00:00+05:30`), hidden: cohort.size < MIN_SEGMENT_SIZE }))} />}
    </Card>
    <Card title="Average return curve" description={`Every week of sign-ups with at least ${MIN_SEGMENT_SIZE} people, weighted by size`}>
      {curve.length === 0 ? <EmptyState title="Not enough people yet" icon={<EyeOff aria-hidden="true" />}>The curve needs one week with {MIN_SEGMENT_SIZE} or more sign-ups.</EmptyState> : <RetentionChart curve={curve} />}
    </Card>
  </>;
}

async function Adoption({ range }: { range: DateRange }) {
  const { active, features, tasks, habits } = await getAdoption(range);
  const checkIns = habits.reduce((sum, day) => sum + day.value, 0);
  return <>
    <div className="adm-grid adm-grid-2">
      <Card title="Feature adoption" description={`Accounts that used each in this period, of ${formatNumber(active)} active`}>
        <div style={{ display: "grid", gap: 12 }}>{features.map((feature) => <div key={feature.key} style={{ display: "grid", gap: 4 }}>
          <div className="adm-between" style={{ fontSize: 13 }}><span>{feature.label} <span className="adm-muted">· {feature.hint}</span></span><span className="adm-num adm-muted">{formatNumber(feature.users)}{feature.share !== null && ` · ${formatPercent(feature.share, 0)}`}</span></div>
          <Progress value={feature.users} max={active} label={`${feature.label}: ${feature.users} of ${active} active accounts`} />
        </div>)}</div>
      </Card>
      <Card title="Habit check-ins" description="By day of the week">{checkIns ? <HabitWeekdayChart rows={habits} /> : <EmptyState title="No check-ins in this period" />}</Card>
    </div>
    <Card title="Tasks" description="Created and completed, all accounts" footer={<span className="adm-muted">{tasks.onTime === null ? "No task with a due date was completed in this period." : tasks.onTime.rate === null ? `Fewer than ${MIN_SEGMENT_SIZE} tasks with a due date were completed, so no on-time rate.` : `${formatPercent(tasks.onTime.rate, 0)} of ${formatNumber(tasks.onTime.due)} tasks with a due date were completed on time.`}</span>}>
      <TaskChart series={tasks.series} summary={`${formatNumber(tasks.completed)} tasks completed and ${formatNumber(tasks.created)} created over ${range.label.toLowerCase()}.`} />
    </Card>
  </>;
}

async function Segments({ params, canReadUsers }: { params: Record<string, string | string[] | undefined>; canReadUsers: boolean }) {
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || undefined;
  const parsed = inactiveQuerySchema.safeParse({ days: one(params.days), page: one(params.page) });
  const query = parsed.success ? parsed.data : inactiveQuerySchema.parse({});
  const now = new Date();
  const [segments, inactive] = await Promise.all([getSegments(), canReadUsers ? listInactive(query) : null]);
  return <>
    <div className="adm-grid adm-grid-kpi">
      {segments.rows.map((segment) => <div key={segment.key} className="adm-card adm-kpi">
        <span className="adm-kpi-label">{segment.label}</span>
        <div className="adm-kpi-value adm-num">{segment.count === null ? "—" : formatNumber(segment.count)}</div>
        <span className="adm-kpi-hint">{segment.description}{segment.count === null ? ". Too few to show." : ""}</span>
      </div>)}
    </div>
    <Card title="Inactive accounts" flush={inactive !== null} description={`No sign-in, task, habit, focus session, capture or message for ${query.days} days. Suspended accounts are left out.`}
      actions={inactive && inactive.total > 0 ? <ScreenLink href={`/admin/notifications?compose=new&audience=${query.days === INACTIVE_DAYS ? "inactive" : `inactive${query.days}`}`}>Write to them</ScreenLink> : undefined}>
      {inactive === null ? <EmptyState title="Needs users.read" icon={<EyeOff aria-hidden="true" />}>This list names accounts. <RequestAccess permission="users.read" variant="link" /></EmptyState>
        : <InactiveTable rows={inactive.rows} pagination={{ page: inactive.page, limit: inactive.limit, total: inactive.total }} now={now.toISOString()} />}
    </Card>
    {inactive !== null && <p className="adm-muted" style={{ fontSize: 13 }}>One account at a time? Open it from the list, or find it in <Link href="/admin/users" style={{ textDecoration: "underline" }}>Users</Link>.</p>}
  </>;
}
