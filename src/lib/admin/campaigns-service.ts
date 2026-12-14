import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { serializableTransaction } from "@/lib/serializable-transaction";
import { sendEmail } from "@/lib/email-sender";
import { buildBrandedEmail } from "@/lib/reminder-email";
import { getApplicationOrigin } from "@/lib/organization-invitation-delivery";
import { getNotificationSwitches } from "@/lib/notification-switches";
import { sends } from "@/lib/notification-types";
import { activityEvents, num } from "@/lib/admin/metrics-sql";
import { DEFAULT_CTA, DELIVERY_FAILURES, IN_APP_BODY_MAX, needsApproval, reachOf, type AudienceKey, type Reach } from "@/lib/admin/campaign-model";

/**
 * Who an announcement reaches, and the job that sends it.
 *
 * Nobody gets one twice: a campaign is claimed once, each person has one
 * delivery row per channel (its primary key), the bell holds one notification
 * per campaign (its dedupe key), and an email is marked as being sent before
 * it is. A run that dies mid-email leaves that one unresolved, and it is then
 * reported as "may have arrived", never sent again by itself.
 *
 * People choose: product news in the app is on until they turn it off, by
 * email it is off until they ask for it. Both are read again as it is sent.
 */
const DAY = 86_400_000;
const IN_APP_BATCH = 2_000;
const EMAIL_BATCH = 50;
/** The whole scheduler call must finish within the host's limit; unsent emails go back in the line. */
const EMAIL_BUDGET_MS = 25_000;
const STUCK_AFTER_MS = 15 * 60_000;

const quietSince = (days: number, now: Date) => {
  const since = new Date(now.getTime() - days * DAY);
  return Prisma.sql`u."createdAt" < ${since} AND NOT EXISTS (SELECT 1 FROM (${activityEvents(since, now)}) e WHERE e.uid = u."id")`;
};

function audienceCondition(audience: AudienceKey, audienceKey: string | null, now: Date): Prisma.Sql {
  switch (audience) {
    case "everyone": return Prisma.sql`true`;
    case "new": return Prisma.sql`u."createdAt" >= ${new Date(now.getTime() - 14 * DAY)}`;
    case "active": return Prisma.sql`u."id" IN (SELECT e.uid FROM (${activityEvents(new Date(now.getTime() - 7 * DAY), now)}) e)`;
    case "setup": return Prisma.sql`NOT EXISTS (SELECT 1 FROM "UserProfile" f WHERE f."userId" = u."id" AND f."onboardingCompleted")`;
    case "inactive": return quietSince(30, now);
    case "inactive60": return quietSince(60, now);
    case "inactive90": return quietSince(90, now);
    case "beta": return Prisma.sql`EXISTS (SELECT 1 FROM "FeatureFlag" b WHERE b."key" = ${audienceKey} AND b."kind" = 'BETA' AND u."id" = ANY(b."allowUserIds"))`;
  }
}

/** LifestyleOS accounts in an audience, with the channels each one accepts. */
const audienceRows = (audience: AudienceKey, audienceKey: string | null, now: Date) => Prisma.sql`
  SELECT u."id" AS uid, COALESCE(n."inAppNews", true) AS in_app, (u."emailVerified" AND COALESCE(n."emailNews", false)) AS email
  FROM "user" u
  JOIN "UserProductPermission" g ON g."userId" = u."id" AND g."permission" = 'LIFESTYLE_OS_ACCESS'
  LEFT JOIN "NotificationPreference" n ON n."userId" = u."id"
  WHERE NOT EXISTS (SELECT 1 FROM "UserSuspension" x WHERE x."userId" = u."id") AND ${audienceCondition(audience, audienceKey, now)}`;

export async function audienceReach(audience: AudienceKey, audienceKey: string | null, now = new Date(), tx: Prisma.TransactionClient = prisma): Promise<Reach> {
  const [row] = await tx.$queryRaw<Array<{ people: bigint; in_app: bigint; email: bigint; either: bigint }>>(Prisma.sql`
    SELECT COUNT(*) AS people, COUNT(*) FILTER (WHERE a.in_app) AS in_app, COUNT(*) FILTER (WHERE a.email) AS email, COUNT(*) FILTER (WHERE a.in_app OR a.email) AS either
    FROM (${audienceRows(audience, audienceKey, now)}) a`);
  return { people: num(row?.people), inApp: num(row?.in_app), email: num(row?.email), either: num(row?.either) };
}

export type CampaignRun = { started: number; held: number; inApp: number; emailed: number; emailFailed: number; finished: number };

