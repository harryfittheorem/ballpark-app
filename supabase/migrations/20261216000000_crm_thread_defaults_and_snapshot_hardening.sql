-- Backfill missing default keys on existing crm_threads rows and harden
-- crm_snapshot() so returned threads always include safe defaults.
BEGIN;

CREATE OR REPLACE FUNCTION public.crm_normalize_thread_data(p_data jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
  SELECT
    COALESCE(CASE WHEN jsonb_typeof(p_data) = 'object' THEN p_data ELSE '{}'::jsonb END, '{}'::jsonb)
    || jsonb_build_object(
      'parent', COALESCE(
        NULLIF(btrim(COALESCE(p_data->>'parent', '')), ''),
        NULLIF(btrim(COALESCE(p_data->>'adult', '')), ''),
        'Unknown contact'
      ),
      'athlete', CASE WHEN jsonb_typeof(p_data->'athlete') = 'string' THEN p_data->>'athlete' ELSE '' END,
      'age', CASE WHEN p_data ? 'age' THEN p_data->'age' ELSE 'null'::jsonb END,
      'stage', COALESCE(NULLIF(btrim(COALESCE(p_data->>'stage', '')), ''), 'New inquiry'),
      'revision', CASE WHEN jsonb_typeof(p_data->'revision') = 'number' THEN trunc((p_data->>'revision')::numeric)::int ELSE 0 END,
      'hold', CASE WHEN p_data ? 'hold' THEN p_data->'hold' ELSE 'null'::jsonb END,
      'consent', CASE WHEN jsonb_typeof(p_data->'consent') = 'boolean' THEN (p_data->>'consent')::boolean ELSE false END,
      'verified', CASE WHEN jsonb_typeof(p_data->'verified') = 'boolean' THEN (p_data->>'verified')::boolean ELSE false END,
      'owner', CASE WHEN p_data ? 'owner' THEN p_data->'owner' ELSE 'null'::jsonb END,
      'sms_draft', CASE WHEN jsonb_typeof(p_data->'sms_draft') = 'string' THEN p_data->>'sms_draft' ELSE '' END,
      'note_draft', CASE WHEN jsonb_typeof(p_data->'note_draft') = 'string' THEN p_data->>'note_draft' ELSE '' END,
      'selection', CASE WHEN p_data ? 'selection' THEN p_data->'selection' ELSE 'null'::jsonb END,
      'booking', CASE WHEN p_data ? 'booking' THEN p_data->'booking' ELSE 'null'::jsonb END,
      'callback', CASE WHEN p_data ? 'callback' THEN p_data->'callback' ELSE 'null'::jsonb END,
      'events', CASE WHEN jsonb_typeof(p_data->'events') = 'array' THEN p_data->'events' ELSE '[]'::jsonb END,
      'offered', CASE WHEN jsonb_typeof(p_data->'offered') = 'array' THEN p_data->'offered' ELSE '[]'::jsonb END,
      'nurture', CASE
        WHEN jsonb_typeof(p_data->'nurture') = 'object' THEN
          (p_data->'nurture') || jsonb_build_object(
            'status', COALESCE(NULLIF(btrim(COALESCE(p_data->'nurture'->>'status', '')), ''), 'paused'),
            'reason', CASE WHEN jsonb_typeof(p_data->'nurture'->'reason') = 'string' THEN p_data->'nurture'->>'reason' ELSE '' END,
            'due', CASE WHEN (p_data->'nurture') ? 'due' THEN p_data->'nurture'->'due' ELSE 'null'::jsonb END,
            'version', CASE WHEN jsonb_typeof(p_data->'nurture'->'version') = 'number' THEN trunc((p_data->'nurture'->>'version')::numeric)::int ELSE 1 END
          )
        ELSE
          jsonb_build_object('status', 'paused', 'reason', '', 'due', NULL, 'version', 1)
      END
    );
$$;

REVOKE ALL ON FUNCTION public.crm_normalize_thread_data(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_normalize_thread_data(jsonb) TO authenticated, service_role;

-- Backfill existing crm_threads rows in place without losing any existing fields.
UPDATE public.crm_threads
SET data = public.crm_normalize_thread_data(data)
WHERE data IS DISTINCT FROM public.crm_normalize_thread_data(data);

-- Harden crm_snapshot() so every returned thread always includes safe defaults.
CREATE OR REPLACE FUNCTION public.crm_snapshot(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; v_threads jsonb; v_slots jsonb;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 SELECT COALESCE(jsonb_agg(
   public.crm_normalize_thread_data(t.data)
   || jsonb_build_object('id',t.id,'phone',t.phone,'family_id',t.family_id,'kid_id',t.kid_id)
   ORDER BY t.data->'nurture'->>'due'
 ),'[]') INTO v_threads
 FROM crm_threads t WHERE location_id=p_location;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',s.id,'starts_at',s.starts_at,'ends_at',s.ends_at,
 'coach',c.first_name||' '||c.last_name,'cage',s.cage_number,
 'available',s.starts_at>now() AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.location_id=p_location
 AND b.status NOT IN ('cancelled','no_show') AND b.scheduled_start<s.ends_at AND b.scheduled_end>s.starts_at
 AND (b.coach_id=s.coach_id OR b.cage_number=s.cage_number))
 AND booking_capacity_has_room(l.tenant_id,p_location,false,s.starts_at,s.ends_at,NULL,1)) ORDER BY s.starts_at),'[]') INTO v_slots
 FROM crm_evaluation_openings s JOIN coaches c ON c.id=s.coach_id AND c.is_active AND c.tenant_id=l.tenant_id
 JOIN coach_locations cl ON cl.coach_id=c.id AND cl.location_id=p_location
 JOIN session_types st ON st.id=s.session_type_id AND st.tenant_id=l.tenant_id AND st.is_active
 JOIN crm_evaluation_services es ON es.location_id=p_location AND es.tenant_id=l.tenant_id AND es.session_type_id=st.id
 JOIN scheduling_resources r ON r.location_id=p_location AND r.tenant_id=l.tenant_id AND r.cage_number=s.cage_number AND r.is_active AND r.purpose IN ('instruction','both')
 WHERE s.location_id=p_location AND s.tenant_id=l.tenant_id AND s.ends_at=s.starts_at+make_interval(mins=>st.duration_minutes)
 AND EXISTS(SELECT 1 FROM coach_availability ca WHERE ca.coach_id=s.coach_id AND ca.location_id=p_location AND ca.tenant_id=l.tenant_id
 AND ca.day_of_week=extract(dow FROM s.starts_at AT TIME ZONE l.timezone)
 AND (s.starts_at AT TIME ZONE l.timezone)::time>=ca.start_time AND (s.ends_at AT TIME ZONE l.timezone)::time<=ca.end_time
 AND (s.starts_at AT TIME ZONE l.timezone)::date=(s.ends_at AT TIME ZONE l.timezone)::date
 AND (ca.effective_from IS NULL OR ca.effective_from<=(s.starts_at AT TIME ZONE l.timezone)::date)
 AND (ca.effective_until IS NULL OR ca.effective_until>=(s.starts_at AT TIME ZONE l.timezone)::date));
 RETURN jsonb_build_object('location',jsonb_build_object('id',p_location,'name',(SELECT name FROM locations WHERE id=p_location),
 'timezone',l.timezone,'sender',COALESCE(l.sender,'Not connected'),'connection',l.connection,'simulated',l.connection='simulated'),
 'threads',v_threads,'slots',v_slots,'workflow',l.workflow,
 'internal_tasks',COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM crm_internal_tasks x WHERE x.location_id=p_location),'[]'),
 'reminders',COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM crm_reminder_intents x WHERE x.location_id=p_location),'[]'));
END; $$;

COMMIT;
