import { Check, EyeOff, Minus } from "lucide-react";
import { requireAdminPage } from "@/lib/admin/admin-context";
import { can } from "@/lib/admin/permissions";
import { memoryOverview } from "@/lib/admin/ai-memory-service";
import { liveAiConfig, toolRows } from "@/lib/admin/ai-service";
import { engineAbout } from "@/lib/admin/engine-admin";
import { resolveDateRange } from "@/lib/admin/date-range";
import { formatNumber, formatPercent } from "@/lib/admin/format";
import { getAIConfiguration, providerDisplayName } from "@/lib/ai/config";
import { MAX_MEMORIES_PER_OWNER } from "@/lib/memory-validation";
import { PageHeader, ScreenLink, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Badge, Callout, Card, Kpi, SettingRow, StatusDot } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { ConfigForm } from "@/components/admin/ui/config-form";
import { PurgeMemories } from "@/components/admin/screens/memory-panels";

export const instant = false;
export const metadata = { title: "Memory & Context" };

const TABS = [{ key: "overview", label: "Overview" }, { key: "retrieval", label: "Retrieval" }, { key: "access", label: "Access" }, { key: "deletion", label: "Deletion" }] as const;
type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const LIFECYCLE = [
  { title: "Written by the person", detail: "In Settings → My Context, or by saving a memory Michael drafted. He never saves one himself, and a conversation never becomes one." },
  { title: "Kept with a level", detail: "Standard, Personal or Private. Private is for the person's own eyes: it never reaches a model." },
  { title: "Filtered before anything reads it", detail: "Owner, expiry and level are checked in the database, so a memory that may not be read is never loaded." },
  { title: "Ranked for the question", detail: "The engine compares words, related words and times of day, and attaches the few that fit. No model decides this." },
  { title: "Changed or erased", detail: "An edit keeps the earlier version. A delete removes every version, so “forget this” leaves nothing behind." },
] as const;
const WHO = [
  { who: "The person", text: true, count: true, erase: true, note: "In Settings → My Context" },
  { who: "Michael, answering that person", text: true, count: false, erase: false, note: "Only those that fit the question, never Private ones" },
  { who: "Admins with ai.read", text: false, count: true, erase: false, note: "Totals on this screen" },
  { who: "Admins with privacy.requests", text: false, count: true, erase: true, note: "On request, without seeing them" },
  { who: "Support, viewing as a user", text: false, count: true, erase: false, note: "View as a user hides them" },
  { who: "Super Admin", text: false, count: true, erase: true, note: "The same: no role can read them" },
  { who: "WorkOS and organizations", text: false, count: false, erase: false, note: "Personal memory never crosses over" },
] as const;

function Cell({ yes, label }: { yes: boolean; label: string }) {
  return <td>{yes ? <Check size={16} className="adm-matrix-yes" aria-hidden="true" /> : <Minus size={16} className="adm-matrix-no" aria-hidden="true" />}<span className="adm-sr">{yes ? `Yes: ${label}` : `No: ${label}`}</span></td>;
}

function configuredProvider() {
  try { return getAIConfiguration(); } catch { return null; }
}

