CREATE TABLE "LuxuryDrawMaturityEvent" (
 "id" TEXT PRIMARY KEY, "reservationId" TEXT NOT NULL, "orderId" TEXT NOT NULL,
 "customerId" TEXT NOT NULL, "appId" TEXT NOT NULL, "action" TEXT NOT NULL,
 "actorId" TEXT NOT NULL, "actorType" TEXT NOT NULL, "revision" INTEGER NOT NULL CHECK("revision" > 0),
 "eventHash" TEXT NOT NULL CHECK ("eventHash" ~ '^[a-f0-9]{64}$'),
 "priorHash" TEXT, "sourceHash" TEXT NOT NULL CHECK ("sourceHash" ~ '^[a-f0-9]{64}$'),
 "source" JSONB NOT NULL, "happenedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "LDMaturity_party" CHECK (("actorType"='CUSTOMER' AND "actorId"="customerId" AND "action" IN ('ACCEPT','OBJECT'))
  OR ("actorType"='ADMIN' AND "action" IN ('PROPOSE','REVIEW','WITHDRAW','EXECUTE'))),
 CONSTRAINT "LDMaturity_reservation_fkey" FOREIGN KEY ("reservationId","orderId","customerId","appId")
  REFERENCES "LuxuryBlindBoxReservation"("id","orderId","customerId","appId") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "LuxuryDrawMaturityEvent_eventHash_key" ON "LuxuryDrawMaturityEvent"("eventHash");
CREATE UNIQUE INDEX "LDMaturity_sequence" ON "LuxuryDrawMaturityEvent"("reservationId","revision");
CREATE INDEX "LDMaturity_order_idx" ON "LuxuryDrawMaturityEvent"("orderId","revision");
CREATE FUNCTION check_draw_maturity_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prev "LuxuryDrawMaturityEvent";
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'draw maturity evidence is append only'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "LuxuryBlindBoxReservation" WHERE id=NEW."reservationId"
   AND "ruleVersionId"='BLIND_BOX_FLEX_30D_V1' AND status='PROMOTED')
 THEN RAISE EXCEPTION 'invalid draw maturity order'; END IF;
 SELECT * INTO prev FROM "LuxuryDrawMaturityEvent" WHERE "reservationId"=NEW."reservationId" ORDER BY "revision" DESC LIMIT 1;
 IF NEW.revision<>coalesce(prev.revision,0)+1 OR NEW."priorHash" IS DISTINCT FROM prev."eventHash"
  OR NEW."happenedAt"<prev."happenedAt" OR NOT (
    (NEW.action='PROPOSE' AND coalesce(prev.action,'OPEN') IN ('OPEN','WITHDRAW','OBJECT'))
    OR (NEW.action='REVIEW' AND prev.action='PROPOSE' AND prev."actorId"<>NEW."actorId")
    OR (NEW.action='WITHDRAW' AND prev.action IN ('PROPOSE','REVIEW'))
    OR (NEW.action IN ('ACCEPT','OBJECT') AND prev.action='REVIEW')
    OR (NEW.action='EXECUTE' AND prev.action='ACCEPT')
  ) IS TRUE THEN RAISE EXCEPTION 'invalid draw maturity chain'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "LDMaturity_append" BEFORE INSERT OR UPDATE OR DELETE ON "LuxuryDrawMaturityEvent"
 FOR EACH ROW EXECUTE FUNCTION check_draw_maturity_event();
