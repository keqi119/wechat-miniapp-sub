CREATE TABLE "LuxuryBlindBoxRotationNotice" (
  "id" TEXT PRIMARY KEY,
  "allocationId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "custodyId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "appId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "deadlineAt" TIMESTAMP(3) NOT NULL,
  "exchangeAt" TIMESTAMP(3) NOT NULL,
  "noticeDueAt" TIMESTAMP(3) NOT NULL,
  "candidateFingerprint" TEXT NOT NULL,
  "contentHash" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL,
  "receivedAt" TIMESTAMP(3),
  "timely" BOOLEAN,
  "receiptHash" TEXT,
  "withdrawnAt" TIMESTAMP(3),
  "withdrawalCode" TEXT,
  CONSTRAINT "LBRN_allocation_fkey" FOREIGN KEY ("allocationId","orderId")
    REFERENCES "LuxuryBlindBoxAllocation" ("id","orderId") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "LBRN_custody_fkey" FOREIGN KEY ("custodyId")
    REFERENCES "LuxuryBlindBoxCustody" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "LBRN_scope_check" CHECK ("revision" >= 0 AND "issuedAt" <= "exchangeAt"
    AND "noticeDueAt" = "deadlineAt" - INTERVAL '72 hours'
    AND "candidateFingerprint" ~ '^[a-f0-9]{64}$' AND "contentHash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "LBRN_receipt_check" CHECK (
    ("receivedAt" IS NULL AND "timely" IS NULL AND "receiptHash" IS NULL) OR
    ("receivedAt" IS NOT NULL AND "receivedAt" BETWEEN "issuedAt" AND "exchangeAt" AND
      "timely" IS NOT NULL AND "timely" = ("receivedAt" <= "noticeDueAt" AND "exchangeAt" <= "deadlineAt")
      AND "receiptHash" IS NOT NULL AND "receiptHash" ~ '^[a-f0-9]{64}$')),
  CONSTRAINT "LBRN_withdraw_check" CHECK (
    ("withdrawnAt" IS NULL AND "withdrawalCode" IS NULL) OR
    ("withdrawnAt" IS NOT NULL AND "withdrawnAt" >= COALESCE("receivedAt","issuedAt") AND "withdrawalCode" IS NOT NULL))
);
CREATE UNIQUE INDEX "LBRN_one_open_idx" ON "LuxuryBlindBoxRotationNotice" ("allocationId") WHERE "withdrawnAt" IS NULL;
CREATE INDEX "LBRN_inbox_idx" ON "LuxuryBlindBoxRotationNotice" ("customerId","appId","withdrawnAt","exchangeAt");
CREATE INDEX "LBRN_custody_idx" ON "LuxuryBlindBoxRotationNotice" ("custodyId","issuedAt");
CREATE INDEX "LBRN_history_idx" ON "LuxuryBlindBoxRotationNotice" ("allocationId","revision","issuedAt");
