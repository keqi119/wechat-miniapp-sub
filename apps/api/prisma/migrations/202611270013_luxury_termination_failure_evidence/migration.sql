-- Only verified terminal failures of original, stopped 06 signer transactions.
CREATE UNIQUE INDEX "AuditLog_early_termination_signer_failure_once"
 ON "AuditLog" ("resourceId", (data->'source'->>'partyId'))
 WHERE action = 'EARLY_TERMINATION_SIGNER_FAILED';

CREATE FUNCTION protect_early_termination_failure_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'INSERT' THEN
  IF NEW.action = 'EARLY_TERMINATION_SIGNER_FAILED' THEN
   IF NEW."actorType" <> 'SYSTEM'
      OR NEW."resourceType" <> 'electronic-documents'
      OR COALESCE(NEW.data->>'sourceHash', '') !~ '^[a-f0-9]{64}$'
      OR COALESCE(NEW.data->'source'->>'rawResponseHash', '') !~ '^[a-f0-9]{64}$'
      OR COALESCE(NEW.data->'source'->>'queryEvidenceHash', '') !~ '^[a-f0-9]{64}$'
      OR COALESCE(NEW.data->'source'->>'failureCode', '') NOT IN ('3001','3002','3003')
      OR NOT EXISTS (
       SELECT 1 FROM "ElectronicSigningTask" t
       JOIN "ElectronicSigningParty" p ON p."taskId" = t.id
       WHERE t.id = NEW."resourceId" AND t.kind = 'EARLY_TERMINATION'
        AND t.id = NEW.data->'source'->>'taskId'
        AND p.id = NEW.data->'source'->>'partyId'
        AND p."transactionId" = NEW.data->'source'->>'transactionId'
        AND p."providerCustomerId" = NEW.data->'source'->>'providerCustomerId'
        AND t."providerContractId" = NEW.data->'source'->>'providerContractId'
      ) THEN
    RAISE EXCEPTION 'invalid early termination signer failure evidence';
   END IF;
  END IF;
  RETURN NEW;
 END IF;
 IF OLD.action = 'EARLY_TERMINATION_SIGNER_FAILED'
    OR (TG_OP = 'UPDATE' AND NEW.action = 'EARLY_TERMINATION_SIGNER_FAILED') THEN
  RAISE EXCEPTION 'immutable early termination signer failure evidence';
 END IF;
 IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "AuditLog_early_termination_failure_evidence"
 BEFORE INSERT OR UPDATE OR DELETE ON "AuditLog"
 FOR EACH ROW EXECUTE FUNCTION protect_early_termination_failure_evidence();
