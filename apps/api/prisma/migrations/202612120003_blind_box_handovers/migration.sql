ALTER TABLE "Handover" ADD COLUMN "blindBoxAllocationId" TEXT, ADD COLUMN "blindBoxLeg" TEXT,
 ADD COLUMN "blindBoxRequestKey" TEXT, ADD COLUMN "blindBoxRequestHash" TEXT,
 ADD FOREIGN KEY ("blindBoxAllocationId","orderId") REFERENCES "LuxuryBlindBoxAllocation" ("id","orderId") ON UPDATE RESTRICT ON DELETE RESTRICT,
 ADD CHECK (("blindBoxAllocationId" IS NULL AND "blindBoxLeg" IS NULL AND "blindBoxRequestHash" IS NULL AND "blindBoxRequestKey" IS NULL) OR
 ("blindBoxAllocationId" IS NOT NULL AND "blindBoxLeg" IS NOT NULL AND "blindBoxRequestHash" IS NOT NULL AND "blindBoxRequestKey" IS NOT NULL AND
 (("blindBoxLeg"='DELIVERY' AND "type" IN ('DELIVERY','SWAP_DELIVERY')) OR ("blindBoxLeg" IN ('ROTATION_RETURN','SEGMENT_RETURN') AND "type"='RETURN'))));
CREATE UNIQUE INDEX "Handover_blind_box_request_key" ON "Handover" ("orderId","blindBoxRequestKey") WHERE "blindBoxRequestKey" IS NOT NULL;
CREATE UNIQUE INDEX "Handover_blind_box_actual_side" ON "Handover" ("blindBoxAllocationId","type") WHERE "blindBoxAllocationId" IS NOT NULL AND "status"<>'SUPERSEDED';
