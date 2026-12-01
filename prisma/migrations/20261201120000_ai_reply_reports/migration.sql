-- CreateEnum
CREATE TYPE "AiReplyReportReason" AS ENUM ('WRONG', 'OFFENSIVE', 'FALSE_SAVE_CLAIM', 'OTHER');

-- CreateTable
CREATE TABLE "AiReplyReport" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "product" "AiProductContext" NOT NULL,
    "conversationId" VARCHAR(40),
    "reason" "AiReplyReportReason" NOT NULL,
    "note" VARCHAR(1000),
    "reply" TEXT NOT NULL,
    "message" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiReplyReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiReplyReport_userId_createdAt_idx" ON "AiReplyReport"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AiReplyReport_createdAt_idx" ON "AiReplyReport"("createdAt");

-- AddForeignKey
ALTER TABLE "AiReplyReport" ADD CONSTRAINT "AiReplyReport_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
