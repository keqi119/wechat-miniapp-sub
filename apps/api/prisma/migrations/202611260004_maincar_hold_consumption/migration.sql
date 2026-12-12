CREATE UNIQUE INDEX "Order_maincar_hold_scope_key" ON "Order"("id","applicationId","vehicleId");
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_maincar_order_scope_fkey"
 FOREIGN KEY ("orderId","applicationId","vehicleId") REFERENCES "Order"("id","applicationId","vehicleId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "VehicleHold" DROP CONSTRAINT "VehicleHold_kind_source_check";
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_kind_source_check" CHECK (
 ("kind"='ORDER_CHANGE' AND "orderId" IS NOT NULL AND "changeId" IS NOT NULL AND "quoteId" IS NOT NULL AND "expiresAt" IS NOT NULL AND "applicationId" IS NULL)
 OR ("kind"='LUXURY_FIRST_VEHICLE' AND "changeId" IS NULL AND "quoteId" IS NULL AND "expiresAt" IS NULL AND "applicationId" IS NOT NULL
 AND (("status"='CONSUMED' AND "orderId" IS NOT NULL) OR ("status"<>'CONSUMED' AND "orderId" IS NULL)))
);
