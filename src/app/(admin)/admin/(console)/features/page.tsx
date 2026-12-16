import { requireAdminPage } from "@/lib/admin/admin-context";
import { can } from "@/lib/admin/permissions";
import { getPlanCatalog, planRefs } from "@/lib/billing-catalog";
import { getPlans, listFeatures, listFlags, plansHistory, runningEnvironment } from "@/lib/admin/features-service";
import { rangeQuery, resolveDateRange } from "@/lib/admin/date-range";
import { formatNumber } from "@/lib/admin/format";
import { PageHeader, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Badge, Card, Kpi } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { VersionHistory } from "@/components/admin/ui/config-form";
import { FeatureCards, FeatureDrawer, FlagsPanel, NoPlanVersions, PlanMatrix, PlansNotice } from "@/components/admin/screens/features-panels";

export const instant = false;
export const metadata = { title: "Features & Entitlements" };

const TABS = [{ key: "features", label: "All features" }, { key: "plans", label: "Plan entitlements" }, { key: "flags", label: "Feature flags" }, { key: "beta", label: "Beta access" }] as const;
const PERMISSIONS = ["features.manage", "config.manage"] as const;
type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function AdminFeaturesPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const tab = activeTab(TABS, params.tab);
  const { actor, allowed } = await requireAdminPage({ permission: PERMISSIONS, screen: `features.${tab}` });
  if (!allowed) return <><PageHeader title="Features & Entitlements" /><LockedScreen title="Features & Entitlements" permissions={PERMISSIONS} roleName={actor.roleName} /></>;
  const range = resolveDateRange(params);
  const keep = Object.fromEntries(new URLSearchParams(rangeQuery(range)));
  const canManage = can(actor, "features.manage");
  const canReadUsers = can(actor, "users.read");
  const environment = runningEnvironment();
  const header = <>
    <PageHeader title="Features & Entitlements" description="Who has what in LifestyleOS. A change reaches people within thirty seconds." actions={<Badge title="Rules limited to another environment do nothing here">{environment}</Badge>} />
    <Tabs label="Features and entitlements" basePath="/admin/features" active={tab} params={keep} tabs={TABS} />
  </>;

  if (tab === "plans") {
    const [plans, history, catalog] = await Promise.all([getPlans(), plansHistory(), getPlanCatalog()]);
    return <>
      {header}
      <PlansNotice />
      <Card flush title="What each plan includes" description={plans.version ? `Live: version ${plans.version}. An empty limit means none.` : "Nothing published yet. An empty limit means none."}><PlanMatrix key={`${plans.version}:${catalog.length}`} values={plans.values} version={plans.version} allowed={canManage} planList={planRefs(catalog)} /></Card>
      <Card title="Versions">{history.length ? <VersionHistory rows={history} endpoint="/api/admin/entitlements/rollback" allowed={canManage} permission="features.manage" /> : <NoPlanVersions />}</Card>
    </>;
  }
  if (tab === "flags" || tab === "beta") {
    const kind = tab === "flags" ? "FLAG" as const : "BETA" as const;
    const rows = await listFlags(kind, canReadUsers);
    return <>{header}<Card flush><FlagsPanel key={kind} kind={kind} rows={rows} allowed={canManage} now={new Date().toISOString()} /></Card></>;
  }

  const [rows, plans, catalog] = await Promise.all([listFeatures(range, canReadUsers), getPlans(), getPlanCatalog()]);
  const selected = rows.find((row) => row.key === (Array.isArray(params.feature) ? params.feature[0] : params.feature));
  const off = rows.filter((row) => !row.enabled).length;
  return <>
    {header}
    <div className="adm-grid adm-grid-kpi">
      <Kpi label="On" value={`${formatNumber(rows.length - off)} / ${formatNumber(rows.length)}`} hint={off ? `${off} switched off` : "Nothing is switched off"} />
      <Kpi label="Opening gradually" value={formatNumber(rows.filter((row) => row.enabled && row.rolloutPercent < 100).length)} hint="On for a share of people" />
      <Kpi label="Labelled beta" value={formatNumber(rows.filter((row) => row.beta).length)} hint="In the app's sidebar" />
    </div>
    <FeatureCards rows={rows} allowed={canManage} rangeLabel={range.label} planList={planRefs(catalog)} />
    {selected && <FeatureDrawer key={`${selected.key}:${selected.updatedAt}`} row={selected} plans={plans.values} allowed={canManage} planList={planRefs(catalog)} />}
  </>;
}
