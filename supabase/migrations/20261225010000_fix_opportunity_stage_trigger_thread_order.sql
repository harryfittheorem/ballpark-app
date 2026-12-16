-- Fix: moving a pipeline opportunity whose contact is a family
-- (contact_id 'family:<uuid>') to another stage failed with
-- "column t.updated_at does not exist". crm_threads has no updated_at column;
-- pick the newest thread by created_at, matching the booking status trigger fix
-- in 20261225000000_fix_booking_status_trigger_thread_order.sql.

CREATE OR REPLACE FUNCTION public.crm_sales_opportunity_emit_stage_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_thread_id uuid;
BEGIN
  IF pg_trigger_depth() > 3 THEN
    RETURN NULL;
  END IF;

  IF NEW.stage_id IS NOT DISTINCT FROM OLD.stage_id AND NEW.pipeline_id IS NOT DISTINCT FROM OLD.pipeline_id THEN
    RETURN NULL;
  END IF;

  v_thread_id := NEW.thread_id;
  IF v_thread_id IS NULL THEN
    IF NEW.contact_id ~* '^thread:[0-9a-f-]{36}$' THEN
      v_thread_id := substr(NEW.contact_id, 8)::uuid;
    ELSIF NEW.contact_id ~* '^family:[0-9a-f-]{36}$' THEN
      SELECT t.id INTO v_thread_id
      FROM public.crm_threads t
      WHERE t.location_id = NEW.location_id
        AND t.family_id = substr(NEW.contact_id, 8)::uuid
      ORDER BY t.created_at DESC NULLS LAST, t.id DESC
      LIMIT 1;
    END IF;
  END IF;

  IF v_thread_id IS NULL THEN
    RETURN NULL;
  END IF;

  PERFORM public.crm_suite_emit(
    NEW.location_id,
    'stage_changed',
    v_thread_id,
    'opp-stage:' || NEW.id::text || ':' || NEW.stage_id::text || ':' || gen_random_uuid()::text,
    jsonb_build_object(
      'opportunity_id', NEW.id,
      'pipeline_id', NEW.pipeline_id,
      'stage_id', NEW.stage_id,
      'previous_stage_id', OLD.stage_id,
      'status', NEW.status
    )
  );

  RETURN NULL;
END;
$$;
