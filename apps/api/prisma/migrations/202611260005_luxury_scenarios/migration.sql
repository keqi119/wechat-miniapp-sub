-- AlterTable
ALTER TABLE "OrderChange" ADD COLUMN     "leg" TEXT,
ADD COLUMN     "originalAssignmentId" TEXT,
ADD COLUMN     "scenarioId" TEXT;

-- AlterTable
ALTER TABLE "VehicleHold" ADD COLUMN     "capacityRole" TEXT,
ADD COLUMN     "scenarioId" TEXT;

-- CreateTable
CREATE TABLE "LuxuryScenarioBooking" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "workOrderId" TEXT,
    "sceneOfferVersionId" TEXT NOT NULL,
    "mainCarSnapshotHash" TEXT NOT NULL,
    "mainCarSnapshotJson" JSONB NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "address" TEXT NOT NULL,
    "returnDisposition" TEXT NOT NULL,
    "serviceEndAt" TIMESTAMP(3) NOT NULL,
    "termsSourceId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "confirmedOutboundQuoteId" TEXT,
    "confirmedOutboundQuoteHash" TEXT,
    "finalHandoverId" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LuxuryScenarioBooking_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryScenarioBooking_confirmedOutboundQuoteId_key" ON "LuxuryScenarioBooking"("confirmedOutboundQuoteId");

