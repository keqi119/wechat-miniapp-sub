-- A provider replacement may already have its third physical receipt when the
-- service expires. Its terminal source is independent of customer remedy cases.
CREATE UNIQUE INDEX "AuditLog_scene_replacement_expiry_once"
 ON "AuditLog" ("resourceType", "resourceId")
 WHERE action = 'SCENE_REPLACEMENT_NATURAL_EXPIRY';

CREATE FUNCTION protect_scene_replacement_expiry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'INSERT' THEN
  IF NEW.action = 'SCENE_REPLACEMENT_NATURAL_EXPIRY' THEN
   IF NEW."actorType" <> 'ADMIN'
      OR NEW."resourceType" <> 'LuxuryScenarioBooking'
      OR COALESCE(NEW.data->>'sourceHash', '') !~ '^[a-f0-9]{64}$'
      OR NOT EXISTS (
       SELECT 1 FROM "LuxuryScenarioBooking" b
       WHERE b.id = NEW."resourceId" AND b.reason = 'PROVIDER_REPLACEMENT'
      ) THEN
    RAISE EXCEPTION 'invalid provider replacement expiry source';
   END IF;
  END IF;
  RETURN NEW;
 END IF;
 IF OLD.action = 'SCENE_REPLACEMENT_NATURAL_EXPIRY'
    OR (TG_OP = 'UPDATE' AND NEW.action = 'SCENE_REPLACEMENT_NATURAL_EXPIRY') THEN
  RAISE EXCEPTION 'immutable provider replacement expiry source';
 END IF;
 IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "AuditLog_scene_replacement_expiry_source"
 BEFORE INSERT OR UPDATE OR DELETE ON "AuditLog"
 FOR EACH ROW EXECUTE FUNCTION protect_scene_replacement_expiry();
