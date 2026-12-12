-- DropForeignKey
ALTER TABLE "VehicleHold" DROP CONSTRAINT "VehicleHold_maincar_order_scope_fkey";

-- CreateIndex
CREATE UNIQUE INDEX "Application_maincar_initial_vehicle_key" ON "Application"("id", "vehicleId");

-- CreateIndex
CREATE UNIQUE INDEX "Order_maincar_application_scope_key" ON "Order"("id", "applicationId");

-- AddForeignKey
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_maincar_order_scope_fkey" FOREIGN KEY ("orderId", "applicationId") REFERENCES "Order"("id", "applicationId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_application_vehicle_scope_fkey" FOREIGN KEY ("applicationId", "vehicleId") REFERENCES "Application"("id", "vehicleId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- SQL CHECK accepts UNKNOWN: scene discriminators must explicitly reject NULL.
ALTER TABLE "OrderChange" ADD CONSTRAINT "OrderChange_scene_leg_required" CHECK ("kind"<>'LUXURY_SCENE' OR "leg" IS NOT NULL);
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_scene_role_required" CHECK ("kind"<>'LUXURY_SCENE' OR "capacityRole" IS NOT NULL);
