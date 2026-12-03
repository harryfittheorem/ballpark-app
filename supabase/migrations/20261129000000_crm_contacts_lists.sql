-- Additive Contacts read model and private saved filters. No outreach or billing changes.
BEGIN;
CREATE TABLE public.crm_contact_lists (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES tenants(id),
 location_id uuid NOT NULL REFERENCES crm_locations(location_id),
 user_id uuid NOT NULL REFERENCES auth.users(id),
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
 filters jsonb NOT NULL CHECK(jsonb_typeof(filters)='object'),
 version integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX crm_contact_list_name ON crm_contact_lists(location_id,user_id,lower(trim(name)));
ALTER TABLE crm_contact_lists ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON crm_contact_lists FROM PUBLIC,anon,authenticated;
GRANT SELECT ON crm_contact_lists TO authenticated;
CREATE POLICY crm_contact_list_self ON crm_contact_lists FOR SELECT TO authenticated
 USING(user_id=auth.uid() AND crm_can_access(tenant_id,location_id));

CREATE TABLE public.crm_contact_profiles (
 location_id uuid NOT NULL REFERENCES crm_locations(location_id),
 contact_id text NOT NULL,
 data jsonb NOT NULL DEFAULT '{}',
 version integer NOT NULL DEFAULT 1,
 updated_by uuid REFERENCES auth.users(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(location_id,contact_id)
);
ALTER TABLE crm_contact_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON crm_contact_profiles FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.crm_contacts_snapshot(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; result jsonb;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 WITH families_here AS (
  SELECT f.* FROM families f WHERE f.tenant_id=l.tenant_id AND f.primary_location_id=p_location
 ), thread_rows AS (
  SELECT t.*, CASE WHEN f.id IS NOT NULL AND (t.kid_id IS NULL OR EXISTS(
    SELECT 1 FROM kids k WHERE k.id=t.kid_id AND k.family_id=f.id))
   THEN 'family:'||f.id::text ELSE 'thread:'||t.id::text END AS contact_id
  FROM crm_threads t LEFT JOIN families_here f ON f.id=t.family_id
  WHERE t.tenant_id=l.tenant_id AND t.location_id=p_location
 ), identities AS (
  SELECT 'family:'||f.id::text AS id, f.id AS family_id FROM families_here f
   WHERE EXISTS(SELECT 1 FROM kids k WHERE k.family_id=f.id) OR EXISTS(SELECT 1 FROM thread_rows t WHERE t.family_id=f.id)
  UNION SELECT contact_id,NULL::uuid FROM thread_rows WHERE contact_id LIKE 'thread:%'
 ), contact_rows AS (
  SELECT i.id,i.family_id,
   COALESCE(NULLIF(p.data->>'name',''),(SELECT t.data->>'parent' FROM thread_rows t WHERE t.contact_id=i.id ORDER BY t.created_at DESC NULLS LAST LIMIT 1),
    NULLIF(to_jsonb(u)#>>'{raw_user_meta_data,full_name}',''),NULLIF(to_jsonb(u)#>>'{raw_user_meta_data,name}',''),'Family contact') AS name,
   COALESCE((SELECT t.phone FROM thread_rows t WHERE t.contact_id=i.id ORDER BY t.created_at DESC NULLS LAST LIMIT 1),to_jsonb(u)->>'phone','') AS phone,
   COALESCE(p.data->>'email',to_jsonb(u)->>'email','') AS email, COALESCE(p.data->>'note','') AS note,
   COALESCE(p.data->>'owner','') AS owner,COALESCE(p.data->>'source','') AS source,
   COALESCE(p.version,0) AS version,
   COALESCE(p.updated_at,(SELECT max(t.created_at) FROM thread_rows t WHERE t.contact_id=i.id)) AS updated_at,
   COALESCE((SELECT jsonb_agg(jsonb_build_object('id',k.id,'name',concat_ws(' ',k.first_name,k.last_name),
    'memberships',COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id',m.id,'plan',m.plan_name,'type',m.plan_type,'status',m.status,'remaining',m.sessions_remaining,
      'expires_at',to_jsonb(m)->>'expires_at','expiry_known',to_jsonb(m)?'expires_at',
      'started_at',m.started_at,'subscription',NULLIF(to_jsonb(m)->>'stripe_subscription_id','') IS NOT NULL,
      'ending',COALESCE((to_jsonb(m)->>'cancel_at_period_end')::boolean,false)
     ) ORDER BY m.started_at DESC) FROM memberships m WHERE m.kid_id=k.id AND m.tenant_id=l.tenant_id),'[]')
   ) ORDER BY k.id) FROM kids k WHERE k.family_id=i.family_id),'[]') AS athletes,
   COALESCE((SELECT jsonb_agg(jsonb_build_object('thread_id',t.id,'kid_id',t.kid_id,'athlete',t.data->>'athlete',
    'stage',COALESCE((SELECT s.data->'labels'->>(t.data->>'stage') FROM crm_suite_records s WHERE s.location_id=p_location AND s.kind='stage' AND s.external_key='main'),t.data->>'stage'),
    'owner',t.data->>'owner','source',COALESCE(r.data->>'source','Unknown'),
    'program',COALESCE(r.data->>'program',''),'next_action',COALESCE(r.data->>'next_action',''),
    'updated_at',t.created_at) ORDER BY t.id)
    FROM thread_rows t LEFT JOIN crm_suite_records r ON r.location_id=p_location AND r.kind='opportunity' AND r.external_key=t.id::text
    WHERE t.contact_id=i.id),'[]') AS opportunities
  FROM identities i LEFT JOIN families_here f ON f.id=i.family_id
   LEFT JOIN auth.users u ON u.id=f.parent_user_id
   LEFT JOIN crm_contact_profiles p ON p.location_id=p_location AND p.contact_id=i.id
 )
 SELECT COALESCE(jsonb_agg(to_jsonb(c) ORDER BY c.name,c.id),'[]') INTO result FROM contact_rows c;
 RETURN jsonb_build_object('contacts',result,'lists',COALESCE((SELECT jsonb_agg(to_jsonb(s) - 'tenant_id' - 'user_id' - 'location_id' ORDER BY lower(name))
  FROM crm_contact_lists s WHERE s.location_id=p_location AND s.user_id=auth.uid()),'[]'),'generated_at',now());
END; $$;

CREATE FUNCTION public.crm_contacts_execute(p_location uuid,p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; k text:=p_command->>'kind'; v_filters jsonb:=p_command->'filters';
 n text:=trim(p_command->>'name'); existing crm_contact_lists%ROWTYPE; profile crm_contact_profiles%ROWTYPE;
 cid text:=p_command->>'contact_id'; current_contacts jsonb; prior crm_actions%ROWTYPE; new_id uuid;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-contact-lists:'||p_location::text||auth.uid()::text,0));
 IF k IN ('list_save','list_delete') THEN
  SELECT * INTO existing FROM crm_contact_lists WHERE id=(p_command->>'id')::uuid FOR UPDATE;
  IF FOUND AND (existing.user_id<>auth.uid() OR existing.location_id<>p_location) THEN RAISE EXCEPTION 'Saved list not authorized'; END IF;
  IF k='list_delete' THEN
   IF existing.id IS NOT NULL THEN
    IF existing.version IS DISTINCT FROM (p_command->>'version')::int THEN RAISE EXCEPTION 'Saved list changed; refresh first'; END IF;
    DELETE FROM crm_contact_lists WHERE id=existing.id;
   END IF;
  ELSE
   IF n IS NULL OR length(n) NOT BETWEEN 1 AND 80 OR jsonb_typeof(v_filters) IS DISTINCT FROM 'object'
    OR EXISTS(SELECT 1 FROM jsonb_each(v_filters) e WHERE e.key NOT IN ('segment','owner','source','stage','plan','query','sort')
     OR jsonb_typeof(e.value)<>'string' OR length(e.value#>>'{}')>200)
    OR COALESCE(v_filters->>'segment','all') NOT IN ('all','lead','paying','autopay','package','former','review')
    OR COALESCE(v_filters->>'sort','recent') NOT IN ('recent','name','owner')
    THEN RAISE EXCEPTION 'Invalid list name or filters'; END IF;
   IF existing.id IS NOT NULL THEN
    IF existing.name=n AND existing.filters=v_filters THEN RETURN crm_contacts_snapshot(p_location); END IF;
    IF existing.version IS DISTINCT FROM (p_command->>'version')::int THEN RAISE EXCEPTION 'Saved list changed; refresh first'; END IF;
    UPDATE crm_contact_lists SET name=n,filters=v_filters,version=version+1,updated_at=now() WHERE id=existing.id;
   ELSE
    INSERT INTO crm_contact_lists(id,tenant_id,location_id,user_id,name,filters)
    VALUES((p_command->>'id')::uuid,l.tenant_id,p_location,auth.uid(),n,v_filters);
   END IF;
  END IF;
 ELSIF k='contact_create' THEN
  new_id:=(p_command->>'id')::uuid;
  IF new_id IS NULL OR NULLIF(trim(p_command->>'name'),'') IS NULL OR length(p_command->>'name')>120
   OR COALESCE(p_command->>'phone','')!~'^\+[1-9][0-9]{7,14}$'
   OR length(COALESCE(p_command->>'email',''))>254
   OR (COALESCE(p_command->>'email','')<>'' AND p_command->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
   OR length(COALESCE(p_command->>'source',''))>120
   THEN RAISE EXCEPTION 'Contact name, E.164 phone and valid email required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('crm-contact-create:'||p_location::text||new_id::text,0));
  SELECT * INTO prior FROM crm_actions WHERE location_id=p_location AND key='contact-create:'||new_id::text;
  IF FOUND THEN
   IF prior.actor<>auth.uid() OR prior.payload IS DISTINCT FROM p_command THEN RAISE EXCEPTION 'Contact creation key reused with different details'; END IF;
   RETURN crm_contacts_snapshot(p_location);
  END IF;
  INSERT INTO crm_threads(id,tenant_id,location_id,phone,data) VALUES(new_id,l.tenant_id,p_location,p_command->>'phone',
   jsonb_build_object('parent',trim(p_command->>'name'),'athlete','','age',NULL,'stage','New inquiry','revision',0,
    'hold','Contact identity and permission need review','consent',false,'voice_consent',false,'verified',false,
    'contact_reviewed',false,'contact_kind','lead','owner',NULL,'sms_draft','','note_draft','',
    'selection',NULL,'booking',NULL,'callback',NULL,'offered','[]'::jsonb,
    'events',jsonb_build_array(crm_event('contact created','staff','Contact recorded; no guardian identity or messaging permission inferred.','internal only',l.connection='simulated')),
    'nurture',jsonb_build_object('status','paused','reason','Contact only; no workflow started')));
  INSERT INTO crm_contact_profiles(location_id,contact_id,data,updated_by)
   VALUES(p_location,'thread:'||new_id::text,jsonb_build_object('name',trim(p_command->>'name'),'email',COALESCE(p_command->>'email',''),
    'note','','owner','','source',COALESCE(p_command->>'source','Manual')),auth.uid());
  INSERT INTO crm_actions(tenant_id,location_id,key,thread_id,payload,actor)
   VALUES(l.tenant_id,p_location,'contact-create:'||new_id::text,new_id,p_command,auth.uid());
 ELSIF k='contact_save' THEN
  current_contacts:=crm_contacts_snapshot(p_location);
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(current_contacts->'contacts') c WHERE c->>'id'=cid) THEN RAISE EXCEPTION 'Contact not available in this location'; END IF;
  IF jsonb_typeof(p_command->'data') IS DISTINCT FROM 'object'
   OR NULLIF(trim(p_command->'data'->>'name'),'') IS NULL
   OR length(p_command->'data'->>'name')>120
   OR EXISTS(SELECT 1 FROM jsonb_each(p_command->'data') e WHERE e.key NOT IN ('name','email','note','source','owner')
     OR jsonb_typeof(e.value)<>'string' OR length(e.value#>>'{}')>2000)
   OR length(COALESCE(p_command->'data'->>'email',''))>254
   OR (COALESCE(p_command->'data'->>'email','')<>'' AND p_command->'data'->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
   OR length(COALESCE(p_command->'data'->>'owner',''))>120 OR length(COALESCE(p_command->'data'->>'source',''))>120
   THEN RAISE EXCEPTION 'Invalid contact details'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('crm-contact-profile:'||p_location::text||cid,0));
  SELECT * INTO profile FROM crm_contact_profiles WHERE location_id=p_location AND contact_id=cid FOR UPDATE;
  IF COALESCE(profile.version,0) IS DISTINCT FROM (p_command->>'version')::int THEN RAISE EXCEPTION 'Contact changed; refresh before saving'; END IF;
  INSERT INTO crm_contact_profiles(location_id,contact_id,data,updated_by) VALUES(p_location,cid,p_command->'data',auth.uid())
   ON CONFLICT(location_id,contact_id) DO UPDATE SET data=EXCLUDED.data,version=crm_contact_profiles.version+1,updated_by=auth.uid(),updated_at=now();
  -- Display profile only: routing, consent, identity links, memberships and stage remain unchanged.
 ELSE RAISE EXCEPTION 'Unsupported Contacts action';
 END IF;
 RETURN crm_contacts_snapshot(p_location);
END; $$;
REVOKE ALL ON FUNCTION crm_contacts_snapshot(uuid),crm_contacts_execute(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_contacts_snapshot(uuid),crm_contacts_execute(uuid,jsonb) TO authenticated;
COMMIT;
