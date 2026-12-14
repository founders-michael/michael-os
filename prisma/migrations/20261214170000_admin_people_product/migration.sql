-- CreateEnum
CREATE TYPE "SupportReplyDelivery" AS ENUM ('SENDING', 'SENT', 'FAILED');

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('PENDING_APPROVAL', 'SCHEDULED', 'SENDING', 'SENT', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DeliveryChannel" AS ENUM ('IN_APP', 'EMAIL');

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'FAILED');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'ANNOUNCEMENT';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ConfigScope" ADD VALUE 'ENTITLEMENTS';
ALTER TYPE "ConfigScope" ADD VALUE 'NOTIFICATIONS';

-- AlterTable
ALTER TABLE "NotificationPreference" ADD COLUMN     "emailNews" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "inAppNews" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "FeatureFlag" ADD COLUMN     "beta" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "environment" SET DEFAULT 'all';

-- AlterTable
ALTER TABLE "SupportTicket" ADD COLUMN     "resolution" VARCHAR(1000),
ADD COLUMN     "waitingSince" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "SupportTicketMessage" ADD COLUMN     "delivery" "SupportReplyDelivery";

-- CreateTable
CREATE TABLE "Campaign" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "inApp" BOOLEAN NOT NULL,
    "email" BOOLEAN NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "body" VARCHAR(1000) NOT NULL,
    "ctaLabel" VARCHAR(40),
    "link" VARCHAR(300),
    "audience" VARCHAR(40) NOT NULL,
    "audienceKey" VARCHAR(60),
    "status" "CampaignStatus" NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "recipientEstimate" INTEGER NOT NULL,
    "scheduledFor" TIMESTAMPTZ(3) NOT NULL,
    "createdById" VARCHAR(64) NOT NULL,
    "approvedById" VARCHAR(64),
    "approvedAt" TIMESTAMPTZ(3),
    "cancelledById" VARCHAR(64),
    "startedAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignDelivery" (
    "campaignId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channel" "DeliveryChannel" NOT NULL,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "failure" VARCHAR(120),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CampaignDelivery_pkey" PRIMARY KEY ("campaignId","userId","channel")
);

