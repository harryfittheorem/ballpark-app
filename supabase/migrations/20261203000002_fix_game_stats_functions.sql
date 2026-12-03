-- Fix: self_reported_games schema mismatch
--
-- Migration 20261123000007 created the table with 'game_date' column.
-- Migration 20261120120000 created SQL functions referencing 'played_on' (which doesn't exist).
-- This migration adds the missing columns and replaces the three affected functions.

-- 1. Add columns that save_coaching_record expects but are missing from the 20261123000007 schema
ALTER TABLE public.self_reported_games
  ADD COLUMN IF NOT EXISTS recorded_by  uuid    REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS singles      int     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS doubles      int     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS triples      int     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS strikeouts   int     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS walks        int     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS rbis         int     NOT NULL DEFAULT 0;

-- notes column may already exist; ensure it is present
ALTER TABLE public.self_reported_games
  ADD COLUMN IF NOT EXISTS notes text NOT NULL DEFAULT '';

-- 2. Replace save_coaching_record — change played_on → game_date in game branch
CREATE OR REPLACE FUNCTION public.save_coaching_record(p_request uuid,p_kind text,p_subject uuid,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  b public.bookings%ROWTYPE; v_tenant uuid; v_result jsonb; receipt public.coaching_write_receipts%ROWTYPE;
  old_measurement public.coaching_measurements%ROWTYPE; v_date date;
BEGIN
  IF auth.uid() IS NULL OR p_request IS NULL OR p_subject IS NULL OR
    p_kind IS NULL OR p_kind NOT IN ('measurement','note','game') OR
    p_data IS NULL OR jsonb_typeof(p_data)<>'object' THEN RAISE EXCEPTION 'invalid_coaching_request'; END IF;
  IF p_kind='game' THEN
    IF NOT COALESCE(public.owns_coaching_athlete(p_subject),false) THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
    SELECT f.tenant_id INTO v_tenant FROM public.kids k JOIN public.families f ON f.id=k.family_id WHERE k.id=p_subject;
    v_date=(p_data->>'game_date')::date;
  ELSE
    IF NOT COALESCE(public.can_access_coaching_booking(p_subject),false) THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
    SELECT * INTO b FROM public.bookings WHERE id=p_subject FOR SHARE;
    v_tenant=b.tenant_id;
    v_date=(p_data->>'recorded_on')::date;
  END IF;
  IF v_date IS NULL OR v_date>current_date THEN RAISE EXCEPTION 'valid_past_or_current_date_required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('coaching:'||auth.uid()::text||':'||p_request::text,0));
  SELECT * INTO receipt FROM public.coaching_write_receipts WHERE actor_id=auth.uid() AND request_id=p_request;
  IF FOUND THEN
    IF receipt.kind<>p_kind OR receipt.subject<>p_subject OR receipt.payload<>p_data THEN RAISE EXCEPTION 'request_id_payload_conflict'; END IF;
    RETURN receipt.result;
  END IF;
  IF p_kind='measurement' THEN
    IF p_data->>'replaces_id' IS NOT NULL THEN
      SELECT * INTO old_measurement FROM public.coaching_measurements WHERE id=(p_data->>'replaces_id')::uuid FOR UPDATE;
      IF NOT FOUND OR old_measurement.booking_id<>b.id THEN RAISE EXCEPTION 'invalid_correction_target'; END IF;
    END IF;
    INSERT INTO public.coaching_measurements(tenant_id,kid_id,location_id,booking_id,recorded_by,recorded_on,
      average_ev,peak_ev,unit,replaces_id,correction_reason)
    VALUES(v_tenant,b.kid_id,b.location_id,b.id,auth.uid(),v_date,(p_data->>'average_ev')::numeric,
      (p_data->>'peak_ev')::numeric,p_data->>'unit',(p_data->>'replaces_id')::uuid,p_data->>'correction_reason')
    RETURNING to_jsonb(coaching_measurements.*) INTO v_result;
  ELSIF p_kind='note' THEN
    INSERT INTO public.private_lesson_notes(tenant_id,kid_id,location_id,booking_id,recorded_by,recorded_on,lesson_number,body)
    VALUES(v_tenant,b.kid_id,b.location_id,b.id,auth.uid(),v_date,(p_data->>'lesson_number')::integer,trim(p_data->>'body'))
    RETURNING to_jsonb(private_lesson_notes.*) INTO v_result;
  ELSE
    INSERT INTO public.self_reported_games(tenant_id,kid_id,recorded_by,game_date,at_bats,singles,doubles,triples,
      home_runs,strikeouts,walks,rbis,notes)
    VALUES(v_tenant,p_subject,auth.uid(),v_date,(p_data->>'at_bats')::integer,(p_data->>'singles')::integer,
      (p_data->>'doubles')::integer,(p_data->>'triples')::integer,(p_data->>'home_runs')::integer,
      (p_data->>'strikeouts')::integer,(p_data->>'walks')::integer,(p_data->>'rbis')::integer,COALESCE(p_data->>'notes',''))
    RETURNING to_jsonb(self_reported_games.*) INTO v_result;
  END IF;
  INSERT INTO public.coaching_write_receipts VALUES(auth.uid(),p_request,p_kind,p_subject,p_data,v_result);
  INSERT INTO public.coaching_audit(tenant_id,actor_id,action,record_id)
    VALUES(v_tenant,auth.uid(),p_kind||'_created',(v_result->>'id')::uuid);
  RETURN v_result;
END;
$$;

-- 3. Replace get_staff_coaching_records — change ORDER BY played_on → game_date
CREATE OR REPLACE FUNCTION public.get_staff_coaching_records(p_booking uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE b public.bookings%ROWTYPE;
BEGIN
  IF NOT COALESCE(public.can_access_coaching_booking(p_booking),false) THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  SELECT * INTO b FROM public.bookings WHERE id=p_booking;
  RETURN jsonb_build_object(
    'measurements',COALESCE((SELECT jsonb_agg(to_jsonb(m) ORDER BY recorded_on DESC,created_at DESC) FROM public.coaching_measurements m WHERE booking_id=b.id),'[]'::jsonb),
    'notes',COALESCE((SELECT jsonb_agg(to_jsonb(n) ORDER BY recorded_on DESC,created_at DESC) FROM public.private_lesson_notes n WHERE booking_id=b.id AND recorded_by=auth.uid()),'[]'::jsonb),
    'games',COALESCE((SELECT jsonb_agg(to_jsonb(g) ORDER BY game_date DESC,created_at DESC) FROM public.self_reported_games g WHERE kid_id=b.kid_id),'[]'::jsonb));
END;
$$;

-- 4. Replace get_family_coaching_records — change ORDER BY played_on → game_date
CREATE OR REPLACE FUNCTION public.get_family_coaching_records(p_kid uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF NOT COALESCE(public.owns_coaching_athlete(p_kid),false) THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  RETURN jsonb_build_object(
    'games',COALESCE((SELECT jsonb_agg(to_jsonb(g) ORDER BY game_date DESC,created_at DESC) FROM public.self_reported_games g WHERE kid_id=p_kid),'[]'::jsonb),
    'lessons',COALESCE((SELECT jsonb_agg(to_jsonb(l) ORDER BY scheduled_start DESC) FROM (
      SELECT b.id,b.scheduled_start,b.scheduled_end,b.actual_coach_id,
        concat_ws(' ',c.first_name,c.last_name) AS instructor,st.name AS type_name,
        (SELECT to_jsonb(r) FROM public.lesson_ratings r WHERE r.booking_id=b.id) AS rating
      FROM public.bookings b JOIN public.session_types st ON st.id=b.session_type_id
      JOIN public.coaches c ON c.id=b.actual_coach_id
      WHERE b.kid_id=p_kid AND b.status='completed' AND b.scheduled_end<=now()
        AND b.tenant_id=(auth.jwt()->>'tenant_id')::uuid AND lower(trim(st.name))='hitting lesson'
    ) l),'[]'::jsonb));
END;
$$;
