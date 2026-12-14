-- CreateEnum
CREATE TYPE "OpsMetricKind" AS ENUM ('JOB', 'SERVICE');

-- CreateTable
CREATE TABLE "OpsMetricHour" (
    "kind" "OpsMetricKind" NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "hour" TIMESTAMPTZ(3) NOT NULL,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "processed" INTEGER NOT NULL DEFAULT 0,
    "totalMs" INTEGER NOT NULL DEFAULT 0,
    "maxMs" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "OpsMetricHour_pkey" PRIMARY KEY ("kind","name","hour")
);

-- CreateTable
CREATE TABLE "JobControl" (
    "job" VARCHAR(40) NOT NULL,
    "lastStartedAt" TIMESTAMPTZ(3),
    "lastFinishedAt" TIMESTAMPTZ(3),
    "lastStatus" "JobRunStatus",
    "pausedAt" TIMESTAMPTZ(3),
    "pausedById" VARCHAR(64),
    "pauseReason" VARCHAR(500),

    CONSTRAINT "JobControl_pkey" PRIMARY KEY ("job")
);

-- CreateTable
CREATE TABLE "ServerErrorEvent" (
    "id" TEXT NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "route" VARCHAR(200) NOT NULL,
    "method" VARCHAR(10) NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "errorName" VARCHAR(80) NOT NULL,
    "digest" VARCHAR(64),
    "frames" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "ServerErrorEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OpsMetricHour_hour_idx" ON "OpsMetricHour"("hour");

-- CreateIndex
CREATE INDEX "ServerErrorEvent_occurredAt_idx" ON "ServerErrorEvent"("occurredAt");