-- CreateIndex
CREATE INDEX "LuxuryScenarioBooking_customerId_createdAt_idx" ON "LuxuryScenarioBooking"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "LuxuryScenarioBooking_orderId_closedAt_idx" ON "LuxuryScenarioBooking"("orderId", "closedAt");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryScenarioBooking_id_orderId_customerId_key" ON "LuxuryScenarioBooking"("id", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryScenarioBooking_id_orderId_key" ON "LuxuryScenarioBooking"("id", "orderId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryScenarioBooking_confirmedOutboundQuoteId_confirmedOut_key" ON "LuxuryScenarioBooking"("confirmedOutboundQuoteId", "confirmedOutboundQuoteHash");

-- CreateIndex
CREATE UNIQUE INDEX "OrderChange_scenarioId_leg_key" ON "OrderChange"("scenarioId", "leg");

-- CreateIndex
CREATE UNIQUE INDEX "OrderChange_id_scenarioId_orderId_key" ON "OrderChange"("id", "scenarioId", "orderId");

-- CreateIndex
CREATE UNIQUE INDEX "DelayQuote_id_commercialHash_key" ON "DelayQuote"("id", "commercialHash");

-- CreateIndex
CREATE UNIQUE INDEX "VehicleAssignment_id_orderId_customerId_key" ON "VehicleAssignment"("id", "orderId", "customerId");

-- AddForeignKey
ALTER TABLE "OrderChange" ADD CONSTRAINT "OrderChange_scenarioId_orderId_customerId_fkey" FOREIGN KEY ("scenarioId", "orderId", "customerId") REFERENCES "LuxuryScenarioBooking"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderChange" ADD CONSTRAINT "OrderChange_originalAssignmentId_orderId_customerId_fkey" FOREIGN KEY ("originalAssignmentId", "orderId", "customerId") REFERENCES "VehicleAssignment"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_scenarioId_orderId_fkey" FOREIGN KEY ("scenarioId", "orderId") REFERENCES "LuxuryScenarioBooking"("id", "orderId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_changeId_scenarioId_orderId_fkey" FOREIGN KEY ("changeId", "scenarioId", "orderId") REFERENCES "OrderChange"("id", "scenarioId", "orderId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_quoteId_changeId_fkey" FOREIGN KEY ("quoteId", "changeId") REFERENCES "DelayQuote"("id", "changeId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryScenarioBooking" ADD CONSTRAINT "LuxuryScenarioBooking_orderId_customerId_fkey" FOREIGN KEY ("orderId", "customerId") REFERENCES "Order"("id", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryScenarioBooking" ADD CONSTRAINT "LuxuryScenarioBooking_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "AssetWorkOrder"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryScenarioBooking" ADD CONSTRAINT "LuxuryScenarioBooking_sceneOfferVersionId_fkey" FOREIGN KEY ("sceneOfferVersionId") REFERENCES "MainCarOfferVersion"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryScenarioBooking" ADD CONSTRAINT "LuxuryScenarioBooking_confirmedOutboundQuoteId_confirmedOu_fkey" FOREIGN KEY ("confirmedOutboundQuoteId", "confirmedOutboundQuoteHash") REFERENCES "DelayQuote"("id", "commercialHash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryScenarioBooking" ADD CONSTRAINT "LuxuryScenarioBooking_finalHandoverId_fkey" FOREIGN KEY ("finalHandoverId") REFERENCES "Handover"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Existing ordinary holds retain their source requirements. Scene holds become
-- non-expiring only after customer acceptance; the two roles remain exclusive.
ALTER TABLE "VehicleHold" DROP CONSTRAINT "VehicleHold_kind_source_check";
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_kind_source_check" CHECK (
 ("kind"='ORDER_CHANGE' AND "orderId" IS NOT NULL AND "changeId" IS NOT NULL AND "quoteId" IS NOT NULL AND "expiresAt" IS NOT NULL AND "applicationId" IS NULL AND "scenarioId" IS NULL AND "capacityRole" IS NULL)
 OR ("kind"='LUXURY_FIRST_VEHICLE' AND "changeId" IS NULL AND "quoteId" IS NULL AND "expiresAt" IS NULL AND "applicationId" IS NOT NULL AND "scenarioId" IS NULL AND "capacityRole" IS NULL
 AND (("status"='CONSUMED' AND "orderId" IS NOT NULL) OR ("status"<>'CONSUMED' AND "orderId" IS NULL)))
 OR ("kind"='LUXURY_SCENE' AND "orderId" IS NOT NULL AND "scenarioId" IS NOT NULL AND "changeId" IS NOT NULL AND "quoteId" IS NOT NULL AND "applicationId" IS NULL AND "capacityRole" IN ('OUTBOUND','RETURN'))
);
CREATE UNIQUE INDEX "VehicleHold_scenario_role_active" ON "VehicleHold"("scenarioId","capacityRole") WHERE "status"='HELD' AND "scenarioId" IS NOT NULL;
ALTER TABLE "OrderChange" ADD CONSTRAINT "OrderChange_scene_source_check" CHECK (
 ("kind"='LUXURY_SCENE' AND "scenarioId" IS NOT NULL AND "leg" IN ('OUTBOUND','RETURN') AND "originalAssignmentId" IS NOT NULL)
 OR ("kind"<>'LUXURY_SCENE' AND "scenarioId" IS NULL AND "leg" IS NULL AND "originalAssignmentId" IS NULL)
);
ALTER TABLE "LuxuryScenarioBooking" ADD CONSTRAINT "LuxuryScenarioBooking_source_check" CHECK (
 (("reason"='CUSTOMER_SCENE' AND "workOrderId" IS NULL) OR ("reason"='PROVIDER_REPLACEMENT' AND "workOrderId" IS NOT NULL))
 AND "revision">=0 AND "endAt">"startAt" AND "endAt"<="serviceEndAt"
 AND (("returnDisposition"='RESTORE_MAINCAR' AND "endAt"<"serviceEndAt") OR ("returnDisposition"='END_SUBSCRIPTION' AND "endAt"="serviceEndAt"))
 AND (("confirmedOutboundQuoteId" IS NULL AND "confirmedOutboundQuoteHash" IS NULL) OR ("confirmedOutboundQuoteId" IS NOT NULL AND "confirmedOutboundQuoteHash" IS NOT NULL))
);
CREATE FUNCTION guard_luxury_scenario_booking() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND (OLD."orderId",OLD."customerId",OLD."reason",OLD."workOrderId",OLD."mainCarSnapshotHash",OLD."mainCarSnapshotJson") IS DISTINCT FROM (NEW."orderId",NEW."customerId",NEW."reason",NEW."workOrderId",NEW."mainCarSnapshotHash",NEW."mainCarSnapshotJson") THEN
  RAISE EXCEPTION 'Luxury scenario original scope and promise are immutable' USING ERRCODE='23514';
 END IF;
 IF TG_OP='UPDATE' AND OLD."confirmedOutboundQuoteId" IS NOT NULL AND (OLD."confirmedOutboundQuoteId",OLD."confirmedOutboundQuoteHash") IS DISTINCT FROM (NEW."confirmedOutboundQuoteId",NEW."confirmedOutboundQuoteHash") THEN
  RAISE EXCEPTION 'Luxury scenario original confirmed outbound source is immutable' USING ERRCODE='23514';
 END IF;
 IF NEW."confirmedOutboundQuoteId" IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM "DelayQuote" q JOIN "OrderChange" c ON c.id=q."changeId"
  WHERE q.id=NEW."confirmedOutboundQuoteId" AND q."commercialHash"=NEW."confirmedOutboundQuoteHash" AND c."scenarioId"=NEW.id AND c."orderId"=NEW."orderId" AND c."customerId"=NEW."customerId" AND c.kind='LUXURY_SCENE' AND c.leg='OUTBOUND'
 ) THEN RAISE EXCEPTION 'Luxury scenario outbound source scope mismatch' USING ERRCODE='23514'; END IF;
 IF NEW."finalHandoverId" IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM "Handover" h WHERE h.id=NEW."finalHandoverId" AND h."orderId"=NEW."orderId" AND h."customerId"=NEW."customerId" AND h.type='RETURN' AND h."changeId" IS NULL
 ) THEN RAISE EXCEPTION 'Luxury scenario final return scope mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "LuxuryScenarioBooking_source_guard" BEFORE INSERT OR UPDATE ON "LuxuryScenarioBooking" FOR EACH ROW EXECUTE FUNCTION guard_luxury_scenario_booking();
CREATE FUNCTION guard_luxury_scenario_leg() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.kind='LUXURY_SCENE' AND (OLD.kind,OLD."scenarioId",OLD.leg,OLD."orderId",OLD."customerId",OLD."originalAssignmentId") IS DISTINCT FROM (NEW.kind,NEW."scenarioId",NEW.leg,NEW."orderId",NEW."customerId",NEW."originalAssignmentId") THEN
  RAISE EXCEPTION 'Luxury scenario leg scope is immutable' USING ERRCODE='23514';
 END IF;
 IF TG_OP='INSERT' AND NEW.kind='LUXURY_SCENE' AND NEW.leg='RETURN' AND NOT EXISTS (
  SELECT 1 FROM "LuxuryScenarioBooking" b JOIN "OrderChange" c ON c."scenarioId"=b.id
  WHERE b.id=NEW."scenarioId" AND b."returnDisposition"='RESTORE_MAINCAR' AND c.leg='OUTBOUND' AND c.status='APPLIED'
 ) THEN RAISE EXCEPTION 'Luxury return leg requires actual outbound completion' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "OrderChange_scene_source_guard" BEFORE INSERT OR UPDATE ON "OrderChange" FOR EACH ROW EXECUTE FUNCTION guard_luxury_scenario_leg();
