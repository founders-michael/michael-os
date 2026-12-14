import "server-only";

import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getCached } from "@/lib/server-cache";
import { adminInvalidationTags, cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import { CHANNEL_NAMES, NOTIFICATION_TYPES, readSwitches, SWITCH_DEFAULTS } from "@/lib/notification-types";
import { adminTransaction, writeAudit } from "@/lib/admin/audit-service";
import { AdminError, adminRefusal } from "@/lib/admin/admin-errors";
import { confirmPhrases, phraseMatches, reasonSchema } from "@/lib/admin/confirmations";
import { latestConfig, publishScope } from "@/lib/admin/config-service";
import { bucketKey, num, rowsOf, type BucketRow } from "@/lib/admin/metrics-sql";
import { fillBuckets, previousRange, rangeBuckets, rangeCacheScope, type DateRange } from "@/lib/admin/date-range";
import { MIN_SEGMENT_SIZE } from "@/lib/admin/segment-size";
import { AUDIENCE_KEYS, CAMPAIGN_STATUSES, campaignProblem, decisionProblem, maskAddress, needsApproval, reachOf, type CampaignInput } from "@/lib/admin/campaign-model";
import { audienceReach } from "@/lib/admin/campaigns-service";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { RequestMeta } from "@/lib/admin/request-meta";

/**
 * The Notifications screen: how much is sent, what is paused, and the
 * announcements admins write. It reads kinds, counts and times; the titles
 * and bodies of people's own reminders are never selected.
 */
const actorOf = (actor: AdminSessionActor) => ({ userId: actor.userId, email: actor.email, roleKey: actor.roleKey });

// ---------------------------------------------------------------- figures

const countsIn = async ({ from, to }: Pick<DateRange, "from" | "to">) => {
  const [inApp, read, email] = await Promise.all([
    prisma.notification.count({ where: { createdAt: { gte: from, lt: to } } }),
    prisma.notification.count({ where: { createdAt: { gte: from, lt: to }, readAt: { not: null } } }),
    prisma.opsMetricHour.aggregate({ where: { kind: "SERVICE", name: "email", hour: { gte: from, lt: to } }, _sum: { runs: true, failures: true } }),
  ]);
  const attempted = email._sum.runs ?? 0;
  const failed = email._sum.failures ?? 0;
  return { inApp, read, emailAttempted: attempted, emailFailed: failed, emailAccepted: attempted - failed };
};

export function getNotificationSummary(range: DateRange) {
  return getCached({
    namespace: "admin", scope: "platform", query: `notifications:summary:${rangeCacheScope(range)}`, tags: [resourceCacheTags.adminMetrics()], ttlSeconds: cacheTtlSeconds.adminMetrics,
    compute: async () => {
      const within = { from: range.from, to: range.to };
      const [now, before, inApp, email, kinds] = await Promise.all([
        countsIn(within), countsIn(previousRange(range)),
        prisma.$queryRaw<BucketRow[]>(Prisma.sql`SELECT ${bucketKey(range.bucket, Prisma.sql`"createdAt"`)} AS bucket, COUNT(*) AS value FROM "Notification" WHERE "createdAt" >= ${range.from} AND "createdAt" < ${range.to} GROUP BY 1`),
        prisma.$queryRaw<BucketRow[]>(Prisma.sql`SELECT ${bucketKey(range.bucket, Prisma.sql`"hour"`)} AS bucket, SUM("runs" - "failures") AS value FROM "OpsMetricHour" WHERE "kind" = 'SERVICE' AND "name" = 'email' AND "hour" >= ${range.from} AND "hour" < ${range.to} GROUP BY 1`),
        prisma.notification.groupBy({ by: ["kind"], where: { createdAt: { gte: range.from, lt: range.to } }, _count: true }),
      ]);
      return { now, before, series: fillBuckets(rangeBuckets(range), { inApp: rowsOf(inApp), email: rowsOf(email) }), byKind: Object.fromEntries(kinds.map((row) => [row.kind, row._count])) as Record<string, number> };
    },
  });
}

/**
 * How many LifestyleOS people accept each kind on each channel. Somebody who
 * never opened the settings counts with the defaults, as the senders treat
 * them. Below MIN_SEGMENT_SIZE people a rate would describe individuals.
 */
export function getOptInRates() {
  return getCached({
    namespace: "admin", scope: "platform", query: "notifications:opt-in", tags: [resourceCacheTags.adminMetrics()], ttlSeconds: cacheTtlSeconds.adminMetrics,
    compute: async () => {
      const [row] = await prisma.$queryRaw<Array<Record<string, bigint>>>(Prisma.sql`
        SELECT COUNT(*) AS people,
          COUNT(*) FILTER (WHERE COALESCE(n."inAppTasks", true)) AS "inAppTasks", COUNT(*) FILTER (WHERE COALESCE(n."emailTasks", true)) AS "emailTasks",
          COUNT(*) FILTER (WHERE COALESCE(n."inAppHabits", true) AND COALESCE(d."habitsMode"::text, 'OFF') <> 'OFF') AS "inAppHabits", COUNT(*) FILTER (WHERE COALESCE(n."emailHabits", true) AND COALESCE(d."habitsMode"::text, 'OFF') <> 'OFF') AS "emailHabits",
          COUNT(*) FILTER (WHERE COALESCE(n."inAppGoals", true) AND COALESCE(d."goalsFrequency"::text, 'OFF') <> 'OFF') AS "inAppGoals", COUNT(*) FILTER (WHERE COALESCE(n."emailGoals", true) AND COALESCE(d."goalsFrequency"::text, 'OFF') <> 'OFF') AS "emailGoals",
          COUNT(*) FILTER (WHERE COALESCE(n."inAppCheckIns", true) AND COALESCE(d."checkInMode"::text, 'OFF') <> 'OFF') AS "inAppCheckIns",
          COUNT(*) FILTER (WHERE COALESCE(n."inAppAlerts", true) AND COALESCE(d."alertsEnabled", false)) AS "inAppAlerts",
          COUNT(*) FILTER (WHERE COALESCE(n."inAppNews", true)) AS "inAppNews", COUNT(*) FILTER (WHERE COALESCE(n."emailNews", false)) AS "emailNews"
        FROM "UserProductPermission" g
        LEFT JOIN "NotificationPreference" n ON n."userId" = g."userId"
        LEFT JOIN "DigestSchedule" d ON d."userId" = g."userId"
        WHERE g."permission" = 'LIFESTYLE_OS_ACCESS'`);
      const people = num(row?.people);
      const hidden = people < MIN_SEGMENT_SIZE;
      const rate = (key: string) => (hidden ? null : num(row?.[key]) / people);
      return {
        people, hidden,
        rows: [
          { key: "tasks", name: "Task reminders", inApp: rate("inAppTasks"), email: rate("emailTasks"), byDefault: "On" },
          { key: "habits", name: "Habit nudges", inApp: rate("inAppHabits"), email: rate("emailHabits"), byDefault: "As set in New accounts" },
          { key: "goals", name: "Goal check-ins", inApp: rate("inAppGoals"), email: rate("emailGoals"), byDefault: "As set in New accounts" },
          { key: "checkIns", name: "Accountability check-ins", inApp: rate("inAppCheckIns"), email: undefined, byDefault: "As set in New accounts" },
          { key: "alerts", name: "Proactive alerts", inApp: rate("inAppAlerts"), email: undefined, byDefault: "As set in New accounts" },
          { key: "news", name: "Product news", inApp: rate("inAppNews"), email: rate("emailNews"), byDefault: "On in the app, off by email" },
        ],
      };
    },
  });
}
export type OptInRow = Awaited<ReturnType<typeof getOptInRates>>["rows"][number];

// ---------------------------------------------------------------- types, on and off

const SWITCH_SCOPE = { scope: "NOTIFICATIONS" as const, read: readSwitches, category: "notifications" as const, invalidate: adminInvalidationTags.productPublished };

export async function listTypes(byKind: Record<string, number>) {
  const { values } = await latestConfig(prisma, "NOTIFICATIONS", readSwitches);
  return NOTIFICATION_TYPES.map((type) => ({
    key: type.key, name: type.name, trigger: type.trigger, template: type.template, fixed: type.fixed ?? null, whilePaused: type.whilePaused, sample: type.sample,
    sentInApp: type.kind ? byKind[type.kind] ?? 0 : null,
    channels: type.channels.map((channel) => ({ key: channel, on: type.fixed ? true : values[`${type.key}.${channel}`] !== false })),
  }));
}
export type TypeRow = Awaited<ReturnType<typeof listTypes>>[number];

export const switchSchema = z.object({ channel: z.enum(["inApp", "email"]), on: z.boolean(), reason: reasonSchema, confirmation: z.string().max(80).optional() }).strict();

/** Pauses or resumes one type on one channel for everybody. Pausing needs the typed phrase: people stop getting what they asked for. */
export async function setTypeSwitch(actor: AdminSessionActor, key: string, input: z.infer<typeof switchSchema>, meta: RequestMeta) {
  const type = NOTIFICATION_TYPES.find((item) => item.key === key);
  if (!type) throw adminRefusal.notFound("That notification type");
  const id = `${type.key}.${input.channel}`;
  if (!(id in SWITCH_DEFAULTS)) throw adminRefusal.invalid(type.fixed ? `${type.name} cannot be paused. ${type.fixed}` : `${type.name} is not sent ${CHANNEL_NAMES[input.channel].toLowerCase()}.`);
  const phrase = confirmPhrases.pauseNotification(type.name);
  if (!input.on && !phraseMatches(input.confirmation, phrase)) throw new AdminError(400, "ADMIN_CONFIRMATION_REQUIRED", `Type ${phrase} to confirm.`);
  return publishScope(SWITCH_SCOPE, (current) => ({ ...current, [id]: input.on }), input, { actor, meta, action: input.on ? "notify.type.resume" : "notify.type.pause" });
}

/** Puts a sample in the admin's own bell, so they see it as people do. */
export async function sendBellTest(actor: AdminSessionActor, key: string, meta: RequestMeta) {
  const type = NOTIFICATION_TYPES.find((item) => item.key === key);
  if (!type) throw adminRefusal.notFound("That notification type");
  if (!type.kind || !type.sample) throw adminRefusal.invalid(`${type.name} is not sent in the app.`);
  const { kind, sample } = type;
  return adminTransaction(async (tx) => {
    await tx.notification.create({ data: { userId: actor.userId, kind, title: `[Test] ${sample.title}`, body: sample.body, link: sample.link } });
    await writeAudit(tx, { actor: actorOf(actor), action: "notify.test", category: "notifications", result: "SUCCESS", targetType: "notification-type", targetId: type.key, details: { channel: "inApp" }, meta });
    return { sent: true };
  });
}

// ---------------------------------------------------------------- announcements

export const audienceQuerySchema = z.object({ audience: z.enum(AUDIENCE_KEYS), key: z.string().regex(/^[a-z0-9-]{2,60}$/).optional() }).strict();
export const getAudience = (query: z.infer<typeof audienceQuerySchema>) => audienceReach(query.audience, query.key ?? null);

export async function betaProgrammes() {
  return prisma.featureFlag.findMany({ where: { kind: "BETA" }, orderBy: { name: "asc" }, take: 100, select: { key: true, name: true } });
}

const campaignSelect = {
  id: true, name: true, inApp: true, email: true, title: true, body: true, ctaLabel: true, link: true, audience: true, audienceKey: true, status: true, reason: true, recipientEstimate: true, scheduledFor: true,
  createdById: true, approvedById: true, approvedAt: true, cancelledById: true, startedAt: true, finishedAt: true, createdAt: true,
} as const satisfies Prisma.CampaignSelect;
type CampaignRecord = Prisma.CampaignGetPayload<{ select: typeof campaignSelect }>;

async function emailsOf(ids: ReadonlyArray<string | null>) {
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set(ids.filter((id): id is string => Boolean(id)))] } }, select: { id: true, email: true } });
  return new Map(people.map((person) => [person.id, person.email]));
}

