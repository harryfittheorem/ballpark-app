-- Allow 'cancelled' status on scheduled_charges so staff can cancel pending
-- deferred or split OTC scheduled charges before collection.

DO $$
DECLARE
  constraint_name text;
BEGIN
  SELECT con.conname INTO constraint_name
  FROM pg_constraint con
  JOIN pg_class rel ON rel.oid = con.conrelid
  JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
  WHERE nsp.nspname = 'public'
    AND rel.relname = 'scheduled_charges'
    AND con.contype = 'c'
    AND pg_get_constraintdef(con.oid) LIKE '%status%';

  IF constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.scheduled_charges DROP CONSTRAINT %I', constraint_name);
  END IF;

  ALTER TABLE public.scheduled_charges
    ADD CONSTRAINT scheduled_charges_status_check
    CHECK (status IN ('pending', 'paid', 'failed', 'cancelled'));
END $$;
