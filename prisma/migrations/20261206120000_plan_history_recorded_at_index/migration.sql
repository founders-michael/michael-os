-- The weekly review counts one user's plan changes recorded within a week
-- (daily-review-service.ts, getWeeklyReviewSummary). Without this index that
-- count read every plan-history row the user ever had (CLAUDE.md rule 3).
-- Additive; rollback is DROP INDEX "PersonalTaskPlanHistory_userId_recordedAt_idx".

-- CreateIndex
CREATE INDEX "PersonalTaskPlanHistory_userId_recordedAt_idx" ON "PersonalTaskPlanHistory"("userId", "recordedAt");
