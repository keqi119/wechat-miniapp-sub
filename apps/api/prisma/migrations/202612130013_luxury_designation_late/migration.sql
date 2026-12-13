CREATE TABLE "LuxuryBlindBoxDesignationLate" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "checkoutId" TEXT NOT NULL,
  "returnId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "billId" TEXT,
  "amountFen" INTEGER NOT NULL,
  "source" JSONB NOT NULL,
  "sourceHash" TEXT NOT NULL,
  "reviewedBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LBDL_checkout_fkey" FOREIGN KEY ("checkoutId","orderId","customerId")
    REFERENCES "LuxuryBlindBoxDesignationCheckout" ("id","orderId","customerId") ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT "LBDL_return_fkey" FOREIGN KEY ("returnId","orderId","customerId")
    REFERENCES "LuxuryBlindBoxDesignationTransfer" ("handoverId","orderId","customerId") ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT "LBDL_bill_fkey" FOREIGN KEY ("billId","orderId","customerId")
    REFERENCES "Bill" ("id","orderId","customerId") ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT "LBDL_amount" CHECK ("amountFen" >= 0 AND (("billId" IS NOT NULL) = ("source"->>'collection'='AUTHORIZED'))),
  CONSTRAINT "LBDL_source" CHECK ("sourceHash" ~ '^[0-9a-f]{64}$' AND jsonb_typeof("source")='object'
    AND "source"->>'kind' IS NOT DISTINCT FROM 'BLIND_BOX_DESIGNATION_LATE'
    AND "source"->>'collection' IS NOT NULL AND "source"->>'collection' IN ('AUTHORIZED','NO_AUTHORITY','EXPIRED','OVER_LIMIT','ZERO')
    AND ("amountFen" = 0) = ("source"->>'collection'='ZERO')
    AND "source"->>'checkoutId' IS NOT DISTINCT FROM "checkoutId"
    AND "source"->>'returnId' IS NOT DISTINCT FROM "returnId"
    AND "source"->>'orderId' IS NOT DISTINCT FROM "orderId"
    AND "source"->>'customerId' IS NOT DISTINCT FROM "customerId"
    AND "source"->>'amountFen' IS NOT DISTINCT FROM "amountFen"::text)
);
CREATE UNIQUE INDEX "LBDL_checkout_unique" ON "LuxuryBlindBoxDesignationLate" ("checkoutId");
CREATE UNIQUE INDEX "LBDL_checkout_key" ON "LuxuryBlindBoxDesignationLate" ("checkoutId","orderId","customerId");
CREATE UNIQUE INDEX "LBDL_return_unique" ON "LuxuryBlindBoxDesignationLate" ("returnId");
CREATE UNIQUE INDEX "LBDL_return_key" ON "LuxuryBlindBoxDesignationLate" ("returnId","orderId","customerId");
CREATE UNIQUE INDEX "LBDL_bill_unique" ON "LuxuryBlindBoxDesignationLate" ("billId");
CREATE UNIQUE INDEX "LBDL_bill_key" ON "LuxuryBlindBoxDesignationLate" ("billId","orderId","customerId");
CREATE INDEX "LBDL_lookup_idx" ON "LuxuryBlindBoxDesignationLate" ("orderId","customerId","createdAt");