/** Claims one due campaign and writes a delivery for everyone it reaches now, in one transaction. */
async function startNext(now: Date): Promise<"started" | "held" | null> {
  return serializableTransaction(async (tx) => {
    const [campaign] = await tx.$queryRaw<Array<{ id: string; audience: AudienceKey; audienceKey: string | null; inApp: boolean; email: boolean; approvedById: string | null }>>(Prisma.sql`
      SELECT "id", "audience", "audienceKey", "inApp", "email", "approvedById" FROM "Campaign"
      WHERE "status" = 'SCHEDULED' AND "scheduledFor" <= ${now} ORDER BY "scheduledFor" LIMIT 1 FOR UPDATE SKIP LOCKED`);
    if (!campaign) return null;
    // The audience may have grown since it was written: above the limit it still needs a second admin.
    const reach = reachOf(await audienceReach(campaign.audience, campaign.audienceKey, now, tx), campaign);
    if (needsApproval(reach) && !campaign.approvedById) {
      await tx.campaign.update({ where: { id: campaign.id }, data: { status: "PENDING_APPROVAL", recipientEstimate: reach } });
      return "held";
    }
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "CampaignDelivery" ("campaignId", "userId", "channel", "status", "updatedAt")
      SELECT ${campaign.id}, a.uid, c.channel, 'PENDING', ${now}
      FROM (${audienceRows(campaign.audience, campaign.audienceKey, now)}) a
      CROSS JOIN LATERAL (VALUES ('IN_APP'::"DeliveryChannel", a.in_app AND ${campaign.inApp}), ('EMAIL'::"DeliveryChannel", a.email AND ${campaign.email})) AS c(channel, wanted)
      WHERE c.wanted ON CONFLICT DO NOTHING`);
    await tx.campaign.update({ where: { id: campaign.id }, data: { status: "SENDING", startedAt: now } });
    return "started";
  });
}

/** One statement: takes a batch, writes their notifications and marks them sent. */
async function deliverInApp(now: Date) {
  return prisma.$executeRaw(Prisma.sql`
    WITH due AS (
      SELECT d."campaignId", d."userId" FROM "CampaignDelivery" d JOIN "Campaign" c ON c."id" = d."campaignId" AND c."status" = 'SENDING'
      WHERE d."channel" = 'IN_APP' AND d."status" = 'PENDING' LIMIT ${IN_APP_BATCH} FOR UPDATE OF d SKIP LOCKED
    ), written AS (
      INSERT INTO "Notification" ("id", "userId", "kind", "title", "body", "link", "dedupeKey", "createdAt")
      SELECT gen_random_uuid()::text, due."userId", 'ANNOUNCEMENT', c."title", LEFT(c."body", ${IN_APP_BODY_MAX}), c."link", 'campaign:' || c."id", ${now}
      FROM due JOIN "Campaign" c ON c."id" = due."campaignId"
      ON CONFLICT ("userId", "dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING
    )
    UPDATE "CampaignDelivery" d SET "status" = 'SENT', "updatedAt" = ${now} FROM due
    WHERE d."campaignId" = due."campaignId" AND d."userId" = due."userId" AND d."channel" = 'IN_APP'`);
}

type EmailOutcome = { campaignId: string; userId: string; status: "SENT" | "FAILED" | "PENDING"; failure: string | null };

async function recordEmails(outcomes: readonly EmailOutcome[]) {
  if (outcomes.length === 0) return;
  const values = Prisma.join(outcomes.map((item) => Prisma.sql`(${item.campaignId}, ${item.userId}, ${item.status}::"DeliveryStatus", ${item.failure}::text)`));
  await prisma.$executeRaw(Prisma.sql`
    UPDATE "CampaignDelivery" d SET "status" = v.status, "failure" = v.failure, "updatedAt" = ${new Date()}
    FROM (VALUES ${values}) AS v(campaign, uid, status, failure)
    WHERE d."campaignId" = v.campaign AND d."userId" = v.uid AND d."channel" = 'EMAIL' AND d."status" = 'SENDING'`);
}

async function deliverEmails(now: Date): Promise<{ emailed: number; emailFailed: number }> {
  const origin = getApplicationOrigin();
  if (!origin) { console.error("[announcements] BETTER_AUTH_URL is not set, so an email cannot link back; none sent."); return { emailed: 0, emailFailed: 0 }; }
  const claimed = await prisma.$queryRaw<Array<{ campaignId: string; userId: string }>>(Prisma.sql`
    WITH due AS (
      SELECT d."campaignId", d."userId" FROM "CampaignDelivery" d JOIN "Campaign" c ON c."id" = d."campaignId" AND c."status" = 'SENDING'
      WHERE d."channel" = 'EMAIL' AND d."status" = 'PENDING' LIMIT ${EMAIL_BATCH} FOR UPDATE OF d SKIP LOCKED
    )
    UPDATE "CampaignDelivery" d SET "status" = 'SENDING', "updatedAt" = ${now} FROM due
    WHERE d."campaignId" = due."campaignId" AND d."userId" = due."userId" AND d."channel" = 'EMAIL'
    RETURNING d."campaignId", d."userId"`);
  if (claimed.length === 0) return { emailed: 0, emailFailed: 0 };
  const [campaigns, people] = await Promise.all([
    prisma.campaign.findMany({ where: { id: { in: [...new Set(claimed.map((row) => row.campaignId))] } }, select: { id: true, title: true, body: true, ctaLabel: true, link: true } }),
    prisma.user.findMany({
      where: { id: { in: [...new Set(claimed.map((row) => row.userId))] }, emailVerified: true, suspension: { is: null }, notificationPreference: { is: { emailNews: true } }, productPermissionsReceived: { some: { permission: "LIFESTYLE_OS_ACCESS" } } },
      select: { id: true, email: true, name: true, profile: { select: { preferredName: true } } },
    }),
  ]);
  const campaignById = new Map(campaigns.map((campaign) => [campaign.id, campaign]));
  const personById = new Map(people.map((person) => [person.id, person]));
  const settingsUrl = `${origin}/settings/notifications`;
  const started = Date.now();
  const outcomes: EmailOutcome[] = [];
  for (const row of claimed) {
    const campaign = campaignById.get(row.campaignId);
    const person = personById.get(row.userId);
    if (Date.now() - started > EMAIL_BUDGET_MS) { outcomes.push({ ...row, status: "PENDING", failure: null }); continue; }
    if (!campaign || !person) { outcomes.push({ ...row, status: "FAILED", failure: DELIVERY_FAILURES.optedOut }); continue; }
    try {
      const message = await buildBrandedEmail("announcement", {
        greetingName: person.profile?.preferredName || person.name.split(" ")[0] || null, values: { title: campaign.title, message: campaign.body, buttonLabel: campaign.ctaLabel ?? DEFAULT_CTA },
        url: `${origin}${campaign.link ?? "/"}`, settingsUrl,
      });
      const { accepted } = await sendEmail({ to: person.email, ...message, headers: { "List-Unsubscribe": `<${settingsUrl}>` } });
      outcomes.push({ ...row, status: accepted ? "SENT" : "FAILED", failure: accepted ? null : DELIVERY_FAILURES.address });
    } catch { outcomes.push({ ...row, status: "FAILED", failure: DELIVERY_FAILURES.refused }); }
  }
  await recordEmails(outcomes);
  return { emailed: outcomes.filter((item) => item.status === "SENT").length, emailFailed: outcomes.filter((item) => item.status === "FAILED").length };
}

/** One run: start what is due, send a batch on each channel that is not paused, close what is done. */
export async function runDueCampaigns(now = new Date()): Promise<CampaignRun> {
  const run: CampaignRun = { started: 0, held: 0, inApp: 0, emailed: 0, emailFailed: 0, finished: 0 };
  // Bounded: at most five announcements begin in one run.
  for (let index = 0; index < 5; index++) {
    const state = await startNext(now);
    if (!state) break;
    run[state]++;
  }
  // Nearly every run has nothing to send: one indexed look, and done.
  if (!await prisma.campaign.findFirst({ where: { status: "SENDING" }, select: { id: true } })) return run;
  await prisma.campaignDelivery.updateMany({ where: { status: "SENDING", updatedAt: { lt: new Date(now.getTime() - STUCK_AFTER_MS) } }, data: { status: "FAILED", failure: DELIVERY_FAILURES.interrupted, updatedAt: now } });
  const switches = await getNotificationSwitches();
  if (sends(switches, "announcement", "inApp")) run.inApp = await deliverInApp(now);
  if (sends(switches, "announcement", "email")) Object.assign(run, await deliverEmails(now));
  run.finished = await prisma.$executeRaw(Prisma.sql`
    UPDATE "Campaign" c SET "status" = 'SENT', "finishedAt" = ${new Date()} WHERE c."status" = 'SENDING'
      AND NOT EXISTS (SELECT 1 FROM "CampaignDelivery" d WHERE d."campaignId" = c."id" AND d."status" IN ('PENDING', 'SENDING'))`);
  return run;
}
