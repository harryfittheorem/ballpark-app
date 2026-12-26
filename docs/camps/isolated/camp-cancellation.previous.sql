-- Live definitions before camp-cancellation.sql was installed (2026-12-22). Not a migration; run to undo its three amendments.
CREATE OR REPLACE FUNCTION public.guard_camp_booking()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_category text;
  v_name text;
  v_role text := COALESCE(auth.jwt()->>'app_role', '');
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT type_category, name INTO v_category, v_name
    FROM public.session_types
    WHERE id = NEW.session_type_id;

    IF v_category = 'group'
      AND (auth.jwt()->>'role' IS DISTINCT FROM 'service_role'
        OR COALESCE(current_setting('app.camp_fulfillment', true), '') <> 'on')
      AND NOT EXISTS (
        SELECT 1 FROM public.staff_waitlist_promote_permit p
        WHERE p.txid = txid_current()
          AND p.tenant_id = NEW.tenant_id
          AND p.kid_id = NEW.kid_id
          AND p.session_type_id = NEW.session_type_id
          AND p.scheduled_start = NEW.scheduled_start
      )
      AND NOT (
        v_role IN ('owner', 'admin', 'super_admin')
        AND COALESCE(v_name, '') !~* '\m(camp|clinic)\M'
        AND NOT EXISTS (
          SELECT 1
          FROM public.camp_events c
          JOIN public.camp_event_days d ON d.event_id = c.id
          WHERE c.session_type_id = NEW.session_type_id
            AND c.tenant_id = NEW.tenant_id
            AND c.location_id = NEW.location_id
            AND c.status <> 'archived'
            AND d.starts_at < NEW.scheduled_end
            AND d.ends_at > NEW.scheduled_start
        )
      ) THEN
      RAISE EXCEPTION 'camp_or_clinic_event_workflow_required';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.camp_roster_entries WHERE booking_id = OLD.id) THEN
    IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
      RAISE EXCEPTION 'camp_cancellation_policy_required';
    END IF;
    IF ROW(NEW.tenant_id, NEW.location_id, NEW.kid_id, NEW.session_type_id, NEW.coach_id, NEW.scheduled_start, NEW.scheduled_end, NEW.cage_number)
      IS DISTINCT FROM ROW(OLD.tenant_id, OLD.location_id, OLD.kid_id, OLD.session_type_id, OLD.coach_id, OLD.scheduled_start, OLD.scheduled_end, OLD.cage_number)
    THEN
      RAISE EXCEPTION 'camp_schedule_locked';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.crm_booking_emit_appointment_status_on_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_appt public.crm_lead_appointments%ROWTYPE;
  v_cal public.crm_lead_calendars%ROWTYPE;
  v_thread_id uuid;
BEGIN
  IF pg_trigger_depth() > 3 THEN
    RETURN NULL;
  END IF;

  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NULL;
  END IF;

  IF NEW.location_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_appt
  FROM public.crm_lead_appointments
  WHERE booking_id = NEW.id
  LIMIT 1;

  IF FOUND THEN
    SELECT * INTO v_cal FROM public.crm_lead_calendars WHERE id = v_appt.calendar_id;
    v_thread_id := v_appt.thread_id;
  ELSE
    v_thread_id := NEW.crm_prospect_id;
    IF v_thread_id IS NULL AND NEW.kid_id IS NOT NULL THEN
      SELECT t.id INTO v_thread_id
      FROM public.crm_threads t
      WHERE t.location_id = NEW.location_id AND t.kid_id = NEW.kid_id
      ORDER BY t.created_at DESC NULLS LAST, t.id DESC
      LIMIT 1;
    END IF;
  END IF;

  IF v_thread_id IS NULL THEN
    RETURN NULL;
  END IF;

  PERFORM public.crm_suite_emit(
    NEW.location_id,
    'appointment_status',
    v_thread_id,
    'appt-status:' || NEW.id::text || ':' || lower(NEW.status) || ':' || gen_random_uuid()::text,
    jsonb_build_object(
      'appointment_id', v_appt.id,
      'booking_id', NEW.id,
      'calendar_id', v_appt.calendar_id,
      'calendar_name', COALESCE(v_cal.data->>'name', ''),
      'event_type', COALESCE(v_cal.data->>'kind', 'Normal'),
      'status', public.crm_normalize_appointment_status(NEW.status),
      'previous_status', lower(COALESCE(OLD.status, '')),
      'is_guest', COALESCE(NEW.is_guest, false)
    )
  );

  RETURN NULL;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.crm_suite_booking_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE t crm_threads%ROWTYPE; event text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM crm_evaluation_services WHERE location_id=NEW.location_id AND session_type_id=NEW.session_type_id) THEN RETURN NEW; END IF;
 FOR t IN SELECT * FROM crm_threads WHERE location_id=NEW.location_id AND
 (id=NEW.crm_prospect_id OR (kid_id IS NOT NULL AND kid_id=NEW.kid_id)) LOOP
  IF NEW.status IN ('confirmed','completed') THEN
   UPDATE crm_outbox SET status='suppressed',reason='Canonical booking stopped pending sales follow-up'
   WHERE thread_id=t.id AND location_id=NEW.location_id AND purpose='inquiry' AND status IN ('queued','held');
  END IF;
  event:=CASE WHEN NEW.status='completed' THEN 'attendance' WHEN NEW.status='confirmed' THEN 'booking' ELSE 'stage_changed' END;
  IF NEW.status='completed' THEN
   UPDATE crm_threads SET data=data||'{"stage":"Evaluated"}' WHERE id=t.id AND data->>'stage'<>'Enrolled';
  ELSIF NEW.status IN ('no_show','cancelled') THEN
   UPDATE crm_threads SET data=data||jsonb_build_object('stage','In follow-up','callback',
    jsonb_build_object('id',COALESCE(data->'callback'->>'id',gen_random_uuid()::text),'reason','Evaluation '||NEW.status||'; review and rebook',
    'question','Offer a new eligible opening','due',now(),'status','due','owner',COALESCE(data->>'owner','Staff queue')))
    WHERE id=t.id;
  END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('appointment_outcome',NEW.status,
   'next_action',CASE WHEN NEW.status IN ('no_show','cancelled') THEN 'Review evaluation outcome and rebook' ELSE 'Review next lifecycle step' END),
   updated_at=now() WHERE location_id=NEW.location_id AND kind='opportunity' AND data->>'thread_id'=t.id::text;
  IF TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status OR NEW.scheduled_start IS DISTINCT FROM OLD.scheduled_start THEN
   PERFORM crm_suite_emit(NEW.location_id,event,t.id,'booking:'||NEW.id||':'||NEW.status||':'||NEW.scheduled_start);
  END IF;
 END LOOP;
 RETURN NEW;
END; $function$
;