-- CreateTable
CREATE TABLE "EmailTemplateVersion" (
    "id" TEXT NOT NULL,
    "key" VARCHAR(40) NOT NULL,
    "version" INTEGER NOT NULL,
    "subject" VARCHAR(200) NOT NULL,
    "preheader" VARCHAR(200) NOT NULL,
    "heading" VARCHAR(200) NOT NULL,
    "body" VARCHAR(4000) NOT NULL,
    "ctaLabel" VARCHAR(60) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "publishedById" VARCHAR(64) NOT NULL,
    "publishedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailTemplateVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailTemplateDraft" (
    "key" VARCHAR(40) NOT NULL,
    "subject" VARCHAR(200) NOT NULL,
    "preheader" VARCHAR(200) NOT NULL,
    "heading" VARCHAR(200) NOT NULL,
    "body" VARCHAR(4000) NOT NULL,
    "ctaLabel" VARCHAR(60) NOT NULL,
    "updatedById" VARCHAR(64) NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "EmailTemplateDraft_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "Campaign_status_scheduledFor_idx" ON "Campaign"("status", "scheduledFor");

-- CreateIndex
CREATE INDEX "Campaign_scheduledFor_idx" ON "Campaign"("scheduledFor");

-- CreateIndex
CREATE INDEX "CampaignDelivery_campaignId_status_idx" ON "CampaignDelivery"("campaignId", "status");

-- CreateIndex
CREATE INDEX "CampaignDelivery_status_updatedAt_idx" ON "CampaignDelivery"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "CampaignDelivery_updatedAt_idx" ON "CampaignDelivery"("updatedAt");

-- CreateIndex
CREATE INDEX "CampaignDelivery_userId_idx" ON "CampaignDelivery"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "EmailTemplateVersion_key_version_key" ON "EmailTemplateVersion"("key", "version");

-- CreateIndex
CREATE INDEX "SupportTicket_status_slaDueAt_idx" ON "SupportTicket"("status", "slaDueAt");

-- CreateIndex
CREATE INDEX "SupportTicket_createdAt_idx" ON "SupportTicket"("createdAt");

-- CreateIndex
CREATE INDEX "SupportTicket_requesterEmail_idx" ON "SupportTicket"("requesterEmail");

-- AddForeignKey
ALTER TABLE "CampaignDelivery" ADD CONSTRAINT "CampaignDelivery_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignDelivery" ADD CONSTRAINT "CampaignDelivery_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A link in an announcement stays inside the app, as notification links do.
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_link_check" CHECK ("link" IS NULL OR ("link" LIKE '/%' AND "link" NOT LIKE '//%'));
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_channel_check" CHECK ("inApp" OR "email");
ALTER TABLE "FeatureFlag" ADD CONSTRAINT "FeatureFlag_rollout_check" CHECK ("rolloutPercent" BETWEEN 0 AND 100);

-- The new support.manage permission, for the two built-in roles that answer tickets. Roles an admin edited keep their other changes.
UPDATE "AdminRole" SET "permissions" = array_append("permissions", 'support.manage'), "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" IN ('SUPER_ADMIN', 'PLATFORM_ADMIN', 'SUPPORT_ADMIN') AND NOT ('support.manage' = ANY("permissions"));

-- admin-system-roles
INSERT INTO "AdminRole" ("id", "key", "name", "description", "permissions", "system", "updatedAt") VALUES
  ('system-super-admin', 'SUPER_ADMIN', 'Super Admin', 'Every permission. Created from the command line only; the console cannot change or remove it.', ARRAY['users.read', 'users.suspend', 'users.impersonate', 'users.export', 'support.manage', 'features.manage', 'config.manage', 'ai.read', 'ai.prompts', 'ai.models', 'ai.tools', 'ai.budget', 'billing.read', 'billing.refund', 'billing.plans', 'notify.send', 'templates.publish', 'ops.jobs', 'ops.integrations', 'ops.incidents', 'audit.read', 'sessions.revoke', 'privacy.requests', 'roles.manage']::TEXT[], true, CURRENT_TIMESTAMP),
  ('system-platform-admin', 'PLATFORM_ADMIN', 'Platform Admin', 'Runs the product: users, features, configuration, operations and messaging.', ARRAY['users.read', 'users.suspend', 'support.manage', 'features.manage', 'config.manage', 'ai.read', 'billing.read', 'notify.send', 'templates.publish', 'ops.jobs', 'ops.integrations', 'ops.incidents', 'audit.read']::TEXT[], true, CURRENT_TIMESTAMP),
  ('system-support-admin', 'SUPPORT_ADMIN', 'Support Admin', 'Helps users: account lookups, suspensions and read-only view-as tied to a ticket.', ARRAY['users.read', 'users.suspend', 'users.impersonate', 'support.manage', 'billing.read', 'notify.send']::TEXT[], true, CURRENT_TIMESTAMP),
  ('system-finance-admin', 'FINANCE_ADMIN', 'Finance Admin', 'Owns plans, prices, refunds and revenue reporting.', ARRAY['users.read', 'billing.read', 'billing.refund', 'billing.plans']::TEXT[], true, CURRENT_TIMESTAMP),
  ('system-ai-admin', 'AI_ADMIN', 'AI Admin', 'Operates Michael: routing, prompts, tools, budgets and evaluation.', ARRAY['ai.read', 'ai.prompts', 'ai.models', 'ai.tools', 'ai.budget']::TEXT[], true, CURRENT_TIMESTAMP),
  ('system-security-admin', 'SECURITY_ADMIN', 'Security Admin', 'Audit, sessions, privacy requests and administrator access.', ARRAY['users.read', 'users.suspend', 'users.export', 'audit.read', 'sessions.revoke', 'privacy.requests', 'roles.manage']::TEXT[], true, CURRENT_TIMESTAMP),
  ('system-analyst', 'ANALYST', 'Analyst', 'Read-only aggregates: engagement, AI operations and revenue.', ARRAY['ai.read', 'billing.read']::TEXT[], true, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
