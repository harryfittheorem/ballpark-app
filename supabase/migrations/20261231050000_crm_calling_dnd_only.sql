-- Switch CRM voice calling on voice-ready locations to GoHighLevel-style DND-only:
-- Allow calling any contact with a valid phone number unless marked DND (hold = 'STOP'),
-- matching SMS and Email policy without requiring per-contact manual voice_consent entry.
BEGIN;

CREATE OR REPLACE FUNCTION public.crm_contact_call_status(
  p_location uuid,
  p_thread uuid DEFAULT NULL::uuid
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  l public.crm_locations%ROWTYPE;
  p public.crm_pilot_config%ROWTYPE;
  t public.crm_threads%ROWTYPE;
  calls jsonb;
  blocked text;
  phone_reason text;
  handset text;
BEGIN
  SELECT * INTO l FROM public.crm_locations WHERE location_id = p_location;
  IF NOT FOUND OR NOT COALESCE(public.crm_can_access(l.tenant_id, p_location), false) THEN
    RAISE EXCEPTION 'Location not authorized';
  END IF;

  IF p_thread IS NOT NULL THEN
    SELECT * INTO t FROM public.crm_threads
    WHERE id = p_thread AND location_id = p_location AND tenant_id = l.tenant_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Conversation not found at this location';
    END IF;
  END IF;

  SELECT * INTO p FROM public.crm_pilot_config WHERE location_id = p_location;
  handset := COALESCE(NULLIF(p.staff_handset, ''), public.crm_staff_callback_phone(l.tenant_id));

  -- calling-open-v2: voice-ready locations follow DND-only policy (blocked only on STOP or invalid phone).
  blocked := CASE
    WHEN public.crm_location_calling_open(l) THEN CASE
      WHEN p_thread IS NOT NULL AND COALESCE(t.phone, '') !~ '^\+[1-9][0-9]{7,14}$'
        THEN 'A valid destination phone is required.'
      WHEN p_thread IS NOT NULL AND t.data->>'hold' = 'STOP'
        THEN 'Calling is blocked for this contact (DND).'
      ELSE NULL
    END
    WHEN p.location_id IS NULL OR l.connection NOT IN ('simulated', 'rehearsal')
      THEN 'Calling is not connected for this location.'
    WHEN p.operator_id IS DISTINCT FROM auth.uid()
      OR NOT public.crm_pilot_operator_allowed(auth.uid(), l.tenant_id, p_location)
      THEN 'Calling is not enabled for your staff account at this location.'
    WHEN NOT p.active OR p.paused
      THEN 'Calling is paused for this location.'
    WHEN p.staff_handset IS NULL
      THEN 'Your callback phone needs to be connected.'
    WHEN p.last_worker_at IS NULL OR p.last_worker_at < now() - interval '90 seconds'
      THEN 'The calling service is unavailable. Try refreshing shortly.'
    WHEN p_thread IS NOT NULL AND NOT t.phone = ANY(p.approved_numbers)
      THEN 'This recipient is not approved for the current calling connection.'
    WHEN p_thread IS NOT NULL AND t.data->>'hold' = 'STOP'
      THEN 'Calling is blocked for this contact (DND).'
    ELSE NULL
  END;

  phone_reason := CASE
    WHEN blocked IS NOT NULL THEN blocked
    WHEN public.crm_location_calling_open(l) AND handset IS NULL
      THEN 'Add a callback phone on your staff profile to use My phone. Browser calling is available.'
    ELSE NULL
  END;

  SELECT COALESCE(jsonb_agg(row_to_json(c) ORDER BY c.created_at DESC), '[]'::jsonb)
  INTO calls
  FROM (
    SELECT
      o.id,
      o.thread_id,
      o.logical_key AS operation_key,
      COALESCE(ct.data->>'parent', 'Contact') AS contact_name,
      ct.phone,
      a.actor AS actor_id,
      o.status,
      o.reason,
      o.created_at,
      o.attempted_at,
      COALESCE(pa.request->>'account_sid' LIKE 'AC_SYNTH_%', l.connection = 'simulated') AS simulated,
      COALESCE(
        a.actor = auth.uid()
        AND public.crm_can_access(l.tenant_id, p_location)
        AND (
          public.crm_location_calling_open(l)
          OR (p.operator_id = auth.uid() AND public.crm_pilot_operator_allowed(auth.uid(), l.tenant_id, p_location))
        ),
        false
      ) AS can_control,
      (
        SELECT jsonb_build_object(
          'status', e.status,
          'at', e.received_at,
          'duration_seconds', CASE WHEN e.evidence->>'CallDuration' ~ '^[0-9]{1,7}$' THEN (e.evidence->>'CallDuration')::int ELSE NULL END
        )
        FROM public.crm_provider_events e
        WHERE e.location_id = p_location
          AND e.tenant_id = l.tenant_id
          AND e.kind = 'call_staff_status'
          AND e.evidence->>'attempt_id' = pa.id::text
        ORDER BY
          CASE WHEN e.status IN ('completed', 'busy', 'no-answer', 'failed', 'canceled') THEN 0 ELSE 1 END,
          CASE e.status WHEN 'in-progress' THEN 0 WHEN 'ringing' THEN 1 ELSE 2 END,
          e.received_at DESC
        LIMIT 1
      ) AS staff,
      (
        SELECT jsonb_build_object(
          'status', e.status,
          'at', e.received_at,
          'duration_seconds', CASE WHEN e.evidence->>'CallDuration' ~ '^[0-9]{1,7}$' THEN (e.evidence->>'CallDuration')::int ELSE NULL END
        )
        FROM public.crm_provider_events e
        WHERE e.location_id = p_location
          AND e.tenant_id = l.tenant_id
          AND e.kind = 'call_recipient_status'
          AND e.evidence->>'attempt_id' = pa.id::text
        ORDER BY
          CASE WHEN e.status IN ('completed', 'busy', 'no-answer', 'failed', 'canceled') THEN 0 ELSE 1 END,
          CASE e.status WHEN 'in-progress' THEN 0 WHEN 'ringing' THEN 1 ELSE 2 END,
          e.received_at DESC
        LIMIT 1
      ) AS recipient
    FROM public.crm_outbox o
    JOIN public.crm_threads ct ON ct.id = o.thread_id AND ct.location_id = p_location
    JOIN public.crm_actions a ON a.location_id = o.location_id AND a.key = o.logical_key AND a.thread_id = o.thread_id
    LEFT JOIN public.crm_pilot_attempts pa ON pa.outbox_id = o.id
    WHERE o.location_id = p_location
      AND o.tenant_id = l.tenant_id
      AND o.purpose = 'call'
      AND ((p_thread IS NULL AND a.actor = auth.uid()) OR o.thread_id = p_thread)
    ORDER BY o.created_at DESC
    LIMIT 50
  ) c;

  RETURN jsonb_build_object(
    'actor_id', auth.uid(),
    'location_id', p_location,
    'caller', l.sender,
    'thread', CASE
      WHEN p_thread IS NULL THEN NULL
      ELSE jsonb_build_object(
        'id', t.id,
        'name', t.data->>'parent',
        'phone', t.phone,
        'revision', (t.data->>'revision')::int,
        'voice_consent', COALESCE((t.data->>'voice_consent')::boolean, false)
      )
    END,
    'eligibility', jsonb_build_object('ready', blocked IS NULL, 'reason', blocked),
    'methods', jsonb_build_object(
      'phone', jsonb_build_object('ready', phone_reason IS NULL, 'reason', phone_reason),
      'browser', jsonb_build_object('ready', false, 'reason', 'Browser calling is not connected yet. Use My phone when available.')
    ),
    'agent', jsonb_build_object('ready', false, 'reason', 'Live call assistance is not connected yet. You can still make an ordinary call.'),
    'calls', calls
  );
END;
$$;

COMMIT;
