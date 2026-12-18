BEGIN;
ALTER TABLE "FieldHandoverTask" ALTER COLUMN "assigneeId" DROP NOT NULL;
ALTER TABLE "FieldHandoverTask" DROP CONSTRAINT "FieldHandoverTask_status_check";
ALTER TABLE "FieldHandoverTask" ADD CONSTRAINT "FieldHandoverTask_status_check" CHECK ((
 ("assigneeId" IS NOT NULL AND "status" IN ('ASSIGNED','CANCELLED','COMPLETED'))
 OR ("assigneeId" IS NULL AND "type"='DELIVERY' AND "luxurySegmentId" IS NOT NULL
     AND "status" IN ('AWAITING_ASSIGNMENT','CANCELLED') AND "currentHandoverId" IS NULL
     AND "createdBy"='maincar-orders')
) IS TRUE);
ALTER TABLE "VehicleAssetProfile" ADD COLUMN "interiorColor" TEXT;
COMMIT;