type DeliveryCount = { campaignId: string; channel: "IN_APP" | "EMAIL"; status: "PENDING" | "SENDING" | "SENT" | "FAILED"; _count: number };
const deliveryCounts = (ids: string[]) => (ids.length ? prisma.campaignDelivery.groupBy({ by: ["campaignId", "channel", "status"], where: { campaignId: { in: ids } }, _count: true }) : Promise.resolve([]));

function campaignDto(row: CampaignRecord, emails: Map<string, string>, counts: readonly DeliveryCount[]) {
  const by = (id: string | null) => (id ? emails.get(id) ?? "a removed admin" : null);
  const total = (channel: "IN_APP" | "EMAIL") => {
    const mine = counts.filter((item) => item.campaignId === row.id && item.channel === channel);
    const of = (...statuses: string[]) => mine.filter((item) => statuses.includes(item.status)).reduce((sum, item) => sum + item._count, 0);
    return { sent: of("SENT"), failed: of("FAILED"), waiting: of("PENDING", "SENDING") };
  };
  return {
    id: row.id, name: row.name, inApp: row.inApp, email: row.email, title: row.title, body: row.body, ctaLabel: row.ctaLabel, link: row.link, audience: row.audience, audienceKey: row.audienceKey,
    status: row.status, reason: row.reason, estimate: row.recipientEstimate, scheduledFor: row.scheduledFor.toISOString(), createdById: row.createdById, createdBy: by(row.createdById)!, approvedBy: by(row.approvedById), cancelledBy: by(row.cancelledById),
    startedAt: row.startedAt?.toISOString() ?? null, finishedAt: row.finishedAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString(), bell: total("IN_APP"), mail: total("EMAIL"),
  };
}
export type CampaignRow = ReturnType<typeof campaignDto>;

