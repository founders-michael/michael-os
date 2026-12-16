import Link from "next/link";
import { requireAdminPage } from "@/lib/admin/admin-context";
import { can } from "@/lib/admin/permissions";
import { liveAiConfig, toolRows, TOOL_NAMES } from "@/lib/admin/ai-service";
import { getAiUsage, toolRuns, type UsageGroup } from "@/lib/admin/ai-usage-service";
import { engineAbout } from "@/lib/admin/engine-admin";
import { listIntegrations } from "@/lib/admin/integrations-service";
import { rangeQuery, resolveDateRange } from "@/lib/admin/date-range";
import { formatDuration, formatNumber, formatPercent } from "@/lib/admin/format";
import { uptimeHistory } from "@/lib/admin/health-service";
import { ROUTES, type AiConfig, type AiModel } from "@/lib/ai-config-model";
import { p95Label } from "@/lib/ai-usage-model";
import { PageHeader, ScreenLink, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Badge, Callout, Card, KeyValue, Kpi, UptimeStrip } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { AddModel, ModelCards, type ModelRow } from "@/components/admin/screens/ai-models";
import { ToolCards, ToolDrawer } from "@/components/admin/screens/ai-tools";
import { IntegrationTile } from "@/components/admin/screens/integrations-panels";

export const instant = false;
export const metadata = { title: "Models & Tools" };

const TABS = [{ key: "models", label: "Models" }, { key: "providers", label: "Providers" }, { key: "tools", label: "Tools" }] as const;
type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || undefined;
const PROVIDERS = [
  { key: "gemini", name: "Google Gemini", keyName: "GEMINI_API_KEY, in the engine's environment only", about: "Google's models over the Gemini API. The only provider allowed in production, on the paid tier.", rotate: "Create a key in Google AI Studio, set it in the engine's environment, deploy, test a model here, then revoke the old one." },
  { key: "ollama", name: "Ollama (this server)", keyName: null, about: "An open model on your own machine, for development. Nothing leaves the server.", rotate: "Nothing to rotate." },
] as const;

/** Every model people meet here: the catalogue, plus the engine's own and any that answered, so none is invisible. */
function modelRows(config: AiConfig, engineModel: string | null, usage: readonly UsageGroup[]): ModelRow[] {
  const usesOf = (name: string) => [...ROUTES.filter((route) => config[route.field] === name).map((route) => route.label as string), ...(config.fallbackModel === name ? ["Fallback"] : [])];
  const bare = (name: string): AiModel => ({ name, enabled: true, inputInr: null, outputInr: null, temperature: null, maxOutputTokens: null });
  const known = new Set(config.models.map((model) => model.name));
  const extra = [...new Set([...(engineModel ? [engineModel] : []), ...usage.map((row) => row.name).filter((name) => name !== "unknown")])].filter((name) => !known.has(name));
  return [...config.models.map((model) => ({ model, catalogued: true })), ...extra.map((name) => ({ model: bare(name), catalogued: false }))].map(({ model, catalogued }) => {
    const row = usage.find((item) => item.name === model.name);
    return { model, catalogued, uses: usesOf(model.name), isEngineDefault: model.name === engineModel, runs: row?.runs ?? 0, failures: row?.failures ?? 0, avgMs: row?.runs ? row.totalMs / row.runs : null, p95: row ? p95Label(row) : "—" };
  });
}

