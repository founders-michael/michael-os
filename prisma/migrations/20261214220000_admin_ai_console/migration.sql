-- CreateEnum
CREATE TYPE "AiUsageFeature" AS ENUM ('CHAT', 'CATEGORY', 'CAPTURE', 'SCENARIO', 'CONSOLE');

-- CreateEnum
CREATE TYPE "AiPromptDraftStatus" AS ENUM ('DRAFT', 'PROPOSED', 'WITHDRAWN');

-- AlterEnum
ALTER TYPE "ConfigScope" ADD VALUE 'AI';

-- CreateTable
CREATE TABLE "AiUsageHour" (
    "hour" TIMESTAMPTZ(3) NOT NULL,
    "feature" "AiUsageFeature" NOT NULL,
    "plan" VARCHAR(12) NOT NULL,
    "provider" VARCHAR(16) NOT NULL,
    "model" VARCHAR(100) NOT NULL,
    "promptVersion" VARCHAR(64) NOT NULL,
    "route" VARCHAR(16) NOT NULL,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "corrected" INTEGER NOT NULL DEFAULT 0,
    "withheld" INTEGER NOT NULL DEFAULT 0,
    "lookupLimits" INTEGER NOT NULL DEFAULT 0,
    "failovers" INTEGER NOT NULL DEFAULT 0,
    "modelCalls" INTEGER NOT NULL DEFAULT 0,
    "toolCalls" INTEGER NOT NULL DEFAULT 0,
    "toolFailures" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "totalMs" INTEGER NOT NULL DEFAULT 0,
    "maxMs" INTEGER NOT NULL DEFAULT 0,
    "under2s" INTEGER NOT NULL DEFAULT 0,
    "under5s" INTEGER NOT NULL DEFAULT 0,
    "under10s" INTEGER NOT NULL DEFAULT 0,
    "under20s" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AiUsageHour_pkey" PRIMARY KEY ("hour","feature","plan","provider","model","promptVersion","route")
);

-- CreateTable
CREATE TABLE "AiPromptDraft" (
    "id" TEXT NOT NULL,
    "section" VARCHAR(40) NOT NULL,
    "baseVersion" VARCHAR(64) NOT NULL,
    "baseText" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "status" "AiPromptDraftStatus" NOT NULL DEFAULT 'DRAFT',
    "reason" VARCHAR(500),
    "createdById" VARCHAR(64) NOT NULL,
    "updatedById" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AiPromptDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiEvaluationRun" (
    "id" TEXT NOT NULL,
    "live" BOOLEAN NOT NULL,
    "provider" VARCHAR(16) NOT NULL,
    "model" VARCHAR(100),
    "promptVersion" VARCHAR(64) NOT NULL,
    "promptDigest" VARCHAR(12) NOT NULL,
    "draftId" VARCHAR(64),
    "cases" INTEGER NOT NULL,
    "passed" INTEGER NOT NULL,
    "byArea" JSONB NOT NULL,
    "failures" JSONB NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "secondsP50" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "secondsP90" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "startedById" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiEvaluationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiBudgetAlert" (
    "id" TEXT NOT NULL,
    "month" VARCHAR(7) NOT NULL,
    "percent" INTEGER NOT NULL,
    "budgetInr" INTEGER NOT NULL,
    "spentInr" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiBudgetAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiPromptDraft_status_updatedAt_idx" ON "AiPromptDraft"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "AiEvaluationRun_createdAt_idx" ON "AiEvaluationRun"("createdAt");

-- CreateIndex
CREATE INDEX "AiBudgetAlert_createdAt_idx" ON "AiBudgetAlert"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiBudgetAlert_month_percent_budgetInr_key" ON "AiBudgetAlert"("month", "percent", "budgetInr");

