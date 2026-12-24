-- Call outcomes ("dispositions"): after a call, staff mark it No answer,
-- Answered, Voicemail, Follow up, Not interested or Incorrect number, and the
-- outcome stays in the contact's call history.
--
-- PENDING: not applied by anything. Review, then run in the Supabase SQL editor.
-- Additive only: one new table and three new functions. No existing table,
-- column, trigger or function is changed, and nothing here dials or texts.
-- The older crm_execute 'call_outcome' command is left exactly as it is.
--
-- One outcome per call (a later change replaces it and bumps `revision`).
-- Staff reach this only through the portal's server (service role).

CREATE TABLE public.crm_call_dispositions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.crm_locations(location_id),
  thread_id uuid NOT NULL REFERENCES public.crm_threads(id),
  call_id uuid NOT NULL UNIQUE REFERENCES public.crm_outbox(id),
  outcome text NOT NULL CHECK (outcome IN ('no_answer', 'answered', 'voicemail', 'follow_up', 'not_interested', 'incorrect_number')),
  note text CHECK (note IS NULL OR length(note) <= 500),
  -- The signed-in staff member. No foreign key: staff accounts can be removed
  -- and the history must stay.
  set_by uuid NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_call_dispositions_thread_time ON public.crm_call_dispositions (thread_id, created_at DESC);
CREATE INDEX crm_call_dispositions_location_time ON public.crm_call_dispositions (location_id, created_at DESC);

-- The tenant, location, contact and call must all belong together.
CREATE FUNCTION public.crm_call_disposition_check_scope()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM crm_threads t
    WHERE t.id = NEW.thread_id AND t.tenant_id = NEW.tenant_id AND t.location_id = NEW.location_id
  ) THEN
    RAISE EXCEPTION 'Contact is not at this location' USING ERRCODE = 'CD001';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM crm_outbox o
    WHERE o.id = NEW.call_id AND o.purpose = 'call' AND o.thread_id = NEW.thread_id
      AND o.location_id = NEW.location_id AND o.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Call does not belong to this contact' USING ERRCODE = 'CD002';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER crm_call_dispositions_scope
  BEFORE INSERT OR UPDATE OF tenant_id, location_id, thread_id, call_id ON public.crm_call_dispositions
  FOR EACH ROW EXECUTE FUNCTION public.crm_call_disposition_check_scope();

-- Save (or change) the outcome of one call.
-- Refuses a call that was never dialed. "Follow up" also marks the contact's
-- callback as due, the same field the older staff outcome uses. Every other
-- outcome only records the history: nothing is blocked or suppressed.
CREATE FUNCTION public.crm_call_disposition_set(
  p_tenant uuid, p_location uuid, p_thread uuid, p_call uuid,
  p_outcome text, p_note text, p_actor uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_row crm_call_dispositions;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('no_answer', 'answered', 'voicemail', 'follow_up', 'not_interested', 'incorrect_number') THEN
    RAISE EXCEPTION 'Choose a call outcome' USING ERRCODE = 'CD003';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) > 500 THEN
    RAISE EXCEPTION 'Keep the note under 500 characters' USING ERRCODE = 'CD004';
  END IF;
  -- Lock the call so two staff members saving at once cannot interleave.
  PERFORM 1 FROM crm_outbox o
   WHERE o.id = p_call AND o.purpose = 'call' AND o.thread_id = p_thread
     AND o.location_id = p_location AND o.tenant_id = p_tenant
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Call not found' USING ERRCODE = 'CD005';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM crm_outbox WHERE id = p_call AND attempted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'This call was never dialed, so it has no outcome to record' USING ERRCODE = 'CD006';
  END IF;

  INSERT INTO crm_call_dispositions (tenant_id, location_id, thread_id, call_id, outcome, note, set_by)
  VALUES (p_tenant, p_location, p_thread, p_call, p_outcome, v_note, p_actor)
  ON CONFLICT (call_id) DO UPDATE
    SET outcome = EXCLUDED.outcome, note = EXCLUDED.note, set_by = EXCLUDED.set_by,
        revision = crm_call_dispositions.revision + 1, updated_at = now()
  RETURNING * INTO v_row;

  IF p_outcome = 'follow_up' THEN
    UPDATE crm_threads
       SET data = jsonb_set(
         data, '{callback}',
         CASE WHEN jsonb_typeof(data->'callback') = 'object'
           THEN (data->'callback') || '{"status":"due"}'::jsonb
           ELSE jsonb_build_object('id', gen_random_uuid(), 'reason', 'Staff marked the call for follow-up',
             'question', 'Staff callback required', 'due', now(), 'status', 'due', 'owner', p_actor)
         END)
     WHERE id = p_thread AND tenant_id = p_tenant AND location_id = p_location;
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id, 'call_id', v_row.call_id, 'thread_id', v_row.thread_id, 'outcome', v_row.outcome,
    'note', v_row.note, 'set_by', v_row.set_by, 'revision', v_row.revision,
    'created_at', v_row.created_at, 'updated_at', v_row.updated_at);
END;
$$;

-- A contact's calls, newest first, each with its outcome (null = not yet marked).
CREATE FUNCTION public.crm_call_history(p_tenant uuid, p_location uuid, p_thread uuid, p_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(jsonb_agg(x ORDER BY (x->>'created_at') DESC), '[]'::jsonb)
  FROM (
    SELECT jsonb_build_object(
      'call_id', o.id, 'thread_id', o.thread_id, 'status', o.status,
      'created_at', o.created_at, 'attempted_at', o.attempted_at,
      'outcome', d.outcome, 'note', d.note, 'set_by', d.set_by, 'outcome_at', d.updated_at) AS x
    FROM crm_outbox o
    LEFT JOIN crm_call_dispositions d ON d.call_id = o.id
    WHERE o.tenant_id = p_tenant AND o.location_id = p_location AND o.thread_id = p_thread
      AND o.purpose = 'call' AND o.attempted_at IS NOT NULL
    ORDER BY o.created_at DESC
    LIMIT greatest(1, least(coalesce(p_limit, 50), 200))
  ) q;
$$;

ALTER TABLE public.crm_call_dispositions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_call_dispositions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.crm_call_dispositions TO service_role;
REVOKE ALL ON FUNCTION public.crm_call_disposition_check_scope() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_call_disposition_set(uuid, uuid, uuid, uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_call_history(uuid, uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_call_disposition_set(uuid, uuid, uuid, uuid, text, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.crm_call_history(uuid, uuid, uuid, integer) TO service_role;