export default async function AdminModelsPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const tab = activeTab(TABS, params.tab);
  const { actor, allowed } = await requireAdminPage({ permission: "ai.read", screen: `ai-models.${tab}` });
  if (!allowed) return <><PageHeader title="Models & Tools" /><LockedScreen title="Models & Tools" permissions={["ai.read"]} roleName={actor.roleName} /></>;
  const range = resolveDateRange(params);
  const keep = Object.fromEntries(new URLSearchParams(rangeQuery(range)));
  const about = await engineAbout();
  const header = <>
    <PageHeader title="Models & Tools" description={`What Michael thinks with and what he can reach, in LifestyleOS · ${range.label} · IST`} actions={tab === "models" ? <AddModel allowed={can(actor, "ai.models")} /> : undefined} />
    <Tabs label="Models and tools" basePath="/admin/ai/models" active={tab} params={keep} tabs={TABS} />
  </>;

  if (tab === "tools") {
    const open = one(params.tool);
    const { values } = await liveAiConfig();
    const [rows, runs] = await Promise.all([toolRows(range, values), open && TOOL_NAMES[open] ? toolRuns({ range, page: 1, limit: 10, tool: open }) : null]);
    const selected = rows.find((row) => row.name === open);
    return <>
      {header}
      <ToolCards rows={rows} allowed={can(actor, "ai.tools")} hrefFor={Object.fromEntries(rows.map((row) => [row.name, `/admin/ai/models?${new URLSearchParams({ ...keep, tab: "tools", tool: row.name })}`]))} />
      {selected && <ToolDrawer tool={selected} runs={runs?.rows ?? []} rangeLabel={range.label} allowed={can(actor, "ai.tools")} />}
    </>;
  }

  const usage = await getAiUsage(range);
  if (tab === "providers") {
    const [cards, uptime] = await Promise.all([listIntegrations(), uptimeHistory()]);
    const engine = cards.find((card) => card.key === "engine");
    const strip = uptime.find((item) => item.key === "engine");
    return <>
      {header}
      <Callout title="Choosing a provider is a deployment, not a setting">People agree to one named provider before Michael may read anything. Changing it here would send their words to someone they never agreed to, so it is set in the environment, and a change asks everyone again.</Callout>
      <div className="adm-grid adm-grid-3">
        {PROVIDERS.map((provider) => {
          const inUse = about?.provider === provider.key;
          const row = usage.byProvider.find((item) => item.name === provider.key);
          return <article key={provider.key} className="adm-card adm-integration" aria-labelledby={`provider-${provider.key}`}>
            <div className="adm-between"><h3 id={`provider-${provider.key}`}>{provider.name}</h3><Badge tone={inUse ? "ok" : "neutral"} dot>{inUse ? "In use" : about ? "Not in use" : "Unknown"}</Badge></div>
            <p className="adm-muted">{provider.about}</p>
            <KeyValue items={[
              ["Key", <span key="k">{provider.keyName && inUse ? <><span className="adm-mono">••••••••</span><br /></> : null}<span className="adm-muted" style={{ fontSize: 12 }}>{provider.keyName ?? "None: it runs beside the engine"}</span></span>],
              ["Model", inUse ? <span key="m" className="adm-mono">{about!.model}</span> : "—"],
              ["Terms", inUse ? (about!.dataTier === "paid" ? "Content is not used for training" : "Unpaid tier: Google may use content") : "—"],
              ["Requests", row ? `${formatNumber(row.runs)}, ${formatPercent(row.failures / row.runs)} failed` : "None in this period"],
              ["Speed", row ? `${formatDuration(row.totalMs / row.runs)} average, 95% ${p95Label(row)}` : "—"],
              ["Rotate", provider.rotate],
            ]} />
            <div className="adm-row adm-integration-actions"><Link className="adm-btn adm-btn-sm" href={`/admin/ai/models?${new URLSearchParams(keep)}`}>Test a model</Link></div>
          </article>;
        })}
        {engine && <IntegrationTile item={engine} allowed={can(actor, "ops.integrations")} now={new Date().toISOString()} />}
      </div>
      {strip && <Card title="The engine, day by day" description={strip.uptime === null ? "Not measured yet" : `${formatPercent(strip.uptime, 2)} of checks passed on ${strip.measuredDays} measured days`} actions={<ScreenLink href="/admin/health">Platform Health</ScreenLink>}><UptimeStrip cells={strip.cells} label="Michael's engine, 90 days" /></Card>}
    </>;
  }

  const { values, version } = await liveAiConfig();
  const rows = modelRows(values, about?.model ?? null, usage.byModel);
  const priced = rows.filter((row) => row.model.inputInr !== null && row.model.outputInr !== null).length;
  return <>
    {header}
    <div className="adm-grid adm-grid-kpi">
      <Kpi label="Models" value={formatNumber(rows.length)} hint={`${rows.filter((row) => row.uses.length > 0 || (row.isEngineDefault && !values.generalModel)).length} in use`} />
      <Kpi label="Priced" value={`${priced} / ${rows.length}`} hint={priced === rows.length ? "Every request is costed" : "The rest are not costed"} />
      <Kpi label="Fallback" value={<span className="adm-mono" style={{ fontSize: 16, overflowWrap: "anywhere" }}>{values.fallbackModel || "None"}</span>} hint={values.autoFailover ? "Failover is on" : "Failover is off"} />
      <Kpi label="Switched by failover" value={formatNumber(usage.totals.failovers)} hint={`of ${formatNumber(usage.totals.runs)} requests`} />
    </div>
    <ModelCards rows={rows} allowed={can(actor, "ai.models")} reachable={Boolean(about)} />
    <Card title="How a model is chosen" actions={<ScreenLink href="/admin/ai?tab=routing">Model routing</ScreenLink>}><p className="adm-ink2" style={{ margin: 0 }}>The engine reads each message and calls it planning, a quick action or general. That kind&apos;s model answers. {version ? "" : "Nothing is published yet, so the engine's own model answers all three."}</p></Card>
  </>;
}
