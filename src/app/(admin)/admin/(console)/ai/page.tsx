import Link from "next/link";
import { Bot, Coins, Gauge as GaugeIcon, Hash, ShieldCheck } from "lucide-react";
import { requireAdminPage } from "@/lib/admin/admin-context";
import { can } from "@/lib/admin/permissions";
import { confirmPhrases } from "@/lib/admin/confirmations";
import { aiConfigHistory, liveAiConfig, TOOL_NAMES, toolRows } from "@/lib/admin/ai-service";
import { getAiUsage, getBudget, replyOutcomes, toolRuns } from "@/lib/admin/ai-usage-service";
import { evaluationHistory, listDrafts } from "@/lib/admin/ai-prompts-service";
import { engineAbout, type EngineAbout } from "@/lib/admin/engine-admin";
import { rangeQuery, resolveDateRange } from "@/lib/admin/date-range";
import { changeRatio, formatCompact, formatCost, formatDateTime, formatDuration, formatInr, formatNumber, formatPercent } from "@/lib/admin/format";
import { getPlatformSettings } from "@/lib/admin/platform-settings";
import { ROUTES } from "@/lib/ai-config-model";
import { p95Label } from "@/lib/ai-usage-model";
import { PageHeader, ScreenLink, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Badge, Callout, Card, EmptyState, Gauge, KeyValue, Kpi, Progress, SettingRow, StatusDot } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { ConfigForm, GuardedSwitch, VersionHistory, type ConfigField } from "@/components/admin/ui/config-form";
import { CostChart, RequestsChart, ShareDonut, TokensChart } from "@/components/admin/screens/ai-charts";
import { RoutingTest } from "@/components/admin/screens/ai-routing";
import { sectionName } from "@/lib/admin/ai-prompt-model";
import { DraftList, PromptWorkbench, RunEvaluation } from "@/components/admin/screens/ai-prompts";
import { ToolDrawer, ToolRunsTable, ToolTable } from "@/components/admin/screens/ai-tools";
import { CostNote, FEATURE_NAMES, usageName, UsageTable } from "@/components/admin/screens/ai-usage-tables";
import { getPlanCatalog } from "@/lib/billing-catalog";

export const instant = false;
export const metadata = { title: "AI Control Center" };

const TABS = [{ key: "overview", label: "Overview" }, { key: "routing", label: "Model routing" }, { key: "prompts", label: "Prompts" }, { key: "tools", label: "Tools" }, { key: "usage", label: "Usage & costs" }, { key: "safety", label: "Safety & evaluation" }] as const;
type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || undefined;
const pageOf = (value: string | undefined) => { const page = Number(value); return Number.isInteger(page) && page > 0 && page < 10_000 ? page : 1; };

const RUN_STATUS = ["COMPLETED", "FAILED", "INVALID_ARGUMENTS", "UNAVAILABLE"] as const;
const GUARDS = [
  { key: "figures", title: "Made-up numbers", description: "A reply stating a number no lookup or message contains is withheld." },
  { key: "times", title: "Made-up times", description: "A clock time no source gave reads like a schedule the planner made, so the reply is retried, then withheld." },
  { key: "save_claims", title: "Claims of saving", description: "“I've added it” is corrected: Michael drafts, the person saves." },
] as const;
const REPORT_REASONS = { WRONG: "Wrong answer", OFFENSIVE: "Offensive", FALSE_SAVE_CLAIM: "Said it saved something", OTHER: "Something else" } as const;

