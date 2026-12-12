-- A nonphysical signed amendment coexists with the outstanding physical return obligation.
-- Each has a separate one-open-command guard; neither can duplicate its own source.
DROP INDEX "OrderChange_one_active";
CREATE UNIQUE INDEX "OrderChange_one_active" ON "OrderChange"("orderId")
 WHERE kind<>'LUXURY_SCENE_AMENDMENT' AND status NOT IN ('APPLIED','CANCELLED','REJECTED');
CREATE UNIQUE INDEX "OrderChange_one_scene_amendment" ON "OrderChange"("orderId")
 WHERE kind='LUXURY_SCENE_AMENDMENT' AND status NOT IN ('APPLIED','CANCELLED','REJECTED');

ALTER TABLE "OrderChange" DROP CONSTRAINT "OrderChange_scene_source_check";
ALTER TABLE "OrderChange" ADD CONSTRAINT "OrderChange_scene_source_check" CHECK (
 ("kind"='LUXURY_SCENE' AND "scenarioId" IS NOT NULL AND "leg" IS NOT NULL AND "leg" IN ('OUTBOUND','RETURN') AND "originalAssignmentId" IS NOT NULL)
 OR ("kind"='LUXURY_SCENE_AMENDMENT' AND "scenarioId" IS NOT NULL AND "leg" IS NULL AND "originalAssignmentId" IS NOT NULL)
 OR ("kind" NOT IN ('LUXURY_SCENE','LUXURY_SCENE_AMENDMENT') AND "scenarioId" IS NULL AND "leg" IS NULL AND "originalAssignmentId" IS NULL)
);

CREATE OR REPLACE FUNCTION guard_luxury_scenario_leg() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND (OLD.kind IN ('LUXURY_SCENE','LUXURY_SCENE_AMENDMENT') OR NEW.kind IN ('LUXURY_SCENE','LUXURY_SCENE_AMENDMENT'))
  AND (OLD.kind,OLD."scenarioId",OLD.leg,OLD."orderId",OLD."customerId",OLD."originalAssignmentId") IS DISTINCT FROM (NEW.kind,NEW."scenarioId",NEW.leg,NEW."orderId",NEW."customerId",NEW."originalAssignmentId") THEN
  RAISE EXCEPTION 'Luxury scenario change scope is immutable' USING ERRCODE='23514';
 END IF;
 IF TG_OP='INSERT' AND NEW.kind='LUXURY_SCENE' AND NEW.leg='RETURN' AND NOT EXISTS (
  SELECT 1 FROM "LuxuryScenarioBooking" b JOIN "OrderChange" c ON c."scenarioId"=b.id
  WHERE b.id=NEW."scenarioId" AND b."returnDisposition"='RESTORE_MAINCAR' AND c.leg='OUTBOUND' AND c.status='APPLIED'
 ) THEN RAISE EXCEPTION 'Luxury return leg requires actual outbound completion' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' AND NEW.kind='LUXURY_SCENE_AMENDMENT' AND NOT EXISTS (
  SELECT 1 FROM "LuxuryScenarioBooking" b JOIN "OrderChange" c ON c."scenarioId"=b.id
  JOIN "Order" o ON o.id=b."orderId"
  JOIN "VehicleAssignment" a ON a.id=NEW."originalAssignmentId" AND a."orderId"=o.id
  WHERE b.id=NEW."scenarioId" AND b."closedAt" IS NULL AND c.kind='LUXURY_SCENE' AND c.leg='OUTBOUND' AND c.status='APPLIED'
   AND a.status='ACTIVE' AND o."currentAssignmentId"=a.id
 ) THEN RAISE EXCEPTION 'Luxury amendment requires actual in-service assignment' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
