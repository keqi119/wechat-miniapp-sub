BEGIN;
-- A fresh install can apply the checkout migration after the designation
-- migrations. Neither source may piggy-back on a hold from the other product.
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_direct_designation_exclusive"
 CHECK ("checkoutId" IS NULL OR "designationOfferId" IS NULL);
DO $verify$
DECLARE installed TEXT;
BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT installed FROM pg_constraint
 WHERE conrelid='"VehicleHold"'::regclass AND conname='VehicleHold_kind_source_check'
   AND contype='c' AND convalidated;
 IF position('MAINCAR_CHECKOUT' IN installed)=0 OR position('LUXURY_BLIND_BOX_DESIGNATION' IN installed)=0
    OR position('LUXURY_BLIND_BOX_RESERVATION' IN installed)=0 OR position('LUXURY_SCENE' IN installed)=0 THEN
  RAISE EXCEPTION 'Vehicle hold source definitions are incomplete';
 END IF;
END $verify$;
COMMIT;
