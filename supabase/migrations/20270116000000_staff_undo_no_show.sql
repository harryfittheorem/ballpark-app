-- Staff can undo a member's No-show until the end of the session's day (location time).
-- Credits are unchanged: a no-show never returned one. Undo starts no CRM automation.
-- The three functions are the installed definitions plus the undo branch and its guard.

CREATE OR REPLACE FUNCTION public.record_booking_attendance(p_booking_id uuid, p_action text, p_actual_coach_id uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE b public.bookings%ROWTYPE; v_category text; v_coach public.coaches%ROWTYPE; v_delta integer;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking_id FOR UPDATE;
 IF NOT FOUND OR NOT COALESCE(public.can_manage_booking_location(b.tenant_id,b.location_id),false)
 THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
 IF p_action='correct' AND NOT public.can_correct_booking_instructor(b.tenant_id,b.location_id)
 THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
 IF auth.jwt()->>'app_role'='coach' THEN
   SELECT * INTO v_coach FROM public.coaches WHERE user_id=auth.uid() AND tenant_id=b.tenant_id AND is_active;
   IF v_coach.id IS NULL OR (v_coach.capabilities->>'preset' IS DISTINCT FROM 'staff'
     AND b.coach_id IS NOT NULL AND b.coach_id<>v_coach.id AND b.actual_coach_id IS DISTINCT FROM v_coach.id)
   THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
 END IF;
 SELECT type_category INTO v_category FROM public.session_types WHERE id=b.session_type_id;
 PERFORM set_config('app.booking_attendance','on',true);
 PERFORM set_config('app.booking_instructor_reason',COALESCE(NULLIF(trim(p_reason),''),'Manual check-in'),true);
 IF p_action='checkin' THEN
   IF b.status='completed' THEN
     IF COALESCE(p_actual_coach_id,b.coach_id) IS DISTINCT FROM b.actual_coach_id THEN RAISE EXCEPTION 'use_instructor_correction'; END IF;
     PERFORM set_config('app.booking_attendance','off',true);
     RETURN row_to_json(b);
   END IF;
   IF b.status NOT IN ('pending','confirmed') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
   IF b.kid_id IS NOT NULL AND v_category<>'cage' AND COALESCE(p_actual_coach_id,b.coach_id) IS NULL
   THEN RAISE EXCEPTION 'actual_instructor_required'; END IF;
   UPDATE public.bookings SET status='completed',attended_at=now(),
     actual_coach_id=COALESCE(p_actual_coach_id,b.coach_id) WHERE id=b.id RETURNING * INTO b;
   IF b.kid_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sessions WHERE booking_id=b.id) THEN
     INSERT INTO public.sessions(tenant_id,kid_id,coach_id,booking_id,capture_source,started_at,ended_at)
     VALUES(b.tenant_id,b.kid_id,b.actual_coach_id,b.id,'none',b.scheduled_start,b.scheduled_end);
   END IF;
 ELSIF p_action='correct' THEN
   IF b.status<>'completed' OR p_actual_coach_id IS NULL OR NULLIF(trim(p_reason),'') IS NULL
   THEN RAISE EXCEPTION 'completed_booking_instructor_and_reason_required'; END IF;
   UPDATE public.bookings SET actual_coach_id=p_actual_coach_id WHERE id=b.id RETURNING * INTO b;
   UPDATE public.sessions SET coach_id=b.actual_coach_id WHERE booking_id=b.id;
 ELSIF p_action='noshow' THEN
   IF b.status='no_show' THEN
     PERFORM set_config('app.booking_attendance','off',true);
     RETURN row_to_json(b);
   END IF;
   IF b.status NOT IN ('pending','confirmed') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
   UPDATE public.bookings SET status='no_show',attended_at=NULL WHERE id=b.id RETURNING * INTO b;
 ELSIF p_action='undo_noshow' THEN
   IF b.status<>'no_show' THEN RAISE EXCEPTION 'NOT_NO_SHOW'; END IF;
   -- Lead appointments record outcomes on the appointment, not here.
   IF b.kid_id IS NULL OR b.lead_appointment_id IS NOT NULL THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
   IF EXISTS (SELECT 1 FROM public.locations l WHERE l.id=b.location_id
     AND (now() AT TIME ZONE COALESCE(l.timezone,'America/Chicago'))::date
       > (b.scheduled_start AT TIME ZONE COALESCE(l.timezone,'America/Chicago'))::date)
   THEN RAISE EXCEPTION 'NO_SHOW_UNDO_EXPIRED'; END IF;
   -- Same lock as booking, so the athlete cannot be re-added in between.
   PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||b.tenant_id::text,0));
   IF EXISTS (SELECT 1 FROM public.bookings o WHERE o.id<>b.id AND o.tenant_id=b.tenant_id AND o.kid_id=b.kid_id
     AND o.status NOT IN ('cancelled','no_show') AND o.scheduled_start<b.scheduled_end AND o.scheduled_end>b.scheduled_start)
   THEN RAISE EXCEPTION 'athlete_already_booked'; END IF;
   -- A correction, not a new confirmation: automations must not message the family again.
   PERFORM set_config('app.booking_no_show_undo','on',true);
   -- The reservation trigger refuses this if the spot has since been taken.
   UPDATE public.bookings SET status='confirmed' WHERE id=b.id RETURNING * INTO b;
   PERFORM set_config('app.booking_no_show_undo','off',true);
 ELSIF p_action='undo' THEN
   IF b.status<>'completed' THEN RAISE EXCEPTION 'NOT_CHECKED_IN'; END IF;
   IF b.attended_at IS NULL OR b.attended_at<now()-interval '5 minutes' THEN RAISE EXCEPTION 'UNDO_WINDOW_EXPIRED'; END IF;
   PERFORM set_config('app.booking_instructor_reason','Check-in undone',true);
   UPDATE public.bookings SET status='confirmed',attended_at=NULL,actual_coach_id=NULL WHERE id=b.id RETURNING * INTO b;
   DELETE FROM public.sessions WHERE booking_id=b.id;
   SELECT sum(delta) INTO v_delta FROM public.points_ledger
     WHERE kid_id=b.kid_id AND reference_type='booking' AND reference_id=b.id
       AND reason IN ('weekly_visit_bonus','session_attended');
   IF v_delta IS NOT NULL THEN
     DELETE FROM public.points_ledger WHERE kid_id=b.kid_id AND reference_type='booking' AND reference_id=b.id
       AND reason IN ('weekly_visit_bonus','session_attended');
     UPDATE public.kids SET points_balance=GREATEST(0,points_balance-v_delta) WHERE id=b.kid_id;
   END IF;
 ELSE RAISE EXCEPTION 'invalid_attendance_action'; END IF;
 PERFORM set_config('app.booking_attendance','off',true);
 RETURN row_to_json(b);
END; $function$;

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
  IF COALESCE(current_setting('app.booking_no_show_undo',true),'')='on' THEN
    RETURN NULL;
  END IF;

  IF pg_trigger_depth() > 3 THEN
    RETURN NULL;
  END IF;

  IF NEW.status IS NOT DISTINCT FROM OLD.status OR public.camp_booking_is_cancelled(NEW.id) THEN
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
$function$;

CREATE OR REPLACE FUNCTION public.crm_suite_booking_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE t crm_threads%ROWTYPE; event text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM crm_evaluation_services WHERE location_id=NEW.location_id AND session_type_id=NEW.session_type_id) OR public.camp_booking_is_cancelled(NEW.id) THEN RETURN NEW; END IF;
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
  IF (TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status OR NEW.scheduled_start IS DISTINCT FROM OLD.scheduled_start)
   AND COALESCE(current_setting('app.booking_no_show_undo',true),'')<>'on' THEN
   PERFORM crm_suite_emit(NEW.location_id,event,t.id,'booking:'||NEW.id||':'||NEW.status||':'||NEW.scheduled_start);
  END IF;
 END LOOP;
 RETURN NEW;
END; $function$;
