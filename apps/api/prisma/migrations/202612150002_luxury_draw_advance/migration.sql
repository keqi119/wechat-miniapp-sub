-- New R5 orders only. No backfill of historical rent or signed terms.
CREATE TABLE "LuxuryDrawAdvance" (
 "billId" TEXT NOT NULL PRIMARY KEY,
 "orderId" TEXT NOT NULL,
 "customerId" TEXT NOT NULL,
 "appId" TEXT NOT NULL,
 "reservationId" TEXT NOT NULL,
 "sequence" INTEGER NOT NULL CHECK ("sequence" BETWEEN 2 AND 12),
 "amountFen" INTEGER NOT NULL CHECK ("amountFen">0),
 "source" JSONB NOT NULL,
 "sourceHash" TEXT NOT NULL CHECK ("sourceHash" ~ '^[a-f0-9]{64}$'),
 "idempotencyKey" TEXT NOT NULL,
 "requestedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "LDAdvance_bill_fkey" FOREIGN KEY ("billId","orderId","customerId")
  REFERENCES "Bill" ("id","orderId","customerId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT "LDAdvance_reservation_fkey" FOREIGN KEY ("reservationId","orderId","customerId","appId")
  REFERENCES "LuxuryBlindBoxReservation" ("id","orderId","customerId","appId") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "LDAdvance_bill_key" ON "LuxuryDrawAdvance"("billId","orderId","customerId");
CREATE UNIQUE INDEX "LDAdvance_month_key" ON "LuxuryDrawAdvance"("orderId","sequence");
CREATE UNIQUE INDEX "LDAdvance_request_key" ON "LuxuryDrawAdvance"("customerId","appId","idempotencyKey");
CREATE FUNCTION luxury_draw_prepaid_month() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'draw advance history is append only'; END IF;
 IF NOT EXISTS (SELECT 1 FROM "Bill" b JOIN "LuxuryBlindBoxReservation" r ON r."orderId"=b."orderId"
   WHERE b.id=NEW."billId" AND b."type"='SUBSCRIPTION' AND b."sequence"=NEW."sequence"
    AND b.amount=NEW."amountFen" AND b."status"='PENDING' AND b."paidAmount"=0
    AND r.id=NEW."reservationId" AND r."ruleVersionId"='BLIND_BOX_FLEX_30D_V1'
    AND r.status='PROMOTED' AND r."segmentMonths">=NEW."sequence")
 THEN RAISE EXCEPTION 'inconsistent draw advance source'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "LDAdvance_immutable" BEFORE INSERT OR UPDATE OR DELETE ON "LuxuryDrawAdvance"
 FOR EACH ROW EXECUTE FUNCTION luxury_draw_prepaid_month();
