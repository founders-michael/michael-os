-- DropIndex
DROP INDEX "Subscription_one_open_per_user_key";

-- DropIndex
DROP INDEX "Subscription_one_scheduled_per_user_key";

-- CreateIndex
CREATE INDEX "Subscription_cancelledAt_idx" ON "Subscription"("cancelledAt");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_one_open_per_user_key" ON "Subscription"("userId") WHERE ("status" IN ('AUTHENTICATED', 'ACTIVE', 'PENDING', 'HALTED') AND NOT "scheduled");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_one_scheduled_per_user_key" ON "Subscription"("userId") WHERE ("status" IN ('AUTHENTICATED', 'ACTIVE', 'PENDING', 'HALTED') AND "scheduled");

