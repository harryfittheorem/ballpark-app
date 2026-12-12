-- Consolidated CRM workflow trigger & runtime fixes:
-- 1. Fix crm_suite_emit calling crm_suite_enroll with 5 args instead of 4 (fixes T2 stage move & T4 appointment booking 409).
-- 2. Fix crm_contacts_execute referencing l.connection on locations instead of crm_locations (fixes T1 add contact 409).
-- 3. Fix crm_tagging_emit_tag_changed_trg to fire on INSERT, UPDATE, and DELETE checking data->>'removed' transitions (fixes T3 Contact tag trigger).
-- 4. Schedule pg_cron job `crm-workflow-advance-every-1min` to run public.crm_suite_advance_all() every minute (fixes stuck active workflow runs).

-- ---------------------------------------------------------------------------
-- 1. Fix crm_suite_emit -> crm_suite_enroll(p_location, w.id, p_thread, p_key)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_suite_emit(
  p_location uuid,
  p_event text,
  p_thread uuid,
  p_key text,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  w public.crm_suite_records%ROWTYPE;
  t public.crm_threads%ROWTYPE;
  op jsonb;
  v_triggers jsonb;
  v_trig jsonb;
  v_matched boolean;
  v_booking_id text := NULLIF(trim(COALESCE(p_payload->>'booking_id', '')), '');
  v_run_id uuid;
BEGIN
  SELECT * INTO t FROM public.crm_threads WHERE id = p_thread AND location_id = p_location;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT data INTO op FROM public.crm_suite_records
  WHERE location_id = p_location AND kind = 'opportunity' AND external_key = p_thread::text;

  FOR w IN
    SELECT * FROM public.crm_suite_records
    WHERE location_id = p_location
      AND kind = 'workflow'
      AND data->>'status' = 'published'
      AND NOT COALESCE((data->>'pause_new')::boolean, true)
  LOOP
    v_matched := false;
    v_triggers := w.data->'triggers';

    IF jsonb_typeof(v_triggers) = 'array' AND jsonb_array_length(v_triggers) > 0 THEN
      FOR v_trig IN SELECT * FROM jsonb_array_elements(v_triggers) LOOP
        IF public.crm_suite_trigger_matches(p_location, p_thread, v_trig, p_event, COALESCE(p_payload, '{}'::jsonb)) THEN
          v_matched := true;
          EXIT;
        END IF;
      END LOOP;
    ELSE
      IF w.data->>'trigger' = p_event THEN
        IF p_event IN ('customer_replied', 'tag_changed', 'stage_changed', 'appointment_status', 'facebook_lead_form_submitted', 'lead_created') THEN
          v_matched := public.crm_suite_trigger_matches(
            p_location,
            p_thread,
            jsonb_build_object('type', p_event, 'filters', COALESCE(w.data->'filters', '{}'::jsonb)),
            p_event,
            COALESCE(p_payload, '{}'::jsonb)
          );
        ELSE
          v_matched := true;
        END IF;
      END IF;
    END IF;

    IF v_matched THEN
      IF p_event = 'appointment_status' AND v_booking_id IS NOT NULL AND COALESCE(w.data->>'reentry', 'never') = 'never' THEN
        IF EXISTS (
          SELECT 1
          FROM public.crm_suite_records r
          WHERE r.location_id = p_location
            AND r.kind = 'run'
            AND r.data->>'workflow_id' = w.id::text
            AND r.data->>'thread_id' = p_thread::text
            AND r.data->>'entry_booking_id' = v_booking_id
        ) THEN
          PERFORM public.crm_suite_record(
            p_location,
            'workflow_log',
            'dedupe:' || w.id::text || ':' || p_thread::text || ':' || v_booking_id,
            jsonb_build_object(
              'workflow_id', w.id,
              'thread_id', p_thread,
              'booking_id', v_booking_id,
              'event', p_event,
              'result', 'skipped_same_appointment_reentry_disabled'
            )
          );
          CONTINUE;
        END IF;
      END IF;

      BEGIN
        v_run_id := public.crm_suite_enroll(p_location, w.id, p_thread, p_key);
        IF p_event = 'appointment_status' AND v_booking_id IS NOT NULL AND v_run_id IS NOT NULL THEN
          UPDATE public.crm_suite_records
          SET data = jsonb_set(data, '{entry_booking_id}', to_jsonb(v_booking_id), true),
              updated_at = now()
          WHERE id = v_run_id;
        END IF;
      EXCEPTION WHEN raise_exception THEN
        PERFORM public.crm_suite_record(
          p_location,
          'audit',
          'entry:' || w.id::text || ':' || p_key,
          jsonb_build_object('kind', 'entry excluded', 'workflow_id', w.id, 'thread_id', p_thread, 'event', p_event, 'reason', SQLERRM)
        );
      END;
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_suite_emit(uuid, text, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_suite_emit(uuid, text, uuid, text, jsonb) TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Fix crm_contacts_execute referencing l.connection instead of crm_locations
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_contacts_execute(p_location uuid, p_command jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  k text; l record; v_connection text; prior record; existing_name text; new_id uuid; profile record; current_contacts jsonb;
  cid text; v_filters jsonb; n text;
BEGIN
  SELECT * INTO l FROM locations WHERE id = p_location;
  IF NOT FOUND THEN RAISE EXCEPTION 'Location not found'; END IF;
  IF NOT crm_can_access(l.tenant_id, p_location) THEN RAISE EXCEPTION 'CRM access required'; END IF;
  SELECT COALESCE(cl.connection, 'missing') INTO v_connection FROM crm_locations cl WHERE cl.location_id = p_location;
  v_connection := COALESCE(v_connection, 'missing');
  k := p_command->>'kind';

  IF k = 'list_save' THEN
    n := trim(p_command->>'name');
    IF NULLIF(n,'') IS NULL OR length(n) > 120 THEN RAISE EXCEPTION 'List name required (max 120 chars)'; END IF;
    SELECT filters::jsonb INTO v_filters FROM crm_contact_lists WHERE id = (p_command->>'id')::uuid AND location_id = p_location;
    BEGIN
      v_filters := (p_command->>'filters')::jsonb;
    EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Invalid list filters'; END;
    IF EXISTS(SELECT 1 FROM crm_contact_lists WHERE location_id = p_location AND id = (p_command->>'id')::uuid) THEN
      UPDATE crm_contact_lists SET name = n, filters = v_filters, version = version + 1, updated_at = now() WHERE id = (p_command->>'id')::uuid;
    ELSE
      INSERT INTO crm_contact_lists(id, tenant_id, location_id, user_id, name, filters)
      VALUES((p_command->>'id')::uuid, l.tenant_id, p_location, auth.uid(), n, v_filters);
    END IF;

  ELSIF k = 'list_delete' THEN
    DELETE FROM crm_contact_lists WHERE id = (p_command->>'id')::uuid AND location_id = p_location;

  ELSIF k = 'contact_create' THEN
    new_id := (p_command->>'id')::uuid;
    IF new_id IS NULL OR NULLIF(trim(p_command->>'name'),'') IS NULL OR length(p_command->>'name') > 120
       OR COALESCE(p_command->>'phone','') !~ '^\+[1-9][0-9]{7,14}$'
       OR length(COALESCE(p_command->>'email','')) > 254
       OR (COALESCE(p_command->>'email','') <> '' AND p_command->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
       OR length(COALESCE(p_command->>'source','')) > 120
    THEN RAISE EXCEPTION 'Contact name, E.164 phone and valid email required'; END IF;

    SELECT data->>'parent' INTO existing_name
    FROM crm_threads
    WHERE location_id = p_location AND phone = p_command->>'phone'
    LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'A contact with this phone number already exists: %. Open the existing contact to send a message or update details.', COALESCE(existing_name, 'Unknown');
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('crm-contact-create:' || p_location::text || new_id::text, 0));
    SELECT * INTO prior FROM crm_actions WHERE location_id = p_location AND key = 'contact-create:' || new_id::text;
    IF FOUND THEN
      IF prior.actor <> auth.uid() OR prior.payload IS DISTINCT FROM p_command THEN RAISE EXCEPTION 'Contact creation key reused with different details'; END IF;
      RETURN crm_contacts_snapshot(p_location);
    END IF;

    INSERT INTO crm_threads(id, tenant_id, location_id, phone, data) VALUES(new_id, l.tenant_id, p_location, p_command->>'phone',
      jsonb_build_object('parent', trim(p_command->>'name'), 'athlete', '', 'age', NULL, 'stage', 'New inquiry', 'revision', 0,
        'hold', 'Contact identity and permission need review', 'consent', false, 'voice_consent', false, 'verified', false,
        'contact_reviewed', false, 'contact_kind', 'lead', 'owner', NULL, 'sms_draft', '', 'note_draft', '',
        'selection', NULL, 'booking', NULL, 'callback', NULL, 'offered', '[]'::jsonb,
        'events', jsonb_build_array(crm_event('contact created', 'staff', 'Contact recorded; no guardian identity or messaging permission inferred.', 'internal only', v_connection = 'simulated')),
        'nurture', jsonb_build_object('status', 'paused', 'reason', 'Contact only; no workflow started')));
    INSERT INTO crm_contact_profiles(location_id, contact_id, data, updated_by)
      VALUES(p_location, 'thread:' || new_id::text, jsonb_build_object('name', trim(p_command->>'name'), 'email', COALESCE(p_command->>'email', ''),
        'note', '', 'owner', '', 'source', COALESCE(p_command->>'source', 'Manual')), auth.uid());
    INSERT INTO crm_actions(tenant_id, location_id, key, thread_id, payload, actor)
      VALUES(l.tenant_id, p_location, 'contact-create:' || new_id::text, new_id, p_command, auth.uid());

  ELSIF k = 'contact_save' THEN
    cid := p_command->>'id';
    current_contacts := crm_contacts_snapshot(p_location);
    IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(current_contacts->'contacts') c WHERE c->>'id' = cid) THEN RAISE EXCEPTION 'Contact not available in this location'; END IF;
    IF jsonb_typeof(p_command->'data') IS DISTINCT FROM 'object'
       OR NULLIF(trim(p_command->'data'->>'name'),'') IS NULL
       OR length(p_command->'data'->>'name') > 120
       OR EXISTS(SELECT 1 FROM jsonb_each(p_command->'data') e WHERE e.key NOT IN ('name','email','note','source','owner')
           OR jsonb_typeof(e.value) <> 'string' OR length(e.value#>>'{}') > 2000)
       OR length(COALESCE(p_command->'data'->>'email','')) > 254
       OR (COALESCE(p_command->'data'->>'email','') <> '' AND p_command->'data'->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
       OR length(COALESCE(p_command->'data'->>'owner','')) > 120 OR length(COALESCE(p_command->'data'->>'source','')) > 120
    THEN RAISE EXCEPTION 'Invalid contact details'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('crm-contact-profile:' || p_location::text || cid, 0));
    SELECT * INTO profile FROM crm_contact_profiles WHERE location_id = p_location AND contact_id = cid FOR UPDATE;
    IF COALESCE(profile.version, 0) IS DISTINCT FROM (p_command->>'version')::int THEN RAISE EXCEPTION 'Contact changed; refresh before saving'; END IF;
    INSERT INTO crm_contact_profiles(location_id, contact_id, data, updated_by) VALUES(p_location, cid, p_command->'data', auth.uid())
      ON CONFLICT(location_id, contact_id) DO UPDATE SET data = EXCLUDED.data, version = crm_contact_profiles.version + 1, updated_by = auth.uid(), updated_at = now();

  ELSIF k IN ('tag_define', 'tag_update', 'filter_preview') THEN
    RETURN crm_contacts_execute_before_workspace(p_location, p_command);

  ELSE
    RAISE EXCEPTION 'Unsupported contacts command';
  END IF;

  RETURN crm_contacts_snapshot(p_location);
END; $$;

REVOKE ALL ON FUNCTION public.crm_contacts_execute(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_contacts_execute(uuid, jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Fix crm_tagging_emit_tag_changed to handle UPSERT (removed flag toggles)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_tagging_emit_tag_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.crm_suite_records%ROWTYPE;
  v_old_removed boolean;
  v_new_removed boolean;
  v_action text;
  v_entity_type text;
  v_entity_id text;
  v_tag_id text;
  v_tag_name text;
  v_thread_id uuid;
BEGIN
  IF pg_trigger_depth() > 3 THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_row := NEW;
    IF v_row.kind <> 'tagging' THEN RETURN NULL; END IF;
    v_new_removed := COALESCE((NEW.data->>'removed')::boolean, false);
    v_action := CASE WHEN v_new_removed THEN 'removed' ELSE 'added' END;
  ELSIF TG_OP = 'UPDATE' THEN
    v_row := NEW;
    IF v_row.kind <> 'tagging' THEN RETURN NULL; END IF;
    v_old_removed := COALESCE((OLD.data->>'removed')::boolean, false);
    v_new_removed := COALESCE((NEW.data->>'removed')::boolean, false);
    IF v_old_removed = v_new_removed THEN
      RETURN NULL;
    END IF;
    v_action := CASE WHEN v_new_removed THEN 'removed' ELSE 'added' END;
  ELSIF TG_OP = 'DELETE' THEN
    v_row := OLD;
    IF v_row.kind <> 'tagging' THEN RETURN NULL; END IF;
    v_old_removed := COALESCE((OLD.data->>'removed')::boolean, false);
    IF v_old_removed THEN
      RETURN NULL;
    END IF;
    v_action := 'removed';
  ELSE
    RETURN NULL;
  END IF;

  v_entity_type := lower(trim(COALESCE(v_row.data->>'entity_type', '')));
  v_entity_id := trim(COALESCE(v_row.data->>'entity_id', ''));
  v_tag_id := trim(COALESCE(v_row.data->>'tag_id', ''));
  IF v_entity_id = '' OR v_tag_id = '' THEN
    RETURN NULL;
  END IF;

  SELECT NULLIF(trim(COALESCE(tr.data->>'name', '')), '')
  INTO v_tag_name
  FROM public.crm_suite_records tr
  WHERE tr.location_id = v_row.location_id
    AND tr.kind = 'tag'
    AND tr.id::text = v_tag_id
  LIMIT 1;
  v_tag_name := COALESCE(v_tag_name, v_tag_id);

  IF v_entity_id ~* '^thread:[0-9a-f-]{36}$' THEN
    v_thread_id := substr(v_entity_id, 8)::uuid;
    PERFORM public.crm_suite_emit(
      v_row.location_id,
      'tag_changed',
      v_thread_id,
      'tag-' || v_action || ':' || v_row.id::text || ':' || gen_random_uuid()::text,
      jsonb_build_object('tag_action', v_action, 'tag_id', v_tag_id, 'tag', v_tag_name)
    );
  ELSIF v_entity_type = 'thread' AND v_entity_id ~* '^[0-9a-f-]{36}$' THEN
    v_thread_id := v_entity_id::uuid;
    PERFORM public.crm_suite_emit(
      v_row.location_id,
      'tag_changed',
      v_thread_id,
      'tag-' || v_action || ':' || v_row.id::text || ':' || gen_random_uuid()::text,
      jsonb_build_object('tag_action', v_action, 'tag_id', v_tag_id, 'tag', v_tag_name)
    );
  ELSIF v_entity_id ~* '^family:[0-9a-f-]{36}$' OR (v_entity_type = 'family' AND v_entity_id ~* '^[0-9a-f-]{36}$') THEN
    FOR v_thread_id IN
      SELECT t.id FROM public.crm_threads t
      WHERE t.location_id = v_row.location_id
        AND t.family_id = (CASE WHEN v_entity_id LIKE 'family:%' THEN substr(v_entity_id, 8)::uuid ELSE v_entity_id::uuid END)
    LOOP
      PERFORM public.crm_suite_emit(
        v_row.location_id,
        'tag_changed',
        v_thread_id,
        'tag-' || v_action || ':' || v_row.id::text || ':' || v_thread_id::text || ':' || gen_random_uuid()::text,
        jsonb_build_object('tag_action', v_action, 'tag_id', v_tag_id, 'tag', v_tag_name)
      );
    END LOOP;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS crm_tagging_emit_tag_changed_trg ON public.crm_suite_records;
CREATE TRIGGER crm_tagging_emit_tag_changed_trg
AFTER INSERT OR UPDATE OR DELETE ON public.crm_suite_records
FOR EACH ROW
EXECUTE FUNCTION public.crm_tagging_emit_tag_changed();

-- ---------------------------------------------------------------------------
-- 4. Ensure crm_suite_advance_all(uuid) exists + schedule pg_cron every 1 min
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_suite_advance_all(p_location uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_loc uuid;
  v_locations_processed int := 0;
  v_pending_sms int := 0;
BEGIN
  FOR v_loc IN
    SELECT DISTINCT r.location_id
    FROM public.crm_suite_records r
    WHERE r.kind = 'run'
      AND r.data->>'status' IN ('active', 'waiting')
      AND COALESCE((r.data->>'next_run_at')::timestamptz, (r.data->>'next_at')::timestamptz, r.created_at) <= now()
      AND (p_location IS NULL OR r.location_id = p_location)
  LOOP
    PERFORM public.crm_suite_advance(v_loc);
    v_locations_processed := v_locations_processed + 1;
  END LOOP;

  SELECT count(*)::int INTO v_pending_sms
  FROM public.crm_suite_records r
  WHERE r.kind = 'run'
    AND r.data->>'status' = 'pending_sms'
    AND (p_location IS NULL OR r.location_id = p_location);

  RETURN jsonb_build_object(
    'locations_processed', v_locations_processed,
    'pending_sms_count', v_pending_sms
  );
END;
$$;

REVOKE ALL ON FUNCTION public.crm_suite_advance_all(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_suite_advance_all(uuid) TO service_role;

DO $$
BEGIN
  IF to_regclass('cron.job') IS NOT NULL AND to_regprocedure('public.crm_suite_advance_all(uuid)') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'crm-workflow-advance-every-1min') THEN
      PERFORM cron.unschedule('crm-workflow-advance-every-1min');
    END IF;
    PERFORM cron.schedule(
      'crm-workflow-advance-every-1min',
      '* * * * *',
      'SELECT public.crm_suite_advance_all();'
    );
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Allow 'task' and 'workflow_log' in crm_suite_records_kind_check
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_suite_records
  DROP CONSTRAINT IF EXISTS crm_suite_records_kind_check;
ALTER TABLE public.crm_suite_records
  ADD CONSTRAINT crm_suite_records_kind_check CHECK (
    kind = ANY (ARRAY[
      'opportunity'::text, 'workflow'::text, 'run'::text, 'tag'::text, 'tagging'::text,
      'template'::text, 'proposal'::text, 'import'::text, 'import_task'::text, 'policy'::text,
      'source'::text, 'mailbox'::text, 'email'::text, 'match'::text, 'audit'::text,
      'stage'::text, 'lead_event'::text, 'assistant_draft'::text,
      'task'::text, 'workflow_log'::text
    ])
  );
