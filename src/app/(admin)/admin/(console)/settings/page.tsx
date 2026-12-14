import { requireAdminPage } from "@/lib/admin/admin-context";
import { can } from "@/lib/admin/permissions";
import { confirmPhrases } from "@/lib/admin/confirmations";
import { getPlatformSettings } from "@/lib/admin/platform-settings";
import { platformSettingsHistory } from "@/lib/admin/settings-service";
import { emailDnsStatus } from "@/lib/admin/email-dns";
import { formatDateTime } from "@/lib/admin/format";
import { PageHeader, ScreenLink, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Badge, Callout, Card, EmptyState, KeyValue, SettingRow } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { ConfigForm, GuardedSwitch, VersionHistory } from "@/components/admin/ui/config-form";

export const instant = false;
export const metadata = { title: "Platform Settings" };

const TABS = [
  { key: "general", label: "General" },
  { key: "michael", label: "Michael" },
  { key: "maintenance", label: "Maintenance" },
  { key: "email", label: "Email" },
  { key: "privacy", label: "Data & privacy" },
  { key: "versions", label: "Versions" },
] as const;

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function AdminSettingsPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const tab = activeTab(TABS, params.tab);
  const { actor, allowed } = await requireAdminPage({ permission: "config.manage", screen: `settings.${tab}` });
  const settings = await getPlatformSettings();
  const version = settings.version ?? 0;
  const header = <>
    <PageHeader title="Platform Settings" description={<>Switches and limits that apply to every user. Each change is a new version{version ? <> · live: version {version}, {formatDateTime(settings.publishedAt)}</> : " · nothing published yet, so the defaults apply"}.</>} />
    <Tabs label="Settings sections" basePath="/admin/settings" active={tab} tabs={TABS} />
  </>;
  if (!allowed) return <>{header}<LockedScreen title="Platform Settings" permissions={["config.manage"]} roleName={actor.roleName} /></>;
  const manage = { allowed: can(actor, "config.manage"), permission: "config.manage" as const };
  const form = { ...manage, version, endpoint: "/api/admin/settings" };

  if (tab === "general") return <>
    {header}
    <Card flush title="Accounts and contact">
      <GuardedSwitch {...manage} title="New sign-ups" checked={settings.signupsOpen} change={{ signupsOpen: !settings.signupsOpen }} phrase={confirmPhrases.signups(!settings.signupsOpen)} danger={settings.signupsOpen}
        description="While off, no new account can be made by email, Google or GitHub, on the web or the apps. Existing accounts are unaffected."
        confirmTitle={settings.signupsOpen ? "Close new sign-ups" : "Open new sign-ups"} confirmLabel={settings.signupsOpen ? "Close sign-ups" : "Open sign-ups"}
        consequences={settings.signupsOpen ? ["New people see that accounts are closed", "Invitations cannot be accepted by someone without an account", "Everyone who has an account can still sign in"] : ["Anyone can create an account again"]} />
      <ConfigForm {...form} values={{ supportEmail: settings.supportEmail }} fields={[{ key: "supportEmail", type: "email", title: "Support email", description: "Shown on the maintenance page." }]} />
    </Card>
    <Card flush title="Reporting">
      <SettingRow title="Reporting time zone" description="Every date range, chart and timestamp in this console is on India Standard Time."><Badge>Asia/Kolkata (IST)</Badge></SettingRow>
      <SettingRow title="Currency and numbers" description="Rupees with Indian digit grouping, lakh and crore for large sums."><Badge>en-IN · INR</Badge></SettingRow>
      <SettingRow title="Appearance" description="Light or dark is each admin's own choice, from the button in the header. It follows the device until chosen."><Badge>Per admin</Badge></SettingRow>
    </Card>
  </>;

  if (tab === "michael") return <>
    {header}
    {settings.michaelPaused && <Callout tone="warn" title="Michael is paused">No request reaches a model until you resume it.</Callout>}
    <Card flush title="Kill switch">
      <GuardedSwitch {...manage} title="Michael answers" checked={!settings.michaelPaused} change={{ michaelPaused: !settings.michaelPaused }} phrase={confirmPhrases.michaelSwitch(settings.michaelPaused)} danger={!settings.michaelPaused}
        description="Stops every model call for every user at once: chat, category suggestions, capture and what-if interpretation."
        confirmTitle={settings.michaelPaused ? "Resume Michael" : "Pause Michael for everyone"} confirmLabel={settings.michaelPaused ? "Resume Michael" : "Pause Michael"}
        consequences={settings.michaelPaused ? ["Chat and suggestions work again within seconds"] : ["Chat says Michael is paused and to try later", "Captures and what-ifs fall back to the built-in rules", "Tasks, calendar, planning, reminders and reports keep working", "Replies already being written are allowed to finish"]} />
      <SettingRow title="Provider, limits and prompts" description="The engine reads its model, key and turn limits from its own environment; they change with a deploy."><ScreenLink href="/admin/ai">AI Control Center</ScreenLink></SettingRow>
    </Card>
  </>;

  if (tab === "maintenance") return <>
    {header}
    <Callout tone="info" title="What stays up">This console, sign-in, the landing pages and the reminder job. A switch reaches this server within ten seconds, others within thirty.</Callout>
    <Card flush title="Availability">
      <GuardedSwitch {...manage} title="Maintenance mode" checked={settings.maintenanceMode} change={{ maintenanceMode: !settings.maintenanceMode }} phrase={confirmPhrases.maintenance(!settings.maintenanceMode)} danger={!settings.maintenanceMode}
        badge={settings.maintenanceMode ? <Badge tone="bad" dot>On</Badge> : undefined}
        description="Replaces every signed-in page with the maintenance page. The API answers 503, so the mobile apps show your message too."
        confirmTitle={settings.maintenanceMode ? "End maintenance" : "Take MichaelOS down for maintenance"} confirmLabel={settings.maintenanceMode ? "End maintenance" : "Start maintenance"}
        consequences={settings.maintenanceMode ? ["People can use MichaelOS again within seconds"] : ["Nobody can open the app, on the web or mobile", "Unsaved work in an open page cannot be saved", "Reminders that fall due are still sent"]} />
      <GuardedSwitch {...manage} title="Read-only mode" checked={settings.readOnlyMode} change={{ readOnlyMode: !settings.readOnlyMode }} phrase={confirmPhrases.readOnly(!settings.readOnlyMode)} danger={!settings.readOnlyMode}
        badge={settings.readOnlyMode ? <Badge tone="warn" dot>On</Badge> : undefined}
        description="People can open and read everything, but every save is refused with an explanation. For a migration or a restore."
        confirmTitle={settings.readOnlyMode ? "Allow saving again" : "Make MichaelOS read-only"} confirmLabel={settings.readOnlyMode ? "Allow saving" : "Make read-only"}
        consequences={settings.readOnlyMode ? ["Saving works again within seconds"] : ["Creating, editing and completing anything is refused", "Michael's chat is refused too, because a reply is saved", "Sign-in keeps working"]} />
      <ConfigForm {...form} values={{ maintenanceMessage: settings.maintenanceMessage }} fields={[{ key: "maintenanceMessage", type: "textarea", title: "Maintenance message", minLength: 10, maxLength: 280, description: "Shown on the maintenance page and in the mobile apps. Say when you expect to be back." }]} />
    </Card>
  </>;

  if (tab === "email") {
    const dns = await emailDnsStatus();
    return <>
      {header}
      <Card title="Sender" description="Set by EMAIL_FROM in the environment; it changes with a deploy.">
        <KeyValue items={[
          ["Delivery", process.env.RESEND_API_KEY ? (settings.disabledIntegrations.includes("resend") ? <Badge key="s" tone="warn" dot>Disconnected by an admin</Badge> : <Badge key="s" tone="ok" dot>Resend</Badge>) : <Badge key="s" tone="bad" dot>Not configured</Badge>],
          ["From", process.env.EMAIL_FROM ?? "—"],
          ["Domain", dns?.domain ?? "—"],
        ]} />
      </Card>
      <Card flush title="Domain authentication" description="Looked up in DNS, at most ten minutes ago. Without these, providers may put reminders in spam.">
        {dns ? dns.checks.map((check) => <SettingRow key={check.record} title={check.record} description={<><span className="adm-mono">{check.host}</span><br />{check.detail}</>}>
          <Badge tone={check.state} dot>{check.state === "ok" ? "Passes" : check.state === "warn" ? "Weak" : "Missing"}</Badge>
        </SettingRow>) : <EmptyState title="No sending domain">EMAIL_FROM is not set, so there is nothing to check.</EmptyState>}
      </Card>
    </>;
  }

  if (tab === "privacy") return <>
    {header}
    <Card flush title="Access and retention">
      <SettingRow title="Admin access to user content" description="Task, goal and habit titles, notes, conversations with Michael and memories. The console's queries never select them, so there is no setting to turn this on."><Badge tone="ok" dot>Permanently off</Badge></SettingRow>
      <ConfigForm {...form} values={{ impersonationMinutes: settings.impersonationMinutes, deletionGraceDays: settings.deletionGraceDays }} fields={[
        { key: "impersonationMinutes", type: "number", min: 5, max: 15, suffix: "minutes", title: "View-as window", description: "How long a read-only view of an account lasts. Never more than 15 minutes." },
        { key: "deletionGraceDays", type: "number", min: 30, max: 90, suffix: "days", title: "Deletion grace period", description: "How long an approved deletion request waits before it can run. The DPDP process needs at least 30 days." },
      ]} />
      <SettingRow title="Data requests" description="Export, deletion and correction requests under the DPDP Act 2023 and GDPR."><ScreenLink href="/admin/security?tab=privacy">Open the queue</ScreenLink></SettingRow>
    </Card>
  </>;

  const history = await platformSettingsHistory();
  return <>
    {header}
    <Card flush title="Version history" description="The newest 25. A rollback publishes the old values as a new version.">
      {history.length ? <VersionHistory rows={history} endpoint="/api/admin/settings/rollback" {...manage} /> : <EmptyState title="Nothing published yet">The defaults apply until the first change.</EmptyState>}
    </Card>
  </>;
}
