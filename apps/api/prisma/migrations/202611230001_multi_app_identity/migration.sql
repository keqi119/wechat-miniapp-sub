-- Additive migration: legacy identities/sessions/payments retain their original
-- null scope. Application code resolves null only to the configured legacy app;
-- no deployment-specific AppID or historical customer data is guessed here.
CREATE TABLE "WechatIdentity" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "appId" TEXT NOT NULL,
  "openId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WechatIdentity_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WechatIdentity_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "WechatIdentity_appId_openId_key" ON "WechatIdentity"("appId","openId");
CREATE UNIQUE INDEX "WechatIdentity_customerId_appId_key" ON "WechatIdentity"("customerId","appId");
ALTER TABLE "CustomerSession" ADD COLUMN "appId" TEXT;
ALTER TABLE "Payment" ADD COLUMN "appId" TEXT, ADD COLUMN "merchantId" TEXT, ADD COLUMN "payerOpenId" TEXT;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_identity_snapshot_complete" CHECK (
  ("appId" IS NULL AND "merchantId" IS NULL AND "payerOpenId" IS NULL) OR
  (length("appId") > 0 AND length("merchantId") > 0 AND length("payerOpenId") > 0
   AND "appId" IS NOT NULL AND "merchantId" IS NOT NULL AND "payerOpenId" IS NOT NULL)
);
