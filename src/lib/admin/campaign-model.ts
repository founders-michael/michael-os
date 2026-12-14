import { z } from "zod";
import { reasonSchema } from "@/lib/admin/confirmations";

/**
 * Announcements: who they can go to, what they may say and when. Pure, so the
 * compose form, the API and the tests hold one set of rules.
 */
export const AUDIENCES = [
  { key: "everyone", name: "Everyone", description: "Every LifestyleOS account that is not suspended" },
  { key: "new", name: "New people", description: "Signed up in the last 14 days" },
  { key: "active", name: "Active people", description: "Did something in the last 7 days" },
  { key: "setup", name: "Setup not finished", description: "Signed up, but never finished setting up" },
  { key: "inactive", name: "Inactive for 30 days", description: "Joined earlier and did nothing in the last 30 days" },
  { key: "inactive60", name: "Inactive for 60 days", description: "Joined earlier and did nothing in the last 60 days" },
  { key: "inactive90", name: "Inactive for 90 days", description: "Joined earlier and did nothing in the last 90 days" },
  { key: "beta", name: "A beta programme", description: "Members of one programme in Features → Beta access" },
] as const;
export type AudienceKey = (typeof AUDIENCES)[number]["key"];
export const AUDIENCE_KEYS = AUDIENCES.map((audience) => audience.key) as [AudienceKey, ...AudienceKey[]];
export const audienceName = (key: string) => AUDIENCES.find((audience) => audience.key === key)?.name ?? key;

/** Where an announcement's button can lead: screens of the app, never an address typed by hand. */
export const CAMPAIGN_LINKS = [
  { value: "/", label: "My Day" }, { value: "/tasks", label: "Tasks" }, { value: "/goals", label: "Goals" }, { value: "/habits", label: "Habits" }, { value: "/calendar", label: "Calendar" },
  { value: "/plan", label: "Plan" }, { value: "/assistant", label: "Michael" }, { value: "/insights", label: "Insights" }, { value: "/settings/notifications", label: "Settings → Notifications" },
] as const;
export const CAMPAIGN_LINK_VALUES = CAMPAIGN_LINKS.map((link) => link.value) as [string, ...string[]];
export const DEFAULT_CTA = "Open MichaelOS";

/** Above this many people, a second admin has to agree. */
export const APPROVAL_THRESHOLD = 10_000;
export const needsApproval = (people: number) => people > APPROVAL_THRESHOLD;
/** The bell shows this much; a longer text has to go by email only. */
export const IN_APP_BODY_MAX = 500;
const DAY = 86_400_000;
export const MAX_DAYS_AHEAD = 90;

export type Reach = { people: number; inApp: number; email: number; either: number };
/** How many people get it on the channels chosen. */
export function reachOf(size: Reach, channels: { inApp: boolean; email: boolean }) {
  return channels.inApp && channels.email ? size.either : channels.inApp ? size.inApp : channels.email ? size.email : 0;
}

const text = (min: number, max: number) => z.string().trim().min(min).max(max);
export const campaignContentSchema = z.object({
  name: text(3, 120), inApp: z.boolean(), email: z.boolean(), title: text(3, 120).regex(/^[^\r\n]*$/), body: text(3, 1000),
  ctaLabel: text(2, 40).nullable(), link: z.enum(CAMPAIGN_LINK_VALUES).nullable(), audience: z.enum(AUDIENCE_KEYS), audienceKey: z.string().regex(/^[a-z0-9-]{2,60}$/).nullable(),
  /** Null sends at the next run of the job. */
  scheduledFor: z.iso.datetime().nullable(), reason: reasonSchema,
}).strict();
export type CampaignInput = z.infer<typeof campaignContentSchema>;

/** What the fields cannot say one by one, in words for the admin; null when it may be saved. */
export function campaignProblem(input: CampaignInput, now = new Date()) {
  if (!input.inApp && !input.email) return "Choose at least one channel.";
  if (input.inApp && input.body.length > IN_APP_BODY_MAX) return `In the app a message holds ${IN_APP_BODY_MAX} characters. Shorten it, or send it by email only.`;
  if (input.audience === "beta" ? !input.audienceKey : input.audienceKey) return "Choose a beta programme for that audience, and only for that one.";
  if (input.scheduledFor) {
    const at = Date.parse(input.scheduledFor);
    if (at < now.getTime() - 60_000) return "That time has passed.";
    if (at > now.getTime() + MAX_DAYS_AHEAD * DAY) return `Schedule at most ${MAX_DAYS_AHEAD} days ahead.`;
  }
  return null;
}

export const CAMPAIGN_STATUSES = ["PENDING_APPROVAL", "SCHEDULED", "SENDING", "SENT", "CANCELLED"] as const;
export type CampaignStatusKey = (typeof CAMPAIGN_STATUSES)[number];
export const CAMPAIGN_STATUS_LABEL: Record<CampaignStatusKey, string> = { PENDING_APPROVAL: "Needs approval", SCHEDULED: "Scheduled", SENDING: "Sending", SENT: "Sent", CANCELLED: "Cancelled" };
export const isCancellable = (status: CampaignStatusKey) => status === "PENDING_APPROVAL" || status === "SCHEDULED" || status === "SENDING";

export type CampaignDecision = "approve" | "cancel" | "retry";
/** Why an admin may not take this decision now; null when they may. Approval always needs somebody other than its author. */
export function decisionProblem(decision: CampaignDecision, campaign: { status: CampaignStatusKey; createdById: string }, actorId: string): { own: boolean; message: string } | null {
  const refuse = (message: string) => ({ own: false, message });
  if (decision === "approve") {
    if (campaign.status !== "PENDING_APPROVAL") return refuse("This announcement is not waiting for approval.");
    return campaign.createdById === actorId ? { own: true, message: "A second admin has to approve an announcement this large. You wrote this one." } : null;
  }
  if (decision === "cancel") return isCancellable(campaign.status) ? null : refuse(campaign.status === "SENT" ? "It has already been sent." : "It is already cancelled.");
  return campaign.status === "SENT" || campaign.status === "SENDING" ? null : refuse("Only an announcement that was sent can be retried.");
}

/** The console's clock is IST whatever the admin's computer says: "2026-12-20T18:30" typed there is 18:30 in India. */
export function istToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const at = new Date(`${value}:00+05:30`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}
export function isoToIst(iso: string) {
  return new Date(Date.parse(iso) + 5.5 * 3_600_000).toISOString().slice(0, 16);
}

/** "a•••@example.com": enough to recognise an address someone already knows. */
export function maskAddress(email: string) {
  const at = email.lastIndexOf("@");
  return at < 1 ? "•••" : `${email[0]}•••${email.slice(at)}`;
}

/** Why an email did not go out, in our words; never the provider's. */
export const DELIVERY_FAILURES = {
  refused: "The mail provider did not take it",
  address: "The address cannot receive mail",
  optedOut: "Turned product news off, or lost access, before it was sent",
  interrupted: "Interrupted while sending; it may have arrived",
} as const;
