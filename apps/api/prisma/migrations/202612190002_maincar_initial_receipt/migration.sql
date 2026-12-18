BEGIN;
-- Existing and individual payments keep one globally unique provider trade.
-- Only one deposit component can point to a leader belonging to the same
-- customer, exact trade and total. No synthetic provider transaction numbers.
ALTER TABLE "Payment" ADD COLUMN "receiptPaymentId" TEXT, ADD COLUMN "receiptTotal" INTEGER;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_receipt_shape" CHECK (
 ("receiptTotal" IS NULL AND "receiptPaymentId" IS NULL)
 OR ("receiptTotal" IS NOT NULL AND "amount" > 0 AND "receiptTotal" > "amount"
     AND (("receiptPaymentId" IS NULL AND "id" ~ '^[a-z0-9]{20,32}$')
       OR ("receiptPaymentId" IS NOT NULL AND "receiptPaymentId" ~ '^[a-z0-9]{20,32}$' AND "id" = 'dep_' || "receiptPaymentId"))
     AND ("status" <> 'SUCCEEDED' OR "providerTransactionId" IS NOT NULL)));
CREATE UNIQUE INDEX "Payment_receiptPaymentId_key" ON "Payment"("receiptPaymentId");
CREATE UNIQUE INDEX "Payment_receipt_identity" ON "Payment"("id","customerId","receiptTotal");
CREATE UNIQUE INDEX "Payment_receipt_trade" ON "Payment"("id","providerTransactionId");
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_same_receipt"
 FOREIGN KEY ("receiptPaymentId","customerId","receiptTotal") REFERENCES "Payment"("id","customerId","receiptTotal") ON DELETE RESTRICT;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_same_trade"
 FOREIGN KEY ("receiptPaymentId","providerTransactionId") REFERENCES "Payment"("id","providerTransactionId")
 DEFERRABLE INITIALLY DEFERRED;
CREATE UNIQUE INDEX "Payment_unique_channel_receipt" ON "Payment"("providerTransactionId") WHERE "receiptPaymentId" IS NULL;
DROP INDEX "Payment_providerTransactionId_key";
COMMIT;
