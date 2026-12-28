-- E-Menu pay-as-you-go edit credit wallet. Existing monthly usage is preserved.
CREATE TABLE IF NOT EXISTS "edit_credit_wallets" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "balance" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "edit_credit_wallets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "edit_credit_wallets_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "edit_credit_wallets_userId_key" ON "edit_credit_wallets"("userId");
ALTER TABLE "billing_payments" ADD COLUMN IF NOT EXISTS "packageCredits" INTEGER NOT NULL DEFAULT 5;
ALTER TABLE "billing_payments" ADD COLUMN IF NOT EXISTS "webhookEventId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "billing_payments_webhookEventId_key" ON "billing_payments"("webhookEventId");
