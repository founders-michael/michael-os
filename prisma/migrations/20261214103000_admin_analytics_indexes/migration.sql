-- CreateIndex
CREATE INDEX "AiConversationMessage_createdAt_idx" ON "AiConversationMessage"("createdAt");

-- CreateIndex
CREATE INDEX "AiToolAuditEvent_recordedAt_idx" ON "AiToolAuditEvent"("recordedAt");

-- CreateIndex
CREATE INDEX "CaptureItem_createdAt_idx" ON "CaptureItem"("createdAt");

-- CreateIndex
CREATE INDEX "FocusSession_startedAt_idx" ON "FocusSession"("startedAt");

-- CreateIndex
CREATE INDEX "HabitCheckIn_createdAt_idx" ON "HabitCheckIn"("createdAt");

-- CreateIndex
CREATE INDEX "TaskStatusHistory_changedAt_idx" ON "TaskStatusHistory"("changedAt");

-- CreateIndex
CREATE INDEX "session_createdAt_idx" ON "session"("createdAt");

-- CreateIndex
CREATE INDEX "session_updatedAt_idx" ON "session"("updatedAt");

-- CreateIndex
CREATE INDEX "user_createdAt_idx" ON "user"("createdAt");

