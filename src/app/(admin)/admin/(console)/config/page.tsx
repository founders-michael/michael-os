import { requireAdminPage } from "@/lib/admin/admin-context";
import { can } from "@/lib/admin/permissions";
import { liveProductConfig, productConfigHistory, retentionCounts } from "@/lib/admin/product-service";
import { WORK_WEEKS } from "@/lib/product-config-model";
import { formatNumber } from "@/lib/admin/format";
import { PageHeader, ScreenLink, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Badge, Card, EmptyState, SettingRow } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { ConfigForm, VersionHistory, type ConfigField } from "@/components/admin/ui/config-form";
import { FormatPreview } from "@/components/admin/screens/format-preview";

export const instant = false;
export const metadata = { title: "Product Configuration" };

const TABS = [{ key: "accounts", label: "New accounts" }, { key: "notifications", label: "Notification defaults" }, { key: "region", label: "Region and language" }, { key: "limits", label: "Usage limits" }, { key: "retention", label: "Retention" }, { key: "versions", label: "Versions" }] as const;
type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const ZONES = [...new Set(["Asia/Kolkata", ...Intl.supportedValuesOf("timeZone").filter((zone) => zone !== "Asia/Calcutta")])].sort();
const zoneOptions = ZONES.map((zone) => ({ value: zone, label: zone.replaceAll("_", " ") }));

const ACCOUNT_FIELDS: readonly ConfigField[] = [
  { key: "timeZone", type: "select", title: "Time zone", description: "Offered first in setup. The person picks their own city.", options: zoneOptions },
  { key: "wakeUpTime", type: "time", title: "Wake-up", description: "With bedtime, the hours alerts and planning stay out of." },
  { key: "bedtime", type: "time", title: "Bedtime", description: "On the person's own clock." },
  { key: "workWeek", type: "select", title: "Work days", description: "Ticked at the start of setup.", options: Object.entries(WORK_WEEKS).map(([value, week]) => ({ value, label: week.label })) },
  { key: "focusSessionMinutes", type: "number", title: "Focus session", description: "What the planner uses for one sitting.", min: 15, max: 180, suffix: "minutes" },
  { key: "breakDurationMinutes", type: "number", title: "Break", description: "Kept free between sessions.", min: 0, max: 60, suffix: "minutes" },
  { key: "planningStyle", type: "select", title: "Planning style", description: "How tightly Michael packs a day.", options: [{ value: "STRUCTURED", label: "Structured" }, { value: "BALANCED", label: "Balanced" }, { value: "FLEXIBLE", label: "Flexible" }] },
];
const NOTIFICATION_FIELDS: readonly ConfigField[] = [
  { key: "habitsMode", type: "select", title: "Habit nudges", description: "The daily reminder of habits still open.", options: [{ value: "OFF", label: "Off" }, { value: "MORNING", label: "Morning" }, { value: "EVENING", label: "Evening" }, { value: "BOTH", label: "Morning and evening" }] },
  { key: "habitsMorningTime", type: "time", title: "Morning nudge", description: "Used for Morning, and for both." },
  { key: "habitsEveningTime", type: "time", title: "Evening nudge", description: "Used for Evening, and for both." },
  { key: "goalsFrequency", type: "select", title: "Goal check-in", description: "A summary of active goals. Weekly ones arrive on Monday.", options: [{ value: "OFF", label: "Off" }, { value: "DAILY", label: "Daily" }, { value: "WEEKLY", label: "Weekly" }, { value: "MONTHLY", label: "Monthly" }] },
  { key: "goalsTime", type: "time", title: "Goal check-in time", description: "On the person's own clock." },
  { key: "checkInMode", type: "select", title: "Accountability check-ins", description: "Off by default, because a check-in asks for something.", options: [{ value: "OFF", label: "Off" }, { value: "DAILY", label: "Daily" }, { value: "WEEKLY", label: "Weekly" }, { value: "BOTH", label: "Daily and weekly" }] },
  { key: "alertsEnabled", type: "switch", title: "Proactive alerts", description: "Heads-ups worked out from someone's own plans, in the app only." },
  { key: "alertsTime", type: "time", title: "Alert time", description: "Checked once a day, never during the person's sleep hours." },
];
const LIMIT_FIELDS: readonly ConfigField[] = [
  { key: "maxAlertsPerDay", type: "number", title: "Alerts a day", description: "The most proactive alerts one person gets in a day. Reminders they set themselves are not counted.", min: 1, max: 5, suffix: "a day" },
  { key: "michaelPerMinute", type: "number", title: "Requests to Michael", description: "Per person, across chat, suggestions, captures and what-ifs. Over it, Michael asks them to wait a moment.", min: 4, max: 60, suffix: "a minute" },
];

