CREATE UNIQUE INDEX "UsageAccount_id_orderId_customerId_key" ON "UsageAccount"("id","orderId","customerId");
CREATE TABLE "UsageQuarterSettlement" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "accountId" TEXT NOT NULL,
 "orderId" TEXT NOT NULL, "customerId" TEXT NOT NULL,
 "quarterSequence" INTEGER NOT NULL CHECK ("quarterSequence" = 1),
 "firstPeriodSequence" INTEGER NOT NULL CHECK ("firstPeriodSequence" = 1),
 "lastPeriodSequence" INTEGER NOT NULL CHECK ("lastPeriodSequence" BETWEEN 1 AND 3),
 "startDate" DATE NOT NULL, "endDate" DATE NOT NULL, "effectiveEndDate" DATE NOT NULL,
 "usedKm" INTEGER NOT NULL CHECK ("usedKm" >= 0),
 "baseUsedKm" INTEGER NOT NULL CHECK ("baseUsedKm" BETWEEN 0 AND 4500),
 "excessKm" INTEGER NOT NULL CHECK ("excessKm" >= 0),
 "excessAmount" INTEGER NOT NULL CHECK ("excessAmount" >= 0),
 "billId" TEXT, "pricingSnapshot" JSONB NOT NULL, "sourceSnapshot" JSONB NOT NULL,
 "sourceHash" TEXT NOT NULL, "settlementKey" TEXT NOT NULL,
 "settledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "UsageQuarterSettlement_amounts_check" CHECK ("usedKm" = "baseUsedKm" + "excessKm"),
 CONSTRAINT "UsageQuarterSettlement_dates_check" CHECK ("startDate" <= "effectiveEndDate" AND "effectiveEndDate" <= "endDate")
);
CREATE UNIQUE INDEX "UsageQuarterSettlement_accountId_quarterSequence_key" ON "UsageQuarterSettlement"("accountId","quarterSequence");
CREATE UNIQUE INDEX "UsageQuarterSettlement_billId_key" ON "UsageQuarterSettlement"("billId");
CREATE INDEX "UsageQuarterSettlement_orderId_idx" ON "UsageQuarterSettlement"("orderId");
ALTER TABLE "UsageQuarterSettlement" ADD CONSTRAINT "UsageQuarterSettlement_account_scope_fkey" FOREIGN KEY ("accountId","orderId","customerId") REFERENCES "UsageAccount"("id","orderId","customerId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UsageQuarterSettlement" ADD CONSTRAINT "UsageQuarterSettlement_billId_fkey" FOREIGN KEY ("billId") REFERENCES "Bill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;