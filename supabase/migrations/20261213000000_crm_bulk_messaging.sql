-- GoHighLevel-style CRM bulk SMS and email messaging.
-- Reuses existing Twilio SMS and Gmail pipelines, DND-only (STOP) enforcement,
-- contact-only thread auto-creation, and idempotent crm_messaging_attempts linking.

BEGIN;

CREATE TABLE IF NOT EXISTS public.crm_bulk_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.crm_locations(location_id),
  actor_id uuid NOT NULL,
  action_key uuid NOT NULL,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  channel text NOT NULL CHECK (channel IN ('sms', 'email')),
  delivery_mode text NOT NULL CHECK (delivery_mode IN ('immediate', 'scheduled', 'drip')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'paused', 'completed', 'cancelled', 'failed')),
  pause_reason text,
  subject_template text,
  body_template text NOT NULL,
  location_timezone text NOT NULL DEFAULT 'UTC',
  scheduled_at timestamptz,
  drip_batch_size integer CHECK (drip_batch_size IS NULL OR drip_batch_size BETWEEN 1 AND 500),
  drip_interval_minutes integer CHECK (drip_interval_minutes IS NULL OR drip_interval_minutes BETWEEN 1 AND 10080),
  selection_mode text NOT NULL DEFAULT 'ids' CHECK (selection_mode IN ('ids', 'filters')),
  selection_summary text,
  total_selected integer NOT NULL DEFAULT 0,
  eligible_count integer NOT NULL DEFAULT 0,
  skipped_dnd_count integer NOT NULL DEFAULT 0,
  skipped_missing_endpoint_count integer NOT NULL DEFAULT 0,
  sent_count integer NOT NULL DEFAULT 0,
  queued_count integer NOT NULL DEFAULT 0,
  failed_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  UNIQUE (location_id, action_key)
);

CREATE TABLE IF NOT EXISTS public.crm_bulk_recipients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.crm_bulk_batches(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.crm_locations(location_id),
  contact_id text NOT NULL,
  family_id uuid,
  thread_id uuid REFERENCES public.crm_threads(id),
  contact_name text NOT NULL,
  endpoint text,
  status text NOT NULL CHECK (status IN (
    'queued',
    'claiming',
    'sent',
    'skipped_dnd',
    'skipped_missing_endpoint',
    'failed',
    'cancelled'
  )),
  skip_or_error_reason text,
  rendered_subject text,
  rendered_body text,
  scheduled_for timestamptz NOT NULL DEFAULT now(),
  attempt_key uuid NOT NULL DEFAULT gen_random_uuid(),
  attempt_id uuid REFERENCES public.crm_messaging_attempts(id),
  provider_id text,
  claimed_at timestamptz,
  claimed_by text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (batch_id, contact_id),
  UNIQUE (attempt_key)
);

CREATE INDEX IF NOT EXISTS crm_bulk_batches_loc_created_idx
  ON public.crm_bulk_batches(location_id, created_at DESC);

CREATE INDEX IF NOT EXISTS crm_bulk_batches_active_idx
  ON public.crm_bulk_batches(status, location_id)
  WHERE status IN ('queued', 'sending');

CREATE INDEX IF NOT EXISTS crm_bulk_recipients_due_idx
  ON public.crm_bulk_recipients(location_id, status, scheduled_for)
  WHERE status = 'queued';

CREATE INDEX IF NOT EXISTS crm_bulk_recipients_batch_idx
  ON public.crm_bulk_recipients(batch_id, status, created_at);

ALTER TABLE public.crm_bulk_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_bulk_recipients ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.crm_bulk_batches, public.crm_bulk_recipients FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.crm_bulk_batches, public.crm_bulk_recipients TO service_role;

-- Live DND (STOP) lookup for a location so pre-flight classification matches live enforcement.
CREATE OR REPLACE FUNCTION public.crm_bulk_dnd_status(p_location uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'threads', COALESCE(jsonb_agg(DISTINCT id::text) FILTER (WHERE data->>'hold' = 'STOP'), '[]'::jsonb),
    'phones', COALESCE(jsonb_agg(DISTINCT phone) FILTER (WHERE data->>'hold' = 'STOP' AND NULLIF(trim(phone), '') IS NOT NULL AND phone NOT LIKE 'email:%'), '[]'::jsonb),
    'emails', COALESCE(jsonb_agg(DISTINCT lower(trim(data->>'email'))) FILTER (WHERE data->>'hold' = 'STOP' AND NULLIF(trim(data->>'email'), '') IS NOT NULL), '[]'::jsonb)
  )
  FROM public.crm_threads
  WHERE location_id = p_location;
