CREATE TABLE "LuxuryVehicleSupply" (
    "vehicleId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "excluded" BOOLEAN NOT NULL,
    "reason" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LuxuryVehicleSupply_pkey" PRIMARY KEY ("vehicleId"),
    CONSTRAINT "LuxuryVehicleSupply_revision" CHECK ("revision" > 0),
    CONSTRAINT "LuxuryVehicleSupply_reason" CHECK (char_length(btrim("reason")) BETWEEN 1 AND 300),
    CONSTRAINT "LuxuryVehicleSupply_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
