-- CreateEnum
CREATE TYPE "AdminAuditResult" AS ENUM ('SUCCESS', 'DENIED', 'FAILED');

-- CreateEnum
CREATE TYPE "AdminApprovalKind" AS ENUM ('ROLE_PERMISSION_GRANT', 'CAMPAIGN_SEND', 'PLAN_CHANGE', 'REFUND');

-- CreateEnum
CREATE TYPE "AdminApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DataSubjectRequestKind" AS ENUM ('EXPORT', 'DELETION', 'RECTIFICATION');

-- CreateEnum
CREATE TYPE "DataSubjectRequestStatus" AS ENUM ('RECEIVED', 'VERIFIED', 'APPROVED', 'SCHEDULED', 'COMPLETED', 'REJECTED');

-- CreateEnum
CREATE TYPE "DataSubjectRequestSource" AS ENUM ('USER', 'ADMIN');

-- CreateEnum
CREATE TYPE "FeatureFlagKind" AS ENUM ('FEATURE', 'FLAG', 'BETA');

-- CreateEnum
CREATE TYPE "ConfigScope" AS ENUM ('PRODUCT', 'PLATFORM');

-- CreateEnum
CREATE TYPE "SupportTicketStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'WAITING', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "SupportTicketPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "SupportTicketCategory" AS ENUM ('ACCOUNT', 'BILLING', 'BUG', 'FEATURE_REQUEST', 'AI', 'PRIVACY', 'OTHER');

-- CreateEnum
CREATE TYPE "SupportMessageKind" AS ENUM ('USER_MESSAGE', 'AGENT_REPLY', 'INTERNAL_NOTE');

-- CreateEnum
CREATE TYPE "JobRunStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "JobRunTrigger" AS ENUM ('SCHEDULE', 'MANUAL');

-- CreateEnum
CREATE TYPE "IncidentSeverity" AS ENUM ('SEV1', 'SEV2', 'SEV3', 'SEV4');

-- CreateEnum
CREATE TYPE "IncidentStatus" AS ENUM ('INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED');

