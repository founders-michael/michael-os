-- PR 2, Feature A: Universal Capture Inbox. One row per capture, the user's words kept unchanged, the
-- suggested interpretation beside them, and at most one record it was converted into (unique typed targets,
-- SET NULL if that record is later deleted, so the history stays: "converted to a task, since deleted").

-- CreateEnum
CREATE TYPE "CaptureStatus" AS ENUM ('NEW', 'INTERPRETED', 'NEEDS_INPUT', 'FAILED', 'CONVERTED', 'KEPT', 'DISMISSED');

-- CreateEnum
CREATE TYPE "CaptureKind" AS ENUM ('TASK', 'GOAL', 'HABIT', 'REMINDER', 'CALENDAR_EVENT', 'NOTE', 'PROJECT');

-- CreateTable
CREATE TABLE "CaptureItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "text" VARCHAR(1000) NOT NULL,
    "status" "CaptureStatus" NOT NULL DEFAULT 'NEW',
    "suggestedKind" "CaptureKind",
    "suggestion" JSONB,
    "interpretedBy" VARCHAR(80),
    "failureCode" VARCHAR(60),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "convertedKind" "CaptureKind",
    "convertedTaskId" TEXT,
    "convertedGoalId" TEXT,
    "convertedHabitId" TEXT,
    "convertedEventId" TEXT,
    "convertedProjectId" TEXT,
    "convertedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CaptureItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CaptureItem_convertedTaskId_key" ON "CaptureItem"("convertedTaskId");

-- CreateIndex
CREATE UNIQUE INDEX "CaptureItem_convertedGoalId_key" ON "CaptureItem"("convertedGoalId");

-- CreateIndex
CREATE UNIQUE INDEX "CaptureItem_convertedHabitId_key" ON "CaptureItem"("convertedHabitId");

-- CreateIndex
CREATE UNIQUE INDEX "CaptureItem_convertedEventId_key" ON "CaptureItem"("convertedEventId");

-- CreateIndex
CREATE UNIQUE INDEX "CaptureItem_convertedProjectId_key" ON "CaptureItem"("convertedProjectId");

-- CreateIndex
CREATE INDEX "CaptureItem_userId_status_createdAt_idx" ON "CaptureItem"("userId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "CaptureItem_userId_createdAt_idx" ON "CaptureItem"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CaptureItem_id_userId_key" ON "CaptureItem"("id", "userId");

-- AddForeignKey
ALTER TABLE "CaptureItem" ADD CONSTRAINT "CaptureItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaptureItem" ADD CONSTRAINT "CaptureItem_convertedTaskId_fkey" FOREIGN KEY ("convertedTaskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaptureItem" ADD CONSTRAINT "CaptureItem_convertedGoalId_fkey" FOREIGN KEY ("convertedGoalId") REFERENCES "Goal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaptureItem" ADD CONSTRAINT "CaptureItem_convertedHabitId_fkey" FOREIGN KEY ("convertedHabitId") REFERENCES "Habit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaptureItem" ADD CONSTRAINT "CaptureItem_convertedEventId_fkey" FOREIGN KEY ("convertedEventId") REFERENCES "CalendarEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaptureItem" ADD CONSTRAINT "CaptureItem_convertedProjectId_fkey" FOREIGN KEY ("convertedProjectId") REFERENCES "LifeProject"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- A capture becomes at most one record.
ALTER TABLE "CaptureItem" ADD CONSTRAINT "CaptureItem_one_target" CHECK (num_nonnulls("convertedTaskId", "convertedGoalId", "convertedHabitId", "convertedEventId", "convertedProjectId") <= 1);
-- Converted exactly when a converted kind is recorded (the kind stays if the record is later deleted).
ALTER TABLE "CaptureItem" ADD CONSTRAINT "CaptureItem_converted_state" CHECK (("status" = 'CONVERTED') = ("convertedKind" IS NOT NULL AND "convertedAt" IS NOT NULL));
ALTER TABLE "CaptureItem" ADD CONSTRAINT "CaptureItem_text_present" CHECK (char_length(btrim("text")) > 0);
ALTER TABLE "CaptureItem" ADD CONSTRAINT "CaptureItem_attempts_range" CHECK ("attempts" >= 0);
