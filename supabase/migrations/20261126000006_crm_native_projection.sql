BEGIN;
-- The original booking observer handles confirmed/completed/cancelled.
-- Keep a current no-show reservation from remaining "confirmed" in the thread
-- cache. Never resurrect an old booking, infer attendance, or move a stage.
CREATE FUNCTION public.crm_suite_booking_projection() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM crm_evaluation_services WHERE tenant_id=NEW.tenant_id
  AND location_id=NEW.location_id AND session_type_id=NEW.session_type_id) THEN RETURN NEW; END IF;
 UPDATE crm_threads SET data=jsonb_set(data,'{booking}',data->'booking'||jsonb_build_object(
  'status',NEW.status,'starts_at',NEW.scheduled_start,'ends_at',NEW.scheduled_end))
  ||jsonb_build_object('revision',(data->>'revision')::int+1)
 WHERE tenant_id=NEW.tenant_id AND location_id=NEW.location_id AND data->'booking'->>'id'=NEW.id::text
  AND (data->'booking'->>'status' IS DISTINCT FROM NEW.status
   OR data->'booking'->>'starts_at' IS DISTINCT FROM to_jsonb(NEW.scheduled_start)#>>'{}'
   OR data->'booking'->>'ends_at' IS DISTINCT FROM to_jsonb(NEW.scheduled_end)#>>'{}');
 RETURN NEW;
END; $$;
CREATE TRIGGER zz_crm_suite_booking_projection AFTER INSERT OR UPDATE OF status,scheduled_start,scheduled_end
 ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.crm_suite_booking_projection();
REVOKE ALL ON FUNCTION crm_suite_booking_projection() FROM PUBLIC,anon,authenticated;
COMMIT;