export default async function AdminMemoryPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const tab = activeTab(TABS, params.tab);
  const { actor, allowed } = await requireAdminPage({ permission: "ai.read", screen: `ai-memory.${tab}` });
  if (!allowed) return <><PageHeader title="Memory & Context" /><LockedScreen title="Memory & Context" permissions={["ai.read"]} roleName={actor.roleName} /></>;
  const provider = configuredProvider();
  const header = <>
    <PageHeader title="Memory & Context" description="What people have asked Michael to remember, in numbers." />
    <div className="adm-callout adm-callout-info"><EyeOff aria-hidden="true" /><div><strong style={{ display: "block", marginBottom: 2 }}>Nobody here can read a memory</strong>No role can open what a person wrote for Michael, Super Admin included. There is no screen, export or API for it: the console&apos;s queries never select the text.</div></div>
    <Tabs label="Memory sections" basePath="/admin/ai/memory" active={tab} tabs={TABS} />
  </>;

  if (tab === "access") return <>
    {header}
    <Card flush title="Who can do what" description="Set in the code and the database, not here. There is no switch that lets an admin read memories.">
      <div className="adm-matrix-wrap"><table className="adm-matrix"><caption className="adm-sr">Who can read, count and erase memories</caption>
        <thead><tr><th scope="col">Who</th><th scope="col">Reads the text</th><th scope="col">Sees how many</th><th scope="col">Erases</th><th scope="col" style={{ textAlign: "left" }}>How</th></tr></thead>
        <tbody>{WHO.map((row) => <tr key={row.who}><th scope="row">{row.who}</th><Cell yes={row.text} label="reads the text" /><Cell yes={row.count} label="sees how many" /><Cell yes={row.erase} label="erases" /><td style={{ textAlign: "left", whiteSpace: "normal" }} className="adm-muted">{row.note}</td></tr>)}</tbody>
      </table></div>
    </Card>
  </>;

  const overview = await memoryOverview();
  const { memories, deletions } = overview;
  const agreed = overview.consents.find((row) => row.provider === provider?.provider)?.people ?? 0;

  if (tab === "retrieval") {
    const range = resolveDateRange(params);
    const [{ version, values }, about] = await Promise.all([liveAiConfig(), engineAbout()]);
    const tool = (await toolRows(range, values)).find((row) => row.name === "get_my_memories");
    const readable = memories.standard + (provider?.dataTier === "paid" ? memories.personal : 0);
    return <>
      {header}
      <Card flush title="How many Michael reads" description={version ? `Live: version ${version}.` : "Nothing published yet."}>
        <ConfigForm key={version} fields={[{ key: "memoriesPerQuestion", type: "range", title: "Memories per question", description: "At most this many are attached to one message. More can help him remember; every one is read again with each message and costs tokens.", min: 1, max: 10, step: 1, suffix: "memories" }]}
          values={{ memoriesPerQuestion: values.memoriesPerQuestion }} version={version} endpoint="/api/admin/ai/routing" allowed={can(actor, "ai.models")} permission="ai.models" note="Applies to the next message in LifestyleOS." />
        <SettingRow title="Similarity threshold" description="There is none to set. Memories are compared by the words they share with the question, not by embeddings: one shared word is enough, and rarer words count more."><Badge>By words</Badge></SettingRow>
        <SettingRow title="Recency" description="Not a weight. When two fit equally well, the newer one is read first."><Badge>Newest first</Badge></SettingRow>
        <SettingRow title="Considered" description="Every readable memory of the person is ranked before any is chosen."><Badge>{`Up to ${MAX_MEMORIES_PER_OWNER}`}</Badge></SettingRow>
      </Card>
      <Card flush title="Pipeline" description="There is no queue: each step happens while the person waits for their answer.">
        <ul className="adm-list">
          <li><StatusDot tone="ok" /><span className="adm-list-main"><strong style={{ fontWeight: 500 }}>Saved</strong><span>Straight to the database</span></span><span className="adm-num">{formatNumber(memories.current)} now</span></li>
          <li><StatusDot tone="ok" /><span className="adm-list-main"><strong style={{ fontWeight: 500 }}>Readable by {provider ? providerDisplayName(provider.provider) : "the model"}</strong><span>Not expired, not Private{provider?.dataTier === "paid" ? "" : ", and not Personal on this unpaid tier"}</span></span><span className="adm-num">{formatNumber(Math.max(0, readable - memories.expired))} at most</span></li>
          <li><StatusDot tone={about ? "ok" : "bad"} /><span className="adm-list-main"><strong style={{ fontWeight: 500 }}>Ranked by the engine</strong><span>{about ? "Answering" : "Not reachable: Michael answers without memories"}</span></span><Badge tone={about ? "ok" : "bad"}>{about ? "Working" : "Down"}</Badge></li>
          <li><StatusDot tone={tool?.enabled === false ? "warn" : "ok"} /><span className="adm-list-main"><strong style={{ fontWeight: 500 }}>Attached to a message</strong><span>{range.label}</span></span><span className="adm-num">{formatNumber(tool?.calls ?? 0)} look-ups{tool && tool.failed > 0 ? `, ${formatNumber(tool.failed)} failed` : ""}</span></li>
        </ul>
      </Card>
    </>;
  }

  if (tab === "deletion") return <>
    {header}
    <div className="adm-grid adm-grid-kpi">
      <Kpi label="Waiting" value={formatNumber(deletions.open)} hint="Account deletion requests" />
      <Kpi label="Done in a year" value={formatNumber(deletions.done)} />
      <Kpi label="On time" value={formatPercent(deletions.done ? deletions.onTime / deletions.done : null, 0)} hint="By the date promised" />
    </div>
    <Card flush title="Ways a memory goes">
      <SettingRow title="The person deletes it" description="At once, every version of it. This is how almost every memory should go."><Badge>In their Settings</Badge></SettingRow>
      <SettingRow title="The person deletes their account" description="At once, with everything else they saved."><Badge>In their Settings</Badge></SettingRow>
      <SettingRow title="Support files a deletion request" description="Identity is checked, a Security Admin approves, and the account goes after the grace period."><ScreenLink href="/admin/security?tab=privacy">Data requests</ScreenLink></SettingRow>
      <SettingRow title="Erase now, for someone who asked" description="For a person who wants Michael to forget them but keep the account, and cannot do it themselves."><PurgeMemories allowed={can(actor, "privacy.requests")} /></SettingRow>
    </Card>
  </>;

  const levels = [{ label: "Standard", value: memories.standard, note: "Michael may read it" }, { label: "Personal", value: memories.personal, note: "Only on a paid tier or a model on this server" }, { label: "Private", value: memories.sensitive, note: "Never sent to a model" }];
  return <>
    {header}
    <div className="adm-grid adm-grid-kpi">
      <Kpi label="People with context" value={formatNumber(overview.peopleWithContext)} hint={overview.accounts ? `${formatPercent(overview.peopleWithContext / overview.accounts, 0)} of accounts` : "No accounts yet"} />
      <Kpi label="Agreed to AI" value={formatPercent(overview.accounts ? Math.min(1, agreed / overview.accounts) : null, 0)} hint={provider ? `${formatNumber(agreed)} people, for ${provider.provider === "gemini" ? "Google Gemini" : "this server's model"}` : "No provider is set"} />
      <Kpi label="Memories" value={formatNumber(memories.current)} hint={overview.perPerson === null ? `${formatNumber(memories.last30)} new in 30 days` : `${overview.perPerson.toFixed(1)} a person`} />
      <Kpi label="Deletion on time" value={formatPercent(deletions.done ? deletions.onTime / deletions.done : null, 0)} hint={deletions.done ? `${formatNumber(deletions.done)} in a year` : "No requests yet"} />
    </div>
    <Card title="The life of a memory"><ol className="adm-flow">{LIFECYCLE.map((step, index) => <li key={step.title}><span aria-hidden="true">{index + 1}</span><strong>{step.title}</strong><p>{step.detail}</p></li>)}</ol></Card>
    <div className="adm-grid adm-grid-2">
      <Card flush title="By level"><ul className="adm-list">{levels.map((level) => <li key={level.label}><span className="adm-list-main"><strong style={{ fontWeight: 500 }}>{level.label}</strong><span>{level.note}</span></span><span className="adm-num">{formatNumber(level.value)}</span></li>)}
        <li><span className="adm-list-main"><strong style={{ fontWeight: 500 }}>Past their end date</strong><span>Never read again; the person can renew or delete them</span></span><span className="adm-num">{formatNumber(memories.expired)}</span></li>
        <li><span className="adm-list-main"><strong style={{ fontWeight: 500 }}>Earlier versions</strong><span>Kept for the person, never read by Michael</span></span><span className="adm-num">{formatNumber(memories.older)}</span></li></ul></Card>
      <Card flush title="Consent and keeping">
        <SettingRow title="Asked before anything is read" description="Each person agrees to a named provider. Without it every AI feature refuses, and no setting skips the question."><Badge tone="ok" dot>Required</Badge></SettingRow>
        <SettingRow title="Taking it back" description="In Settings → Account, effective at once. What they saved stays until they delete it."><Badge tone="ok" dot>Any time</Badge></SettingRow>
        <SettingRow title="How long memories are kept" description="Until the person deletes them, or the end date they chose. Nothing here can shorten or extend that."><Badge>Theirs to decide</Badge></SettingRow>
        <SettingRow title="Training" description="What people write is never used to train a model."><Badge tone="ok" dot>Never</Badge></SettingRow>
      </Card>
    </div>
    {!provider && <Callout tone="warn" title="No AI provider is configured on this server">Consent is asked for a named provider, so nobody can agree until one is set.</Callout>}
  </>;
}
