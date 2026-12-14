import { requireAdminPage } from "@/lib/admin/admin-context";
import { can } from "@/lib/admin/permissions";
import { listIntegrations } from "@/lib/admin/integrations-service";
import { NOT_CONNECTED } from "@/lib/admin/integrations-model";
import { PageHeader } from "@/components/admin/ui/page-header";
import { Badge, Callout, Card, Kpi } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { IntegrationTile } from "@/components/admin/screens/integrations-panels";

export const instant = false;
export const metadata = { title: "Integrations" };

export default async function AdminIntegrationsPage() {
  const { actor, allowed } = await requireAdminPage({ permission: "ops.integrations", screen: "integrations" });
  const header = <PageHeader title="Integrations" description="What LifestyleOS connects to. Keys live in the environment: this console shows a mask and never receives or returns one." />;
  if (!allowed) return <>{header}<LockedScreen title="Integrations" permissions={["ops.integrations"]} roleName={actor.roleName} /></>;
  const now = new Date();
  const items = await listIntegrations(now);
  const count = (state: string) => items.filter((item) => item.state === state).length;
  return <>
    {header}
    {count("failing") > 0 && <Callout tone="bad" title={`${count("failing")} failing`}>Their last check or test did not pass. Open the card for what it said.</Callout>}
    <div className="adm-grid adm-grid-kpi">
      <Kpi label="Connected" value={`${count("connected")} / ${items.length}`} hint={count("unchecked") ? `${count("unchecked")} set up but not checked; press Test` : "Answering or accepted"} />
      <Kpi label="Failing" value={count("failing")} hint="Last check did not pass" />
      <Kpi label="Disconnected" value={count("disconnected")} hint="Switched off by an admin" />
      <Kpi label="Not set up" value={count("not_configured")} hint="No key in this environment" />
    </div>
    <div className="adm-grid adm-grid-3">
      {items.map((item) => <IntegrationTile key={item.key} item={item} allowed={can(actor, "ops.integrations")} now={now.toISOString()} />)}
    </div>
    <Card title="Not connected yet" description="No code in LifestyleOS uses these today" flush>
      <ul className="adm-list">{NOT_CONNECTED.map((item) => <li key={item.key}>
        <div className="adm-list-main"><strong style={{ fontWeight: 500 }}>{item.name}</strong><span>{item.needs}</span></div>
        <Badge>{item.category}</Badge>
      </li>)}</ul>
    </Card>
  </>;
}
