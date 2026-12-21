-- Fire Pipeline stage changed (`stage_changed`) workflows on BOTH:
-- 1) Creating a new opportunity in a pipeline stage (INSERT)
-- 2) Updating an existing opportunity's stage, pipeline, or status (UPDATE)
-- Also advance matching runs immediately via crm_suite_advance so steps execute right away.
BEGIN;

CREATE OR REPLACE FUNCTION public.crm_sales_opportunity_emit_stage_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_thread_id uuid;
  v_sales uuid;
  v_prev_stage_id uuid := NULL;
BEGIN
  IF pg_trigger_depth() > 8 THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.pipeline_id IS NULL OR NEW.stage_id IS NULL THEN
      RETURN NULL;
    END IF;
    v_prev_stage_id := NULL;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.stage_id IS NOT DISTINCT FROM OLD.stage_id
       AND NEW.pipeline_id IS NOT DISTINCT FROM OLD.pipeline_id
       AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
      RETURN NULL;
    END IF;
    v_prev_stage_id := OLD.stage_id;
  ELSE
    RETURN NULL;
  END IF;

  v_thread_id := NEW.thread_id;
  IF v_thread_id IS NULL AND NEW.contact_id ~* '^thread:[0-9a-f-]{36}$' THEN
    v_thread_id := substr(NEW.contact_id, 8)::uuid;
  END IF;
  IF v_thread_id IS NULL AND NEW.contact_id ~* '^family:[0-9a-f-]{36}$' THEN
    SELECT t.id INTO v_thread_id
    FROM public.crm_threads t
    WHERE t.location_id = NEW.location_id
      AND t.family_id = substr(NEW.contact_id, 8)::uuid
    ORDER BY t.created_at DESC NULLS LAST, t.id DESC
    LIMIT 1;
  END IF;
  IF v_thread_id IS NULL AND NEW.kid_id IS NOT NULL THEN
    SELECT t.id INTO v_thread_id
    FROM public.crm_threads t
    WHERE t.location_id = NEW.location_id
      AND t.kid_id = NEW.kid_id
    ORDER BY t.created_at DESC NULLS LAST, t.id DESC
    LIMIT 1;
  END IF;
  IF v_thread_id IS NULL AND NEW.contact_id ~* '^sales:[0-9a-f-]{36}$' THEN
    v_sales := substr(NEW.contact_id, 7)::uuid;
    SELECT t.id INTO v_thread_id
    FROM public.crm_sales_contacts c
    JOIN public.crm_threads t ON t.location_id = c.location_id
    WHERE c.id = v_sales
      AND c.location_id = NEW.location_id
      AND (
        (c.phone <> '' AND t.phone = c.phone)
        OR (c.email <> '' AND lower(t.data->>'email') = lower(c.email))
      )
    ORDER BY t.created_at DESC NULLS LAST, t.id DESC
    LIMIT 1;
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
      'previous_stage_id', v_prev_stage_id,
      'status', NEW.status,
      'event_action', CASE WHEN TG_OP = 'INSERT' THEN 'created' ELSE 'updated' END
    )
  );

  IF pg_trigger_depth() <= 4 THEN
    PERFORM public.crm_suite_advance(NEW.location_id);
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS crm_sales_opportunity_emit_stage_changed_trg ON public.crm_sales_opportunities;
CREATE TRIGGER crm_sales_opportunity_emit_stage_changed_trg
AFTER INSERT OR UPDATE OF stage_id, pipeline_id, status ON public.crm_sales_opportunities
FOR EACH ROW
EXECUTE FUNCTION public.crm_sales_opportunity_emit_stage_changed();

COMMIT;
