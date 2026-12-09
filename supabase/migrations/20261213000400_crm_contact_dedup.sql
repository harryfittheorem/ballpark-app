-- Prevent duplicate contacts in contact_create by checking phone match at the same location.
-- If a thread with the same E.164 phone already exists, raise an informative exception
-- so the caller can direct staff to the existing contact instead of creating a duplicate.
-- This does NOT enforce a unique constraint (which would need a data-cleanup pass first),
-- but it prevents new duplicates from being created through the contact_create command.

CREATE OR REPLACE FUNCTION crm_contacts_execute(p_location uuid, p_command jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  k text; l record; prior record; existing_name text; new_id uuid; profile record; current_contacts jsonb;
  cid text; v_filters jsonb; n text;
BEGIN
  SELECT * INTO l FROM locations WHERE id = p_location;
  IF NOT FOUND THEN RAISE EXCEPTION 'Location not found'; END IF;
  IF NOT crm_can_access(l.tenant_id, p_location) THEN RAISE EXCEPTION 'CRM access required'; END IF;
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

    -- Duplicate-phone guard: raise before the advisory lock to give a clear signal.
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
        'events', jsonb_build_array(crm_event('contact created', 'staff', 'Contact recorded; no guardian identity or messaging permission inferred.', 'internal only', l.connection = 'simulated')),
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

  ELSE RAISE EXCEPTION 'Unsupported Contacts action';
  END IF;

  RETURN crm_contacts_snapshot(p_location);
END; $$;

REVOKE ALL ON FUNCTION crm_contacts_execute(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION crm_contacts_execute(uuid, jsonb) TO authenticated;
