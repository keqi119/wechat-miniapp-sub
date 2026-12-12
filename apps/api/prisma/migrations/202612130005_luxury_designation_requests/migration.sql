CREATE TABLE "LuxuryBlindBoxDesignation" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "orderId" TEXT NOT NULL,
 "customerId" TEXT NOT NULL,
 "appId" TEXT NOT NULL,
 "custodyId" TEXT NOT NULL,
 "contractId" TEXT NOT NULL,
 "modelId" TEXT NOT NULL,
 "startsAt" TIMESTAMP(3) NOT NULL,
 "endsAt" TIMESTAMP(3) NOT NULL,
 "status" TEXT NOT NULL DEFAULT 'REQUESTED',
 "revision" INTEGER NOT NULL DEFAULT 0,
 "source" JSONB NOT NULL,
 "sourceHash" TEXT NOT NULL,
 "requestHash" TEXT NOT NULL,
 "idempotencyKey" TEXT NOT NULL,
 "closedAt" TIMESTAMP(3),
 "closedBy" TEXT,
 "closeReason" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "LBDR_custody_fkey" FOREIGN KEY ("custodyId","orderId","customerId")
  REFERENCES "LuxuryBlindBoxCustody" ("id","orderId","customerId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT "LBDR_window" CHECK (("endsAt"-"startsAt") BETWEEN INTERVAL '3 days' AND INTERVAL '14 days'
  AND MOD(EXTRACT(EPOCH FROM ("endsAt"-"startsAt")),86400)=0),
 CONSTRAINT "LBDR_status" CHECK (("status"='REQUESTED' AND "closedAt" IS NULL AND "revision"=0) OR
  ("status" IN ('DECLINED','CANCELLED','EXPIRED','CLOSED') AND "closedAt" IS NOT NULL AND "revision">0)),
 CONSTRAINT "LBDR_source" CHECK (jsonb_typeof("source")='object'
  AND "source"->>'kind' IS NOT DISTINCT FROM 'R4_DESIGNATION_REQUEST'
  AND "source"->>'orderId' IS NOT DISTINCT FROM "orderId"
  AND "source"->>'custodyId' IS NOT DISTINCT FROM "custodyId"
  AND "source"->>'modelId' IS NOT DISTINCT FROM "modelId"
  AND "sourceHash" ~ '^[a-f0-9]{64}$' AND "requestHash" ~ '^[a-f0-9]{64}$')
);
CREATE UNIQUE INDEX "LBDR_command_key" ON "LuxuryBlindBoxDesignation" ("customerId","appId","idempotencyKey");
CREATE UNIQUE INDEX "LBDR_source_key" ON "LuxuryBlindBoxDesignation" ("id","orderId","customerId");
CREATE UNIQUE INDEX "LBDR_one_pending" ON "LuxuryBlindBoxDesignation" ("orderId") WHERE "status"='REQUESTED';
CREATE INDEX "LBDR_list_idx" ON "LuxuryBlindBoxDesignation" ("orderId","customerId","createdAt");
CREATE INDEX "LBDR_due_idx" ON "LuxuryBlindBoxDesignation" ("status","startsAt");
