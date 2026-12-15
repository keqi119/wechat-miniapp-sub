-- Existing subscription rows retain their subscription FK and terminal rules.
-- A draw settlement has its own signed reservation and customer acceptance.
ALTER TABLE "LuxurySubscriptionSettlement"
 DROP CONSTRAINT "LuxurySubscriptionSettlement_kind_check",
 DROP CONSTRAINT "LuxurySubscriptionSettlement_terminal_check",
 ALTER COLUMN "subscriptionId" DROP NOT NULL,
 ADD COLUMN "drawReservationId" TEXT,
 ADD COLUMN "drawAppId" TEXT,
 ADD COLUMN "drawAcceptanceHash" TEXT,
 ADD CONSTRAINT "LSS_draw_reservation_fkey" FOREIGN KEY ("drawReservationId","orderId","customerId","drawAppId")
  REFERENCES "LuxuryBlindBoxReservation"("id","orderId","customerId","appId") ON UPDATE RESTRICT ON DELETE RESTRICT,
 ADD CONSTRAINT "LSS_draw_acceptance_fkey" FOREIGN KEY ("drawAcceptanceHash")
  REFERENCES "LuxuryDrawMaturityEvent"("eventHash") ON UPDATE RESTRICT ON DELETE RESTRICT,
 ADD CONSTRAINT "LuxurySubscriptionSettlement_kind_check" CHECK (
  "kind" IN ('MATURITY','VOLUNTARY_TERMINATION','PROVIDER_TERMINATION','MINIMUM_FULFILLED','CUSTOMER_BREACH','DRAW_MATURITY')),
 ADD CONSTRAINT "LuxurySubscriptionSettlement_terminal_check" CHECK ((
  CASE WHEN "kind"='DRAW_MATURITY' THEN
   "subscriptionId" IS NULL AND "drawReservationId" IS NOT NULL AND "drawAppId" IS NOT NULL
   AND "drawAcceptanceHash" IS NOT NULL AND "terminalKey"=('draw:'||"drawReservationId")
   AND status='EXECUTED' AND "createdBy"<>"reviewedBy" AND "reviewedAt"<="customerConfirmedAt"
   AND "customerConfirmedAt"<="executedAt" AND "sourceHash" ~ '^[a-f0-9]{64}$'
   AND source->>'acceptanceHash'="drawAcceptanceHash"
  ELSE
   "subscriptionId" IS NOT NULL AND "drawReservationId" IS NULL AND "drawAppId" IS NULL AND "drawAcceptanceHash" IS NULL
   AND ("terminalKey" IS NULL OR ("kind"<>'MINIMUM_FULFILLED' AND "terminalKey"="subscriptionId"))
  END
 ) IS TRUE);
CREATE UNIQUE INDEX "LSS_draw_reservation_key" ON "LuxurySubscriptionSettlement"("drawReservationId");
CREATE UNIQUE INDEX "LSS_draw_acceptance_key" ON "LuxurySubscriptionSettlement"("drawAcceptanceHash");

CREATE FUNCTION protect_draw_settlement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.kind='DRAW_MATURITY' OR (TG_OP='UPDATE' AND NEW.kind='DRAW_MATURITY') THEN
  RAISE EXCEPTION 'posted draw settlement cannot be rewritten';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "LSS_draw_frozen" BEFORE UPDATE OR DELETE ON "LuxurySubscriptionSettlement"
 FOR EACH ROW EXECUTE FUNCTION protect_draw_settlement();

-- Check the entire matching proposal, review, confirmation and posting at commit.
CREATE FUNCTION verify_draw_posting() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE accepted TEXT;
BEGIN
 IF TG_TABLE_NAME='LuxuryDrawMaturityEvent' THEN
  accepted:=NEW."priorHash";
 ELSE
  accepted:=NEW."drawAcceptanceHash";
 END IF;
 IF NOT EXISTS (
  SELECT 1 FROM "LuxurySubscriptionSettlement" s
   JOIN "LuxuryDrawMaturityEvent" a ON a."eventHash"=s."drawAcceptanceHash"
   JOIN "LuxuryDrawMaturityEvent" r ON r."eventHash"=a."priorHash"
   JOIN "LuxuryDrawMaturityEvent" p ON p."eventHash"=r."priorHash"
   JOIN "LuxuryDrawMaturityEvent" e ON e."priorHash"=a."eventHash" AND e."reservationId"=a."reservationId"
   WHERE s.kind='DRAW_MATURITY' AND a."eventHash"=accepted AND a.action='ACCEPT' AND e.action='EXECUTE'
    AND s."orderId"=a."orderId" AND s."customerId"=a."customerId" AND s."drawAppId"=a."appId"
    AND s."drawReservationId"=a."reservationId" AND a."actorId"=s."customerId"
    AND p.action='PROPOSE' AND s."createdBy"=p."actorId" AND r.action='REVIEW' AND s."reviewedBy"=r."actorId"
    AND s."reviewedAt"=r."happenedAt" AND s."customerConfirmedAt"=a."happenedAt" AND s."executedAt"=e."happenedAt"
    AND s.id=e.source->>'settlementId' AND s."sourceHash"=e.source->>'settlementHash'
    AND s.source->>'proposalHash'=p."eventHash" AND s.source->>'basisHash'=a.source->>'basisHash'
    AND s.source->'amounts'=p.source->'amounts'
 ) THEN RAISE EXCEPTION 'draw settlement and acceptance differ'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "LSS_draw_chain" AFTER INSERT ON "LuxurySubscriptionSettlement"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind='DRAW_MATURITY') EXECUTE FUNCTION verify_draw_posting();
CREATE CONSTRAINT TRIGGER "LDMaturity_posting" AFTER INSERT ON "LuxuryDrawMaturityEvent"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.action='EXECUTE') EXECUTE FUNCTION verify_draw_posting();
