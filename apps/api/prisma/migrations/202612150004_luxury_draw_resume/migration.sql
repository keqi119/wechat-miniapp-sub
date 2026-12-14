-- R5 only. Resume requests follow a verified pause. Nominal pricing and legacy clocks are unchanged.
CREATE TABLE "LuxuryDrawResume" (
 "id" TEXT PRIMARY KEY,
 "reservationId" TEXT NOT NULL,
 "orderId" TEXT NOT NULL,
 "customerId" TEXT NOT NULL,
 "appId" TEXT NOT NULL,
 "revision" INTEGER NOT NULL CHECK ("revision" > 0),
 "actorType" TEXT NOT NULL,
 "actorId" TEXT NOT NULL CHECK (length(btrim("actorId"))>0),
 "action" TEXT NOT NULL,
 "occurredAt" TIMESTAMP(3) NOT NULL,
 "priorHash" TEXT,
 "eventHash" TEXT NOT NULL CHECK ("eventHash" ~ '^[a-f0-9]{64}$'),
 "source" JSONB NOT NULL,
 CONSTRAINT "LDResume_roles" CHECK (
  ("actorType"='CUSTOMER' AND "actorId"="customerId" AND "action" IN ('REQUEST','WITHDRAW')) OR
  ("actorType"='ADMIN' AND "action" IN ('APPROVE','DECLINE','CANCEL'))),
 CONSTRAINT "LDResume_reservation_fkey" FOREIGN KEY ("reservationId","orderId","customerId","appId")
   REFERENCES "LuxuryBlindBoxReservation" ("id","orderId","customerId","appId") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "LuxuryDrawResume_eventHash_key" ON "LuxuryDrawResume"("eventHash");
CREATE UNIQUE INDEX "LDResume_revision_key" ON "LuxuryDrawResume"("reservationId","revision");
CREATE INDEX "LDResume_order_idx" ON "LuxuryDrawResume"("orderId","revision");

CREATE FUNCTION assert_draw_resume_append() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prev "LuxuryDrawResume";
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'draw resume records are append only'; END IF;
 PERFORM 1 FROM "LuxuryBlindBoxReservation"
  WHERE id=NEW."reservationId" AND status='PROMOTED' AND "ruleVersionId"='BLIND_BOX_FLEX_30D_V1' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'draw resume requires the active R5 reservation'; END IF;
 SELECT * INTO prev FROM "LuxuryDrawResume" WHERE "reservationId"=NEW."reservationId" ORDER BY "revision" DESC LIMIT 1;
 IF NEW."revision"<>COALESCE(prev."revision",0)+1 OR NEW."priorHash" IS DISTINCT FROM prev."eventHash"
   OR NEW."occurredAt"<prev."occurredAt"
 THEN RAISE EXCEPTION 'invalid draw resume predecessor'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "LDResume_append" BEFORE INSERT OR UPDATE OR DELETE ON "LuxuryDrawResume"
 FOR EACH ROW EXECUTE FUNCTION assert_draw_resume_append();

-- Gaps are the intervals between an actual return and a later actual delivery
-- inside the same paid 30 days. They never edit the original price snapshot.
ALTER TABLE "UsagePeriod" ADD COLUMN "drawGaps" JSONB,
 ADD CONSTRAINT "LDResume_gaps" CHECK ("drawGaps" IS NULL OR
  (coalesce("pricingSnapshot"->>'policyVersion','')='BLIND_BOX_FLEX_30D_V1'
    AND jsonb_typeof("drawGaps")='array' AND jsonb_array_length("drawGaps")>0));
