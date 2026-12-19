-- Permanent single & bulk CRM contact deletion for all staff with CRM access.
-- Deletes CRM-only child records in strict FK-safe order, unlinks bookings, and never touches Member/Parent billing tables.
BEGIN;

-- Allow crm_contacts_delete to unlink crm_prospect_id / lead_appointment_id on bookings
-- without failing the verified_prospect_required guard for prospect-only bookings.
CREATE OR REPLACE FUNCTION public.crm_prospect_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 IF TG_OP = 'UPDATE'
    AND current_setting('app.crm_contact_deleting', true) = 'on'
    AND NEW.crm_prospect_id IS NULL
    AND NEW.lead_appointment_id IS NULL
 THEN
   RETURN NEW;
 END IF;
 IF NEW.kid_id IS NULL AND NOT EXISTS(
   SELECT 1 FROM public.crm_lead_appointments a JOIN public.crm_lead_calendars c ON c.id=a.calendar_id
   WHERE a.id=NEW.lead_appointment_id AND a.booking_id=NEW.id AND a.thread_id=NEW.crm_prospect_id
     AND c.tenant_id=NEW.tenant_id AND c.location_id=NEW.location_id)
 AND (NEW.crm_prospect_id IS NULL OR NOT EXISTS(
   SELECT 1 FROM public.crm_threads t WHERE t.id=NEW.crm_prospect_id
     AND t.tenant_id=NEW.tenant_id AND t.location_id=NEW.location_id AND (t.data->>'verified')::boolean))
 THEN RAISE EXCEPTION 'verified_prospect_required'; END IF;
 RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.crm_contacts_delete(
  p_location uuid,
  p_contact_ids text[]
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  l record;
  v_clean_ids text[];
  v_thread_ids uuid[];
  v_thread_texts text[];
  v_subject_ids text[];
  v_deleted_summary jsonb;
  v_deleted_count int := 0;
  v_skipped_native int := 0;
BEGIN
  SELECT * INTO l FROM public.locations WHERE id = p_location;
  IF NOT FOUND THEN RAISE EXCEPTION 'Location not found'; END IF;
  IF NOT public.crm_can_access(l.tenant_id, p_location) THEN RAISE EXCEPTION 'CRM access required'; END IF;

  SELECT COALESCE(array_agg(DISTINCT trim(x)), ARRAY[]::text[])
    INTO v_clean_ids
    FROM unnest(COALESCE(p_contact_ids, ARRAY[]::text[])) x
   WHERE length(trim(x)) > 0;

  IF COALESCE(array_length(v_clean_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Select at least one contact to delete';
  END IF;
  IF array_length(v_clean_ids, 1) > 500 THEN
    RAISE EXCEPTION 'You can delete up to 500 contacts at a time';
  END IF;

  -- Resolve all crm_threads rows in this location belonging to the requested contact IDs:
  -- 1) thread:<uuid> or raw <uuid>
  -- 2) family:<uuid> via linked crm_sales_opportunities or crm_threads.data->>'parent_id'
  SELECT COALESCE(array_agg(DISTINCT t.id), ARRAY[]::uuid[])
    INTO v_thread_ids
    FROM public.crm_threads t
   WHERE t.location_id = p_location
     AND (
       ('thread:' || t.id::text) = ANY(v_clean_ids)
       OR t.id::text = ANY(v_clean_ids)
       OR ('family:' || COALESCE(t.data->>'parent_id', '')) = ANY(v_clean_ids)
       OR EXISTS (
         SELECT 1
           FROM public.crm_sales_opportunities o
           JOIN public.kids k ON k.id = o.kid_id
          WHERE o.location_id = p_location
            AND o.thread_id = t.id
            AND ('family:' || COALESCE(k.family_id::text, '')) = ANY(v_clean_ids)
       )
     );

  v_deleted_count := COALESCE(array_length(v_thread_ids, 1), 0);
  v_skipped_native := GREATEST(0, array_length(v_clean_ids, 1) - v_deleted_count);

  IF v_deleted_count = 0 THEN
    -- Also clean up any orphan crm_contact_profiles for non-native contact IDs if present
    DELETE FROM public.crm_contact_profiles
     WHERE location_id = p_location
       AND contact_id = ANY(v_clean_ids)
       AND contact_id NOT LIKE 'family:%';
    IF FOUND THEN
      RETURN jsonb_build_object('deleted', 1, 'skipped_native', 0);
    END IF;
    RAISE EXCEPTION 'No deletable CRM lead contacts found. Native member accounts must be managed in Members.';
  END IF;

  SELECT array_agg(id::text), array_agg('thread:' || id::text)
    INTO v_thread_texts, v_subject_ids
    FROM unnest(v_thread_ids) id;

  v_subject_ids := v_subject_ids || v_clean_ids;

  -- Snapshot deleted contact names/phones for audit log before removal
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'thread_id', t.id,
    'name', COALESCE(NULLIF(trim(t.data->>'parent'), ''), NULLIF(trim(t.data->>'athlete'), ''), t.phone),
    'phone', t.phone
  )), '[]'::jsonb)
    INTO v_deleted_summary
    FROM public.crm_threads t
   WHERE t.location_id = p_location AND t.id = ANY(v_thread_ids);

  -- 1. Unlink facility bookings (never delete real bookings)
  PERFORM set_config('app.crm_contact_deleting', 'on', true);
  UPDATE public.bookings
     SET crm_prospect_id = CASE WHEN crm_prospect_id = ANY(v_thread_ids) THEN NULL ELSE crm_prospect_id END,
         lead_appointment_id = CASE
           WHEN lead_appointment_id IN (SELECT id FROM public.crm_lead_appointments WHERE thread_id = ANY(v_thread_ids))
           THEN NULL
           ELSE lead_appointment_id
         END
   WHERE crm_prospect_id = ANY(v_thread_ids)
      OR lead_appointment_id IN (SELECT id FROM public.crm_lead_appointments WHERE thread_id = ANY(v_thread_ids));
  PERFORM set_config('app.crm_contact_deleting', 'off', true);

  -- 2. Delete second-level CRM child rows before first-level parents
  DELETE FROM public.crm_lead_receipts
   WHERE appointment_id IN (
     SELECT id FROM public.crm_lead_appointments
      WHERE thread_id = ANY(v_thread_ids)
   );

  DELETE FROM public.crm_bulk_recipients
   WHERE location_id = p_location
     AND (
       thread_id = ANY(v_thread_ids)
       OR attempt_id IN (
         SELECT id FROM public.crm_messaging_attempts
          WHERE location_id = p_location AND thread_id = ANY(v_thread_ids)
       )
     );

  DELETE FROM public.crm_sales_events
   WHERE opportunity_id IN (
     SELECT id FROM public.crm_sales_opportunities
      WHERE location_id = p_location AND thread_id = ANY(v_thread_ids)
   );

  DELETE FROM public.crm_voice_effects
   WHERE call_id IN (SELECT id FROM public.crm_voice_calls WHERE location_id = p_location AND thread_id = ANY(v_thread_ids));
  DELETE FROM public.crm_voice_utterances
   WHERE call_id IN (SELECT id FROM public.crm_voice_calls WHERE location_id = p_location AND thread_id = ANY(v_thread_ids));
  DELETE FROM public.crm_voice_messages
   WHERE call_id IN (SELECT id FROM public.crm_voice_calls WHERE location_id = p_location AND thread_id = ANY(v_thread_ids));
  DELETE FROM public.crm_voice_jobs
   WHERE call_id IN (SELECT id FROM public.crm_voice_calls WHERE location_id = p_location AND thread_id = ANY(v_thread_ids));
  DELETE FROM public.crm_voice_recordings
   WHERE call_id IN (SELECT id FROM public.crm_voice_calls WHERE location_id = p_location AND thread_id = ANY(v_thread_ids));
  DELETE FROM public.crm_voice_proposals
   WHERE call_id IN (SELECT id FROM public.crm_voice_calls WHERE location_id = p_location AND thread_id = ANY(v_thread_ids));

  -- 3. Delete first-level CRM child tables referencing crm_threads
  DELETE FROM public.crm_voice_calls WHERE location_id = p_location AND thread_id = ANY(v_thread_ids);
  DELETE FROM public.crm_sales_opportunities WHERE location_id = p_location AND thread_id = ANY(v_thread_ids);
  DELETE FROM public.crm_lead_appointments WHERE thread_id = ANY(v_thread_ids);
  DELETE FROM public.crm_messaging_test_recipients WHERE location_id = p_location AND thread_id = ANY(v_thread_ids);
  DELETE FROM public.crm_messaging_attempts WHERE location_id = p_location AND thread_id = ANY(v_thread_ids);
  DELETE FROM public.crm_outbox WHERE location_id = p_location AND thread_id = ANY(v_thread_ids);
  DELETE FROM public.crm_ingress_events WHERE location_id = p_location AND thread_id = ANY(v_thread_ids);
  DELETE FROM public.crm_activity WHERE location_id = p_location AND thread_id = ANY(v_thread_ids);
  DELETE FROM public.crm_actions WHERE location_id = p_location AND thread_id = ANY(v_thread_ids);

  -- 4. Delete CRM profile, workspace events, custom values, workflow runs, tags, notes
  DELETE FROM public.crm_contact_profiles
   WHERE location_id = p_location
     AND contact_id = ANY(v_subject_ids);

  DELETE FROM public.crm_contact_workspace_events
   WHERE location_id = p_location
     AND contact_id = ANY(v_subject_ids);

  DELETE FROM public.crm_custom_values
   WHERE location_id = p_location
     AND subject_id = ANY(v_subject_ids);

  DELETE FROM public.crm_suite_records
   WHERE location_id = p_location
     AND kind IN ('run', 'opportunity', 'tag_assignment', 'note', 'task')
     AND (
       data->>'thread_id' = ANY(v_thread_texts)
       OR data->>'contact_id' = ANY(v_subject_ids)
       OR external_key = ANY(v_thread_texts)
     );

  -- 5. Permanently delete the crm_threads rows
  DELETE FROM public.crm_threads
   WHERE location_id = p_location
     AND id = ANY(v_thread_ids);

  -- 6. Record lightweight audit entry
  INSERT INTO public.crm_suite_records(tenant_id, location_id, kind, external_key, data)
  VALUES (
    l.tenant_id,
    p_location,
    'audit',
    'contact-delete:' || gen_random_uuid()::text,
    jsonb_build_object(
      'kind', 'contact_deleted',
      'actor', auth.uid(),
      'deleted_count', v_deleted_count,
      'skipped_native_count', v_skipped_native,
      'contacts', v_deleted_summary,
      'at', now()
    )
  );

  RETURN jsonb_build_object('deleted', v_deleted_count, 'skipped_native', v_skipped_native);
