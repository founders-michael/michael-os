-- An announcement carries a dedupe key too ("campaign:<id>"), so nobody's bell can hold the same one twice.
ALTER TABLE "Notification" DROP CONSTRAINT "Notification_dedupe_kind_check";
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_dedupe_kind_check" CHECK (
  ("dedupeKey" IS NOT NULL) = ("kind" IN ('CHECK_IN', 'PROACTIVE_ALERT', 'ANNOUNCEMENT'))
);
