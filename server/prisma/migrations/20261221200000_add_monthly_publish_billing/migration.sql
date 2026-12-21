CREATE TABLE IF NOT EXISTS "monthly_usage" ("id" TEXT NOT NULL,"userId" TEXT NOT NULL,"month" TEXT NOT NULL,"freePublishes" INTEGER NOT NULL DEFAULT 0,"paid" BOOLEAN NOT NULL DEFAULT false,"paidAt" TIMESTAMP(3),"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,CONSTRAINT "monthly_usage_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX IF NOT EXISTS "monthly_usage_userId_month_key" ON "monthly_usage"("userId","month");
CREATE INDEX IF NOT EXISTS "monthly_usage_month_idx" ON "monthly_usage"("month");
CREATE TABLE IF NOT EXISTS "billing_payments" ("id" TEXT NOT NULL,"userId" TEXT NOT NULL,"month" TEXT NOT NULL,"amount" INTEGER NOT NULL DEFAULT 4900,"currency" TEXT NOT NULL DEFAULT 'INR',"razorpayOrderId" TEXT NOT NULL,"razorpayPaymentId" TEXT,"status" TEXT NOT NULL DEFAULT 'CREATED',"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,CONSTRAINT "billing_payments_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX IF NOT EXISTS "billing_payments_razorpayOrderId_key" ON "billing_payments"("razorpayOrderId");
CREATE UNIQUE INDEX IF NOT EXISTS "billing_payments_razorpayPaymentId_key" ON "billing_payments"("razorpayPaymentId");
CREATE INDEX IF NOT EXISTS "billing_payments_userId_month_idx" ON "billing_payments"("userId","month");
ALTER TABLE "menus" ADD COLUMN IF NOT EXISTS "publishedSnapshot" JSONB;