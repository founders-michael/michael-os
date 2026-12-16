import { requireAdminPage } from "@/lib/admin/admin-context";
import { can } from "@/lib/admin/permissions";
import { rangeBuckets, rangeQuery, resolveDateRange } from "@/lib/admin/date-range";
import { formatDate, formatInr, formatInrCompact, formatNumber, formatPercent } from "@/lib/admin/format";
import { sampleReferrals } from "@/lib/admin/mock/referrals-mock";
import type { ReferralCampaign, ReferralSource } from "@/lib/admin/revenue-model";
import { PageHeader, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Badge, Card, Kpi, SampleBadge, SettingRow, type Tone } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { SampleNotice } from "@/components/admin/screens/sample-ui";
import { FlaggedReferrers, PayoutsTable, ReferralGrowth, ReferralRulesForm, ReferrersTable, RewardsTable } from "@/components/admin/screens/referral-panels";

export const instant = false;
export const metadata = { title: "Referrals & Rewards" };

const TABS = [{ key: "overview", label: "Overview" }, { key: "referrers", label: "Top referrers" }, { key: "rewards", label: "Reward approval" }, { key: "fraud", label: "Fraud checks" }, { key: "payouts", label: "Payouts" }, { key: "rules", label: "Reward rules" }] as const;
type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const NEEDS = "referral codes, a rewards table and payments to reward";
/* MOCK: replace with real source — the one line to change when referrals exist. */
const referrals: ReferralSource = sampleReferrals;
const STATE: Record<ReferralCampaign["state"], { label: string; tone: Tone }> = { live: { label: "Live", tone: "ok" }, scheduled: { label: "Scheduled", tone: "info" }, ended: { label: "Ended", tone: "neutral" } };

export default async function AdminReferralsPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const tab = activeTab(TABS, params.tab);
  const { actor, allowed } = await requireAdminPage({ permission: "billing.read", screen: `referrals.${tab}` });
  if (!allowed) return <><PageHeader title="Referrals & Rewards" /><LockedScreen title="Referrals & Rewards" permissions={["billing.read"]} roleName={actor.roleName} /></>;
  const range = resolveDateRange(params);
  const canPay = can(actor, "billing.refund");
  const header = <>
    <PageHeader title="Referrals & Rewards" description={`People who bring people to LifestyleOS · ${range.label} · IST`} actions={referrals.sample ? <SampleBadge source={NEEDS} /> : undefined} />
    {referrals.sample && <SampleNotice needs={NEEDS} what="LifestyleOS has no referral programme yet." />}
    <Tabs label="Referral sections" basePath="/admin/referrals" active={tab} params={Object.fromEntries(new URLSearchParams(rangeQuery(range)))} tabs={TABS} />
  </>;

  if (tab === "referrers") return <>{header}<Card flush><ReferrersTable rows={referrals.referrers()} /></Card></>;
  if (tab === "rewards") return <>{header}<Card flush title="Past the hold period" description="Flagged people are left out and decided one by one on Fraud checks."><RewardsTable rewards={referrals.rewards()} canApprove={canPay} /></Card></>;
  if (tab === "payouts") return <>{header}<Card flush title="Payouts" description="Twice a month. Store credit first; bank payouts would need KYC with the gateway."><PayoutsTable rows={referrals.payouts()} /></Card></>;
  if (tab === "rules") return <>{header}<Card title="Reward rules"><ReferralRulesForm rules={referrals.rules()} canChange={can(actor, "billing.plans")} /></Card></>;
  if (tab === "fraud") return <>
    {header}
    <div className="adm-grid adm-grid-2">
      <Card flush title={<>What is checked <SampleBadge source={NEEDS} /></>}>{referrals.signals().map((signal) => <SettingRow key={signal.key} title={signal.title} description={signal.description}><strong className="adm-num">{formatNumber(signal.hits)}</strong></SettingRow>)}</Card>
      <Card flush title="People to check" description="A signal holds the reward. A person decides."><FlaggedReferrers people={referrals.flagged()} canDecide={canPay} /></Card>
    </div>
  </>;

  const data = referrals.overview(range.key, rangeBuckets(range).slice(-31).map((bucket) => bucket.label));
  return <>
    {header}
    <div className="adm-grid adm-grid-kpi">
      <Kpi label="Joined with a code" sample value={formatNumber(data.referred)} delta={data.change} />
      <Kpi label="Went on to pay" sample value={formatNumber(data.paid)} />
      <Kpi label="Rate" sample value={formatPercent(data.rate)} hint="Joined to paid" />
      <Kpi label="Revenue from them" sample value={formatInrCompact(data.revenueInr)} hint="First payments" />
      <Kpi label="Rewards not paid yet" sample value={formatInr(data.outstandingInr)} hint="Waiting or on hold" />
    </div>
    <Card title={<>Growth <SampleBadge source={NEEDS} /></>} description={range.label}><ReferralGrowth series={data.growth} summary="Sample referral trend; not production data." /></Card>
    <Card flush title={<>Campaigns <SampleBadge source={NEEDS} /></>}><div className="adm-table-wrap"><table className="adm-table"><caption className="adm-sr">Referral campaigns (sample)</caption>
      <thead><tr><th>Campaign</th><th className="adm-hide-sm">Offer</th><th>State</th><th className="adm-hide-sm">When</th><th className="adm-right">Joined</th><th className="adm-right">Paid</th></tr></thead>
      <tbody>{referrals.campaigns().map((campaign) => <tr key={campaign.id}><td>{campaign.name}</td><td className="adm-hide-sm">{campaign.offer}</td><td><Badge tone={STATE[campaign.state].tone} dot>{STATE[campaign.state].label}</Badge></td><td className="adm-hide-sm">{formatDate(campaign.from)}{campaign.to ? ` to ${formatDate(campaign.to)}` : ", no end date"}</td><td className="adm-right adm-num">{formatNumber(campaign.joined)}</td><td className="adm-right adm-num">{formatNumber(campaign.paid)}</td></tr>)}</tbody>
    </table></div></Card>
  </>;
}
