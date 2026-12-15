CREATE TABLE "LuxuryDrawExpiryNotice" (
 "id" TEXT PRIMARY KEY,
 "reservationId" TEXT NOT NULL,
 "orderId" TEXT NOT NULL,
 "customerId" TEXT NOT NULL,
 "appId" TEXT NOT NULL,
 "notificationId" TEXT NOT NULL,
 "stage" INTEGER NOT NULL CHECK ("stage" IN (30,7)),
 "sentAt" TIMESTAMP(3) NOT NULL,
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "sourceHash" TEXT NOT NULL CHECK ("sourceHash" ~ '^[a-f0-9]{64}$'),
 "source" JSONB NOT NULL,
 CONSTRAINT "LDExpiry_time" CHECK ("sentAt"<"expiresAt" AND "expiresAt"<="sentAt"+"stage"*INTERVAL '1 day'
  AND ("stage"=7 OR "expiresAt">"sentAt"+INTERVAL '7 days')),
 CONSTRAINT "LDExpiry_reservation_fkey" FOREIGN KEY ("reservationId","orderId","customerId","appId")
  REFERENCES "LuxuryBlindBoxReservation" ("id","orderId","customerId","appId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT "LDExpiry_note_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "LuxuryDrawExpiryNotice_notificationId_key" ON "LuxuryDrawExpiryNotice"("notificationId");
CREATE UNIQUE INDEX "LuxuryDrawExpiryNotice_sourceHash_key" ON "LuxuryDrawExpiryNotice"("sourceHash");
CREATE UNIQUE INDEX "LDExpiry_receipt_key" ON "LuxuryDrawExpiryNotice"("reservationId","stage");
CREATE INDEX "LDExpiry_order_idx" ON "LuxuryDrawExpiryNotice"("orderId","sentAt");

CREATE FUNCTION assert_draw_expiry_notice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'expiry notices are append only'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "LuxuryBlindBoxReservation" WHERE id=NEW."reservationId"
    AND "ruleVersionId"='BLIND_BOX_FLEX_30D_V1' AND status='PROMOTED')
  OR NOT EXISTS(SELECT 1 FROM "Notification" WHERE id=NEW."notificationId"
    AND "customerId"=NEW."customerId" AND "resourceId"=NEW."orderId"
    AND "resourceType"='luxury-draw-expiry' AND "createdAt"=NEW."sentAt" AND "readAt" IS NULL)
 THEN RAISE EXCEPTION 'invalid draw notice source'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "LDExpiry_append" BEFORE INSERT OR UPDATE OR DELETE ON "LuxuryDrawExpiryNotice"
 FOR EACH ROW EXECUTE FUNCTION assert_draw_expiry_notice();
