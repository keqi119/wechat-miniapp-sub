CREATE TYPE "VehiclePowertrainType" AS ENUM ('FUEL', 'RANGE_EXTENDED', 'PURE_ELECTRIC');

-- Existing vehicles remain unclassified; no inference or historical rewrite.
ALTER TABLE "Vehicle" ADD COLUMN "powertrainType" "VehiclePowertrainType";
