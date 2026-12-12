ALTER TABLE "VehicleHold" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'ORDER_CHANGE';
ALTER TABLE "VehicleHold" ADD COLUMN "applicationId" TEXT;
ALTER TABLE "VehicleHold" ALTER COLUMN "orderId" DROP NOT NULL;
ALTER TABLE "VehicleHold" ALTER COLUMN "changeId" DROP NOT NULL;
ALTER TABLE "VehicleHold" ALTER COLUMN "quoteId" DROP NOT NULL;
ALTER TABLE "VehicleHold" ALTER COLUMN "expiresAt" DROP NOT NULL;
CREATE UNIQUE INDEX "VehicleHold_applicationId_key" ON "VehicleHold"("applicationId");
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_kind_source_check" CHECK (
 ("kind" = 'ORDER_CHANGE' AND "orderId" IS NOT NULL AND "changeId" IS NOT NULL AND "quoteId" IS NOT NULL AND "expiresAt" IS NOT NULL AND "applicationId" IS NULL)
 OR ("kind" = 'LUXURY_FIRST_VEHICLE' AND "orderId" IS NULL AND "changeId" IS NULL AND "quoteId" IS NULL AND "expiresAt" IS NULL AND "applicationId" IS NOT NULL)
);