$$;

REVOKE ALL ON FUNCTION public.crm_bulk_dnd_status(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_dnd_status(uuid) TO service_role;

-- Live channel readiness and daily cap usage for a location + channel.
CREATE OR REPLACE FUNCTION public.crm_bulk_daily_usage(p_location uuid, p_channel text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c public.crm_messaging_channels%ROWTYPE;
  g text;
  cap integer;
  used integer;
  is_ready boolean := false;
  reason text := NULL;
BEGIN
  IF p_channel NOT IN ('sms', 'email') THEN
    RAISE EXCEPTION 'Invalid messaging channel';
  END IF;

  SELECT * INTO c
  FROM public.crm_messaging_channels
  WHERE location_id = p_location AND channel = p_channel;

  g := public.crm_messaging_generation(p_location, p_channel);

  IF c.location_id IS NULL OR c.mode NOT IN ('test', 'live') THEN
    reason := CASE WHEN c.mode = 'paused' THEN 'Messaging is paused' ELSE 'Messaging is off or paused' END;
  ELSIF c.generation IS DISTINCT FROM g THEN
    reason := 'Connection changed; repeat testing';
  ELSIF c.mode = 'test' AND (c.expires_at IS NULL OR c.expires_at <= now()) THEN
    reason := 'Testing expired';
  ELSIF EXISTS (
    SELECT 1 FROM public.crm_messaging_attempts
    WHERE location_id = p_location AND channel = p_channel AND status IN ('attempting', 'unknown')
  ) THEN
    reason := 'Reconcile uncertain sends before sending another message';
  ELSE
    is_ready := true;
  END IF;

  cap := CASE
    WHEN c.mode = 'test' THEN LEAST(5, COALESCE((c.policy->>'daily_cap')::int, 5))
    ELSE COALESCE((c.policy->>'daily_cap')::int, 500)
  END;

  SELECT count(*)::int INTO used
  FROM public.crm_messaging_attempts
  WHERE location_id = p_location
    AND channel = p_channel
    AND attempted_at IS NOT NULL
    AND created_at > now() - interval '24 hours';

  IF is_ready AND used >= cap THEN
    is_ready := false;
    reason := 'Location channel daily limit reached';
  END IF;

  RETURN jsonb_build_object(
    'mode', COALESCE(c.mode, 'off'),
    'sender', c.sender,
    'ready', is_ready,
    'reason', reason,
    'daily_cap', cap,
    'used_today', used,
    'remaining_today', GREATEST(0, cap - used)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.crm_bulk_daily_usage(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_daily_usage(uuid, text) TO service_role;

-- Recompute batch aggregate counters and completion state.
CREATE OR REPLACE FUNCTION public.crm_bulk_recalculate_batch(p_batch_id uuid)
RETURNS public.crm_bulk_batches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  b public.crm_bulk_batches%ROWTYPE;
  v_sent integer := 0;
  v_queued integer := 0;
  v_claiming integer := 0;
  v_failed integer := 0;
  v_dnd integer := 0;
  v_missing integer := 0;
  v_next_status text;
BEGIN
  SELECT * INTO b FROM public.crm_bulk_batches WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT
    count(*) FILTER (WHERE status = 'sent')::int,
    count(*) FILTER (WHERE status = 'queued')::int,
    count(*) FILTER (WHERE status = 'claiming')::int,
    count(*) FILTER (WHERE status = 'failed')::int,
    count(*) FILTER (WHERE status = 'skipped_dnd')::int,
    count(*) FILTER (WHERE status = 'skipped_missing_endpoint')::int
  INTO v_sent, v_queued, v_claiming, v_failed, v_dnd, v_missing
  FROM public.crm_bulk_recipients
  WHERE batch_id = p_batch_id;

  v_next_status := b.status;
  IF b.status NOT IN ('cancelled', 'paused') AND v_queued = 0 AND v_claiming = 0 THEN
    v_next_status := CASE
      WHEN v_sent = 0 AND v_failed > 0 THEN 'failed'
      ELSE 'completed'
    END;
  END IF;

  UPDATE public.crm_bulk_batches
  SET
    sent_count = v_sent,
    queued_count = v_queued + v_claiming,
    failed_count = v_failed,
    skipped_dnd_count = v_dnd,
    skipped_missing_endpoint_count = v_missing,
    status = v_next_status,
    completed_at = CASE
      WHEN v_next_status IN ('completed', 'failed') AND completed_at IS NULL THEN now()
      ELSE completed_at
    END,
    updated_at = now()
  WHERE id = p_batch_id
  RETURNING * INTO b;

  RETURN b;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_bulk_recalculate_batch(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_recalculate_batch(uuid) TO service_role;

-- Create a bulk messaging batch and its recipient rows idempotently.
CREATE OR REPLACE FUNCTION public.crm_bulk_create_batch(
  p_tenant uuid,
  p_actor uuid,
  p_role text,
  p_location uuid,
  p_args jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_action_key uuid;
  v_existing public.crm_bulk_batches%ROWTYPE;
  v_batch public.crm_bulk_batches%ROWTYPE;
  v_channel text := p_args->>'channel';
  v_mode text := p_args->>'delivery_mode';
  v_name text := trim(COALESCE(p_args->>'name', ''));
  v_body text := COALESCE(p_args->>'body_template', '');
  v_subject text := NULLIF(trim(COALESCE(p_args->>'subject_template', '')), '');
  v_tz text := COALESCE(NULLIF(trim(p_args->>'location_timezone'), ''), 'UTC');
  v_scheduled_at timestamptz := NULLIF(p_args->>'scheduled_at', '')::timestamptz;
  v_drip_size integer := NULLIF(p_args->>'drip_batch_size', '')::integer;
  v_drip_interval integer := NULLIF(p_args->>'drip_interval_minutes', '')::integer;
  v_selection_mode text := COALESCE(NULLIF(p_args->>'selection_mode', ''), 'ids');
  v_selection_summary text := left(COALESCE(p_args->>'selection_summary', ''), 200);
  v_recipients jsonb := COALESCE(p_args->'recipients', '[]'::jsonb);
  v_item jsonb;
  v_eligible integer := 0;
  v_dnd integer := 0;
  v_missing integer := 0;
  v_total integer := 0;
BEGIN
  IF p_role NOT IN ('owner', 'admin', 'super_admin') THEN
    RAISE EXCEPTION 'Owner or Location Admin permission required for bulk messaging';
  END IF;

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', p_actor,
      'tenant_id', p_tenant,
      'app_role', p_role,
      'role', 'authenticated'
    )::text,
    true
  );

  IF NOT EXISTS (SELECT 1 FROM public.crm_locations WHERE location_id = p_location AND tenant_id = p_tenant)
     OR NOT COALESCE(public.crm_can_access(p_tenant, p_location), false)
     OR NOT COALESCE(public.crm_suite_manager(p_location), false) THEN
    RAISE EXCEPTION 'Location manager permission required for bulk messaging';
  END IF;

  v_action_key := (p_args->>'action_key')::uuid;
  IF v_action_key IS NULL THEN
    RAISE EXCEPTION 'Stable action key is required';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('crm-bulk:' || p_location::text, 0));

  SELECT * INTO v_existing
  FROM public.crm_bulk_batches
  WHERE location_id = p_location AND action_key = v_action_key;

  IF FOUND THEN
    RETURN to_jsonb(v_existing);
  END IF;

  IF v_channel NOT IN ('sms', 'email') THEN
    RAISE EXCEPTION 'Channel must be sms or email';
  END IF;
  IF v_mode NOT IN ('immediate', 'scheduled', 'drip') THEN
    RAISE EXCEPTION 'Delivery mode must be immediate, scheduled, or drip';
  END IF;
  IF length(v_name) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Action name must be between 1 and 120 characters';
  END IF;
  IF length(trim(v_body)) = 0 OR length(v_body) > (CASE WHEN v_channel = 'sms' THEN 1600 ELSE 4000 END) THEN
    RAISE EXCEPTION 'Message length is invalid';
  END IF;
  IF v_channel = 'email' AND (v_subject IS NULL OR length(v_subject) > 200 OR v_subject ~ E'[\r\n]') THEN
    RAISE EXCEPTION 'Email subject must be single-line and 200 characters or fewer';
  END IF;
  IF jsonb_typeof(v_recipients) <> 'array' OR jsonb_array_length(v_recipients) = 0 THEN
    RAISE EXCEPTION 'Select at least one contact for bulk messaging';
  END IF;

  v_total := jsonb_array_length(v_recipients);

  INSERT INTO public.crm_bulk_batches (
    tenant_id,
    location_id,
    actor_id,
    action_key,
    name,
    channel,
    delivery_mode,
    status,
    subject_template,
    body_template,
    location_timezone,
    scheduled_at,
    drip_batch_size,
    drip_interval_minutes,
    selection_mode,
    selection_summary,
    total_selected
  ) VALUES (
    p_tenant,
    p_location,
    p_actor,
    v_action_key,
    v_name,
    v_channel,
    v_mode,
    'queued',
    v_subject,
    v_body,
    v_tz,
    v_scheduled_at,
    v_drip_size,
    v_drip_interval,
    v_selection_mode,
    v_selection_summary,
    v_total
  ) RETURNING * INTO v_batch;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_recipients) LOOP
    INSERT INTO public.crm_bulk_recipients (
      batch_id,
      tenant_id,
      location_id,
      contact_id,
      family_id,
      thread_id,
      contact_name,
      endpoint,
      status,
      skip_or_error_reason,
      scheduled_for
    ) VALUES (
      v_batch.id,
      p_tenant,
      p_location,
      v_item->>'contact_id',
      NULLIF(v_item->>'family_id', '')::uuid,
      NULLIF(v_item->>'thread_id', '')::uuid,
      left(COALESCE(NULLIF(trim(v_item->>'contact_name'), ''), 'Contact'), 120),
      NULLIF(trim(COALESCE(v_item->>'endpoint', '')), ''),
      v_item->>'status',
      NULLIF(left(COALESCE(v_item->>'reason', ''), 300), ''),
      COALESCE(NULLIF(v_item->>'scheduled_for', '')::timestamptz, now())
    )
    ON CONFLICT (batch_id, contact_id) DO NOTHING;
  END LOOP;

  SELECT
    count(*) FILTER (WHERE status = 'queued')::int,
    count(*) FILTER (WHERE status = 'skipped_dnd')::int,
    count(*) FILTER (WHERE status = 'skipped_missing_endpoint')::int
  INTO v_eligible, v_dnd, v_missing
  FROM public.crm_bulk_recipients
  WHERE batch_id = v_batch.id;

  UPDATE public.crm_bulk_batches
  SET
    eligible_count = v_eligible,
    queued_count = v_eligible,
    skipped_dnd_count = v_dnd,
    skipped_missing_endpoint_count = v_missing,
    status = CASE WHEN v_eligible > 0 THEN 'queued' ELSE 'completed' END,
    completed_at = CASE WHEN v_eligible = 0 THEN now() ELSE NULL END,
    updated_at = now()
  WHERE id = v_batch.id
  RETURNING * INTO v_batch;

  RETURN to_jsonb(v_batch);
END;
$$;

REVOKE ALL ON FUNCTION public.crm_bulk_create_batch(uuid, uuid, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_create_batch(uuid, uuid, text, uuid, jsonb) TO service_role;

-- List bulk batches for a location (or inspect one batch with per-recipient details).
CREATE OR REPLACE FUNCTION public.crm_bulk_list_batches(
  p_tenant uuid,
  p_actor uuid,
  p_role text,
  p_location uuid,
  p_batch_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_batch public.crm_bulk_batches%ROWTYPE;
BEGIN
  IF p_role NOT IN ('owner', 'admin', 'super_admin') THEN
    RAISE EXCEPTION 'Owner or Location Admin permission required for bulk messaging';
  END IF;

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', p_actor,
      'tenant_id', p_tenant,
      'app_role', p_role,
      'role', 'authenticated'
    )::text,
    true
  );

  IF NOT EXISTS (SELECT 1 FROM public.crm_locations WHERE location_id = p_location AND tenant_id = p_tenant)
     OR NOT COALESCE(public.crm_can_access(p_tenant, p_location), false)
     OR NOT COALESCE(public.crm_suite_manager(p_location), false) THEN
    RAISE EXCEPTION 'Location manager permission required for bulk messaging';
  END IF;

  IF p_batch_id IS NOT NULL THEN
    SELECT * INTO v_batch
    FROM public.crm_bulk_batches
    WHERE id = p_batch_id AND location_id = p_location AND tenant_id = p_tenant;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Bulk action not found';
    END IF;

    RETURN jsonb_build_object(
      'batch', to_jsonb(v_batch),
      'recipients', COALESCE((
        SELECT jsonb_agg(to_jsonb(r) ORDER BY
          CASE r.status
            WHEN 'failed' THEN 1
            WHEN 'claiming' THEN 2
            WHEN 'queued' THEN 3
            WHEN 'sent' THEN 4
            WHEN 'skipped_dnd' THEN 5
            WHEN 'skipped_missing_endpoint' THEN 6
            ELSE 7
          END,
          r.scheduled_for ASC,
          r.created_at ASC
        )
        FROM (
          SELECT id, contact_id, thread_id, contact_name, endpoint, status,
                 skip_or_error_reason, scheduled_for, attempt_id, provider_id, sent_at, created_at
          FROM public.crm_bulk_recipients
          WHERE batch_id = p_batch_id AND location_id = p_location
          LIMIT 500
        ) r
      ), '[]'::jsonb)
    );
  END IF;

  RETURN jsonb_build_object(
    'batches', COALESCE((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM (
        SELECT *
        FROM public.crm_bulk_batches
        WHERE location_id = p_location AND tenant_id = p_tenant
        ORDER BY created_at DESC
        LIMIT 50
      ) x
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.crm_bulk_list_batches(uuid, uuid, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_list_batches(uuid, uuid, text, uuid, uuid) TO service_role;

-- Pause, resume, or cancel a bulk messaging batch.
CREATE OR REPLACE FUNCTION public.crm_bulk_control_batch(
  p_tenant uuid,
  p_actor uuid,
  p_role text,
  p_location uuid,
  p_batch_id uuid,
  p_action text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_batch public.crm_bulk_batches%ROWTYPE;
BEGIN
  IF p_role NOT IN ('owner', 'admin', 'super_admin') THEN
    RAISE EXCEPTION 'Owner or Location Admin permission required for bulk messaging';
  END IF;
  IF p_action NOT IN ('pause', 'resume', 'cancel') THEN
    RAISE EXCEPTION 'Unsupported bulk batch action';
  END IF;

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', p_actor,
      'tenant_id', p_tenant,
      'app_role', p_role,
      'role', 'authenticated'
    )::text,
    true
  );

  IF NOT EXISTS (SELECT 1 FROM public.crm_locations WHERE location_id = p_location AND tenant_id = p_tenant)
     OR NOT COALESCE(public.crm_can_access(p_tenant, p_location), false)
     OR NOT COALESCE(public.crm_suite_manager(p_location), false) THEN
    RAISE EXCEPTION 'Location manager permission required for bulk messaging';
  END IF;

  SELECT * INTO v_batch
  FROM public.crm_bulk_batches
  WHERE id = p_batch_id AND location_id = p_location AND tenant_id = p_tenant
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bulk action not found';
  END IF;

  IF p_action = 'pause' THEN
    IF v_batch.status NOT IN ('queued', 'sending') THEN
      RAISE EXCEPTION 'Only queued or active bulk actions can be paused';
    END IF;
    UPDATE public.crm_bulk_batches
    SET status = 'paused',
        pause_reason = COALESCE(NULLIF(trim(p_reason), ''), 'Paused by staff'),
        updated_at = now()
    WHERE id = p_batch_id
    RETURNING * INTO v_batch;
  ELSIF p_action = 'resume' THEN
    IF v_batch.status <> 'paused' THEN
      RAISE EXCEPTION 'Only paused bulk actions can be resumed';
    END IF;
    UPDATE public.crm_bulk_batches
    SET status = CASE WHEN queued_count > 0 THEN 'queued' ELSE 'completed' END,
        pause_reason = NULL,
        completed_at = CASE WHEN queued_count = 0 AND completed_at IS NULL THEN now() ELSE completed_at END,
        updated_at = now()
    WHERE id = p_batch_id
    RETURNING * INTO v_batch;
  ELSIF p_action = 'cancel' THEN
    IF v_batch.status IN ('completed', 'cancelled') THEN
      RETURN to_jsonb(v_batch);
    END IF;
    UPDATE public.crm_bulk_recipients
    SET status = 'cancelled',
        skip_or_error_reason = COALESCE(NULLIF(trim(p_reason), ''), 'Cancelled by staff'),
        updated_at = now()
    WHERE batch_id = p_batch_id AND status = 'queued';

    UPDATE public.crm_bulk_batches
    SET status = 'cancelled',
        pause_reason = NULL,
        cancelled_at = now(),
        updated_at = now()
    WHERE id = p_batch_id;

    v_batch := public.crm_bulk_recalculate_batch(p_batch_id);
  END IF;

  RETURN to_jsonb(v_batch);
END;
$$;

REVOKE ALL ON FUNCTION public.crm_bulk_control_batch(uuid, uuid, text, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_control_batch(uuid, uuid, text, uuid, uuid, text, text) TO service_role;

-- Claim due queued recipients safely without overlap across concurrent workers.
CREATE OR REPLACE FUNCTION public.crm_bulk_claim_due(
  p_location uuid DEFAULT NULL,
  p_limit integer DEFAULT 10,
  p_worker_id text DEFAULT 'worker'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 10), 50));
  v_claimed jsonb := '[]'::jsonb;
BEGIN
  -- Reclaim stale unattempted claims (older than 5 minutes) only when no attempt row exists.
  UPDATE public.crm_bulk_recipients r
  SET status = 'queued', claimed_at = NULL, claimed_by = NULL, updated_at = now()
  WHERE r.status = 'claiming'
    AND r.claimed_at < now() - interval '5 minutes'
    AND r.attempt_id IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.crm_messaging_attempts a WHERE a.id = r.attempt_key
    )
    AND (p_location IS NULL OR r.location_id = p_location);

  WITH due AS (
    SELECT r.id, r.batch_id
    FROM public.crm_bulk_recipients r
    JOIN public.crm_bulk_batches b ON b.id = r.batch_id
    WHERE b.status IN ('queued', 'sending')
      AND r.status = 'queued'
      AND r.scheduled_for <= now()
      AND (p_location IS NULL OR r.location_id = p_location)
    ORDER BY r.scheduled_for ASC, r.created_at ASC
    LIMIT v_limit
    FOR UPDATE OF r SKIP LOCKED
  ),
  marked AS (
    UPDATE public.crm_bulk_recipients r
    SET status = 'claiming',
        claimed_at = now(),
        claimed_by = left(COALESCE(p_worker_id, 'worker'), 80),
        updated_at = now()
    FROM due
    WHERE r.id = due.id
    RETURNING r.*
  ),
  active_batches AS (
    UPDATE public.crm_bulk_batches b
    SET status = 'sending',
        started_at = COALESCE(b.started_at, now()),
        updated_at = now()
    WHERE b.id IN (SELECT DISTINCT batch_id FROM marked)
      AND b.status = 'queued'
    RETURNING b.id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'recipient_id', m.id,
    'batch_id', m.batch_id,
    'tenant_id', m.tenant_id,
    'location_id', m.location_id,
    'contact_id', m.contact_id,
    'family_id', m.family_id,
    'thread_id', m.thread_id,
    'contact_name', m.contact_name,
    'endpoint', m.endpoint,
    'attempt_key', m.attempt_key,
    'channel', b.channel,
    'actor_id', b.actor_id,
    'subject_template', b.subject_template,
    'body_template', b.body_template,
    'batch_name', b.name
  ) ORDER BY m.scheduled_for ASC, m.created_at ASC), '[]'::jsonb)
  INTO v_claimed
  FROM marked m
  JOIN public.crm_bulk_batches b ON b.id = m.batch_id;

  RETURN v_claimed;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_bulk_claim_due(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_claim_due(uuid, integer, text) TO service_role;

-- Ensure a contact has a conversation thread (auto-creating a contact-only thread if needed)
-- and check live DND (hold = 'STOP') status.
CREATE OR REPLACE FUNCTION public.crm_bulk_ensure_thread(
  p_tenant uuid,
  p_location uuid,
  p_contact_id text,
  p_family_id uuid DEFAULT NULL,
  p_name text DEFAULT 'Contact',
  p_phone text DEFAULT NULL,
  p_email text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_thread public.crm_threads%ROWTYPE;
  v_tid uuid;
  v_phone text := NULLIF(trim(COALESCE(p_phone, '')), '');
  v_email text := NULLIF(lower(trim(COALESCE(p_email, ''))), '');
  v_is_dnd boolean := false;
  v_thread_phone text;
BEGIN
  -- 1. Live DND check across any matching thread in this location.
  SELECT EXISTS (
    SELECT 1 FROM public.crm_threads
    WHERE location_id = p_location
      AND tenant_id = p_tenant
      AND data->>'hold' = 'STOP'
      AND (
        (p_contact_id LIKE 'thread:%' AND id = split_part(p_contact_id, ':', 2)::uuid)
        OR (p_family_id IS NOT NULL AND family_id = p_family_id)
        OR (v_phone IS NOT NULL AND phone = v_phone)
        OR (v_email IS NOT NULL AND lower(trim(COALESCE(data->>'email', ''))) = v_email)
      )
  ) INTO v_is_dnd;

  -- 2. Locate existing thread.
  IF p_contact_id LIKE 'thread:%' THEN
    BEGIN
      v_tid := split_part(p_contact_id, ':', 2)::uuid;
      SELECT * INTO v_thread FROM public.crm_threads
      WHERE id = v_tid AND location_id = p_location AND tenant_id = p_tenant;
    EXCEPTION WHEN invalid_text_representation THEN
      v_tid := NULL;
    END;
  END IF;

  IF v_thread.id IS NULL AND p_family_id IS NOT NULL THEN
    SELECT * INTO v_thread FROM public.crm_threads
    WHERE family_id = p_family_id AND location_id = p_location AND tenant_id = p_tenant
    ORDER BY created_at DESC NULLS LAST, id ASC
    LIMIT 1;
  END IF;

  IF v_thread.id IS NULL AND v_phone IS NOT NULL THEN
    SELECT * INTO v_thread FROM public.crm_threads
    WHERE location_id = p_location AND tenant_id = p_tenant AND phone = v_phone
    ORDER BY created_at DESC NULLS LAST, id ASC
    LIMIT 1;
  END IF;

  IF v_thread.id IS NULL AND v_email IS NOT NULL THEN
    SELECT * INTO v_thread FROM public.crm_threads
    WHERE location_id = p_location AND tenant_id = p_tenant
      AND (phone = 'email:' || v_email OR lower(trim(COALESCE(data->>'email', ''))) = v_email)
    ORDER BY created_at DESC NULLS LAST, id ASC
    LIMIT 1;
  END IF;

  -- 3. Auto-create a contact-only thread if none exists (DND-only: hold = NULL).
  IF v_thread.id IS NULL THEN
    v_thread_phone := COALESCE(v_phone, CASE WHEN v_email IS NOT NULL THEN 'email:' || v_email ELSE NULL END);
    IF v_thread_phone IS NULL THEN
      RETURN jsonb_build_object(
        'thread_id', NULL,
        'thread_revision', NULL,
        'is_dnd', v_is_dnd,
        'phone', NULL,
        'email', NULL
      );
    END IF;
    v_tid := gen_random_uuid();
    INSERT INTO public.crm_threads (id, tenant_id, location_id, family_id, phone, data)
    VALUES (
      v_tid,
      p_tenant,
      p_location,
      p_family_id,
      v_thread_phone,
      jsonb_build_object(
        'parent', left(COALESCE(NULLIF(trim(p_name), ''), 'Contact'), 120),
        'email', COALESCE(v_email, ''),
        'athlete', '',
        'age', NULL,
        'stage', 'New inquiry',
        'revision', 1,
        'hold', CASE WHEN v_is_dnd THEN 'STOP' ELSE NULL END,
        'consent', false,
        'email_consent', false,
        'voice_consent', false,
        'verified', false,
        'contact_reviewed', false,
        'contact_kind', 'lead',
        'owner', NULL,
        'sms_draft', '',
        'note_draft', '',
        'events', '[]'::jsonb,
        'offered', '[]'::jsonb,
        'nurture', jsonb_build_object('status', 'paused', 'reason', 'Contact-only thread created for bulk messaging')
      )
    )
    RETURNING * INTO v_thread;
  ELSE
    -- Keep thread email populated if the contact has an email and the thread did not store it yet.
    IF v_email IS NOT NULL AND NULLIF(trim(COALESCE(v_thread.data->>'email', '')), '') IS NULL THEN
      UPDATE public.crm_threads
      SET data = data || jsonb_build_object('email', v_email)
      WHERE id = v_thread.id
      RETURNING * INTO v_thread;
    END IF;
  END IF;

  IF v_thread.data->>'hold' = 'STOP' THEN
    v_is_dnd := true;
  END IF;

  RETURN jsonb_build_object(
    'thread_id', v_thread.id,
    'thread_revision', COALESCE((v_thread.data->>'revision')::int, 1),
    'is_dnd', v_is_dnd,
    'phone', CASE WHEN v_thread.phone LIKE 'email:%' THEN NULL ELSE v_thread.phone END,
    'email', NULLIF(lower(trim(COALESCE(v_thread.data->>'email', ''))), '')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.crm_bulk_ensure_thread(uuid, uuid, text, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_ensure_thread(uuid, uuid, text, uuid, text, text, text) TO service_role;

-- Finalize a claimed recipient (or pause the batch cleanly and re-queue if daily cap/channel pause hit).
CREATE OR REPLACE FUNCTION public.crm_bulk_finish_recipient(
  p_recipient_id uuid,
  p_status text,
  p_thread_id uuid DEFAULT NULL,
  p_attempt_id uuid DEFAULT NULL,
  p_provider_id text DEFAULT NULL,
  p_reason text DEFAULT NULL,
  p_rendered_subject text DEFAULT NULL,
  p_rendered_body text DEFAULT NULL,
  p_pause_batch_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r public.crm_bulk_recipients%ROWTYPE;
  b public.crm_bulk_batches%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.crm_bulk_recipients WHERE id = p_recipient_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN '{"missing":true}'::jsonb;
  END IF;

  IF p_pause_batch_reason IS NOT NULL THEN
    -- Release the unattempted recipient back to queued and pause the parent batch cleanly.
    UPDATE public.crm_bulk_recipients
    SET status = 'queued',
        claimed_at = NULL,
        claimed_by = NULL,
        thread_id = COALESCE(p_thread_id, thread_id),
        updated_at = now()
    WHERE id = p_recipient_id;

    UPDATE public.crm_bulk_batches
    SET status = 'paused',
        pause_reason = left(p_pause_batch_reason, 250),
        updated_at = now()
    WHERE id = r.batch_id AND status IN ('queued', 'sending');

    b := public.crm_bulk_recalculate_batch(r.batch_id);
    RETURN to_jsonb(b);
  END IF;

  IF p_status NOT IN ('sent', 'skipped_dnd', 'skipped_missing_endpoint', 'failed', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid recipient terminal status';
  END IF;

  UPDATE public.crm_bulk_recipients
  SET status = p_status,
      thread_id = COALESCE(p_thread_id, thread_id),
      attempt_id = COALESCE(p_attempt_id, attempt_id),
      provider_id = COALESCE(p_provider_id, provider_id),
      skip_or_error_reason = NULLIF(left(COALESCE(p_reason, ''), 300), ''),
      rendered_subject = COALESCE(p_rendered_subject, rendered_subject),
      rendered_body = COALESCE(p_rendered_body, rendered_body),
      sent_at = CASE WHEN p_status = 'sent' THEN COALESCE(sent_at, now()) ELSE sent_at END,
      updated_at = now()
  WHERE id = p_recipient_id;

  b := public.crm_bulk_recalculate_batch(r.batch_id);
  RETURN to_jsonb(b);
END;
$$;

REVOKE ALL ON FUNCTION public.crm_bulk_finish_recipient(uuid, text, uuid, uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_finish_recipient(uuid, text, uuid, uuid, text, text, text, text, text) TO service_role;

COMMIT;