END;
$$;

REVOKE ALL ON FUNCTION public.crm_contacts_delete(uuid, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.crm_contacts_delete(uuid, text[]) TO authenticated, service_role;

-- Update crm_contacts_execute to support kind = 'contact_delete'
CREATE OR REPLACE FUNCTION public.crm_contacts_execute(p_location uuid, p_command jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  k text; l record; v_connection text; prior record; existing_name text; new_id uuid; profile record; current_contacts jsonb;
  cid text; v_filters jsonb; n text;
  v_delete_ids text[];
BEGIN
  SELECT * INTO l FROM public.locations WHERE id = p_location;
  IF NOT FOUND THEN RAISE EXCEPTION 'Location not found'; END IF;
  IF NOT public.crm_can_access(l.tenant_id, p_location) THEN RAISE EXCEPTION 'CRM access required'; END IF;
  SELECT COALESCE(cl.connection, 'missing') INTO v_connection FROM public.crm_locations cl WHERE cl.location_id = p_location;
  v_connection := COALESCE(v_connection, 'missing');
  k := p_command->>'kind';

  IF k = 'list_save' THEN
    n := trim(p_command->>'name');
    IF NULLIF(n,'') IS NULL OR length(n) > 120 THEN RAISE EXCEPTION 'List name required (max 120 chars)'; END IF;
    SELECT filters::jsonb INTO v_filters FROM public.crm_contact_lists WHERE id = (p_command->>'id')::uuid AND location_id = p_location;
    BEGIN
      v_filters := (p_command->>'filters')::jsonb;
    EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Invalid list filters'; END;
    IF EXISTS(SELECT 1 FROM public.crm_contact_lists WHERE location_id = p_location AND id = (p_command->>'id')::uuid) THEN
      UPDATE public.crm_contact_lists SET name = n, filters = v_filters, version = version + 1, updated_at = now() WHERE id = (p_command->>'id')::uuid;
    ELSE
      INSERT INTO public.crm_contact_lists(id, tenant_id, location_id, user_id, name, filters)
      VALUES((p_command->>'id')::uuid, l.tenant_id, p_location, auth.uid(), n, v_filters);
    END IF;

  ELSIF k = 'list_delete' THEN
    DELETE FROM public.crm_contact_lists WHERE id = (p_command->>'id')::uuid AND location_id = p_location;

  ELSIF k = 'contact_create' THEN
    new_id := (p_command->>'id')::uuid;
    IF new_id IS NULL OR NULLIF(trim(p_command->>'name'),'') IS NULL OR length(p_command->>'name') > 120
       OR COALESCE(p_command->>'phone','') !~ '^\+[1-9][0-9]{7,14}$'
       OR length(COALESCE(p_command->>'email','')) > 254
       OR (COALESCE(p_command->>'email','') <> '' AND p_command->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
       OR length(COALESCE(p_command->>'source','')) > 120
    THEN RAISE EXCEPTION 'Contact name, E.164 phone and valid email required'; END IF;

    SELECT data->>'parent' INTO existing_name
    FROM public.crm_threads
    WHERE location_id = p_location AND phone = p_command->>'phone'
    LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'A contact with this phone number already exists: %. Open the existing contact to send a message or update details.', COALESCE(existing_name, 'Unknown');
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('crm-contact-create:' || p_location::text || new_id::text, 0));
    SELECT * INTO prior FROM public.crm_actions WHERE location_id = p_location AND key = 'contact-create:' || new_id::text;
    IF FOUND THEN
      IF prior.actor <> auth.uid() OR prior.payload IS DISTINCT FROM p_command THEN RAISE EXCEPTION 'Contact creation key reused with different details'; END IF;
      RETURN public.crm_contacts_snapshot(p_location);
    END IF;

    INSERT INTO public.crm_threads(id, tenant_id, location_id, phone, data) VALUES(new_id, l.tenant_id, p_location, p_command->>'phone',
      jsonb_build_object('parent', trim(p_command->>'name'), 'athlete', '', 'age', NULL, 'stage', 'New inquiry', 'revision', 0,
        'hold', 'Contact identity and permission need review', 'consent', false, 'voice_consent', false, 'verified', false,
        'contact_reviewed', false, 'contact_kind', 'lead', 'owner', NULL, 'sms_draft', '', 'note_draft', '',
        'selection', NULL, 'booking', NULL, 'callback', NULL, 'offered', '[]'::jsonb,
        'events', jsonb_build_array(public.crm_event('contact created', 'staff', 'Contact recorded; no guardian identity or messaging permission inferred.', 'internal only', v_connection = 'simulated')),
        'nurture', jsonb_build_object('status', 'paused', 'reason', 'Contact only; no workflow started')));
    INSERT INTO public.crm_contact_profiles(location_id, contact_id, data, updated_by)
      VALUES(p_location, 'thread:' || new_id::text, jsonb_build_object('name', trim(p_command->>'name'), 'email', COALESCE(p_command->>'email', ''),
        'note', '', 'owner', '', 'source', COALESCE(p_command->>'source', 'Manual')), auth.uid());
    INSERT INTO public.crm_actions(tenant_id, location_id, key, thread_id, payload, actor)
      VALUES(l.tenant_id, p_location, 'contact-create:' || new_id::text, new_id, p_command, auth.uid());

  ELSIF k = 'contact_save' THEN
    cid := p_command->>'id';
    current_contacts := public.crm_contacts_snapshot(p_location);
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
    SELECT * INTO profile FROM public.crm_contact_profiles WHERE location_id = p_location AND contact_id = cid FOR UPDATE;
    IF COALESCE(profile.version, 0) IS DISTINCT FROM (p_command->>'version')::int THEN RAISE EXCEPTION 'Contact changed; refresh before saving'; END IF;
    INSERT INTO public.crm_contact_profiles(location_id, contact_id, data, updated_by) VALUES(p_location, cid, p_command->'data', auth.uid())
      ON CONFLICT(location_id, contact_id) DO UPDATE SET data = EXCLUDED.data, version = public.crm_contact_profiles.version + 1, updated_by = auth.uid(), updated_at = now();

  ELSIF k = 'contact_delete' THEN
    IF jsonb_typeof(p_command->'contact_ids') <> 'array' THEN
      RAISE EXCEPTION 'contact_ids array required';
    END IF;
    SELECT COALESCE(array_agg(value), ARRAY[]::text[])
      INTO v_delete_ids
      FROM jsonb_array_elements_text(p_command->'contact_ids');
    PERFORM public.crm_contacts_delete(p_location, v_delete_ids);

  ELSIF k IN ('tag_define', 'tag_update', 'filter_preview') THEN
    RETURN public.crm_contacts_execute_before_workspace(p_location, p_command);

  ELSE
    RAISE EXCEPTION 'Unsupported contacts command';
  END IF;

  RETURN public.crm_contacts_snapshot(p_location);
END;
$$;

COMMIT;
