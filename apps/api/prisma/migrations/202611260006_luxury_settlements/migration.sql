-- CreateTable
CREATE TABLE "LuxuryFulfillmentCase" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LuxuryFulfillmentCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LuxuryExceptionFact" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "sourceJson" JSONB NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LuxuryExceptionFact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LuxurySettlement" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "factRevision" INTEGER NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "sourceJson" JSONB NOT NULL,
    "calculationJson" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PROPOSED',
    "createdBy" TEXT NOT NULL,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "customerResponse" TEXT,
    "customerRespondedAt" TIMESTAMP(3),
    "disputedLineKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "confirmedAt" TIMESTAMP(3),
    "executedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LuxurySettlement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryFulfillmentCase_bookingId_key" ON "LuxuryFulfillmentCase"("bookingId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryFulfillmentCase_bookingId_orderId_customerId_key" ON "LuxuryFulfillmentCase"("bookingId", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryFulfillmentCase_id_orderId_customerId_key" ON "LuxuryFulfillmentCase"("id", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryExceptionFact_caseId_revision_key" ON "LuxuryExceptionFact"("caseId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryExceptionFact_caseId_sourceHash_key" ON "LuxuryExceptionFact"("caseId", "sourceHash");

-- CreateIndex
CREATE INDEX "LuxurySettlement_orderId_status_idx" ON "LuxurySettlement"("orderId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySettlement_caseId_sourceHash_key" ON "LuxurySettlement"("caseId", "sourceHash");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySettlement_id_orderId_customerId_key" ON "LuxurySettlement"("id", "orderId", "customerId");

-- AddForeignKey
ALTER TABLE "LuxuryFulfillmentCase" ADD CONSTRAINT "LuxuryFulfillmentCase_bookingId_orderId_customerId_fkey" FOREIGN KEY ("bookingId", "orderId", "customerId") REFERENCES "LuxuryScenarioBooking"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryExceptionFact" ADD CONSTRAINT "LuxuryExceptionFact_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "LuxuryFulfillmentCase"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxurySettlement" ADD CONSTRAINT "LuxurySettlement_caseId_orderId_customerId_fkey" FOREIGN KEY ("caseId", "orderId", "customerId") REFERENCES "LuxuryFulfillmentCase"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "LuxuryFulfillmentCase" ADD CONSTRAINT "LuxuryFulfillmentCase_revision_check" CHECK ("revision">=0);
ALTER TABLE "LuxuryExceptionFact" ADD CONSTRAINT "LuxuryExceptionFact_revision_check" CHECK ("revision">0 AND length("sourceHash")=64);
ALTER TABLE "LuxurySettlement" ADD CONSTRAINT "LuxurySettlement_state_check" CHECK (
 "revision">=0 AND "factRevision">=0 AND length("sourceHash")=64
 AND "status" IN ('PROPOSED','REVIEWED','CUSTOMER_CONFIRMED','EXECUTED','INVALIDATED')
 AND ("customerResponse" IS NULL OR "customerResponse" IN ('ACCEPTED','DISPUTED'))
 AND (("reviewedBy" IS NULL AND "reviewedAt" IS NULL) OR ("reviewedBy" IS NOT NULL AND "reviewedAt" IS NOT NULL))
 AND (("customerResponse" IS NULL AND "customerRespondedAt" IS NULL) OR ("customerResponse" IS NOT NULL AND "customerRespondedAt" IS NOT NULL))
 AND ("status"<>'EXECUTED' OR ("executedAt" IS NOT NULL AND "confirmedAt" IS NOT NULL AND "reviewedAt" IS NOT NULL AND "customerRespondedAt" IS NOT NULL))
);
CREATE FUNCTION guard_luxury_exception_fact() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Luxury exception facts are append-only; use a referenced correction' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER "LuxuryExceptionFact_immutable" BEFORE UPDATE OR DELETE ON "LuxuryExceptionFact" FOR EACH ROW EXECUTE FUNCTION guard_luxury_exception_fact();
CREATE FUNCTION guard_luxury_settlement_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (OLD."caseId",OLD."orderId",OLD."customerId",OLD."factRevision",OLD."sourceHash",OLD."sourceJson",OLD."calculationJson",OLD."createdBy",OLD."createdAt") IS DISTINCT FROM (NEW."caseId",NEW."orderId",NEW."customerId",NEW."factRevision",NEW."sourceHash",NEW."sourceJson",NEW."calculationJson",NEW."createdBy",NEW."createdAt") THEN
  RAISE EXCEPTION 'Luxury settlement proposal source is immutable' USING ERRCODE='23514';
 END IF;
 IF OLD."executedAt" IS NOT NULL AND (OLD."executedAt",OLD.status) IS DISTINCT FROM (NEW."executedAt",NEW.status) THEN
  RAISE EXCEPTION 'Executed luxury settlements require a new correction source' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "LuxurySettlement_immutable_source" BEFORE UPDATE ON "LuxurySettlement" FOR EACH ROW EXECUTE FUNCTION guard_luxury_settlement_source();
