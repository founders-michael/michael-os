-- CreateIndex
CREATE INDEX "CalendarEvent_createdAt_idx" ON "CalendarEvent"("createdAt");

-- CreateIndex
CREATE INDEX "DailyReview_updatedAt_idx" ON "DailyReview"("updatedAt");

-- CreateIndex
CREATE INDEX "Goal_updatedAt_idx" ON "Goal"("updatedAt");

-- CreateIndex
CREATE INDEX "MonthlyAllocation_updatedAt_idx" ON "MonthlyAllocation"("updatedAt");

-- CreateIndex
CREATE INDEX "Task_createdAt_idx" ON "Task"("createdAt");

-- CreateIndex
CREATE INDEX "WeeklyAllocation_updatedAt_idx" ON "WeeklyAllocation"("updatedAt");