export const campaignsQuerySchema = z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20), state: z.enum(CAMPAIGN_STATUSES).optional() });

export async function listCampaigns(query: z.infer<typeof campaignsQuerySchema>) {
  const where = { status: query.state };
  const [total, rows] = await Promise.all([
    prisma.campaign.count({ where }),
    prisma.campaign.findMany({ where, orderBy: [{ scheduledFor: "desc" }, { id: "asc" }], skip: (query.page - 1) * query.limit, take: query.limit, select: campaignSelect }),
  ]);
  const [emails, counts] = await Promise.all([emailsOf(rows.flatMap((row) => [row.createdById, row.approvedById, row.cancelledById])), deliveryCounts(rows.map((row) => row.id))]);
  return { page: query.page, limit: query.limit, total, rows: rows.map((row) => campaignDto(row, emails, counts as DeliveryCount[])) };
}

export const pendingCampaigns = () => prisma.campaign.count({ where: { status: "PENDING_APPROVAL" } });

/** One announcement, with how many of the people who got it in the app have opened it. */
export async function getCampaign(id: string) {
  const row = await prisma.campaign.findUnique({ where: { id }, select: campaignSelect });
  if (!row) return null;
  const [emails, counts, opened, failures] = await Promise.all([
    emailsOf([row.createdById, row.approvedById, row.cancelledById]), deliveryCounts([id]),
    prisma.$queryRaw<Array<{ read: bigint }>>(Prisma.sql`
      SELECT COUNT(*) AS read FROM "CampaignDelivery" d JOIN "Notification" n ON n."userId" = d."userId" AND n."dedupeKey" = ${`campaign:${id}`} AND n."readAt" IS NOT NULL
      WHERE d."campaignId" = ${id} AND d."channel" = 'IN_APP'`),
    prisma.campaignDelivery.groupBy({ by: ["failure"], where: { campaignId: id, status: "FAILED" }, _count: true }),
  ]);
  return { ...campaignDto(row, emails, counts as DeliveryCount[]), read: num(opened[0]?.read), failures: failures.map((item) => ({ reason: item.failure ?? "Not recorded", count: item._count })) };
}
export type CampaignDetail = NonNullable<Awaited<ReturnType<typeof getCampaign>>>;

