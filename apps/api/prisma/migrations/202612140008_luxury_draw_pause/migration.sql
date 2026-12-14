CREATE UNIQUE INDEX "LBBReservation_pause_key"
 ON "LuxuryBlindBoxReservation"("id","orderId","customerId","appId");
CREATE TABLE "LuxuryBlindBoxPauseEvent" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "reservationId" TEXT NOT NULL,
 "orderId" TEXT NOT NULL,
 "customerId" TEXT NOT NULL,
 "appId" TEXT NOT NULL,
 "revision" INTEGER NOT NULL CHECK ("revision" > 0),
 "actorType" TEXT NOT NULL,
 "actorId" TEXT NOT NULL,
 "action" TEXT NOT NULL,
 "state" TEXT NOT NULL,
 "reason" TEXT NOT NULL,
 "source" JSONB NOT NULL,
 "sourceHash" TEXT NOT NULL CHECK ("sourceHash" ~ '^[a-f0-9]{64}$'),
 "previousHash" TEXT,
 "eventHash" TEXT NOT NULL CHECK ("eventHash" ~ '^[a-f0-9]{64}$'),
 "occurredAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "LBBPause_reservation_fkey" FOREIGN KEY ("reservationId","orderId","customerId","appId")
 REFERENCES "LuxuryBlindBoxReservation"("id","orderId","customerId","appId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT "LBBPause_actor" CHECK (
  ("actorType"='CUSTOMER' AND "actorId"="customerId" AND "reason"='' AND
   ("action","state") IN (('REQUEST','REQUESTED'),('CONFIRM','SUBMITTED'),('WITHDRAW','WITHDRAWN')))
  OR ("actorType"='ADMIN' AND length(trim("reason")) BETWEEN 1 AND 400 AND
   ("action","state") IN (('ARRANGE','ARRANGED'),('APPROVE','APPROVED'),('DECLINE','DECLINED')))),
 CONSTRAINT "LBBPause_previous" CHECK (("revision"=1 AND "previousHash" IS NULL)
   OR ("revision">1 AND "previousHash" IS NOT NULL AND "previousHash" ~ '^[a-f0-9]{64}$'))
);
CREATE UNIQUE INDEX "LuxuryBlindBoxPauseEvent_eventHash_key" ON "LuxuryBlindBoxPauseEvent"("eventHash");
CREATE UNIQUE INDEX "LBBPause_version_key" ON "LuxuryBlindBoxPauseEvent"("reservationId","revision");
CREATE UNIQUE INDEX "LBBPause_approved_key" ON "LuxuryBlindBoxPauseEvent"("reservationId") WHERE "state"='APPROVED';
CREATE INDEX "LBBPause_customer_idx" ON "LuxuryBlindBoxPauseEvent"("orderId","customerId","revision");
CREATE FUNCTION luxury_draw_pause_chain() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior "LuxuryBlindBoxPauseEvent"%ROWTYPE;
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'B08 pause history is append only'; END IF;
 SELECT * INTO prior FROM "LuxuryBlindBoxPauseEvent"
 WHERE "reservationId"=NEW."reservationId" ORDER BY "revision" DESC LIMIT 1;
 IF NEW."revision"<>COALESCE(prior."revision",0)+1 OR prior."eventHash" IS DISTINCT FROM NEW."previousHash"
    OR prior."occurredAt">NEW."occurredAt" OR prior."state"='APPROVED'
    OR NOT (CASE COALESCE(prior."state",'NONE')
        WHEN 'REQUESTED' THEN NEW."action" IN ('ARRANGE','WITHDRAW','CONFIRM','DECLINE')
        WHEN 'ARRANGED' THEN NEW."action" IN ('WITHDRAW','CONFIRM','DECLINE')
        WHEN 'SUBMITTED' THEN NEW."action" IN ('WITHDRAW','APPROVE','DECLINE')
        ELSE NEW."action" IN ('REQUEST','CONFIRM') END)
    OR (NEW."action"='APPROVE' AND NEW."sourceHash" IS DISTINCT FROM prior."sourceHash")
 THEN RAISE EXCEPTION 'B08 invalid sequence'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "LBBPause_chain_guard" BEFORE INSERT OR UPDATE OR DELETE ON "LuxuryBlindBoxPauseEvent"
FOR EACH ROW EXECUTE FUNCTION luxury_draw_pause_chain();
