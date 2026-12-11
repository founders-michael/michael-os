-- PR 3, LifestyleOS advanced intelligence: the CHECKs that name enum values added by the previous migration
-- (Postgres cannot use a new enum value in the transaction that added it).

-- Per kind, exactly its two records and the owner column. With the composite foreign keys (MATCH SIMPLE, so
-- userId must be non-null for them to bind) this makes a link between two users' records impossible.
ALTER TABLE "EntityRelationship" DROP CONSTRAINT "EntityRelationship_kind_records_check";
ALTER TABLE "EntityRelationship" ADD CONSTRAINT "EntityRelationship_kind_records_check" CHECK (
  "userId" IS NOT NULL AND (
    ("kind" = 'TASK_SUPPORTS_GOAL'
      AND "taskId" IS NOT NULL AND "goalId" IS NOT NULL
      AND "knowledgeEntryId" IS NULL AND "lifeProjectId" IS NULL AND "lifeAreaId" IS NULL)
    OR ("kind" = 'KNOWLEDGE_ABOUT_GOAL'
      AND "knowledgeEntryId" IS NOT NULL AND "goalId" IS NOT NULL
      AND "taskId" IS NULL AND "lifeProjectId" IS NULL AND "lifeAreaId" IS NULL)
    OR ("kind" = 'KNOWLEDGE_ABOUT_PROJECT'
      AND "knowledgeEntryId" IS NOT NULL AND "lifeProjectId" IS NOT NULL
      AND "taskId" IS NULL AND "goalId" IS NULL AND "lifeAreaId" IS NULL)
    OR ("kind" = 'KNOWLEDGE_ABOUT_TASK'
      AND "knowledgeEntryId" IS NOT NULL AND "taskId" IS NOT NULL
      AND "goalId" IS NULL AND "lifeProjectId" IS NULL AND "lifeAreaId" IS NULL)
    OR ("kind" = 'KNOWLEDGE_ABOUT_AREA'
      AND "knowledgeEntryId" IS NOT NULL AND "lifeAreaId" IS NOT NULL
      AND "taskId" IS NULL AND "goalId" IS NULL AND "lifeProjectId" IS NULL)
  )
);

-- Only check-ins and proactive alerts carry a dedupe key.
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_dedupe_kind_check" CHECK (
  "dedupeKey" IS NULL OR "kind" IN ('CHECK_IN', 'PROACTIVE_ALERT')
);
