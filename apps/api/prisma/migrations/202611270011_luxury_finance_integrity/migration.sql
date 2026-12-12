-- A bank transfer reference and each receipt's bytes belong to one execution, across both ledgers.
CREATE TABLE "LuxuryBankReceiptClaim" (
  identity text PRIMARY KEY,
  owner_kind text NOT NULL CHECK (owner_kind IN ('REFUND','PAYOUT')),
  owner_id text NOT NULL
);
CREATE FUNCTION luxury_claim_bank_receipt(kind text, row_id text, receipt_key text, hashes text[]) RETURNS void AS $$
DECLARE k text;
BEGIN
 FOR k IN SELECT DISTINCT x FROM unnest(ARRAY['reference:'||receipt_key] ||
   ARRAY(SELECT 'sha256:'||h FROM unnest(hashes) h WHERE h IS NOT NULL)) x WHERE x IS NOT NULL ORDER BY x
 LOOP
  INSERT INTO "LuxuryBankReceiptClaim" VALUES(k,kind,row_id) ON CONFLICT DO NOTHING;
  IF NOT EXISTS(SELECT 1 FROM "LuxuryBankReceiptClaim" WHERE identity=k AND owner_kind=kind AND owner_id=row_id) THEN
   RAISE EXCEPTION 'bank receipt already claimed' USING ERRCODE='23514';
  END IF;
 END LOOP;
END $$ LANGUAGE plpgsql;

CREATE FUNCTION luxury_refund_receipt_hashes(e jsonb) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
 SELECT ARRAY(SELECT f->>'sha256' FROM jsonb_array_elements(coalesce(e#>'{source,files}','[]')) f
 UNION SELECT f->>'sha256' FROM jsonb_array_elements(coalesce(e->'supplementalEvidence','[]')) a
 CROSS JOIN LATERAL jsonb_array_elements(coalesce(a->'files','[]')) f)
$$;
SELECT luxury_claim_bank_receipt('REFUND',id,"bankReceiptKey",luxury_refund_receipt_hashes("bankExecution")) FROM "Refund" WHERE "bankReceiptKey" IS NOT NULL;
SELECT luxury_claim_bank_receipt('PAYOUT',id,"receiptKey",ARRAY["receiptJson"->>'fileHash']) FROM "CompensationPayout" WHERE "receiptKey" IS NOT NULL;

CREATE FUNCTION luxury_bank_claim_trigger() RETURNS trigger AS $$
BEGIN
 IF TG_TABLE_NAME='Refund' THEN
  PERFORM luxury_claim_bank_receipt('REFUND',NEW.id,NEW."bankReceiptKey",luxury_refund_receipt_hashes(NEW."bankExecution"));
 ELSE
  IF TG_OP='UPDATE' AND OLD.status='CONFIRMED' AND OLD IS DISTINCT FROM NEW THEN
   RAISE EXCEPTION 'confirmed payout is immutable' USING ERRCODE='23514';
  END IF;
  PERFORM luxury_claim_bank_receipt('PAYOUT',NEW.id,NEW."receiptKey",ARRAY[NEW."receiptJson"->>'fileHash']);
 END IF;
 RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER luxury_bank_refund_claim BEFORE INSERT OR UPDATE OF "bankExecution","bankReceiptKey" ON "Refund" FOR EACH ROW EXECUTE FUNCTION luxury_bank_claim_trigger();
CREATE TRIGGER luxury_bank_payout_claim BEFORE INSERT OR UPDATE ON "CompensationPayout" FOR EACH ROW EXECUTE FUNCTION luxury_bank_claim_trigger();
CREATE FUNCTION luxury_immutable_bank_evidence() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'bank evidence is immutable' USING ERRCODE='23514'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER luxury_bank_claim_immutable BEFORE UPDATE OR DELETE ON "LuxuryBankReceiptClaim" FOR EACH ROW EXECUTE FUNCTION luxury_immutable_bank_evidence();
CREATE TRIGGER luxury_confirmed_payout_no_delete BEFORE DELETE ON "CompensationPayout" FOR EACH ROW WHEN(OLD.status='CONFIRMED') EXECUTE FUNCTION luxury_immutable_bank_evidence();
