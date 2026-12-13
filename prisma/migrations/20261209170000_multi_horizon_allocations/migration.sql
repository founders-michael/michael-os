-- PR 2, Feature F: multi-horizon planning. A month's and a week's time per life project, one row per project per
-- period (never a JSON plan). Composite foreign keys with the owner column make a cross-user allocation impossible
-- at the database level; deleting the user or the project deletes its allocations. Additive only.

-- CreateTable
CREATE TABLE "MonthlyAllocation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "projectId" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonthlyAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WeeklyAllocation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "weekStart" DATE NOT NULL,
    "projectId" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WeeklyAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MonthlyAllocation_userId_projectId_idx" ON "MonthlyAllocation"("userId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "MonthlyAllocation_userId_month_projectId_key" ON "MonthlyAllocation"("userId", "month", "projectId");

-- CreateIndex
CREATE INDEX "WeeklyAllocation_userId_projectId_idx" ON "WeeklyAllocation"("userId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "WeeklyAllocation_userId_weekStart_projectId_key" ON "WeeklyAllocation"("userId", "weekStart", "projectId");

-- AddForeignKey
ALTER TABLE "MonthlyAllocation" ADD CONSTRAINT "MonthlyAllocation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonthlyAllocation" ADD CONSTRAINT "MonthlyAllocation_projectId_userId_fkey" FOREIGN KEY ("projectId", "userId") REFERENCES "LifeProject"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklyAllocation" ADD CONSTRAINT "WeeklyAllocation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklyAllocation" ADD CONSTRAINT "WeeklyAllocation_projectId_userId_fkey" FOREIGN KEY ("projectId", "userId") REFERENCES "LifeProject"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;


-- Planned minutes, within one period: a month holds at most 31 days, a week 7.
ALTER TABLE "MonthlyAllocation" ADD CONSTRAINT "MonthlyAllocation_minutes_check" CHECK ("minutes" >= 0 AND "minutes" <= 44640);
ALTER TABLE "WeeklyAllocation" ADD CONSTRAINT "WeeklyAllocation_minutes_check" CHECK ("minutes" >= 0 AND "minutes" <= 10080);
-- A month is named by its first day; a week by its Monday (ISO).
ALTER TABLE "MonthlyAllocation" ADD CONSTRAINT "MonthlyAllocation_month_check" CHECK (EXTRACT(DAY FROM "month") = 1);
ALTER TABLE "WeeklyAllocation" ADD CONSTRAINT "WeeklyAllocation_week_check" CHECK (EXTRACT(ISODOW FROM "weekStart") = 1);
