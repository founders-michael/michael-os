-- Volume per period for the console, and the retention clean-up of read notifications.
CREATE INDEX "Notification_createdAt_idx" ON "Notification"("createdAt");
CREATE INDEX "Notification_readAt_idx" ON "Notification"("readAt");
-- The same check already existed as "FeatureFlag_rolloutPercent_check".
ALTER TABLE "FeatureFlag" DROP CONSTRAINT "FeatureFlag_rollout_check";
