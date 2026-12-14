-- The key is allowed for these kinds, not required: a test an admin sends to themself carries none.
ALTER TABLE "Notification" DROP CONSTRAINT "Notification_dedupe_kind_check";
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_dedupe_kind_check" CHECK (
  "dedupeKey" IS NULL OR "kind" IN ('CHECK_IN', 'PROACTIVE_ALERT', 'ANNOUNCEMENT')
);
