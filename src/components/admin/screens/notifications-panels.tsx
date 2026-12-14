"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { Bell, Megaphone, RotateCcw, Send } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { DataTable, type DataTablePagination } from "@/components/admin/ui/data-table";
import { UrlDrawer } from "@/components/admin/ui/drawer";
import { CheckField, Segmented, SelectField, TextArea, TextField } from "@/components/admin/ui/fields";
import { UrlSelect } from "@/components/admin/ui/filters";
import { Badge, Callout, KeyValue, type Tone } from "@/components/admin/ui/primitives";
import { Switch } from "@/components/admin/ui/switch";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { EmailPreview, useEmailPreview } from "@/components/admin/screens/template-editor";
import { APPROVAL_THRESHOLD, AUDIENCES, audienceName, CAMPAIGN_LINKS, CAMPAIGN_STATUS_LABEL, CAMPAIGN_STATUSES, campaignProblem, DEFAULT_CTA, IN_APP_BODY_MAX, isCancellable, isoToIst, istToIso, needsApproval, reachOf, type AudienceKey, type CampaignInput, type CampaignStatusKey, type Reach } from "@/lib/admin/campaign-model";
import { confirmPhrases } from "@/lib/admin/confirmations";
import { formatDateTime, formatNumber, formatPercent, formatRelative } from "@/lib/admin/format";
import { CHANNEL_NAMES, type DeliveryChannelKey } from "@/lib/notification-types";
import type { CampaignDetail, CampaignRow, DeliveryRow, OptInRow, TypeRow } from "@/lib/admin/notifications-service";

const STATUS_TONE: Record<CampaignStatusKey, Tone> = { PENDING_APPROVAL: "warn", SCHEDULED: "info", SENDING: "brand", SENT: "ok", CANCELLED: "neutral" };
const people = (count: number) => `${formatNumber(count)} ${count === 1 ? "person" : "people"}`;

function useHref() {
  const pathname = usePathname();
  const params = useSearchParams();
  return (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) if (value === null) next.delete(key); else next.set(key, value);
    return next.size ? `${pathname}?${next}` : pathname;
  };
}

/** One notification as the bell shows it. */
export function BellPreview({ title, body }: { title: string; body: string }) {
  return <div className="adm-bell" aria-label="In the app"><Bell size={15} aria-hidden="true" /><span><strong>{title || "Title"}</strong><small>{body || "Message"} · just now</small></span></div>;
}

// ---------------------------------------------------------------- types

export function TypesTable({ rows, channel, rangeLabel }: { rows: TypeRow[]; channel: DeliveryChannelKey | null; rangeLabel: string }) {
  const href = useHref();
  const { run } = useAdminAction();
  const [target, setTarget] = useState<{ row: TypeRow; channel: DeliveryChannelKey; on: boolean } | null>(null);
  const shown = channel ? rows.filter((row) => row.channels.some((item) => item.key === channel)) : rows;
  const columns = useMemo<ColumnDef<TypeRow, unknown>[]>(() => [
    { id: "name", header: "Type", enableSorting: false, cell: ({ row }) => <Link href={href({ type: row.original.key })} scroll={false} className="adm-cell-main"><strong>{row.original.name}</strong><span>{row.original.trigger}</span></Link> },
    ...(["inApp", "email"] as const).filter((key) => !channel || key === channel).map((key): ColumnDef<TypeRow, unknown> => ({
      id: key, header: CHANNEL_NAMES[key], enableSorting: false, cell: ({ row }) => {
        const mine = row.original.channels.find((item) => item.key === key);
        if (!mine) return <span className="adm-muted">—</span>;
        if (row.original.fixed) return <Badge title={row.original.fixed}>Always on</Badge>;
        return <span className="adm-row" style={{ gap: 8 }}><Switch checked={mine.on} label={`${row.original.name}, ${CHANNEL_NAMES[key]}`} onChange={() => setTarget({ row: row.original, channel: key, on: !mine.on })} />{!mine.on && <Badge tone="warn" dot>Paused</Badge>}</span>;
      },
    })),
    { id: "sent", header: `In app, ${rangeLabel.toLowerCase()}`, enableSorting: false, meta: { align: "right", hideSm: true }, cell: ({ row }) => (row.original.sentInApp === null ? <span className="adm-muted">—</span> : formatNumber(row.original.sentInApp)) },
  ], [channel, href, rangeLabel]);
  return <>
    <DataTable label="Notification types" columns={columns} data={shown} getRowId={(row) => row.key} />
    {target && <ConfirmDialog open onOpenChange={(open) => { if (!open) setTarget(null); }} tone={target.on ? "primary" : "danger"} title={`${target.on ? "Resume" : "Pause"} ${target.row.name.toLowerCase()}, ${CHANNEL_NAMES[target.channel].toLowerCase()}`} confirmLabel={target.on ? "Resume" : "Pause"}
      phrase={target.on ? undefined : confirmPhrases.pauseNotification(target.row.name)}
      consequences={target.on ? ["Everyone who wants it gets it again, within a minute"] : [`Nobody gets ${target.row.name.toLowerCase()} ${target.channel === "inApp" ? "in the app" : "by email"}, within a minute`, target.row.whilePaused, "Their own settings are not changed"]}
      onConfirm={async ({ reason, confirmation }) => {
        const result = await run(`/api/admin/notifications/types/${target.row.key}`, { method: "PATCH", body: { channel: target.channel, on: target.on, reason, ...(target.on ? {} : { confirmation }) }, success: target.on ? "Resumed." : "Paused." });
        return result.ok ? null : result.error;
      }} />}
  </>;
}

