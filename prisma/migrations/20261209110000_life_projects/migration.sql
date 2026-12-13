-- PR 2, Feature B: Life Areas and Life Projects (LifeArea, LifeProject, LifeProjectEvent), Task.projectId,
-- Goal.lifeAreaId, and project milestones in the one milestone table (GoalMilestone gains projectId and an
-- optional targetDate; exactly one owner per milestone). Additive only: existing milestones keep their goal.
-- Composite foreign keys with the owner column make a cross-user link impossible at the database level.

-- CreateEnum
CREATE TYPE "LifeProjectStatus" AS ENUM ('PLANNED', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "LifeProjectEventKind" AS ENUM ('CREATED', 'STATUS_CHANGED', 'TARGET_DATE_CHANGED', 'PRIORITY_CHANGED', 'GOAL_CHANGED', 'AREA_CHANGED');

-- AlterTable
ALTER TABLE "Goal" ADD COLUMN     "lifeAreaId" TEXT;

-- AlterTable
ALTER TABLE "GoalMilestone" ADD COLUMN     "projectId" TEXT,
ADD COLUMN     "targetDate" DATE,
ALTER COLUMN "goalId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "projectId" TEXT;

-- CreateTable
CREATE TABLE "LifeArea" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LifeArea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LifeProject" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "notes" TEXT,
    "status" "LifeProjectStatus" NOT NULL DEFAULT 'ACTIVE',
    "priority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM',
    "startDate" DATE,
    "targetDate" DATE,
    "estimatedMinutes" INTEGER,
    "goalId" TEXT,
    "lifeAreaId" TEXT,
    "completedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LifeProject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LifeProjectEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "kind" "LifeProjectEventKind" NOT NULL,
    "fromValue" VARCHAR(40),
    "toValue" VARCHAR(40),
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LifeProjectEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LifeArea_userId_archivedAt_position_idx" ON "LifeArea"("userId", "archivedAt", "position");

-- CreateIndex
CREATE UNIQUE INDEX "LifeArea_id_userId_key" ON "LifeArea"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "LifeArea_userId_name_key" ON "LifeArea"("userId", "name");

-- CreateIndex
CREATE INDEX "LifeProject_userId_status_targetDate_idx" ON "LifeProject"("userId", "status", "targetDate");

-- CreateIndex
CREATE INDEX "LifeProject_userId_goalId_idx" ON "LifeProject"("userId", "goalId");

-- CreateIndex
CREATE INDEX "LifeProject_userId_lifeAreaId_idx" ON "LifeProject"("userId", "lifeAreaId");

-- CreateIndex
CREATE UNIQUE INDEX "LifeProject_id_userId_key" ON "LifeProject"("id", "userId");

-- CreateIndex
CREATE INDEX "LifeProjectEvent_userId_projectId_recordedAt_idx" ON "LifeProjectEvent"("userId", "projectId", "recordedAt");

-- CreateIndex
CREATE INDEX "Goal_userId_lifeAreaId_idx" ON "Goal"("userId", "lifeAreaId");

-- CreateIndex
CREATE INDEX "GoalMilestone_projectId_position_idx" ON "GoalMilestone"("projectId", "position");

-- CreateIndex
CREATE INDEX "GoalMilestone_projectId_status_idx" ON "GoalMilestone"("projectId", "status");

-- CreateIndex
CREATE INDEX "Task_userId_projectId_status_idx" ON "Task"("userId", "projectId", "status");

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_projectId_userId_fkey" FOREIGN KEY ("projectId", "userId") REFERENCES "LifeProject"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goal" ADD CONSTRAINT "Goal_lifeAreaId_userId_fkey" FOREIGN KEY ("lifeAreaId", "userId") REFERENCES "LifeArea"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoalMilestone" ADD CONSTRAINT "GoalMilestone_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "LifeProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LifeArea" ADD CONSTRAINT "LifeArea_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LifeProject" ADD CONSTRAINT "LifeProject_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LifeProject" ADD CONSTRAINT "LifeProject_goalId_userId_fkey" FOREIGN KEY ("goalId", "userId") REFERENCES "Goal"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LifeProject" ADD CONSTRAINT "LifeProject_lifeAreaId_userId_fkey" FOREIGN KEY ("lifeAreaId", "userId") REFERENCES "LifeArea"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LifeProjectEvent" ADD CONSTRAINT "LifeProjectEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LifeProjectEvent" ADD CONSTRAINT "LifeProjectEvent_projectId_userId_fkey" FOREIGN KEY ("projectId", "userId") REFERENCES "LifeProject"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;


-- A milestone belongs to exactly one goal or one project (every existing row has a goal).
ALTER TABLE "GoalMilestone" ADD CONSTRAINT "GoalMilestone_one_owner" CHECK (num_nonnulls("goalId", "projectId") = 1);

-- A project's effort estimate is positive and bounded; its target date is not before its start date.
ALTER TABLE "LifeProject" ADD CONSTRAINT "LifeProject_estimate_range" CHECK ("estimatedMinutes" IS NULL OR "estimatedMinutes" BETWEEN 1 AND 100000);
ALTER TABLE "LifeProject" ADD CONSTRAINT "LifeProject_date_order" CHECK ("startDate" IS NULL OR "targetDate" IS NULL OR "targetDate" >= "startDate");
