-- CreateIndex
CREATE INDEX "AdminAuditLog_action_occurredAt_idx" ON "AdminAuditLog"("action", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "AdminAuditLog_prevHash_key" ON "AdminAuditLog"("prevHash");
