CREATE UNIQUE INDEX "LBBC_settlement_source_key" ON "LuxuryBlindBoxCustody" ("id","orderId","customerId");

CREATE TABLE "LuxuryBlindBoxRotationSettlement" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "custodyId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "billId" TEXT,
  "amount" INTEGER NOT NULL,
  "source" JSONB NOT NULL,
  "sourceHash" TEXT NOT NULL,
  "reviewedBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LBRS_custody_fkey" FOREIGN KEY ("custodyId","orderId","customerId")
    REFERENCES "LuxuryBlindBoxCustody" ("id","orderId","customerId") ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT "LBRS_bill_fkey" FOREIGN KEY ("billId","orderId","customerId")
    REFERENCES "Bill" ("id","orderId","customerId") ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT "LBRS_amount_bill" CHECK (("amount" = 0 AND "billId" IS NULL) OR ("amount" > 0 AND "billId" IS NOT NULL)),
  CONSTRAINT "LBRS_source" CHECK ("sourceHash" ~ '^[0-9a-f]{64}$' AND jsonb_typeof("source")='object'
    AND "source"->>'kind' IS NOT DISTINCT FROM 'BLIND_BOX_ROTATION_OVERDUE'
    AND "source"->>'custodyId' IS NOT DISTINCT FROM "custodyId"
    AND "source"->>'orderId' IS NOT DISTINCT FROM "orderId"
    AND "source"->>'customerId' IS NOT DISTINCT FROM "customerId"
    AND "source"->>'amountFen' IS NOT DISTINCT FROM "amount"::text)
);
CREATE UNIQUE INDEX "LuxuryBlindBoxRotationSettlement_custodyId_key" ON "LuxuryBlindBoxRotationSettlement" ("custodyId");
CREATE UNIQUE INDEX "LuxuryBlindBoxRotationSettlement_billId_key" ON "LuxuryBlindBoxRotationSettlement" ("billId");
CREATE UNIQUE INDEX "LBRS_custody_key" ON "LuxuryBlindBoxRotationSettlement" ("custodyId","orderId","customerId");
CREATE UNIQUE INDEX "LBRS_bill_key" ON "LuxuryBlindBoxRotationSettlement" ("billId","orderId","customerId");
CREATE INDEX "LBRS_lookup_idx" ON "LuxuryBlindBoxRotationSettlement" ("orderId","customerId","createdAt");