-- CreateTable
CREATE TABLE "AdminRole" (
    "id" TEXT NOT NULL,
    "key" VARCHAR(60) NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "description" VARCHAR(280) NOT NULL,
    "permissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "system" BOOLEAN NOT NULL DEFAULT false,
    "baseRoleKey" VARCHAR(60),
    "createdById" VARCHAR(64),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AdminRole_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminAssignment" (
    "userId" TEXT NOT NULL,
    "roleId" TEXT NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "assignedById" VARCHAR(64),
    "assignedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminAssignment_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "AdminApprovalRequest" (
    "id" TEXT NOT NULL,
    "kind" "AdminApprovalKind" NOT NULL,
    "status" "AdminApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "roleId" TEXT,
    "permission" VARCHAR(60),
    "subjectId" VARCHAR(120),
    "summary" VARCHAR(280) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "requestedById" VARCHAR(64) NOT NULL,
    "decidedById" VARCHAR(64),
    "decisionNote" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMPTZ(3),

    CONSTRAINT "AdminApprovalRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminAuditLog" (
    "id" BIGSERIAL NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorId" VARCHAR(64),
    "actorEmail" VARCHAR(320),
    "actorRole" VARCHAR(60),
    "action" VARCHAR(80) NOT NULL,
    "category" VARCHAR(40) NOT NULL,
    "targetType" VARCHAR(40),
    "targetId" VARCHAR(120),
    "result" "AdminAuditResult" NOT NULL,
    "reason" VARCHAR(500),
    "details" JSONB,
    "ipAddress" VARCHAR(64),
    "userAgent" VARCHAR(400),
    "prevHash" CHAR(64),
    "hash" CHAR(64) NOT NULL,

    CONSTRAINT "AdminAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminMfaFactor" (
    "userId" TEXT NOT NULL,
    "secretCiphertext" VARCHAR(400) NOT NULL,
    "confirmedAt" TIMESTAMPTZ(3),
    "lastUsedStep" BIGINT,
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminMfaFactor_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "AdminMfaSession" (
    "sessionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "verifiedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AdminMfaSession_pkey" PRIMARY KEY ("sessionId")
);

-- CreateTable
CREATE TABLE "AdminImpersonation" (
    "id" TEXT NOT NULL,
    "adminId" VARCHAR(64) NOT NULL,
    "targetUserId" TEXT NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "ticketId" VARCHAR(64),
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "endedAt" TIMESTAMPTZ(3),

    CONSTRAINT "AdminImpersonation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserSuspension" (
    "userId" TEXT NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "suspendedById" VARCHAR(64) NOT NULL,
    "suspendedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserSuspension_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "DataSubjectRequest" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "kind" "DataSubjectRequestKind" NOT NULL,
    "status" "DataSubjectRequestStatus" NOT NULL DEFAULT 'RECEIVED',
    "source" "DataSubjectRequestSource" NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "requestedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueAt" TIMESTAMPTZ(3) NOT NULL,
    "verifiedAt" TIMESTAMPTZ(3),
    "approvedById" VARCHAR(64),
    "approvedAt" TIMESTAMPTZ(3),
    "scheduledFor" TIMESTAMPTZ(3),
    "completedAt" TIMESTAMPTZ(3),
    "createdById" VARCHAR(64),

    CONSTRAINT "DataSubjectRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeatureFlag" (
    "key" VARCHAR(60) NOT NULL,
    "kind" "FeatureFlagKind" NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "description" VARCHAR(280) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "rolloutPercent" INTEGER NOT NULL DEFAULT 100,
    "environment" VARCHAR(20) NOT NULL DEFAULT 'production',
    "allowUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "blockUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedById" VARCHAR(64),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "FeatureFlag_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "ConfigVersion" (
    "id" TEXT NOT NULL,
    "scope" "ConfigScope" NOT NULL,
    "version" INTEGER NOT NULL,
    "values" JSONB NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "publishedById" VARCHAR(64) NOT NULL,
    "publishedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConfigVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportTicket" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "userId" TEXT,
    "requesterEmail" VARCHAR(320) NOT NULL,
    "subject" VARCHAR(200) NOT NULL,
    "category" "SupportTicketCategory" NOT NULL,
    "priority" "SupportTicketPriority" NOT NULL DEFAULT 'MEDIUM',
    "status" "SupportTicketStatus" NOT NULL DEFAULT 'OPEN',
    "assigneeId" VARCHAR(64),
    "slaDueAt" TIMESTAMPTZ(3) NOT NULL,
    "firstResponseAt" TIMESTAMPTZ(3),
    "resolvedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SupportTicket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportTicketMessage" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "kind" "SupportMessageKind" NOT NULL,
    "authorId" VARCHAR(64),
    "body" VARCHAR(4000) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportTicketMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobRun" (
    "id" TEXT NOT NULL,
    "job" VARCHAR(60) NOT NULL,
    "status" "JobRunStatus" NOT NULL,
    "trigger" "JobRunTrigger" NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(3),
    "durationMs" INTEGER,
    "processed" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "error" VARCHAR(500),

    CONSTRAINT "JobRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Incident" (
    "id" TEXT NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "severity" "IncidentSeverity" NOT NULL,
    "status" "IncidentStatus" NOT NULL DEFAULT 'INVESTIGATING',
    "service" VARCHAR(60) NOT NULL,
    "impact" VARCHAR(500) NOT NULL,
    "ownerId" VARCHAR(64),
    "declaredById" VARCHAR(64) NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledgedAt" TIMESTAMPTZ(3),
    "resolvedAt" TIMESTAMPTZ(3),
    "resolution" VARCHAR(1000),

    CONSTRAINT "Incident_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IncidentUpdate" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "status" "IncidentStatus" NOT NULL,
    "note" VARCHAR(1000) NOT NULL,
    "authorId" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IncidentUpdate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AdminRole_key_key" ON "AdminRole"("key");

-- CreateIndex
CREATE INDEX "AdminAssignment_roleId_idx" ON "AdminAssignment"("roleId");

-- CreateIndex
CREATE INDEX "AdminApprovalRequest_status_createdAt_idx" ON "AdminApprovalRequest"("status", "createdAt");

-- CreateIndex
CREATE INDEX "AdminApprovalRequest_roleId_status_idx" ON "AdminApprovalRequest"("roleId", "status");

-- CreateIndex
CREATE INDEX "AdminAuditLog_occurredAt_idx" ON "AdminAuditLog"("occurredAt");

-- CreateIndex
CREATE INDEX "AdminAuditLog_actorId_occurredAt_idx" ON "AdminAuditLog"("actorId", "occurredAt");

-- CreateIndex
CREATE INDEX "AdminAuditLog_category_occurredAt_idx" ON "AdminAuditLog"("category", "occurredAt");

-- CreateIndex
CREATE INDEX "AdminAuditLog_targetType_targetId_occurredAt_idx" ON "AdminAuditLog"("targetType", "targetId", "occurredAt");

-- CreateIndex
CREATE INDEX "AdminAuditLog_result_occurredAt_idx" ON "AdminAuditLog"("result", "occurredAt");

-- CreateIndex
CREATE INDEX "AdminMfaSession_userId_expiresAt_idx" ON "AdminMfaSession"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "AdminImpersonation_adminId_expiresAt_idx" ON "AdminImpersonation"("adminId", "expiresAt");

-- CreateIndex
CREATE INDEX "AdminImpersonation_targetUserId_startedAt_idx" ON "AdminImpersonation"("targetUserId", "startedAt");

-- CreateIndex
CREATE INDEX "DataSubjectRequest_status_dueAt_idx" ON "DataSubjectRequest"("status", "dueAt");

-- CreateIndex
CREATE INDEX "DataSubjectRequest_userId_requestedAt_idx" ON "DataSubjectRequest"("userId", "requestedAt");

-- CreateIndex
CREATE INDEX "FeatureFlag_kind_key_idx" ON "FeatureFlag"("kind", "key");

-- CreateIndex
CREATE UNIQUE INDEX "ConfigVersion_scope_version_key" ON "ConfigVersion"("scope", "version");

-- CreateIndex
CREATE UNIQUE INDEX "SupportTicket_number_key" ON "SupportTicket"("number");

-- CreateIndex
CREATE INDEX "SupportTicket_status_priority_createdAt_idx" ON "SupportTicket"("status", "priority", "createdAt");

-- CreateIndex
CREATE INDEX "SupportTicket_assigneeId_status_idx" ON "SupportTicket"("assigneeId", "status");

-- CreateIndex
CREATE INDEX "SupportTicket_userId_createdAt_idx" ON "SupportTicket"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "SupportTicketMessage_ticketId_createdAt_idx" ON "SupportTicketMessage"("ticketId", "createdAt");

-- CreateIndex
CREATE INDEX "JobRun_startedAt_idx" ON "JobRun"("startedAt");

-- CreateIndex
CREATE INDEX "JobRun_job_startedAt_idx" ON "JobRun"("job", "startedAt");

-- CreateIndex
CREATE INDEX "JobRun_status_startedAt_idx" ON "JobRun"("status", "startedAt");

-- CreateIndex
CREATE INDEX "Incident_startedAt_idx" ON "Incident"("startedAt");

-- CreateIndex
CREATE INDEX "Incident_status_startedAt_idx" ON "Incident"("status", "startedAt");

-- CreateIndex
CREATE INDEX "IncidentUpdate_incidentId_createdAt_idx" ON "IncidentUpdate"("incidentId", "createdAt");

-- AddForeignKey
ALTER TABLE "AdminAssignment" ADD CONSTRAINT "AdminAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminAssignment" ADD CONSTRAINT "AdminAssignment_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "AdminRole"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminApprovalRequest" ADD CONSTRAINT "AdminApprovalRequest_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "AdminRole"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminMfaFactor" ADD CONSTRAINT "AdminMfaFactor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminMfaSession" ADD CONSTRAINT "AdminMfaSession_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminImpersonation" ADD CONSTRAINT "AdminImpersonation_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserSuspension" ADD CONSTRAINT "UserSuspension_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataSubjectRequest" ADD CONSTRAINT "DataSubjectRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportTicketMessage" ADD CONSTRAINT "SupportTicketMessage_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncidentUpdate" ADD CONSTRAINT "IncidentUpdate_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Bounds the schema cannot express.
ALTER TABLE "FeatureFlag" ADD CONSTRAINT "FeatureFlag_rolloutPercent_check" CHECK ("rolloutPercent" BETWEEN 0 AND 100);
ALTER TABLE "ConfigVersion" ADD CONSTRAINT "ConfigVersion_version_check" CHECK ("version" >= 1);
ALTER TABLE "AdminApprovalRequest" ADD CONSTRAINT "AdminApprovalRequest_decider_check" CHECK ("decidedById" IS NULL OR "decidedById" <> "requestedById");
ALTER TABLE "AdminImpersonation" ADD CONSTRAINT "AdminImpersonation_window_check" CHECK ("expiresAt" > "startedAt" AND "expiresAt" <= "startedAt" + INTERVAL '15 minutes');

-- The admin audit log is append-only: no row is ever changed or removed.
CREATE FUNCTION "admin_audit_log_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'AdminAuditLog is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "AdminAuditLog_append_only" BEFORE UPDATE OR DELETE ON "AdminAuditLog" FOR EACH ROW EXECUTE FUNCTION "admin_audit_log_append_only"();
CREATE TRIGGER "AdminAuditLog_no_truncate" BEFORE TRUNCATE ON "AdminAuditLog" FOR EACH STATEMENT EXECUTE FUNCTION "admin_audit_log_append_only"();

-- admin-system-roles
INSERT INTO "AdminRole" ("id", "key", "name", "description", "permissions", "system", "updatedAt") VALUES
  ('system-super-admin', 'SUPER_ADMIN', 'Super Admin', 'Every permission. Created from the command line only; the console cannot change or remove it.', ARRAY['users.read', 'users.suspend', 'users.impersonate', 'users.export', 'features.manage', 'config.manage', 'ai.read', 'ai.prompts', 'ai.models', 'ai.tools', 'ai.budget', 'billing.read', 'billing.refund', 'billing.plans', 'notify.send', 'templates.publish', 'ops.jobs', 'ops.integrations', 'ops.incidents', 'audit.read', 'sessions.revoke', 'privacy.requests', 'roles.manage']::TEXT[], true, CURRENT_TIMESTAMP),
  ('system-platform-admin', 'PLATFORM_ADMIN', 'Platform Admin', 'Runs the product: users, features, configuration, operations and messaging.', ARRAY['users.read', 'users.suspend', 'features.manage', 'config.manage', 'ai.read', 'billing.read', 'notify.send', 'templates.publish', 'ops.jobs', 'ops.integrations', 'ops.incidents', 'audit.read']::TEXT[], true, CURRENT_TIMESTAMP),
  ('system-support-admin', 'SUPPORT_ADMIN', 'Support Admin', 'Helps users: account lookups, suspensions and read-only view-as tied to a ticket.', ARRAY['users.read', 'users.suspend', 'users.impersonate', 'billing.read', 'notify.send']::TEXT[], true, CURRENT_TIMESTAMP),
  ('system-finance-admin', 'FINANCE_ADMIN', 'Finance Admin', 'Owns plans, prices, refunds and revenue reporting.', ARRAY['users.read', 'billing.read', 'billing.refund', 'billing.plans']::TEXT[], true, CURRENT_TIMESTAMP),
  ('system-ai-admin', 'AI_ADMIN', 'AI Admin', 'Operates Michael: routing, prompts, tools, budgets and evaluation.', ARRAY['ai.read', 'ai.prompts', 'ai.models', 'ai.tools', 'ai.budget']::TEXT[], true, CURRENT_TIMESTAMP),
  ('system-security-admin', 'SECURITY_ADMIN', 'Security Admin', 'Audit, sessions, privacy requests and administrator access.', ARRAY['users.read', 'users.suspend', 'users.export', 'audit.read', 'sessions.revoke', 'privacy.requests', 'roles.manage']::TEXT[], true, CURRENT_TIMESTAMP),
  ('system-analyst', 'ANALYST', 'Analyst', 'Read-only aggregates: engagement, AI operations and revenue.', ARRAY['ai.read', 'billing.read']::TEXT[], true, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