/** Schedules an announcement. More than 10,000 people, and it waits for a second admin. */
export async function createCampaign(actor: AdminSessionActor, input: CampaignInput, meta: RequestMeta) {
  const now = new Date();
  const problem = campaignProblem(input, now);
  if (problem) throw adminRefusal.invalid(problem);
  return adminTransaction(async (tx) => {
    if (input.audienceKey && !await tx.featureFlag.findFirst({ where: { key: input.audienceKey, kind: "BETA" }, select: { key: true } })) throw adminRefusal.notFound("That beta programme");
    const reach = reachOf(await audienceReach(input.audience, input.audienceKey, now, tx), input);
    if (reach === 0) throw adminRefusal.conflict("Nobody in this audience accepts announcements on the channels you chose, so there is nobody to send it to.");
    const status = needsApproval(reach) ? "PENDING_APPROVAL" as const : "SCHEDULED" as const;
    const { reason, scheduledFor, ...content } = input;
    const campaign = await tx.campaign.create({ data: { ...content, reason, status, recipientEstimate: reach, scheduledFor: scheduledFor ? new Date(scheduledFor) : now, createdById: actor.userId }, select: { id: true, status: true } });
    await writeAudit(tx, { actor: actorOf(actor), action: "notify.campaign.create", category: "notifications", result: "SUCCESS", targetType: "campaign", targetId: campaign.id, reason, details: { name: input.name, audience: input.audienceKey ?? input.audience, recipients: reach, inApp: input.inApp, email: input.email, status }, meta });
    return { ...campaign, recipients: reach };
  });
}

