-- Requests and responses are evidence of intent only. B04 remains the source of authorization.
CREATE TABLE "LuxuryDrawStay" (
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
 CONSTRAINT "LDStay_roles" CHECK (
  ("actorType"='CUSTOMER' AND "actorId"="customerId" AND "action" IN ('REQUEST','WITHDRAW')) OR
  ("actorType"='ADMIN' AND "action" IN ('OFFER','DECLINE'))),
 CONSTRAINT "LDStay_reservation_fkey" FOREIGN KEY ("reservationId","orderId","customerId","appId")
   REFERENCES "LuxuryBlindBoxReservation" ("id","orderId","customerId","appId") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "LuxuryDrawStay_eventHash_key" ON "LuxuryDrawStay"("eventHash");
CREATE UNIQUE INDEX "LDStay_revision_key" ON "LuxuryDrawStay"("reservationId","revision");
CREATE INDEX "LDStay_order_idx" ON "LuxuryDrawStay"("orderId","revision");

CREATE FUNCTION assert_draw_stay_append() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prev "LuxuryDrawStay";
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'draw stay records are append only'; END IF;
 PERFORM 1 FROM "LuxuryBlindBoxReservation"
  WHERE id=NEW."reservationId" AND status='PROMOTED' AND "ruleVersionId"='BLIND_BOX_FLEX_30D_V1' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'draw stay requires the active R5 reservation'; END IF;
 SELECT * INTO prev FROM "LuxuryDrawStay" WHERE "reservationId"=NEW."reservationId" ORDER BY "revision" DESC LIMIT 1;
 IF NEW."revision"<>COALESCE(prev."revision",0)+1 OR NEW."priorHash" IS DISTINCT FROM prev."eventHash"
   OR NEW."occurredAt"<prev."occurredAt"
 THEN RAISE EXCEPTION 'invalid draw stay predecessor'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "LDStay_append" BEFORE INSERT OR UPDATE OR DELETE ON "LuxuryDrawStay"
 FOR EACH ROW EXECUTE FUNCTION assert_draw_stay_append();