export default async function AdminConfigPage({ searchParams }: PageProps) {
  const tab = activeTab(TABS, (await searchParams).tab);
  const { actor, allowed } = await requireAdminPage({ permission: "config.manage", screen: `config.${tab}` });
  if (!allowed) return <><PageHeader title="Product Configuration" /><LockedScreen title="Product Configuration" permissions={["config.manage"]} roleName={actor.roleName} /></>;
  const { version, values } = await liveProductConfig();
  const header = <>
    <PageHeader title="Product Configuration" description={`What LifestyleOS starts with, allows and keeps. ${version ? `Live: version ${version}.` : "Nothing published yet, so the built-in values apply."}`} />
    <Tabs label="Configuration sections" basePath="/admin/config" active={tab} tabs={TABS} />
  </>;
  const form = { values, version, endpoint: "/api/admin/product-config", allowed: can(actor, "config.manage"), permission: "config.manage" as const };

  if (tab === "accounts") return <>
    {header}
    <Card flush title="Routine a new account starts with" description="Filled in at the start of setup, where the person can change every one of them. Existing accounts are never touched."><ConfigForm key={version} {...form} fields={ACCOUNT_FIELDS} note="New accounts start with these from now on. Existing accounts keep what they have." /></Card>
    <Card flush title="Features">
      <SettingRow title="What a new account can use" description="Switches, gradual rollouts and plan limits have their own screen."><ScreenLink href="/admin/features">Features & Entitlements</ScreenLink></SettingRow>
    </Card>
  </>;

  if (tab === "notifications") return <>
    {header}
    <Card flush title="Notifications a new account starts with" description="Set when setup is finished. The person changes them in Settings → Notifications. Existing accounts are never touched."><ConfigForm key={version} {...form} fields={NOTIFICATION_FIELDS} note="New accounts start with these from now on. Existing accounts keep what they have." /></Card>
    <Card flush title="Fixed">
      <SettingRow title="Quiet hours" description="Alerts stay out of each person's own sleep hours, bedtime to wake-up. A reminder they set for a time inside them still arrives, because they chose it."><Badge>Per person</Badge></SettingRow>
      <SettingRow title="Product news by email" description="Off until the person turns it on. It cannot be switched on for them."><Badge tone="ok">Opt-in</Badge></SettingRow>
    </Card>
  </>;

  if (tab === "region") return <>
    {header}
    <Card title="How dates and numbers read" description="The app formats everything for the zone in a person's profile."><FormatPreview zones={ZONES} initial={values.timeZone} now={new Date().toISOString()} /></Card>
    <Card flush title="Language">
      <SettingRow title="App language" description="LifestyleOS is written in English. Another language needs its text translated and shipped; no setting here can do that."><Badge>English</Badge></SettingRow>
      <SettingRow title="First day of the week" description="Calendar weeks, weekly reviews and weekly check-ins start on Monday (ISO)."><Badge>Monday</Badge></SettingRow>
      <SettingRow title="Currency" description="LifestyleOS shows no prices yet. This console shows rupees."><Badge>INR</Badge></SettingRow>
    </Card>
  </>;

  if (tab === "limits") return <>
    {header}
    <Card flush title="For everyone"><ConfigForm key={version} {...form} fields={LIMIT_FIELDS} note="Applies to everyone within a minute." /></Card>
    <Card flush title="By plan">
      <SettingRow title="Goals, habits, projects, memories and daily messages" description="How many each plan includes."><ScreenLink href="/admin/features?tab=plans">Plan entitlements</ScreenLink></SettingRow>
    </Card>
  </>;

  if (tab === "retention") {
    const counts = await retentionCounts();
    const fields: readonly ConfigField[] = [
      { key: "readNotificationDays", type: "number", title: "Read notifications", description: `Deleted this long after the person read them. 0 keeps them as long as the account. ${formatNumber(counts.readNotifications)} read ones are stored now.`, min: 0, max: 730, suffix: "days" },
      { key: "serverErrorDays", type: "number", title: "Server errors", description: `Error names and routes, without anyone's data. ${formatNumber(counts.serverErrors)} stored now.`, min: 7, max: 90, suffix: "days" },
      { key: "jobRunDays", type: "number", title: "Background job runs", description: `Each run that did something. ${formatNumber(counts.jobRuns)} stored now.`, min: 30, max: 365, suffix: "days" },
    ];
    return <>
      {header}
      <Card flush title="Records the platform keeps" description="Cleaned up every hour. A shorter period deletes what is already older, and that cannot be undone."><ConfigForm key={version} {...form} fields={fields} note="Anything already older than a new, shorter period is deleted within the hour. Rolling back does not bring it back." /></Card>
      <Card flush title="Fixed by law or design">
        <SettingRow title="What people save" description="Tasks, goals, habits, notes, conversations and memories are theirs: kept until they delete them or their account."><Badge>With the account</Badge></SettingRow>
        <SettingRow title="Deleted accounts" description="Removed at once when the person deletes it, or after the grace period when support files the request."><ScreenLink href="/admin/settings?tab=privacy">Data & privacy</ScreenLink></SettingRow>
        <SettingRow title="Audit log" description="Append-only. The database refuses to change or delete a record."><Badge>Kept</Badge></SettingRow>
      </Card>
    </>;
  }

  const history = await productConfigHistory();
  return <>
    {header}
    <Card title="Versions" description="Every change, who made it and why.">{history.length ? <VersionHistory rows={history} endpoint="/api/admin/product-config/rollback" allowed={form.allowed} permission="config.manage" /> : <EmptyState title="Nothing published yet">The built-in values apply until someone publishes a change.</EmptyState>}</Card>
  </>;
}
