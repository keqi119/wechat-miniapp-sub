CREATE UNIQUE INDEX "LBDO_customer_key" ON "LuxuryBlindBoxDesignationOffer" ("id","orderId","customerId");
CREATE TABLE "LuxuryBlindBoxDesignationReceipt" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "offerId" TEXT NOT NULL,
 "orderId" TEXT NOT NULL,
 "customerId" TEXT NOT NULL,
 "appId" TEXT NOT NULL,
 "offerHash" TEXT NOT NULL,
 "offerRevision" INTEGER NOT NULL,
 "manifest" JSONB NOT NULL,
 "fingerprint" TEXT NOT NULL,
 "presentationId" TEXT NOT NULL,
 "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "LBDRcp_scope_fkey" FOREIGN KEY ("offerId","orderId","customerId") REFERENCES "LuxuryBlindBoxDesignationOffer"("id","orderId","customerId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT "LBDRcp_source" CHECK (
   "offerRevision" >= 0 AND "fingerprint" ~ '^[a-f0-9]{64}$' AND "offerHash" ~ '^[a-f0-9]{64}$' AND
   length("appId")>0 AND length("presentationId")>0 AND
   jsonb_typeof("manifest")='object' AND "manifest" @> jsonb_build_object('orderId',"orderId",'offerId',"offerId",'offerHash',"offerHash",'canPay',false)
 )
);
CREATE UNIQUE INDEX "LBDRcp_receipt_key" ON "LuxuryBlindBoxDesignationReceipt" ("offerId","fingerprint");
CREATE UNIQUE INDEX "LBDRcp_offer_key" ON "LuxuryBlindBoxDesignationReceipt" ("id","offerId");