function TypeEmail({ template, height }: { template: string; height: number }) {
  return <EmailPreview {...useEmailPreview(template, {})} height={height} />;
}

/** How one type looks on each channel, and a test to yourself. */
export function TypeDrawer({ type }: { type: TypeRow }) {
  const { run, pending } = useAdminAction();
  const sample = type.sample;
  return <UrlDrawer param="type" wide title={type.name} description={type.trigger}>
    {type.fixed && <Callout tone="neutral">Always on. {type.fixed}</Callout>}
    {sample && <section className="adm-stack" style={{ gap: 12 }}>
      <div className="adm-between"><h3 className="adm-section-title">In the app</h3><button type="button" className="adm-btn adm-btn-sm" disabled={pending} onClick={async () => {
        const result = await run(`/api/admin/notifications/types/${type.key}/test`, { refresh: false });
        if (result.ok) toast.success("Sent to your own bell."); else toast.error(result.error);
      }}><Send aria-hidden="true" />Test in my bell</button></div>
      <BellPreview title={sample.title} body={sample.body} />
    </section>}
    {type.template && <section className="adm-stack" style={{ gap: 12 }}>
      <div className="adm-between"><h3 className="adm-section-title">By email</h3><span className="adm-row"><button type="button" className="adm-btn adm-btn-sm" disabled={pending} onClick={async () => {
        const result = await run<{ accepted: boolean }>(`/api/admin/templates/${type.template}/test`, { body: {}, refresh: false });
        if (!result.ok) toast.error(result.error); else if (result.data.accepted) toast.success("Test sent to your address."); else toast.error("The email was not accepted. Check Integrations → Resend.");
      }}><Send aria-hidden="true" />Test to my address</button><Link className="adm-btn adm-btn-sm" href={`/admin/templates/${type.template}`}>Edit words</Link></span></div>
      <TypeEmail template={type.template} height={520} />
    </section>}
    {!type.template && <p className="adm-muted" style={{ margin: 0 }}>It is not sent by email. Push and SMS are not connected.</p>}
  </UrlDrawer>;
}

// ---------------------------------------------------------------- announcements

export function CampaignsTable({ rows, pagination, now }: { rows: CampaignRow[]; pagination: DataTablePagination; now: string }) {
  const href = useHref();
  const columns = useMemo<ColumnDef<CampaignRow, unknown>[]>(() => [
    { id: "name", header: "Announcement", enableSorting: false, cell: ({ row }) => <Link href={href({ campaign: row.original.id })} scroll={false} className="adm-cell-main"><strong>{row.original.name}</strong><span>{row.original.title}</span></Link> },
    { id: "status", header: "Status", enableSorting: false, cell: ({ row }) => <Badge tone={STATUS_TONE[row.original.status]} dot>{CAMPAIGN_STATUS_LABEL[row.original.status]}</Badge> },
    { id: "audience", header: "Audience", enableSorting: false, meta: { hideSm: true }, cell: ({ row }) => `${row.original.audienceKey ?? audienceName(row.original.audience)}, ${people(row.original.estimate)}` },
    { id: "channels", header: "Channels", enableSorting: false, meta: { hideSm: true }, cell: ({ row }) => [row.original.inApp && "In app", row.original.email && "Email"].filter(Boolean).join(" + ") },
    { id: "when", header: "When", enableSorting: false, cell: ({ row }) => <span title={formatRelative(row.original.scheduledFor, new Date(now))}>{formatDateTime(row.original.scheduledFor)}</span> },
    { id: "sent", header: "Sent", enableSorting: false, meta: { align: "right", hideSm: true }, cell: ({ row }) => (row.original.startedAt ? formatNumber(row.original.bell.sent + row.original.mail.sent) : "—") },
    { id: "failed", header: "Failed", enableSorting: false, meta: { align: "right", hideSm: true }, cell: ({ row }) => (row.original.startedAt ? formatNumber(row.original.bell.failed + row.original.mail.failed) : "—") },
  ], [href, now]);
  return <DataTable label="Announcements" columns={columns} data={rows} getRowId={(row) => row.id} pagination={pagination}
    empty={{ title: "No announcements", body: "Write one with New announcement. It is sent in the app, and by email to people who asked for product news." }}
    toolbar={<UrlSelect param="state" label="Status" options={CAMPAIGN_STATUSES.map((value) => ({ value, label: CAMPAIGN_STATUS_LABEL[value] }))} />} />;
}

