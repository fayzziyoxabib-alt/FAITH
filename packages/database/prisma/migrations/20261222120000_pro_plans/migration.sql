-- Listings taken off sale while their owner's Pro has ended, to put back when it returns.
CREATE TABLE "PlanHold" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlanHold_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PlanHold_kind_targetId_key" ON "PlanHold"("kind", "targetId");
CREATE INDEX "PlanHold_userId_idx" ON "PlanHold"("userId");
ALTER TABLE "PlanHold" ADD CONSTRAINT "PlanHold_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A yearly Pro, and a first month at a lower price for people who never had Pro.
ALTER TABLE "SubscriptionPlan" ADD COLUMN "introMonthlyMinor" BIGINT;
ALTER TABLE "Subscription" ADD COLUMN "intro" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Subscription" ADD COLUMN "remindedAt" TIMESTAMP(3);

-- The founder's prices (2026-12-22), in tiyin: 99,000 soum for the first month, 1,250,000 a year.
UPDATE "SubscriptionPlan" SET "introMonthlyMinor" = 9900000 WHERE "key" = 'pro' AND "currency" = 'UZS';
UPDATE "SubscriptionPlan" SET "yearlyMinor" = 125000000 WHERE "key" = 'pro' AND "currency" = 'UZS' AND "yearlyMinor" IS NULL;
