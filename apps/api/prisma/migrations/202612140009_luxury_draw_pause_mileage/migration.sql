-- Keep the signed price snapshot and its calendar unchanged. Attach the
-- operator-approved B08 source to just the last shortened service month.
ALTER TABLE "UsagePeriod" ADD COLUMN "drawPauseEventId" TEXT,
 ADD COLUMN "drawPauseAt" TIMESTAMP(3),
 ADD COLUMN "drawPauseAllowanceKm" INTEGER;
ALTER TABLE "UsagePeriod" ADD CONSTRAINT "UsagePeriod_drawPause_fkey"
 FOREIGN KEY ("drawPauseEventId") REFERENCES "LuxuryBlindBoxPauseEvent"("id")
 ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE UNIQUE INDEX "UsagePeriod_drawPause_key" ON "UsagePeriod"("drawPauseEventId");
ALTER TABLE "UsagePeriod" ADD CONSTRAINT "UsagePeriod_drawPause_all"
 CHECK (("drawPauseEventId" IS NULL AND "drawPauseAt" IS NULL AND "drawPauseAllowanceKm" IS NULL) OR
 ("drawPauseEventId" IS NOT NULL AND "drawPauseAt" IS NOT NULL AND "drawPauseAllowanceKm" IS NOT NULL AND
  "drawPauseAllowanceKm">0 AND "status" IN ('READY','SETTLED') AND "endReadingKm" IS NOT NULL));

CREATE FUNCTION "validateUsagePeriodDrawPause"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD."drawPauseEventId" IS NOT NULL AND
  (OLD."drawPauseEventId",OLD."drawPauseAt",OLD."drawPauseAllowanceKm",OLD."orderId",OLD."accountId",
   OLD."sequence",OLD."pricingSnapshot",OLD."startDate",OLD."endDate",OLD."effectiveEndDate",OLD."endReadingKm")
  IS DISTINCT FROM
  (NEW."drawPauseEventId",NEW."drawPauseAt",NEW."drawPauseAllowanceKm",NEW."orderId",NEW."accountId",
   NEW."sequence",NEW."pricingSnapshot",NEW."startDate",NEW."endDate",NEW."effectiveEndDate",NEW."endReadingKm") THEN
  RAISE EXCEPTION 'B08 meter source cannot be rewritten';
 END IF;
 IF NEW."drawPauseEventId" IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM "LuxuryBlindBoxPauseEvent" e
  WHERE e."id"=NEW."drawPauseEventId" AND e."orderId"=NEW."orderId"
   AND e."reservationId"=NEW."pricingSnapshot"#>>'{drawClock,reservationId}'
   AND e."state"='APPROVED' AND e."action"='APPROVE'
   AND e."source"->>'version'='R4_B08_PAUSE_V1'
   AND e."source"#>>'{preview,partial}'='true'
   AND (e."source"#>>'{preview,used}')::INTEGER=NEW."sequence"
   AND (e."source"#>>'{preview,allowance}')::INTEGER=NEW."drawPauseAllowanceKm"
   AND (e."source"#>>'{receipt,readingKm}')::INTEGER=NEW."endReadingKm"
   AND (e."source"#>>'{receipt,returnedAt}')::BIGINT=EXTRACT(EPOCH FROM NEW."drawPauseAt")*1000
 ) THEN RAISE EXCEPTION 'Invalid B08 meter approval'; END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER "B08_meter_basis" BEFORE INSERT OR UPDATE ON "UsagePeriod"
 FOR EACH ROW EXECUTE FUNCTION "validateUsagePeriodDrawPause"();
