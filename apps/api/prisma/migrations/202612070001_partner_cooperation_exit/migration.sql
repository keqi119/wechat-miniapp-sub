ALTER TABLE "PartnerAgreementVehicle" ADD COLUMN "releasedAt" TIMESTAMP(3);

CREATE TABLE "PartnerCooperationExit" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "agreementId" TEXT NOT NULL,
  "agreementVersionId" TEXT NOT NULL,
  "vehicleId" TEXT,
  "scopeKey" TEXT NOT NULL,
  "releasedAt" TIMESTAMP(3) NOT NULL,
  "actorId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  CONSTRAINT "PartnerCooperationExit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PartnerCooperationExit_agreementId_scopeKey_key"
  ON "PartnerCooperationExit"("agreementId", "scopeKey");
CREATE INDEX "PartnerCooperationExit_ownerId_agreementId_idx"
  ON "PartnerCooperationExit"("ownerId", "agreementId");