const DECISION = {
  approve: { title: "Approve this announcement", label: "Approve", done: "Approved." },
  cancel: { title: "Cancel this announcement", label: "Cancel announcement", done: "Cancelled." },
  retry: { title: "Send the failed emails again", label: "Send again", done: "They go out on the next run." },
} as const;

export function CampaignDrawer({ campaign, selfId, now }: { campaign: CampaignDetail; selfId: string; now: string }) {
  const { run } = useAdminAction();
  const [decision, setDecision] = useState<keyof typeof DECISION | null>(null);
  const own = campaign.createdById === selfId;
  const started = Boolean(campaign.startedAt);
  return <UrlDrawer param="campaign" wide title={campaign.name} description={<span className="adm-row" style={{ marginTop: 6 }}><Badge tone={STATUS_TONE[campaign.status]} dot>{CAMPAIGN_STATUS_LABEL[campaign.status]}</Badge><span>{campaign.audienceKey ?? audienceName(campaign.audience)}</span></span>}
    footer={<div className="adm-row">
      {campaign.status === "PENDING_APPROVAL" && <button type="button" className="adm-btn adm-btn-primary" disabled={own} title={own ? "You wrote this one, so another admin has to approve it." : undefined} onClick={() => setDecision("approve")}>Approve</button>}
      {isCancellable(campaign.status) && <button type="button" className="adm-btn" onClick={() => setDecision("cancel")}>Cancel announcement</button>}
      {campaign.mail.failed > 0 && campaign.status !== "CANCELLED" && <button type="button" className="adm-btn" onClick={() => setDecision("retry")}><RotateCcw aria-hidden="true" />Send {formatNumber(campaign.mail.failed)} failed again</button>}
    </div>}>
    {campaign.status === "PENDING_APPROVAL" && <Callout tone="warn" title="Waiting for a second admin">It goes to more than {formatNumber(APPROVAL_THRESHOLD)} people. {own ? "You wrote it, so somebody else with notify.send has to approve it." : `${campaign.createdBy} wrote it. Read it below before you approve.`}</Callout>}
    <KeyValue items={[
      ["Goes out", `${formatDateTime(campaign.scheduledFor)} (${formatRelative(campaign.scheduledFor, new Date(now))})`],
      ["Counted", `${people(campaign.estimate)} when it was written`],
      ["Written by", `${campaign.createdBy}, ${formatDateTime(campaign.createdAt)}`],
      ["Reason", campaign.reason],
      ...(campaign.approvedBy ? [["Approved by", campaign.approvedBy] as const] : []),
      ...(campaign.cancelledBy ? [["Cancelled by", campaign.cancelledBy] as const] : []),
      ...(started ? [
        ...(campaign.inApp ? [["In app", `${formatNumber(campaign.bell.sent)} sent, ${formatNumber(campaign.read)} read${campaign.bell.sent ? ` (${formatPercent(campaign.read / campaign.bell.sent, 0)})` : ""}${campaign.bell.waiting ? `, ${formatNumber(campaign.bell.waiting)} waiting` : ""}`] as const] : []),
        ...(campaign.email ? [["Email", `${formatNumber(campaign.mail.sent)} accepted, ${formatNumber(campaign.mail.failed)} failed${campaign.mail.waiting ? `, ${formatNumber(campaign.mail.waiting)} waiting` : ""}`] as const] : []),
      ] : []),
      ...campaign.failures.map((item) => ["Failed", `${formatNumber(item.count)}: ${item.reason}`] as const),
    ]} />
    {started && <p style={{ margin: 0 }}><Link href={`/admin/notifications?tab=log&campaign=${campaign.id}`}>Every delivery of this announcement</Link></p>}
    {campaign.inApp && <section className="adm-stack" style={{ gap: 10 }}><h3 className="adm-section-title">In the app</h3><BellPreview title={campaign.title} body={campaign.body} /></section>}
    {campaign.email && <AnnouncementEmail title={campaign.title} body={campaign.body} ctaLabel={campaign.ctaLabel} />}
    {decision && <ConfirmDialog open onOpenChange={(open) => { if (!open) setDecision(null); }} title={DECISION[decision].title} confirmLabel={DECISION[decision].label} tone={decision === "cancel" ? "danger" : "primary"}
      description={decision === "approve" ? `It goes to about ${people(campaign.estimate)}, ${new Date(campaign.scheduledFor) <= new Date(now) ? "on the next run" : formatDateTime(campaign.scheduledFor)}. A sent announcement cannot be taken back.` : decision === "cancel" ? (started ? "People who already got it keep it. Nobody else will." : "Nobody will get it.") : "Only the emails that failed are sent. Nobody who got it gets it twice."}
      onConfirm={async ({ reason }) => {
        const result = await run(`/api/admin/notifications/campaigns/${campaign.id}`, { method: "PATCH", body: { decision, reason }, success: DECISION[decision].done });
        return result.ok ? null : result.error;
      }} />}
  </UrlDrawer>;
}