export const decisionSchema = z.object({ decision: z.enum(["approve", "cancel", "retry"]), reason: reasonSchema }).strict();

export async function decideCampaign(actor: AdminSessionActor, id: string, input: z.infer<typeof decisionSchema>, meta: RequestMeta) {
  return adminTransaction(async (tx) => {
    const current = await tx.campaign.findUnique({ where: { id }, select: { status: true, createdById: true, name: true, recipientEstimate: true } });
    if (!current) throw adminRefusal.notFound("That announcement");
    const refused = decisionProblem(input.decision, current, actor.userId);
    if (refused) throw refused.own ? new AdminError(403, "ADMIN_SELF_APPROVAL", refused.message) : adminRefusal.conflict(refused.message);
    const now = new Date();
    let status: "SCHEDULED" | "CANCELLED" | "SENDING";
    let dropped = 0;
    if (input.decision === "approve") {
      await tx.campaign.update({ where: { id }, data: { status: status = "SCHEDULED", approvedById: actor.userId, approvedAt: now } });
    } else if (input.decision === "cancel") {
      await tx.campaign.update({ where: { id }, data: { status: status = "CANCELLED", cancelledById: actor.userId, finishedAt: now } });
      dropped = (await tx.campaignDelivery.deleteMany({ where: { campaignId: id, status: "PENDING" } })).count;
    } else {
      const { count } = await tx.campaignDelivery.updateMany({ where: { campaignId: id, channel: "EMAIL", status: "FAILED" }, data: { status: "PENDING", failure: null, updatedAt: now } });
      if (count === 0) throw adminRefusal.conflict("No email of this announcement failed.");
      await tx.campaign.update({ where: { id }, data: { status: status = "SENDING", finishedAt: null } });
    }
    await writeAudit(tx, { actor: actorOf(actor), action: `notify.campaign.${input.decision}`, category: "notifications", result: "SUCCESS", targetType: "campaign", targetId: id, reason: input.reason, details: { name: current.name, recipients: current.recipientEstimate, ...(dropped ? { notSent: dropped } : {}) }, meta });
    return { id, status };
  });
}

// ---------------------------------------------------------------- delivery log

export const deliveriesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1), limit: z.coerce.number().int().min(1).max(100).default(50),
  outcome: z.enum(["PENDING", "SENDING", "SENT", "FAILED"]).optional(), via: z.enum(["IN_APP", "EMAIL"]).optional(), campaign: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
});

/** Who got which announcement, newest first. Addresses are whole only for an admin who may open accounts anyway. */
export async function listDeliveries(query: z.infer<typeof deliveriesQuerySchema>, range: Pick<DateRange, "from" | "to">, showAddresses: boolean) {
  const where: Prisma.CampaignDeliveryWhereInput = { updatedAt: { gte: range.from, lt: range.to }, status: query.outcome, channel: query.via, campaignId: query.campaign };
  const [total, rows, failures] = await Promise.all([
    prisma.campaignDelivery.count({ where }),
    prisma.campaignDelivery.findMany({ where, orderBy: [{ updatedAt: "desc" }, { campaignId: "asc" }, { userId: "asc" }, { channel: "asc" }], skip: (query.page - 1) * query.limit, take: query.limit, select: { campaignId: true, userId: true, channel: true, status: true, failure: true, updatedAt: true, campaign: { select: { name: true } }, user: { select: { email: true } } } }),
    prisma.campaignDelivery.groupBy({ by: ["failure"], where: { status: "FAILED", updatedAt: { gte: range.from, lt: range.to } }, _count: true }),
  ]);
  return {
    page: query.page, limit: query.limit, total,
    rows: rows.map((row, index) => ({ id: `${row.campaignId}:${showAddresses ? row.userId : index}:${row.channel}`, campaignId: row.campaignId, campaign: row.campaign.name, userId: showAddresses ? row.userId : null, to: showAddresses ? row.user.email : maskAddress(row.user.email), channel: row.channel, status: row.status, failure: row.failure, at: row.updatedAt.toISOString() })),
    failures: failures.map((row) => ({ reason: row.failure ?? "Not recorded", count: row._count })).sort((a, b) => b.count - a.count),
  };
}
export type DeliveryRow = Awaited<ReturnType<typeof listDeliveries>>["rows"][number];
