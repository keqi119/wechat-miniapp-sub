-- R5 only. R4 approvals and printed facts stay immutable.
CREATE TABLE "LuxuryDrawPause" (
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
 CONSTRAINT "LDPause_roles" CHECK (
  ("actorType"='CUSTOMER' AND "actorId"="customerId" AND "action" IN ('REQUEST','WITHDRAW')) OR
  ("actorType"='ADMIN' AND "action" IN ('APPROVE','DECLINE','RECEIVE','EXCUSE'))),
 CONSTRAINT "LDPause_reservation_fkey" FOREIGN KEY ("reservationId","orderId","customerId","appId")
   REFERENCES "LuxuryBlindBoxReservation" ("id","orderId","customerId","appId") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "LuxuryDrawPause_eventHash_key" ON "LuxuryDrawPause"("eventHash");
CREATE UNIQUE INDEX "LDPause_revision_key" ON "LuxuryDrawPause"("reservationId","revision");
CREATE INDEX "LDPause_order_idx" ON "LuxuryDrawPause"("orderId","revision");

CREATE FUNCTION assert_draw_pause_append() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prev "LuxuryDrawPause";
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'draw pause records are append only'; END IF;
 PERFORM 1 FROM "LuxuryBlindBoxReservation"
  WHERE id=NEW."reservationId" AND status='PROMOTED' AND "ruleVersionId"='BLIND_BOX_FLEX_30D_V1' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'draw pause requires the active R5 reservation'; END IF;
 SELECT * INTO prev FROM "LuxuryDrawPause" WHERE "reservationId"=NEW."reservationId" ORDER BY "revision" DESC LIMIT 1;
 IF NEW."revision"<>COALESCE(prev."revision",0)+1 OR NEW."priorHash" IS DISTINCT FROM prev."eventHash"
   OR NEW."occurredAt"<prev."occurredAt"
 THEN RAISE EXCEPTION 'invalid draw pause predecessor'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "LDPause_append" BEFORE INSERT OR UPDATE OR DELETE ON "LuxuryDrawPause"
 FOR EACH ROW EXECUTE FUNCTION assert_draw_pause_append();
