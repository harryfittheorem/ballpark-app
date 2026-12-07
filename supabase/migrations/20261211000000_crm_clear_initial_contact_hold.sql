-- Clear the initial 'Contact identity and permission need review' hold once staff
-- explicitly confirm the contact's name and timezone via contact_review.
-- STOP suppression, consent, contact hours, and other holds remain strictly enforced.
BEGIN;

DO $upgrade$
DECLARE
  f text;
  needle text;
BEGIN
  SELECT pg_get_functiondef('public.crm_execute(uuid,jsonb)'::regprocedure) INTO f;
  needle := $q$d:=d||jsonb_build_object('parent',trim(p_command->>'contact_name'),'contact_reviewed',true,$q$;
  IF position(needle IN f) = 0 THEN
    RAISE EXCEPTION 'crm_execute contact_review upgrade drift';
  END IF;
  IF position($q$'Contact identity and permission need review' THEN NULL$q$ IN f) = 0 THEN
    EXECUTE replace(
      f,
      needle,
      $q$d:=d||jsonb_build_object('parent',trim(p_command->>'contact_name'),'contact_reviewed',true,'hold',CASE WHEN d->>'hold'='Contact identity and permission need review' THEN NULL ELSE d->>'hold' END,$q$
    );
  END IF;
END $upgrade$;

COMMIT;