export default async function AdminAiPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const tab = activeTab(TABS, params.tab);
  const { actor, allowed } = await requireAdminPage({ permission: "ai.read", screen: `ai.${tab}` });
  if (!allowed) return <><PageHeader title="AI Control Center" /><LockedScreen title="AI Control Center" permissions={["ai.read"]} roleName={actor.roleName} /></>;
  const range = resolveDateRange(params);
  const keep = Object.fromEntries(new URLSearchParams(rangeQuery(range)));
  const [settings, about] = await Promise.all([getPlatformSettings(), engineAbout()]);
  const state = settings.michaelPaused ? { tone: "warn" as const, label: "Paused" } : about ? { tone: "ok" as const, label: "Answering" } : { tone: "bad" as const, label: "Engine not reachable" };
  const header = <>
    <PageHeader title="AI Control Center" description={`Michael in LifestyleOS: how he answers, what he may use and what it costs · ${range.label} · IST`} actions={<Badge tone={state.tone} dot>{state.label}</Badge>} />
    <Tabs label="AI sections" basePath="/admin/ai" active={tab} params={keep} tabs={TABS} />
  </>;
  const down = !about && <Callout tone="warn" title="Michael's engine did not answer">What it is running now cannot be shown: its model, instruction and checks. Counts below come from the database. <Link href="/admin/health">Platform Health</Link></Callout>;

  if (tab === "overview") {
    const [usage, budget] = await Promise.all([getAiUsage(range), getBudget()]);
    const { totals, cost } = usage;
    const tokens = totals.inputTokens + totals.outputTokens;
    const canSwitch = can(actor, "ai.models") || can(actor, "config.manage");
    const failed = (runs: number, failures: number) => (runs ? failures / runs : null);
    return <>
      {header}
      {down}
      <div className="adm-grid adm-grid-kpi">
        <Kpi label="Requests" icon={<Bot size={14} aria-hidden="true" />} value={formatNumber(totals.runs)} delta={changeRatio(totals.runs, usage.previous.runs)} spark={usage.series.map((point) => Number(point.answered))} />
        <Kpi label="Success rate" icon={<ShieldCheck size={14} aria-hidden="true" />} value={formatPercent(totals.runs ? 1 - totals.failures / totals.runs : null)} hint={`${formatNumber(totals.failures)} failed`} />
        <Kpi label="Average answer" icon={<GaugeIcon size={14} aria-hidden="true" />} value={formatDuration(totals.runs ? totals.totalMs / totals.runs : null)} hint={totals.runs ? `95% ${p95Label(totals)}` : "No requests yet"} />
        <Kpi label="Tokens" icon={<Hash size={14} aria-hidden="true" />} value={formatCompact(tokens)} delta={changeRatio(tokens, usage.previous.tokens)} hint={`${formatCompact(totals.outputTokens)} written`} />
        <Kpi label="Estimated cost" icon={<Coins size={14} aria-hidden="true" />} value={formatCost(cost.inr)} delta={changeRatio(cost.inr, usage.previous.cost)} inverse hint={cost.unpricedTokens > 0 ? "Some models have no price" : "At today's prices"} />
      </div>
      <div className="adm-grid adm-grid-main">
        <Card title="Requests" description="Chat, suggestions, captures and what-ifs">
          {totals.runs ? <RequestsChart series={usage.series} summary={`${formatNumber(totals.runs)} requests in ${range.label.toLowerCase()}, ${formatNumber(totals.failures)} of them failed.`} /> : <EmptyState title="No requests in this period">Counts start with the first message after this console shipped.</EmptyState>}
        </Card>
        <Card title="Models" description="Who answered" actions={<ScreenLink href="/admin/ai/models">Models & Tools</ScreenLink>}>
          {usage.byModel.length ? <ShareDonut data={usage.byModel.slice(0, 6).map((row) => ({ label: usageName("model", row.name), value: row.runs }))} summary={usage.byModel.slice(0, 6).map((row) => `${usageName("model", row.name)}: ${formatNumber(row.runs)}`).join("; ")} /> : <EmptyState title="Nothing yet" />}
        </Card>
      </div>
      <div className="adm-grid adm-grid-2">
        <Card title="Tokens" description="Every message reads the instruction and the tools, so most of it is reading"><TokensChart series={usage.series} summary={`${formatNumber(totals.inputTokens)} tokens read and ${formatNumber(totals.outputTokens)} written.`} /></Card>
        <Card title="Cost" description="Estimated, in rupees"><CostChart series={usage.series} summary={`${formatCost(cost.inr)} in ${range.label.toLowerCase()}.`} /></Card>
      </div>
      <div className="adm-grid adm-grid-3">
        <Card title="Provider" flush footer={about ? <span className="adm-muted" style={{ fontSize: 12.5 }}>{about.dataTier === "paid" ? "Terms: content is not used for training." : "Unpaid tier: Google may use what is sent. Not allowed in production."}</span> : undefined}>
          {usage.byProvider.length ? <ul className="adm-list">{usage.byProvider.map((row) => { const rate = failed(row.runs, row.failures); return <li key={row.name}>
            <StatusDot tone={rate === null ? "neutral" : rate < 0.02 ? "ok" : rate < 0.1 ? "warn" : "bad"} />
            <span className="adm-list-main"><strong style={{ fontWeight: 500 }}>{usageName("provider", row.name)}</strong><span>{formatPercent(rate)} failed · 95% {p95Label(row)}</span></span>
            <span className="adm-num">{formatNumber(row.runs)}</span>
          </li>; })}</ul> : <EmptyState title="Nothing yet" />}
        </Card>
        <Card title="Cost by feature">
          {usage.byFeature.length ? <div style={{ display: "grid", gap: 10 }}>{usage.byFeature.map((row) => <div key={row.name} className="adm-cost-row">
            <div className="adm-between"><span>{usageName("feature", row.name)}</span><span className="adm-num adm-muted">{formatCost(row.cost.inr)} · {formatNumber(row.runs)}</span></div>
            <Progress value={cost.inr > 0 ? row.cost.inr : row.runs} max={cost.inr > 0 ? cost.inr : totals.runs} label={`${usageName("feature", row.name)}: share of ${cost.inr > 0 ? "cost" : "requests"}`} />
          </div>)}</div> : <EmptyState title="Nothing yet" />}
        </Card>
        <Card title="This month's budget" actions={<ScreenLink href="/admin/ai/usage">Budgets</ScreenLink>}>
          {budget.budgetInr > 0 ? <Gauge value={budget.used} label={`${formatCost(budget.spent.inr)} of ${formatInr(budget.budgetInr)}`} tone={budget.used! >= 1 ? "bad" : budget.used! >= 0.8 ? "warn" : "ok"} detail={budget.forecastInr === null ? "Too early in the month for a forecast" : `On course for ${formatCost(budget.forecastInr)}`} />
            : <EmptyState title="No budget set">{formatCost(budget.spent.inr)} spent this month. A budget can warn you, or slow things down.</EmptyState>}
        </Card>
      </div>
      <Card flush title="Kill switch">
        <GuardedSwitch title="Michael is on" description="Off stops every AI feature at once, in LifestyleOS and WorkOS. Everything people saved keeps working." checked={!settings.michaelPaused} change={{ michaelPaused: !settings.michaelPaused }} danger={!settings.michaelPaused}
          phrase={confirmPhrases.michaelSwitch(settings.michaelPaused)} confirmTitle={settings.michaelPaused ? "Resume Michael" : "Pause Michael"} confirmLabel={settings.michaelPaused ? "Resume" : "Pause"}
          consequences={settings.michaelPaused ? ["People can message Michael again within seconds"] : ["Anyone messaging Michael is told he is paused", "Suggestions, captures and what-ifs use their built-in rules or wait", "Tasks, goals, habits, calendar and focus keep working"]}
          endpoint="/api/admin/ai/switch" allowed={canSwitch} permission="ai.models" />
      </Card>
    </>;
  }

  if (tab === "routing") {
    const [{ version, values }, history] = await Promise.all([liveAiConfig(), aiConfigHistory()]);
    const canModels = can(actor, "ai.models");
    const engineModel = about ? `Engine default (${about.model})` : "Engine default";
    const options = [{ value: "", label: engineModel }, ...values.models.map((model) => ({ value: model.name, label: model.enabled ? model.name : `${model.name} (off)` }))];
    const fields: readonly ConfigField[] = [
      ...ROUTES.map((route) => ({ key: route.field, type: "select" as const, title: route.label, description: route.detail, options })),
      { key: "fallbackModel", type: "select", title: "Fallback", description: "Answers for a model that is switched off, and once when a model fails if failover is on.", options: [{ value: "", label: "None" }, ...options.slice(1)] },
      { key: "autoFailover", type: "switch", title: "Automatic failover", description: "When a model is missing, refused or overloaded, the message is tried once more with the fallback. The person notices nothing but a longer wait." },
      { key: "timeoutSeconds", type: "number", title: "Time limit", description: `How long one answer from a model may take. 0 keeps the engine's own limit${about ? ` (${about.limits.timeoutMs / 1_000} seconds)` : ""}.${about?.provider === "ollama" ? " A local model is never given less than that." : ""}`, min: 0, max: 60, suffix: "seconds" },
    ];
    return <>
      {header}
      {down}
      {values.models.length === 0 && <Callout title="One model answers everything">{about ? <>That is <span className="adm-mono">{about.model}</span>, set in the engine. </> : ""}Add models on <Link href="/admin/ai/models">Models &amp; Tools</Link> to choose between them here.</Callout>}
      <Card flush title="Which model answers what" description={`The engine reads the message and picks the kind. ${version ? `Live: version ${version}.` : "Nothing published yet."}`}>
        <ConfigForm key={version} fields={fields} values={{ ...Object.fromEntries(ROUTES.map((route) => [route.field, values[route.field]])), fallbackModel: values.fallbackModel, autoFailover: values.autoFailover, timeoutSeconds: values.timeoutSeconds }} version={version} endpoint="/api/admin/ai/routing" allowed={canModels} permission="ai.models" note="Applies to the next message, in LifestyleOS. WorkOS keeps the engine's own model. Roll back from Versions." />
      </Card>
      <RoutingTest toolLabels={TOOL_NAMES} prices={Object.fromEntries(values.models.map((model) => [model.name, { inputInr: model.inputInr, outputInr: model.outputInr }]))} />
      <Card title="Versions" description="Routing, models, tools and the budget change together here. Rolling back needs the right to change all of them.">{history.length ? <VersionHistory rows={history} endpoint="/api/admin/ai/rollback" allowed={canModels && can(actor, "ai.tools") && can(actor, "ai.budget")} permission={!canModels ? "ai.models" : !can(actor, "ai.tools") ? "ai.tools" : "ai.budget"} /> : <EmptyState title="Nothing published yet">The engine&apos;s own settings apply.</EmptyState>}</Card>
    </>;
  }

  if (tab === "prompts") {
    const [drafts, usage] = await Promise.all([listDrafts(), getAiUsage(range)]);
    const prompt = about?.prompts.find((item) => item.name === "michael");
    if (!about || !prompt) return <>{header}<Callout tone="bad" title="Michael's engine did not answer">The instruction lives in the engine, so it can only be read while it runs. <Link href="/admin/health">Platform Health</Link></Callout></>;
    const sections = prompt.entries.filter((entry) => entry.kind === "section");
    const draft = drafts.find((item) => item.id === one(params.draft)) ?? null;
    const section = sections.find((item) => item.key === (draft?.section ?? one(params.section))) ?? sections[0]!;
    const base = `/admin/ai?${new URLSearchParams({ ...keep, tab: "prompts" })}`;
    const others = about.prompts.filter((item) => item.name !== "michael");
    return <>
      {header}
      <Callout title="Drafts are tried here and released with the engine">The live text is in the engine&apos;s code with a fixed version, so every answer can be traced to the words behind it. Write a draft, evaluate it and propose it; a release makes it live, and an earlier release brings the old text back.</Callout>
      <div className="adm-grid adm-grid-side">
        <div className="adm-stack">
          <Card flush title="Instruction" description={<span><span className="adm-mono">{prompt.promptVersion}</span> · about {formatNumber(prompt.tokens)} tokens</span>}>
            <ul className="adm-list">{sections.map((item) => <li key={item.key} data-selected={(!draft && item.key === section.key) || undefined}>
              <Link className="adm-list-main" href={`${base}&section=${item.key}`} scroll={false} aria-current={!draft && item.key === section.key ? "true" : undefined}><strong style={{ fontWeight: 500 }}>{sectionName(item.key)}</strong></Link>
              <span className="adm-num adm-muted" style={{ fontSize: 12.5 }}>{formatNumber(item.tokens)}</span>
            </li>)}</ul>
          </Card>
          <Card flush title="Drafts">{drafts.length ? <DraftList drafts={drafts} selected={draft?.id ?? null} hrefFor={Object.fromEntries(drafts.map((item) => [item.id, `${base}&draft=${item.id}`]))} /> : <EmptyState title="No drafts">Edit a section to start one.</EmptyState>}</Card>
          <Card title="Versions people got" description={range.label}>{usage.byPrompt.length ? <ul className="adm-bars-list">{usage.byPrompt.slice(0, 8).map((row) => <li key={row.name}><span className="adm-mono">{row.name}</span><span className="adm-num">{formatNumber(row.runs)} {row.runs === 1 ? "request" : "requests"}</span></li>)}</ul> : <p className="adm-muted" style={{ margin: 0 }}>None in this period.</p>}</Card>
          <Card title="Other instructions" description="For one small job each. Read only."><div className="adm-stack" style={{ gap: 8 }}>{others.map((item) => <details key={item.name} className="adm-details"><summary>{FEATURE_NAMES[item.name === "classify" ? "CATEGORY" : item.name.toUpperCase()] ?? sectionName(item.name)} · <span className="adm-mono">{item.promptVersion}</span></summary><pre>{item.entries.map((entry) => entry.text).join("\n\n")}</pre></details>)}</div></Card>
        </div>
        <PromptWorkbench key={`${section.key}:${draft?.id ?? "live"}:${draft?.updatedAt ?? prompt.promptDigest}`} section={section} draft={draft} liveTotal={prompt.tokens} canEdit={can(actor, "ai.prompts")} needsAcknowledgement={about.dataTier === "unpaid"} baseHref={`${base}&section=${section.key}`} />
      </div>
    </>;
  }

  if (tab === "tools") {
    const { values } = await liveAiConfig();
    const status = RUN_STATUS.find((item) => item === one(params.status));
    const name = one(params.name);
    const open = one(params.tool);
    const [rows, runs, toolRunRows] = await Promise.all([
      toolRows(range, values),
      toolRuns({ range, page: pageOf(one(params.page)), limit: 15, ...(name && TOOL_NAMES[name] ? { tool: name } : {}), ...(status ? { status } : {}) }),
      open && TOOL_NAMES[open] ? toolRuns({ range, page: 1, limit: 10, tool: open }) : null,
    ]);
    const selected = rows.find((row) => row.name === open);
    const query = (extra: Record<string, string>) => `/admin/ai?${new URLSearchParams({ ...keep, tab: "tools", ...extra })}`;
    const calls = rows.reduce((sum, row) => sum + row.calls, 0);
    const bad = rows.reduce((sum, row) => sum + row.failed, 0);
    return <>
      {header}
      <div className="adm-grid adm-grid-kpi">
        <Kpi label="Tools on" value={`${rows.filter((row) => row.enabled).length} / ${rows.length}`} hint="In LifestyleOS" />
        <Kpi label="Calls" value={formatNumber(calls)} hint={`${formatNumber(bad)} failed`} />
        <Kpi label="Refused" value={formatNumber(rows.reduce((sum, row) => sum + row.refused, 0))} hint="Bad arguments, or not allowed" />
        <Kpi label="Tools that write" value="0" hint="People save; Michael prepares" />
      </div>
      <Card flush title="Registry" description="Michael has no tool that writes, so there is no approval to loosen: drafts wait for Save and plans for approval."><ToolTable rows={rows} allowed={can(actor, "ai.tools")} hrefFor={Object.fromEntries(rows.map((row) => [row.name, query({ tool: row.name })]))} /></Card>
      <Card flush title="Execution log" description="Which tool ran, how it went and how long it took."><ToolRunsTable rows={runs.rows} pagination={{ page: runs.page, limit: runs.limit, total: runs.total }} labels={TOOL_NAMES} now={new Date().toISOString()} /></Card>
      {selected && <ToolDrawer tool={selected} runs={toolRunRows?.rows ?? []} rangeLabel={range.label} allowed={can(actor, "ai.tools")} />}
    </>;
  }

  if (tab === "usage") {
    const usage = await getAiUsage(range);
    const total = usage.cost.inr;
    return <>
      {header}
      <div className="adm-grid adm-grid-kpi">
        <Kpi label="Estimated cost" value={formatCost(total)} delta={changeRatio(total, usage.previous.cost)} inverse />
        <Kpi label="Per request" value={formatCost(usage.totals.runs ? total / usage.totals.runs : null)} hint={`${formatNumber(usage.totals.runs ? (usage.totals.inputTokens + usage.totals.outputTokens) / usage.totals.runs : 0)} tokens each`} />
        <Kpi label="Per active person" value={usage.costPerActive === null ? "—" : formatCost(usage.costPerActive)} hint={usage.costPerActive === null ? "Shown from 50 active people" : `${formatNumber(usage.activePeople)} active`} />
        <Kpi label="Model calls" value={formatNumber(usage.totals.modelCalls)} hint={usage.totals.runs ? `${(usage.totals.modelCalls / usage.totals.runs).toFixed(1)} per request` : "None yet"} />
      </div>
      <Card flush title="By model" actions={<ScreenLink href="/admin/ai/models">Prices</ScreenLink>}><UsageTable dimension="model" rows={usage.byModel} total={total} /></Card>
      <Card flush title="By kind of message"><UsageTable dimension="route" rows={usage.byRoute} total={total} /></Card>
      <div className="adm-grid adm-grid-2">
        <Card flush title="By plan"><UsageTable dimension="plan" rows={usage.byPlan} total={total} planNames={Object.fromEntries((await getPlanCatalog()).map((plan) => [plan.key, plan.name]))} /></Card>
        <Card flush title="By provider"><UsageTable dimension="provider" rows={usage.byProvider} total={total} /></Card>
      </div>
      <CostNote unpriced={usage.cost.unpricedTokens} />
    </>;
  }

  const [usage, outcomes, evaluations, tools] = await Promise.all([getAiUsage(range), replyOutcomes(range), evaluationHistory(), toolRows(range, (await liveAiConfig()).values)]);
  const chat = usage.byFeature.find((row) => row.name === "CHAT");
  const calls = tools.reduce((sum, row) => sum + row.calls, 0);
  const notAllowed = tools.reduce((sum, row) => sum + row.refused, 0);
  const worked = calls - notAllowed - tools.reduce((sum, row) => sum + row.failed, 0);
  const reports = Object.values(outcomes.reports).reduce((sum, count) => sum + count, 0);
  const kept = (yes: string, no: string) => { const [a, b] = [outcomes.outcomes[yes] ?? 0, outcomes.outcomes[no] ?? 0]; return { yes: a, no: b, share: a + b ? a / (a + b) : null }; };
  const choices = [
    { label: "Drafts saved", ...kept("DRAFT_SAVED", "DRAFT_DISCARDED") }, { label: "Category suggestions confirmed", ...kept("SUGGESTION_CONFIRMED", "SUGGESTION_DISMISSED") },
    { label: "Planned sessions kept", ...kept("PLAN_SESSION_KEPT", "PLAN_SESSION_DESELECTED") }, { label: "Learning proposals accepted", ...kept("PROPOSAL_ACCEPTED", "PROPOSAL_DISMISSED") },
  ];
  const latest = evaluations.find((row) => row.live && !row.draftId);
  return <>
    {header}
    {down}
    <div className="adm-grid adm-grid-kpi">
      <Kpi label="Replies withheld" value={formatNumber(chat?.withheld ?? 0)} hint={`of ${formatNumber(chat?.runs ?? 0)} chat replies`} />
      <Kpi label="Replies corrected" value={formatNumber(chat?.corrected ?? 0)} hint="Said it had saved something" />
      <Kpi label="Tool calls refused" value={formatNumber(notAllowed)} hint="Bad arguments, or not allowed" />
      <Kpi label="Tool success" value={formatPercent(calls ? worked / calls : null)} hint={`${formatNumber(calls)} calls`} />
      <Kpi label="Replies reported" value={formatNumber(reports)} hint="By people, with a reason" />
      <Kpi label="Quality" value={latest ? formatPercent(latest.cases ? latest.passed / latest.cases : null, 0) : "—"} hint={latest ? `${latest.passed} of ${latest.cases} cases, ${formatDateTime(latest.createdAt)}` : "No evaluation yet"} />
    </div>
    <div className="adm-grid adm-grid-2">
      <Card flush title="Checks on every reply" description="Part of the engine, not settings: no one can switch them off here.">
        {GUARDS.map((guard) => <SettingRow key={guard.key} title={guard.title} description={guard.description}><Badge tone={!about || about.guards.includes(guard.key) ? (about ? "ok" : "neutral") : "bad"} dot>{!about ? "Unknown" : about.guards.includes(guard.key) ? "On" : "Missing"}</Badge></SettingRow>)}
        <SettingRow title="Instructions hidden in content" description="Notes and records reach the model marked as content, never as instructions. An attempt cannot be counted, but it cannot do much either: there is no tool that writes, and every tool checks who is asking."><Badge tone="ok" dot>By design</Badge></SettingRow>
        <SettingRow title="Waiting for an admin" description="Nothing. People approve their own drafts and plans, so there is no queue here."><Badge>None</Badge></SettingRow>
      </Card>
      <div className="adm-stack">
        <Card title="What people did with it" description={range.label}>
          <div style={{ display: "grid", gap: 12 }}>{choices.map((row) => <div key={row.label} className="adm-cost-row"><div className="adm-between"><span>{row.label}</span><span className="adm-num adm-muted">{row.share === null ? "None yet" : `${formatPercent(row.share, 0)} of ${formatNumber(row.yes + row.no)}`}</span></div><Progress value={row.share ?? 0} label={row.label} /></div>)}</div>
        </Card>
        <Card title="Replies people reported" description="Only the reason is counted here. Reading a reported reply takes the report tool, outside this console.">
          {reports ? <ul className="adm-bars-list">{Object.entries(REPORT_REASONS).map(([key, label]) => <li key={key}><span>{label}</span><span className="adm-num">{formatNumber(outcomes.reports[key as keyof typeof REPORT_REASONS] ?? 0)}</span></li>)}</ul> : <p className="adm-muted" style={{ margin: 0 }}>None in this period.</p>}
        </Card>
      </div>
    </div>
    <Card flush title="Evaluation" description="Made-up questions with known right behaviour: which lookups Michael uses, what he says and what he must never say." actions={<RunEvaluation canRun={can(actor, "ai.prompts")} reachable={Boolean(about)} />}>
      {evaluations.length === 0 ? <EmptyState title="No evaluation yet">“Check the engine” replays prepared answers, free and in seconds. “Evaluate the model” asks the real one.</EmptyState> : <div className="adm-table-wrap"><table className="adm-table">
        <caption className="adm-sr">Evaluation history</caption>
        <thead><tr><th>When</th><th>What</th><th className="adm-hide-sm">Instruction</th><th className="adm-right">Passed</th><th className="adm-right adm-hide-sm">Typical answer</th><th>Missed</th></tr></thead>
        <tbody>{evaluations.map((row) => <tr key={row.id}>
          <td><span className="adm-cell-main"><span>{formatDateTime(row.createdAt)}</span><span className="adm-muted" style={{ fontSize: 12 }}>{row.startedBy}</span></span></td>
          <td>{row.live ? <span className="adm-mono">{row.model}</span> : "Engine check"}{row.draftId && <> <Badge tone="brand">Draft</Badge></>}</td>
          <td className="adm-mono adm-hide-sm">{row.promptVersion}</td>
          <td className="adm-right adm-num"><Badge tone={row.passed === row.cases ? "ok" : row.passed / row.cases >= 0.8 ? "warn" : "bad"}>{row.passed} / {row.cases}</Badge></td>
          <td className="adm-right adm-num adm-hide-sm">{row.live ? `${row.secondsP50.toFixed(1)} s` : "—"}</td>
          <td>{row.failures.length === 0 ? <span className="adm-muted">Nothing</span> : <details className="adm-details"><summary>{row.failures.length} {row.failures.length === 1 ? "case" : "cases"}</summary><pre>{row.failures.map((item) => `${item.case}\n${item.reasons.map((reason) => `  ${reason}`).join("\n")}`).join("\n")}</pre></details>}</td>
        </tr>)}</tbody>
      </table></div>}
    </Card>
    <TurnLimits about={about} />
  </>;
}

function TurnLimits({ about }: { about: EngineAbout | null }) {
  return <Card title="Limits on one message"><KeyValue items={[
    ["Lookups", about ? `At most ${formatNumber(about.limits.maxToolCalls)}, in ${formatNumber(about.limits.maxIterations)} rounds. After that he answers with what he found` : "Set in the engine"],
    ["Length of a reply", about ? `${formatNumber(about.limits.maxOutputChars)} characters` : "Set in the engine"],
    ["Messages a minute", <Link key="l" href="/admin/config?tab=limits" style={{ textDecoration: "underline" }}>Product Configuration</Link>],
    ["Messages a day", <Link key="p" href="/admin/features?tab=plans" style={{ textDecoration: "underline" }}>Plan entitlements</Link>],
  ]} /></Card>;
}
