-- CreateEnum
CREATE TYPE "BillingInterval" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('CREATED', 'AUTHENTICATED', 'ACTIVE', 'PENDING', 'HALTED', 'CANCELLED', 'COMPLETED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "BillingPaymentStatus" AS ENUM ('CAPTURED', 'FAILED', 'REFUNDED');

-- CreateTable
CREATE TABLE "BillingPlan" (
    "id" TEXT NOT NULL,
    "key" VARCHAR(12) NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "tagline" VARCHAR(160) NOT NULL,
    "highlights" VARCHAR(80)[],
    "isFree" BOOLEAN NOT NULL DEFAULT false,
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "trialDays" INTEGER NOT NULL DEFAULT 0,
    "sortOrder" INTEGER NOT NULL,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "retiredAt" TIMESTAMPTZ(3),
    "createdById" VARCHAR(64),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "BillingPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingPrice" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "interval" "BillingInterval" NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "gatewayPlanId" VARCHAR(64),
    "current" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "replacedAt" TIMESTAMPTZ(3),

    CONSTRAINT "BillingPrice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Subscription" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "priceId" TEXT NOT NULL,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'CREATED',
    "gateway" VARCHAR(12) NOT NULL,
    "gatewaySubscriptionId" VARCHAR(64),
    "scheduled" BOOLEAN NOT NULL DEFAULT false,
    "replacesId" TEXT,
    "startsAt" TIMESTAMPTZ(3),
    "trialEndsAt" TIMESTAMPTZ(3),
    "currentPeriodStart" TIMESTAMPTZ(3),
    "currentPeriodEnd" TIMESTAMPTZ(3),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "cancelledAt" TIMESTAMPTZ(3),
    "endedAt" TIMESTAMPTZ(3),
    "checkoutExpiresAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingPayment" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "subscriptionId" TEXT,
    "gateway" VARCHAR(12) NOT NULL,
    "gatewayPaymentId" VARCHAR(64) NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "status" "BillingPaymentStatus" NOT NULL,
    "method" VARCHAR(24),
    "failureReason" VARCHAR(160),
    "planName" VARCHAR(40) NOT NULL,
    "interval" "BillingInterval" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillingPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingWebhookEvent" (
    "id" VARCHAR(80) NOT NULL,
    "type" VARCHAR(60) NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillingWebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BillingPlan_key_key" ON "BillingPlan"("key");

-- CreateIndex
CREATE INDEX "BillingPlan_sortOrder_idx" ON "BillingPlan"("sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "BillingPlan_one_free_key" ON "BillingPlan"("isFree") WHERE ("isFree");

-- CreateIndex
CREATE UNIQUE INDEX "BillingPrice_gatewayPlanId_key" ON "BillingPrice"("gatewayPlanId");

-- CreateIndex
CREATE INDEX "BillingPrice_planId_interval_idx" ON "BillingPrice"("planId", "interval");

-- CreateIndex
CREATE UNIQUE INDEX "BillingPrice_one_current_key" ON "BillingPrice"("planId", "interval") WHERE ("current");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_gatewaySubscriptionId_key" ON "Subscription"("gatewaySubscriptionId");

-- CreateIndex
CREATE INDEX "Subscription_userId_status_idx" ON "Subscription"("userId", "status");

-- CreateIndex
CREATE INDEX "Subscription_planId_status_idx" ON "Subscription"("planId", "status");

-- CreateIndex
CREATE INDEX "Subscription_status_currentPeriodEnd_idx" ON "Subscription"("status", "currentPeriodEnd");

-- CreateIndex
CREATE INDEX "Subscription_replacesId_idx" ON "Subscription"("replacesId");

-- CreateIndex
CREATE INDEX "Subscription_createdAt_idx" ON "Subscription"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_one_open_per_user_key" ON "Subscription"("userId") WHERE ("status" IN ('CREATED', 'AUTHENTICATED', 'ACTIVE', 'PENDING', 'HALTED') AND NOT "scheduled");

-- CreateIndex
CREATE UNIQUE INDEX "BillingPayment_gatewayPaymentId_key" ON "BillingPayment"("gatewayPaymentId");

-- CreateIndex
CREATE INDEX "BillingPayment_userId_createdAt_idx" ON "BillingPayment"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "BillingPayment_subscriptionId_idx" ON "BillingPayment"("subscriptionId");

-- CreateIndex
CREATE INDEX "BillingPayment_status_createdAt_idx" ON "BillingPayment"("status", "createdAt");

-- CreateIndex
CREATE INDEX "BillingPayment_createdAt_idx" ON "BillingPayment"("createdAt");

-- CreateIndex
CREATE INDEX "BillingWebhookEvent_receivedAt_idx" ON "BillingWebhookEvent"("receivedAt");

-- AddForeignKey
ALTER TABLE "BillingPrice" ADD CONSTRAINT "BillingPrice_planId_fkey" FOREIGN KEY ("planId") REFERENCES "BillingPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_planId_fkey" FOREIGN KEY ("planId") REFERENCES "BillingPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_priceId_fkey" FOREIGN KEY ("priceId") REFERENCES "BillingPrice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "Subscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingPayment" ADD CONSTRAINT "BillingPayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingPayment" ADD CONSTRAINT "BillingPayment_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Rules the database holds itself (billing-model.ts states the same ones for the forms).
ALTER TABLE "BillingPlan" ADD CONSTRAINT "BillingPlan_key_check" CHECK ("key" ~ '^[a-z][a-z0-9-]{1,11}$');
ALTER TABLE "BillingPlan" ADD CONSTRAINT "BillingPlan_trial_check" CHECK ("trialDays" BETWEEN 0 AND 90);
ALTER TABLE "BillingPlan" ADD CONSTRAINT "BillingPlan_highlights_check" CHECK (cardinality("highlights") <= 8);
ALTER TABLE "BillingPlan" ADD CONSTRAINT "BillingPlan_free_check" CHECK (NOT "isFree" OR ("trialDays" = 0 AND "retiredAt" IS NULL AND "available"));
ALTER TABLE "BillingPrice" ADD CONSTRAINT "BillingPrice_amount_check" CHECK ("amountPaise" BETWEEN 0 AND 10000000);
ALTER TABLE "BillingPayment" ADD CONSTRAINT "BillingPayment_amount_check" CHECK ("amountPaise" >= 0);
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_gateway_check" CHECK ("gateway" IN ('razorpay', 'test'));
ALTER TABLE "BillingPayment" ADD CONSTRAINT "BillingPayment_gateway_check" CHECK ("gateway" IN ('razorpay', 'test'));
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_scheduled_check" CHECK (NOT "scheduled" OR "startsAt" IS NOT NULL);

-- The plans the app had in name before they could be bought. Prices are a starting point an admin changes in
-- the console (Subscriptions & Billing → Plans); nobody can pay until a gateway is configured.
INSERT INTO "BillingPlan" ("id", "key", "name", "tagline", "highlights", "isFree", "featured", "trialDays", "sortOrder", "available", "updatedAt") VALUES
  ('plan_free', 'free', 'Free', 'For getting started.', ARRAY['Tasks, goals and habits', 'Michael, your assistant', 'Calendar and daily plan']::VARCHAR(80)[], true, false, 0, 0, true, CURRENT_TIMESTAMP),
  ('plan_plus', 'plus', 'Plus', 'For a full week with Michael.', ARRAY['Everything in Free', 'More time with Michael', 'Focus mode and insights']::VARCHAR(80)[], false, true, 14, 1, true, CURRENT_TIMESTAMP),
  ('plan_pro', 'pro', 'Pro', 'For planning a life, not a list.', ARRAY['Everything in Plus', 'The most time with Michael', 'What-if simulator and knowledge hub']::VARCHAR(80)[], false, false, 14, 2, true, CURRENT_TIMESTAMP);

INSERT INTO "BillingPrice" ("id", "planId", "interval", "amountPaise") VALUES
  ('price_free_monthly', 'plan_free', 'MONTHLY', 0),
  ('price_free_yearly', 'plan_free', 'YEARLY', 0),
  ('price_plus_monthly', 'plan_plus', 'MONTHLY', 29900),
  ('price_plus_yearly', 'plan_plus', 'YEARLY', 299000),
  ('price_pro_monthly', 'plan_pro', 'MONTHLY', 69900),
  ('price_pro_yearly', 'plan_pro', 'YEARLY', 699000);