function AnnouncementEmail({ title, body, ctaLabel }: { title: string; body: string; ctaLabel: string | null }) {
  const state = useEmailPreview("announcement", { values: { title, message: body, buttonLabel: ctaLabel || DEFAULT_CTA } });
  return <section className="adm-stack" style={{ gap: 10 }}><h3 className="adm-section-title">By email</h3><EmailPreview {...state} height={460} /></section>;
}

/** Writes an announcement: who, what, when; how it looks; then a review with a reason. Opened by `?compose=new`, optionally with an audience. */
export function ComposeDrawer({ programmes, initialAudience, now }: { programmes: ReadonlyArray<{ key: string; name: string }>; initialAudience: AudienceKey; now: string }) {
  const router = useRouter();
  const { run } = useAdminAction();
  const [form, setForm] = useState({ name: "", title: "", body: "", ctaLabel: "", link: "/", inApp: true, email: false, audience: initialAudience, audienceKey: programmes[0]?.key ?? "", when: "now" as "now" | "later", at: "" });
  const [reviewing, setReviewing] = useState(false);
  const [size, setSize] = useState<{ for: string; reach: Reach } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Saved: gone at once, before its own page has loaded, so it cannot be sent a second time.
  const [saved, setSaved] = useState(false);
  const set = (patch: Partial<typeof form>) => { setForm((was) => ({ ...was, ...patch })); setProblem(null); };
  const query = new URLSearchParams({ audience: form.audience, ...(form.audience === "beta" && form.audienceKey ? { key: form.audienceKey } : {}) }).toString();
  const reach = size?.for === query ? size.reach : null;

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/admin/notifications/audience?${query}`, { credentials: "same-origin", signal: controller.signal })
      .then(async (response) => { if (response.ok) setSize({ for: query, reach: await response.json() as Reach }); })
      .catch(() => {});
    return () => controller.abort();
  }, [query]);

  const getsIt = reach ? reachOf(reach, form) : null;
  const input = (reason: string): CampaignInput => ({
    name: form.name.trim(), title: form.title.trim(), body: form.body.trim(), ctaLabel: form.ctaLabel.trim() || null, link: form.link, inApp: form.inApp, email: form.email,
    audience: form.audience, audienceKey: form.audience === "beta" ? form.audienceKey || null : null, scheduledFor: form.when === "later" ? istToIso(form.at) : null, reason,
  });
  function review() {
    const draft = input("reviewing it");
    const missing = draft.name.length < 3 ? "Give it a name of at least 3 characters." : draft.title.length < 3 ? "Give it a title of at least 3 characters." : draft.body.length < 3 ? "Write the message." : draft.ctaLabel && draft.ctaLabel.length < 2 ? "Give the button at least 2 characters, or leave it empty." : form.when === "later" && !draft.scheduledFor ? "Choose a date and time." : campaignProblem(draft) ?? (getsIt === 0 ? "Nobody in this audience accepts announcements on the channels you chose." : null);
    setProblem(missing);
    if (!missing) setReviewing(true);
  }
  const when = form.when === "later" && istToIso(form.at) ? formatDateTime(istToIso(form.at)) : "on the next run, within a few minutes";

  if (saved) return null;
  return <UrlDrawer param="compose" wide title="New announcement" description="Product news for many people. Reminders people set themselves are separate."
    footer={<div className="adm-between" style={{ width: "100%" }}><span className="adm-muted" aria-live="polite">{getsIt === null ? "Counting…" : `${people(getsIt)} would get it`}</span><button type="button" className="adm-btn adm-btn-primary" onClick={review}>Review</button></div>}>
    <section className="adm-stack" style={{ gap: 12 }}>
      <TextField label="Name" value={form.name} onChange={(name) => set({ name })} maxLength={120} placeholder="December: month planning" help="For admins only." />
      <SelectField label="Audience" value={form.audience} onChange={(audience) => set({ audience: audience as AudienceKey })} options={AUDIENCES.filter((item) => item.key !== "beta" || programmes.length > 0).map((item) => ({ value: item.key, label: item.name }))} help={AUDIENCES.find((item) => item.key === form.audience)?.description} />
      {form.audience === "beta" && <SelectField label="Programme" value={form.audienceKey} onChange={(audienceKey) => set({ audienceKey })} options={programmes.map((item) => ({ value: item.key, label: item.name }))} />}
      <fieldset className="adm-checks" style={{ border: 0, margin: 0, padding: 0 }}><legend className="adm-field-label">Channels</legend>
        <CheckField label="In the app" help={reach ? `${people(reach.inApp)} of ${formatNumber(reach.people)} accept it` : "Counting…"} checked={form.inApp} onChange={(inApp) => set({ inApp })} />
        <CheckField label="Email" help={reach ? `${people(reach.email)} asked for product news by email` : "Counting…"} checked={form.email} onChange={(email) => set({ email })} />
      </fieldset>
      {getsIt !== null && needsApproval(getsIt) && <Callout tone="warn">More than {formatNumber(APPROVAL_THRESHOLD)} people, so a second admin approves it before it goes out.</Callout>}
    </section>
    <section className="adm-stack" style={{ gap: 12 }}>
      <TextField label="Title" value={form.title} onChange={(title) => set({ title })} maxLength={120} placeholder="Plan your month in a minute" />
      <TextArea label="Message" value={form.body} onChange={(body) => set({ body })} maxLength={1000} rows={5} placeholder="What changed, and why it helps." help={`${form.body.trim().length}/${form.inApp ? IN_APP_BODY_MAX : 1000}. Plain text.`} error={form.inApp && form.body.trim().length > IN_APP_BODY_MAX ? `In the app a message holds ${IN_APP_BODY_MAX} characters.` : null} />
      <div className="adm-grid adm-grid-2" style={{ gap: 12 }}>
        <SelectField label="Opens" value={form.link} onChange={(link) => set({ link })} options={CAMPAIGN_LINKS} />
        <TextField label="Button in the email" value={form.ctaLabel} onChange={(ctaLabel) => set({ ctaLabel })} maxLength={40} placeholder={DEFAULT_CTA} disabled={!form.email} />
      </div>
    </section>
    <section className="adm-stack" style={{ gap: 12 }}>
      <Segmented label="When" value={form.when} onChange={(value) => set({ when: value })} options={[{ value: "now", label: "Send now" }, { value: "later", label: "Schedule" }]} />
      {form.when === "later" && <TextField label="Date and time (IST)" type="datetime-local" value={form.at} min={isoToIst(now)} onChange={(at) => set({ at })} help="Indian time, whatever your computer is set to." />}
      {problem && <p className="adm-error-text" role="alert" style={{ margin: 0 }}>{problem}</p>}
    </section>
    {form.inApp && <section className="adm-stack" style={{ gap: 10 }}><h3 className="adm-section-title">In the app</h3><BellPreview title={form.title} body={form.body} /></section>}
    {form.email && <AnnouncementEmail title={form.title} body={form.body} ctaLabel={form.ctaLabel.trim() || null} />}
    <ConfirmDialog open={reviewing} onOpenChange={setReviewing} title={getsIt !== null && needsApproval(getsIt) ? "Ask for approval" : form.when === "now" ? "Send this announcement" : "Schedule this announcement"} confirmLabel={getsIt !== null && needsApproval(getsIt) ? "Ask for approval" : form.when === "now" ? "Send" : "Schedule"}
      consequences={[`“${form.title.trim()}” goes to about ${people(getsIt ?? 0)}: ${AUDIENCES.find((item) => item.key === form.audience)?.name.toLowerCase()}`, [form.inApp && "In the app", form.email && "By email, to those who asked for product news"].filter(Boolean).join("; "), `It goes out ${when}`, "Once sent, it cannot be taken back"]}
      onConfirm={async ({ reason }) => {
        const result = await run<{ id: string; status: CampaignStatusKey }>("/api/admin/notifications/campaigns", { body: input(reason), refresh: false });
        if (!result.ok) return result.error;
        toast.success(result.data.status === "PENDING_APPROVAL" ? "Waiting for a second admin." : "Scheduled.");
        setSaved(true);
        router.push(`/admin/notifications?tab=scheduled&campaign=${result.data.id}`);
        return null;
      }} />
  </UrlDrawer>;
}

export function ComposeButton() {
  const href = useHref();
  return <Link className="adm-btn adm-btn-primary" href={href({ compose: "new", type: null, campaign: null })} scroll={false}><Megaphone aria-hidden="true" />New announcement</Link>;
}

// ---------------------------------------------------------------- log and preferences

const DELIVERY_TONE = { PENDING: "neutral", SENDING: "brand", SENT: "ok", FAILED: "bad" } as const satisfies Record<DeliveryRow["status"], Tone>;
const DELIVERY_LABEL = { PENDING: "Waiting", SENDING: "Sending", SENT: "Sent", FAILED: "Failed" } as const;

export function DeliveriesTable({ rows, pagination }: { rows: DeliveryRow[]; pagination: DataTablePagination }) {
  const href = useHref();
  const columns = useMemo<ColumnDef<DeliveryRow, unknown>[]>(() => [
    { id: "to", header: "To", enableSorting: false, cell: ({ row }) => (row.original.userId ? <Link href={`/admin/users/${row.original.userId}`}>{row.original.to}</Link> : row.original.to) },
    { id: "campaign", header: "Announcement", enableSorting: false, cell: ({ row }) => <Link href={href({ tab: "scheduled", campaign: row.original.campaignId, outcome: null, via: null })}>{row.original.campaign}</Link> },
    { id: "channel", header: "Channel", enableSorting: false, meta: { hideSm: true }, cell: ({ row }) => (row.original.channel === "IN_APP" ? "In app" : "Email") },
    { id: "status", header: "Status", enableSorting: false, cell: ({ row }) => <Badge tone={DELIVERY_TONE[row.original.status]} dot>{DELIVERY_LABEL[row.original.status]}</Badge> },
    { id: "failure", header: "Why it failed", enableSorting: false, meta: { hideSm: true }, cell: ({ row }) => row.original.failure ?? <span className="adm-muted">—</span> },
    { id: "at", header: "When", enableSorting: false, cell: ({ row }) => formatDateTime(row.original.at) },
  ], [href]);
  return <DataTable label="Deliveries" dense columns={columns} data={rows} getRowId={(row) => row.id} pagination={pagination} empty={{ title: "No deliveries in this period", body: "Announcements list each person here. Reminders are counted above, not listed." }}
    toolbar={<><UrlSelect param="outcome" label="Status" options={Object.entries(DELIVERY_LABEL).map(([value, label]) => ({ value, label }))} /><UrlSelect param="via" label="Channel" options={[{ value: "IN_APP", label: "In app" }, { value: "EMAIL", label: "Email" }]} /></>} />;
}

export function OptInTable({ rows }: { rows: OptInRow[] }) {
  const columns = useMemo<ColumnDef<OptInRow, unknown>[]>(() => {
    const cell = (value: number | null | undefined) => (value === undefined ? <span className="adm-muted">Not sent</span> : formatPercent(value, 0));
    return [
      { id: "name", header: "Category", enableSorting: false, cell: ({ row }) => <strong>{row.original.name}</strong> },
      { id: "inApp", header: "In app", enableSorting: false, meta: { align: "right" }, cell: ({ row }) => cell(row.original.inApp) },
      { id: "email", header: "Email", enableSorting: false, meta: { align: "right" }, cell: ({ row }) => cell(row.original.email) },
      { id: "default", header: "New accounts start", enableSorting: false, meta: { hideSm: true }, cell: ({ row }) => row.original.byDefault },
    ];
  }, []);
  return <DataTable label="Opt-in by category" columns={columns} data={rows} getRowId={(row) => row.key} />;
}
