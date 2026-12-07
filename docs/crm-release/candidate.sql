\set ON_ERROR_STOP on
-- REVIEW CANDIDATE ONLY. See approval-checklist.md. Never use db push.
-- All variables are mandatory. Missing variables cause a syntax error/rollback.
BEGIN;
SET LOCAL search_path = public, pg_temp;
SET LOCAL request.jwt.claims = '{}';
SET LOCAL request.jwt.claim.sub = '';
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SELECT pg_advisory_xact_lock(hashtextextended('crm-coordinated-release',0));
SELECT (:'activation_approval' = 'APPROVED_CRM_DATABASE_ONLY'
 AND :'mapping_approval' = 'APPROVED_EXACT_EVALUATION_MAPPING'
 AND :'project_ref' = 'exjcwvvglthnxerzpukw') AS approved \gset
\if :approved
\else
 \echo 'Missing exact database/mapping approval or wrong project reference'
 ROLLBACK;
 \quit 3
\endif
-- This variable confirms an independently verified connection; it does not
-- discover a Supabase project from a PostgreSQL server address.
\ir fingerprint.sql
\gset
SELECT :'baseline_fingerprint' = :'schema_fingerprint' AS baseline_matches \gset
\if :baseline_matches
\else
 \echo 'Schema changed since reviewed baseline'
 ROLLBACK;
 \quit 3
\endif
CREATE TEMP TABLE approved_crm_locations(
 location_id uuid PRIMARY KEY, tenant_id uuid NOT NULL
) ON COMMIT DROP;
INSERT INTO approved_crm_locations
 SELECT location_id,tenant_id FROM jsonb_to_recordset(:'approved_locations'::jsonb)
 AS x(location_id uuid,tenant_id uuid);
-- Block concurrent source writers for the entire cutover, not just mapping.
-- Operator must also quiesce CRM HTTP writes/workers before starting.
LOCK TABLE crm_locations,crm_threads,crm_suite_records,crm_contact_profiles,
 crm_contact_lists,crm_outbox,crm_google_send_attempts,crm_messaging_attempts
 ,families,kids,staff_locations,crm_operators,tenants,coaches,super_admins,auth.users
 IN SHARE ROW EXCLUSIVE MODE;
\ir source-fingerprint.sql
\gset
SELECT :'cohort_fingerprint' = :'source_fingerprint' AS cohort_matches \gset
\if :cohort_matches
\else
 \echo 'Source cohort changed; re-export, reconcile and reapprove'
 ROLLBACK;
 \quit 3
\endif

DO $preflight$
DECLARE obj text;
BEGIN
 FOREACH obj IN ARRAY ARRAY['public.crm_locations','public.locations','public.tenants','public.coaches','public.super_admins','public.families','public.kids','public.memberships','public.bookings','public.staff_locations','public.crm_operators','public.crm_threads','public.crm_outbox','public.crm_actions','public.crm_activity','public.crm_suite_records','public.crm_contact_lists','public.crm_contact_profiles','public.crm_google_send_attempts','public.crm_messaging_attempts','public.crm_evaluation_services','auth.users'] LOOP
  IF to_regclass(obj) IS NULL THEN RAISE EXCEPTION 'Missing prerequisite table: %',obj; END IF;
 END LOOP;
 FOREACH obj IN ARRAY ARRAY['auth.uid()','auth.jwt()','public.custom_access_token_hook(jsonb)','public.crm_can_access(uuid,uuid)','public.crm_suite_manager(uuid)','public.crm_pilot_operator_allowed(uuid,uuid,uuid)','public.crm_contacts_snapshot(uuid)','public.crm_contacts_execute(uuid,jsonb)','public.crm_contacts_validate_filters(jsonb)','public.crm_contacts_timestamp(text)','public.crm_contacts_tag_target(uuid,jsonb,text,uuid)','public.crm_google_reply_reason(uuid,uuid,text,jsonb)','public.crm_execute_core(uuid,jsonb)','public.crm_event(text,text,text,text,boolean)','public.crm_suite_record(uuid,text,text,jsonb)','public.crm_suite_emit(uuid,text,uuid,text)'] LOOP
  IF to_regprocedure(obj) IS NULL THEN RAISE EXCEPTION 'Missing prerequisite function: %',obj; END IF;
 END LOOP;
 FOREACH obj IN ARRAY ARRAY['crm_contact_workspace_events','crm_custom_catalog','crm_custom_values','crm_custom_history','crm_sales_pipelines','crm_sales_stages','crm_sales_contacts','crm_sales_opportunities','crm_sales_events','crm_sales_commands'] LOOP
  IF to_regclass('public.'||obj) IS NOT NULL THEN RAISE EXCEPTION 'Prior/partial release table: %; review recovery, do not overwrite',obj; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND (p.proname=ANY(ARRAY['crm_contacts_execute_before_custom','crm_contacts_execute_before_workspace','crm_contacts_snapshot_before_custom','crm_contacts_snapshot_before_sales','crm_contacts_snapshot_before_workspace','crm_contacts_validate_filters_before_custom','crm_google_reply_reason_before_workspace'])
    OR p.proname ~ '^crm_(workspace|custom|sales)_')) THEN
  RAISE EXCEPTION 'Prior Contacts wrapper installation; separate compatibility review required';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
   WHERE d.defaclrole=(SELECT oid FROM pg_roles WHERE rolname=current_user)
    AND d.defaclnamespace IN (0,'public'::regnamespace)
    AND d.defaclobjtype IN ('r','S') AND a.grantee<>d.defaclrole) THEN
  RAISE EXCEPTION 'Non-owner default table/sequence grants; review owner privileges before release';
 END IF;
 IF EXISTS(SELECT 1 FROM crm_locations l FULL JOIN approved_crm_locations a USING(location_id)
   WHERE l.location_id IS NULL OR a.location_id IS NULL OR l.tenant_id IS DISTINCT FROM a.tenant_id) THEN
  RAISE EXCEPTION 'Approval must enumerate ALL affected CRM locations and exact tenants';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM approved_crm_locations) THEN RAISE EXCEPTION 'Empty location approval'; END IF;
 IF EXISTS(SELECT 1 FROM crm_threads t JOIN crm_locations l USING(location_id) WHERE t.tenant_id<>l.tenant_id) THEN
  RAISE EXCEPTION 'Thread tenant/location mismatch';
 END IF;
END $preflight$;

-- Frozen implementation: scripts/fixtures/crm-contact-workspace.sql
CREATE TABLE IF NOT EXISTS crm_contact_workspace_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, location_id uuid NOT NULL,
 contact_id text NOT NULL, actor uuid, kind text NOT NULL, evidence jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_contact_workspace_timeline ON crm_contact_workspace_events(location_id,contact_id,created_at DESC,id);
CREATE INDEX IF NOT EXISTS crm_workspace_family_threads ON crm_threads(location_id,family_id);
ALTER TABLE crm_contact_workspace_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON crm_contact_workspace_events FROM PUBLIC,anon,authenticated;
-- Keep normal-channel evidence relational so pagination never materializes an
-- unbounded JSON message history. Older private rehearsals lack these tables.
DO $$ BEGIN
 IF to_regclass('public.crm_messaging_attempts') IS NOT NULL THEN
  EXECUTE $view$CREATE OR REPLACE VIEW crm_workspace_normal_activity AS
   SELECT 'attempt:'||id AS id,'communication'::text AS type,created_at AS at,
    CASE WHEN status='received' THEN NULL ELSE actor_id::text END AS actor,
    channel||' provider attempt' AS source,status AS outcome,
    concat(channel,' · destination ',endpoint,' · ',left(body,1000)) AS summary,location_id,thread_id
   FROM crm_messaging_attempts$view$;
 ELSE
  CREATE OR REPLACE VIEW crm_workspace_normal_activity AS SELECT
   NULL::text AS id,NULL::text AS type,NULL::timestamptz AS at,NULL::text AS actor,NULL::text AS source,
   NULL::text AS outcome,NULL::text AS summary,NULL::uuid AS location_id,NULL::uuid AS thread_id WHERE false;
 END IF;
END $$;
REVOKE ALL ON crm_workspace_normal_activity FROM PUBLIC,anon,authenticated;

-- Exact mapping is deliberately identical to the existing Contacts projection.
CREATE OR REPLACE FUNCTION crm_workspace_contact_id(p_location uuid,p_thread uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT CASE WHEN f.id IS NOT NULL AND (t.kid_id IS NULL OR EXISTS(
  SELECT 1 FROM kids k WHERE k.id=t.kid_id AND k.family_id=f.id))
  THEN 'family:'||f.id ELSE 'thread:'||t.id END
 FROM crm_threads t JOIN crm_locations l ON l.location_id=t.location_id AND l.tenant_id=t.tenant_id
 LEFT JOIN families f ON f.id=t.family_id AND f.tenant_id=l.tenant_id AND f.primary_location_id=p_location
 WHERE t.id=p_thread AND t.location_id=p_location AND crm_can_access(l.tenant_id,p_location);
$$;

CREATE OR REPLACE FUNCTION crm_workspace_profile(p_location uuid,p_contact text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; f families%ROWTYPE; p crm_contact_profiles%ROWTYPE;
 t crm_threads%ROWTYPE; ids uuid[]; user_data jsonb; c jsonb; rev integer;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 IF p_contact !~ '^(family|thread):[0-9a-fA-F-]{36}$' THEN RAISE EXCEPTION 'Exact contact identifier required'; END IF;
 IF p_contact LIKE 'family:%' THEN
  SELECT * INTO f FROM families WHERE id=split_part(p_contact,':',2)::uuid AND tenant_id=l.tenant_id AND primary_location_id=p_location;
  IF f.id IS NULL OR NOT (EXISTS(SELECT 1 FROM kids WHERE family_id=f.id) OR EXISTS(
   SELECT 1 FROM crm_threads WHERE family_id=f.id AND location_id=p_location AND tenant_id=l.tenant_id))
   THEN RAISE EXCEPTION 'Contact not available in this location'; END IF;
  SELECT to_jsonb(u) INTO user_data FROM auth.users u WHERE u.id=f.parent_user_id;
 ELSE
  IF crm_workspace_contact_id(p_location,split_part(p_contact,':',2)::uuid) IS DISTINCT FROM p_contact
   THEN RAISE EXCEPTION 'Contact not available in this location'; END IF;
 END IF;
 SELECT array_agg(id ORDER BY id),COALESCE(sum(COALESCE((data->>'revision')::int,0)),0)::int INTO ids,rev
 FROM crm_threads tr WHERE location_id=p_location AND tenant_id=l.tenant_id AND
  ((p_contact LIKE 'family:%' AND tr.family_id=f.id AND (tr.kid_id IS NULL OR EXISTS(
    SELECT 1 FROM kids k WHERE k.id=tr.kid_id AND k.family_id=f.id)))
   OR (p_contact LIKE 'thread:%' AND tr.id=split_part(p_contact,':',2)::uuid));
 SELECT * INTO t FROM crm_threads WHERE id=ANY(ids) ORDER BY created_at DESC NULLS LAST,id LIMIT 1;
 SELECT * INTO p FROM crm_contact_profiles WHERE location_id=p_location AND contact_id=p_contact;
 c:=jsonb_build_object('id',p_contact,'family_id',f.id,
  'name',COALESCE(NULLIF(p.data->>'name',''),t.data->>'parent',user_data#>>'{raw_user_meta_data,full_name}',user_data#>>'{raw_user_meta_data,name}','Family contact'),
  'email',COALESCE(p.data->>'email',t.data->>'email',user_data->>'email',''),
  'phone',COALESCE(p.data->>'phone',t.phone,user_data->>'phone',''),
  'timezone',COALESCE(p.data->>'timezone',t.data->>'recipient_timezone',''),
  'note',COALESCE(p.data->>'note',''),'owner',COALESCE(p.data->>'owner',''),'source',COALESCE(p.data->>'source',''),
  'version',COALESCE(p.version,0)+rev,'updated_at',p.updated_at,'athletes','[]'::jsonb,'opportunities','[]'::jsonb);
 RETURN jsonb_build_object('contact',c,'destination_sync_required',EXISTS(SELECT 1 FROM crm_threads WHERE id=ANY(ids) AND
   (phone IS DISTINCT FROM c->>'phone' OR COALESCE(data->>'email','') IS DISTINCT FROM lower(c->>'email'))),
  'recipient_review_required',EXISTS(SELECT 1 FROM crm_threads WHERE id=ANY(ids) AND data->>'crm_recipient_review_required'='true'),
  'can_review_recipient',COALESCE(crm_suite_manager(p_location),false),'threads',COALESCE((SELECT jsonb_agg(jsonb_build_object(
  'id',id,'parent',data->>'parent','athlete',CASE WHEN EXISTS(SELECT 1 FROM kids k WHERE k.id=tr.kid_id AND k.family_id=tr.family_id) THEN data->>'athlete' END,'stage',data->>'stage','phone',phone,
  'created_at',created_at,'preview',left(COALESCE(data->'events'->-1->>'body','No recorded messages'),100)) ORDER BY created_at DESC NULLS LAST,id)
  FROM crm_threads tr WHERE id=ANY(ids)),'[]'::jsonb),'version',1);
END; $$;

-- Legacy unsent SMS has no address column. Capture it going forward, never
-- backfill an inferred historic destination from today's mutable contact.
ALTER TABLE crm_outbox ADD COLUMN IF NOT EXISTS destination_snapshot text;
CREATE OR REPLACE FUNCTION crm_workspace_outbox_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE endpoint text;
BEGIN
 SELECT phone INTO endpoint FROM crm_threads WHERE id=NEW.thread_id AND location_id=NEW.location_id FOR UPDATE;
 IF TG_OP='INSERT' THEN NEW.destination_snapshot:=endpoint;
 ELSIF NEW.destination_snapshot IS DISTINCT FROM OLD.destination_snapshot OR NEW.thread_id IS DISTINCT FROM OLD.thread_id
  OR NEW.location_id IS DISTINCT FROM OLD.location_id THEN
  RAISE EXCEPTION 'Historical destination is immutable';
 END IF;
 IF NEW.status='queued' AND (EXISTS(SELECT 1 FROM crm_threads WHERE id=NEW.thread_id AND data->>'crm_recipient_review_required'='true')
  OR NEW.destination_snapshot IS DISTINCT FROM endpoint OR
  (TG_OP='UPDATE' AND OLD.reason='Recipient changed; cancel and compose a newly reviewed message'))
  THEN NEW.status:='held'; NEW.reason:='Recipient changed; cancel and compose a newly reviewed message'; END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS crm_workspace_outbox_guard ON crm_outbox;
CREATE TRIGGER crm_workspace_outbox_guard BEFORE INSERT OR UPDATE ON crm_outbox FOR EACH ROW EXECUTE FUNCTION crm_workspace_outbox_guard();

CREATE OR REPLACE FUNCTION crm_workspace_execute(p_location uuid,p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE w jsonb; c jsonb; d jsonb:=p_command->'data'; cid text:=p_command->>'contact_id';
 ids uuid[]; tid uuid; l crm_locations%ROWTYPE; destination_changed boolean; old_phone text; old_email text;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 -- Serialize recipient edits, including contacts which don't yet have a thread.
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-workspace:'||p_location::text,0));
 w:=crm_workspace_profile(p_location,cid); c:=w->'contact';
 SELECT array_agg((x->>'id')::uuid) INTO ids FROM jsonb_array_elements(w->'threads') x;
 -- Dispatchers lock attempts before threads. Preserve that ordering.
 IF to_regclass('public.crm_messaging_attempts') IS NOT NULL THEN
  EXECUTE 'SELECT id FROM crm_messaging_attempts WHERE location_id=$1 AND thread_id=ANY($2) ORDER BY id FOR UPDATE' USING p_location,ids;
 END IF;
 PERFORM a.id FROM crm_google_send_attempts a JOIN crm_suite_records r ON r.id=a.message_id
  WHERE a.location_id=p_location AND r.data->>'thread_id'=ANY(SELECT unnest(ids)::text) ORDER BY a.id FOR UPDATE OF a;
 PERFORM id FROM crm_outbox WHERE location_id=p_location AND thread_id=ANY(ids) ORDER BY id FOR UPDATE;
 PERFORM id FROM crm_threads WHERE id=ANY(ids) ORDER BY id FOR UPDATE;
 w:=crm_workspace_profile(p_location,cid); c:=w->'contact';
 IF (p_command->>'version')::int IS DISTINCT FROM (c->>'version')::int THEN
  RAISE EXCEPTION 'Contact changed; your draft is kept. Reload latest details and review before saving again'; END IF;
 IF p_command->>'kind'='conversation_start' THEN
  IF cardinality(ids)>0 THEN RETURN w||jsonb_build_object('thread_id',ids[1]); END IF;
  IF COALESCE(c->>'phone','') !~ '^\+[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'Save a valid CRM phone before starting a conversation'; END IF;
  IF EXISTS(SELECT 1 FROM crm_threads WHERE location_id=p_location AND phone=c->>'phone') THEN
   RAISE EXCEPTION 'Shared recipient requires staff identity review; no contact was merged'; END IF;
  tid:=gen_random_uuid();
  INSERT INTO crm_threads(id,tenant_id,location_id,family_id,phone,data)
  VALUES(tid,l.tenant_id,p_location,split_part(cid,':',2)::uuid,c->>'phone',
   jsonb_build_object('parent',c->>'name','email',c->>'email','recipient_timezone',c->>'timezone',
    'athlete','','age',NULL,'stage','New inquiry','revision',0,'hold','Contact identity and permission need review',
    'consent',false,'email_consent',false,'voice_consent',false,'verified',false,'contact_reviewed',false,
    'contact_kind','lead','owner',NULL,'sms_draft','','note_draft','','events','[]'::jsonb,
    'offered','[]'::jsonb,'nurture',jsonb_build_object('status','paused','reason','Contact only; no workflow started')));
  INSERT INTO crm_contact_workspace_events(tenant_id,location_id,contact_id,actor,kind,evidence)
   VALUES(l.tenant_id,p_location,cid,auth.uid(),'conversation',jsonb_build_object('summary','Contact-only conversation created. No message sent.','thread_id',tid));
  RETURN crm_workspace_profile(p_location,cid)||jsonb_build_object('thread_id',tid);
 ELSIF p_command->>'kind'='recipient_review' THEN
  IF NOT COALESCE(crm_suite_manager(p_location),false) THEN RAISE EXCEPTION 'Manager permission required for recipient review'; END IF;
  IF COALESCE((p_command->>'confirmed')::boolean,false) IS NOT TRUE OR length(trim(COALESCE(p_command->>'reason',''))) NOT BETWEEN 5 AND 1000
   THEN RAISE EXCEPTION 'Document confirmed permission for the corrected destination'; END IF;
  IF EXISTS(SELECT 1 FROM crm_threads WHERE id=ANY(ids) AND data->>'hold'='STOP') THEN
   RAISE EXCEPTION 'STOP requires separately approved re-opt-in; it cannot be cleared here'; END IF;
  UPDATE crm_threads SET data=data||jsonb_build_object('crm_recipient_review_required',false,'contact_reviewed',true,
   'hold',CASE WHEN data->>'hold'='Recipient changed; identity and permission need review' THEN NULL ELSE data->>'hold' END,
   'revision',COALESCE((data->>'revision')::int,0)+1) WHERE id=ANY(ids);
  INSERT INTO crm_contact_workspace_events(tenant_id,location_id,contact_id,actor,kind,evidence)
   VALUES(l.tenant_id,p_location,cid,auth.uid(),'profile',jsonb_build_object('summary','Corrected destination permission reviewed: '||(p_command->>'reason')));
  RETURN crm_workspace_profile(p_location,cid);
 ELSIF p_command->>'kind'<>'profile_save' THEN RAISE EXCEPTION 'Unsupported contact workspace action'; END IF;
 IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_each(d) x
  WHERE key NOT IN ('name','email','phone','timezone','note','source','owner') OR jsonb_typeof(value)<>'string' OR length(value#>>'{}')>2000)
  OR NOT (d ?& ARRAY['name','email','phone','timezone','note','source','owner'])
  OR length(trim(d->>'name')) NOT BETWEEN 1 AND 120 OR length(d->>'email')>254
  OR ((d->>'email')<>'' AND (d->>'email') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
  OR ((d->>'phone')<>'' AND (d->>'phone') !~ '^\+[1-9][0-9]{7,14}$')
  OR length(d->>'owner')>120 OR length(d->>'source')>120
  OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=d->>'timezone')
  THEN RAISE EXCEPTION 'Valid name, CRM email, E.164 phone and IANA timezone required'; END IF;
 d:=d||jsonb_build_object('name',trim(d->>'name'),'email',lower(d->>'email'));
 old_phone:=c->>'phone'; old_email:=lower(c->>'email');
 destination_changed:=old_phone IS DISTINCT FROM d->>'phone' OR old_email IS DISTINCT FROM d->>'email'
  OR EXISTS(SELECT 1 FROM crm_threads WHERE id=ANY(ids) AND (phone IS DISTINCT FROM d->>'phone' OR COALESCE(data->>'email','') IS DISTINCT FROM d->>'email'));
 IF destination_changed THEN
  IF COALESCE((p_command->>'acknowledge_destination_change')::boolean,false) IS NOT TRUE THEN
   RAISE EXCEPTION 'Review destination change: pending messages will be held for fresh review; consent is not transferred'; END IF;
  IF EXISTS(SELECT 1 FROM crm_threads WHERE location_id=p_location AND NOT(id=ANY(COALESCE(ids,ARRAY[]::uuid[])))
   AND ((d->>'phone'<>'' AND phone=d->>'phone') OR (d->>'email'<>'' AND lower(data->>'email')=d->>'email')))
   OR EXISTS(SELECT 1 FROM crm_contact_profiles WHERE location_id=p_location AND contact_id<>cid
    AND ((d->>'phone'<>'' AND data->>'phone'=d->>'phone') OR (d->>'email'<>'' AND lower(data->>'email')=d->>'email')))
   OR EXISTS(SELECT 1 FROM families f JOIN auth.users u ON u.id=f.parent_user_id
    LEFT JOIN crm_contact_profiles cp ON cp.location_id=p_location AND cp.contact_id='family:'||f.id
    WHERE f.tenant_id=l.tenant_id AND f.primary_location_id=p_location AND 'family:'||f.id<>cid
    AND ((d->>'phone'<>'' AND COALESCE(cp.data->>'phone',to_jsonb(u)->>'phone')=d->>'phone')
     OR (d->>'email'<>'' AND lower(COALESCE(cp.data->>'email',to_jsonb(u)->>'email'))=d->>'email')))
   THEN RAISE EXCEPTION 'Shared or duplicate recipient: correct the destination or ask a manager to review exact identities. No merge or redirect occurred'; END IF;
  IF EXISTS(SELECT 1 FROM crm_outbox WHERE thread_id=ANY(ids) AND (status IN ('attempting','unknown') OR (attempted_at IS NOT NULL AND status IN ('queued','held'))))
   THEN RAISE EXCEPTION 'Reconcile in-flight or unknown SMS outcomes before changing the recipient'; END IF;
  IF to_regclass('public.crm_messaging_attempts') IS NOT NULL THEN
   EXECUTE 'SELECT EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=$1 AND thread_id=ANY($2) AND status IN (''attempting'',''unknown''))'
    INTO destination_changed USING p_location,ids;
   IF destination_changed THEN RAISE EXCEPTION 'Reconcile in-flight or unknown communication outcomes before changing the recipient'; END IF;
   EXECUTE 'UPDATE crm_messaging_attempts SET status=''failed'' WHERE location_id=$1 AND thread_id=ANY($2) AND status=''queued''' USING p_location,ids;
  END IF;
  IF EXISTS(SELECT 1 FROM crm_google_send_attempts a JOIN crm_suite_records r ON r.id=a.message_id
    WHERE a.location_id=p_location AND r.data->>'thread_id'=ANY(SELECT unnest(ids)::text) AND a.status IN ('attempting','unknown'))
    THEN RAISE EXCEPTION 'Reconcile in-flight or unknown email outcomes before changing the recipient'; END IF;
  UPDATE crm_outbox SET status='held',reason='Recipient changed; cancel and compose a newly reviewed message'
   WHERE location_id=p_location AND thread_id=ANY(ids) AND attempted_at IS NULL AND status IN ('queued','held');
  UPDATE crm_suite_records SET data=data||jsonb_build_object('status','held','reason','Recipient changed; cancel and compose a newly reviewed message'),updated_at=now()
   WHERE location_id=p_location AND kind='email' AND data->>'thread_id'=ANY(SELECT unnest(ids)::text)
   AND data->>'status' IN ('queued','draft','held');
 END IF;
 -- Never mutate auth, Stripe, family links, guardian verification, consent or STOP.
 -- An identity-review hold prevents old permissions authorizing a new endpoint.
 UPDATE crm_threads SET phone=d->>'phone',data=data||jsonb_build_object('parent',d->>'name','email',d->>'email',
  'recipient_timezone',d->>'timezone','revision',COALESCE((data->>'revision')::int,0)+1,
  'hold',CASE WHEN data->>'hold'='STOP' THEN 'STOP'
   WHEN phone IS DISTINCT FROM d->>'phone' OR COALESCE(data->>'email','') IS DISTINCT FROM d->>'email'
   THEN 'Recipient changed; identity and permission need review' ELSE data->>'hold' END,
  'crm_recipient_review_required',CASE WHEN phone IS DISTINCT FROM d->>'phone' OR COALESCE(data->>'email','') IS DISTINCT FROM d->>'email'
   THEN true ELSE COALESCE((data->>'crm_recipient_review_required')::boolean,false) END,
  'contact_reviewed',CASE WHEN phone IS DISTINCT FROM d->>'phone' OR COALESCE(data->>'email','') IS DISTINCT FROM d->>'email'
   OR data->>'crm_recipient_review_required'='true' THEN false ELSE true END)
 WHERE id=ANY(ids);
 INSERT INTO crm_contact_profiles(location_id,contact_id,data,updated_by) VALUES(p_location,cid,d,auth.uid())
 ON CONFLICT(location_id,contact_id) DO UPDATE SET data=EXCLUDED.data,version=crm_contact_profiles.version+1,updated_by=auth.uid(),updated_at=now();
 INSERT INTO crm_contact_workspace_events(tenant_id,location_id,contact_id,actor,kind,evidence)
 VALUES(l.tenant_id,p_location,cid,auth.uid(),'profile',jsonb_build_object('before',c-'athletes'-'opportunities','after',d,
  'summary','CRM profile saved; changed destinations require fresh review. Login, billing and family identity unchanged.'));
 RETURN crm_workspace_profile(p_location,cid);
END; $$;

CREATE OR REPLACE FUNCTION crm_workspace_activity(p_location uuid,p_contact text,p_filters jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE w jsonb:=crm_workspace_profile(p_location,p_contact); ids uuid[]; rows jsonb; next_key text;
BEGIN
 SELECT array_agg((x->>'id')::uuid) INTO ids FROM jsonb_array_elements(w->'threads') x;
 WITH evidence AS (
  SELECT 'profile:'||id AS id,kind AS type,created_at AS at,actor::text AS actor,'CRM profile'::text AS source,
   'saved'::text AS outcome,evidence->>'summary' AS summary FROM crm_contact_workspace_events
   WHERE location_id=p_location AND contact_id=p_contact
  UNION ALL
  SELECT id,type,at,actor,source,outcome,summary FROM crm_workspace_normal_activity
   WHERE location_id=p_location AND thread_id=ANY(ids)
  UNION ALL
  SELECT 'audit:'||id,CASE WHEN kind ILIKE '%note%' THEN 'note' WHEN kind ILIKE '%tag%' THEN 'tag'
   WHEN kind ILIKE '%stage%' THEN 'opportunity' WHEN kind ILIKE '%callback%' THEN 'task' ELSE 'communication' END,
   created_at,actor::text,'CRM audit',COALESCE(evidence->>'status','recorded'),
   COALESCE(evidence->>'summary',evidence->>'reason',kind)
   FROM crm_activity WHERE location_id=p_location AND thread_id=ANY(ids)
  UNION ALL
  SELECT 'outbox:'||o.id,'communication',o.created_at,(SELECT actor::text FROM crm_actions WHERE location_id=p_location AND key=o.logical_key),'SMS queue',status,
   concat(left(body,1000),' · historical destination: ',COALESCE(destination_snapshot,'not recorded'))
   FROM crm_outbox o WHERE location_id=p_location AND thread_id=ANY(ids)
  UNION ALL
  SELECT 'action:'||key,CASE WHEN payload->>'kind' LIKE 'tag%' THEN 'tag' WHEN payload->>'kind'='move_stage' THEN 'opportunity'
   WHEN payload->>'kind' IN ('note','save_note') THEN 'note' WHEN payload->>'kind' LIKE '%callback%' THEN 'task' ELSE 'profile' END,
   created_at,actor::text,'CRM action',state,COALESCE(payload->>'reason',payload->>'text',payload->>'kind')
   FROM crm_actions WHERE location_id=p_location AND (thread_id=ANY(ids) OR payload->>'contact_id'=p_contact OR
    EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(payload->'targets')='array' THEN payload->'targets' ELSE '[]' END) x WHERE x->>'contact_id'=p_contact))
  UNION ALL
  SELECT 'event:'||t.id||':'||e.ordinality,CASE WHEN e.value->>'kind' ILIKE '%note%' THEN 'note'
   WHEN e.value->>'kind' ILIKE '%stage%' THEN 'opportunity' WHEN e.value->>'kind' ILIKE '%book%' THEN 'booking'
   WHEN e.value->>'kind' ILIKE '%callback%' THEN 'task' ELSE 'communication' END,
   crm_contacts_timestamp(e.value->>'at'),NULL,'Conversation event',e.value->>'status',
   concat(e.value->>'kind',': ',e.value->>'body')
   FROM crm_threads t CROSS JOIN LATERAL jsonb_array_elements(COALESCE(t.data->'events','[]')) WITH ORDINALITY e
   WHERE t.id=ANY(ids)
  UNION ALL
  SELECT 'suite:'||r.id,CASE WHEN kind='tagging' THEN 'tag' WHEN kind='opportunity' THEN 'opportunity'
   WHEN kind='email' THEN 'communication' WHEN kind='import_task' THEN 'task' ELSE 'communication' END,
   created_at,NULL,'CRM '||kind,COALESCE(data->>'status','recorded'),
   COALESCE(data->>'subject',data->>'reason',data->>'next_action',data->>'name','Persisted '||kind||' record')
   FROM crm_suite_records r WHERE location_id=p_location AND kind IN ('tagging','opportunity','email','import_task','audit')
    AND (data->>'thread_id'=ANY(SELECT unnest(ids)::text) OR (kind='opportunity' AND external_key=ANY(SELECT unnest(ids)::text))
     OR (kind='tagging' AND ((data->>'entity_type'='family' AND 'family:'||(data->>'entity_id')=p_contact)
      OR (data->>'entity_type'='adult' AND data->>'entity_id'=crm_contacts_tag_target(p_location,w->'contact','adult')::text)
      OR (data->>'entity_type'='athlete' AND EXISTS(SELECT 1 FROM kids k WHERE k.id::text=r.data->>'entity_id'
        AND ('family:'||k.family_id=p_contact OR EXISTS(SELECT 1 FROM crm_threads tr WHERE tr.id=ANY(ids) AND tr.kid_id=k.id)))))))
  UNION ALL
  SELECT 'booking:'||b.id,'booking',COALESCE(crm_contacts_timestamp(to_jsonb(b)->>'created_at'),crm_contacts_timestamp(to_jsonb(b)->>'updated_at'),
   crm_contacts_timestamp(to_jsonb(b)->>'scheduled_start')),NULL,'Native booking snapshot',b.status,
   concat('Booking · ',COALESCE(to_jsonb(b)->>'starts_at',to_jsonb(b)->>'scheduled_start',to_jsonb(b)->>'scheduled_at',to_jsonb(b)->>'start_time','time not recorded'))
   FROM bookings b WHERE b.location_id=p_location AND b.tenant_id=(auth.jwt()->>'tenant_id')::uuid
    AND (EXISTS(SELECT 1 FROM crm_threads t WHERE t.id=ANY(ids) AND t.kid_id=b.kid_id)
     OR EXISTS(SELECT 1 FROM kids k WHERE k.id=b.kid_id AND 'family:'||k.family_id=p_contact))
 ), filtered AS (
  SELECT *,to_char(at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US')||'|'||id AS cursor_key FROM evidence
   WHERE at IS NOT NULL AND (COALESCE(p_filters->>'type','')='' OR type=p_filters->>'type')
   AND (COALESCE(p_filters->>'actor','')='' OR actor=p_filters->>'actor' OR (p_filters->>'actor'='unknown' AND actor IS NULL))
   AND (NULLIF(p_filters->>'date_from','') IS NULL OR at>=((p_filters->>'date_from')::date::timestamp AT TIME ZONE 'UTC'))
   AND (NULLIF(p_filters->>'date_to','') IS NULL OR at<(((p_filters->>'date_to')::date+interval '1 day') AT TIME ZONE 'UTC'))
 ), page AS (
  SELECT * FROM filtered WHERE COALESCE(p_filters->>'cursor','')='' OR cursor_key<p_filters->>'cursor'
   ORDER BY at DESC,id DESC LIMIT 51
 )
 SELECT COALESCE(jsonb_agg(to_jsonb(x)||jsonb_build_object('actor_label',(
  SELECT COALESCE(NULLIF(to_jsonb(u)#>>'{raw_user_meta_data,full_name}',''),NULLIF(to_jsonb(u)#>>'{raw_user_meta_data,name}',''))
  FROM auth.users u JOIN staff_locations g ON g.user_id=u.id AND g.location_id=p_location WHERE u.id::text=x.actor LIMIT 1
 )) ORDER BY at DESC,id DESC),'[]') INTO rows FROM page x;
 IF jsonb_array_length(rows)>50 THEN next_key:=rows->49->>'cursor_key'; rows:=rows-50; END IF;
 RETURN jsonb_build_object('items',rows,'next_cursor',next_key);
END; $$;

-- Keep existing Contacts lists and tag rules, enriching only the shared fields.
DO $$ BEGIN
 IF to_regprocedure('crm_contacts_snapshot_before_workspace(uuid)') IS NULL THEN
  ALTER FUNCTION crm_contacts_snapshot(uuid) RENAME TO crm_contacts_snapshot_before_workspace;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION crm_contacts_snapshot(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE s jsonb:=crm_contacts_snapshot_before_workspace(p_location); c jsonb; items jsonb:='[]'; p jsonb;
BEGIN
 FOR c IN SELECT * FROM jsonb_array_elements(s->'contacts') LOOP
  p:=crm_workspace_profile(p_location,c->>'id')->'contact';
  items:=items||jsonb_build_array(c||(p-'athletes'-'opportunities'));
 END LOOP;
 RETURN s||jsonb_build_object('contacts',items);
END; $$;
DO $$ BEGIN
 IF to_regprocedure('crm_contacts_execute_before_workspace(uuid,jsonb)') IS NULL THEN
  ALTER FUNCTION crm_contacts_execute(uuid,jsonb) RENAME TO crm_contacts_execute_before_workspace;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION crm_contacts_execute(p_location uuid,p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF p_command->>'kind'='contact_save' THEN
  RAISE EXCEPTION 'Use the shared contact editor to validate recipients and review queued messages';
 END IF;
 result:=crm_contacts_execute_before_workspace(p_location,p_command);
 IF p_command->>'kind'='contact_create' THEN
  -- Initialize only a just-created thread. A retried historical create must
  -- never overwrite a subsequently corrected recipient.
  UPDATE crm_threads t SET data=t.data||jsonb_build_object('email',COALESCE(p_command->>'email',''))
   WHERE t.location_id=p_location AND t.id=(p_command->>'id')::uuid
    AND t.created_at=transaction_timestamp() AND NOT (t.data?'email');
  RETURN crm_contacts_snapshot(p_location);
 END IF;
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION crm_contacts_snapshot_before_workspace(uuid),crm_contacts_execute_before_workspace(uuid,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION crm_workspace_contact_id(uuid,uuid),crm_contacts_execute(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_workspace_contact_id(uuid,uuid),crm_contacts_execute(uuid,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION crm_workspace_profile(uuid,text),crm_workspace_execute(uuid,jsonb),crm_workspace_activity(uuid,text,jsonb),crm_contacts_snapshot(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_workspace_profile(uuid,text),crm_workspace_execute(uuid,jsonb),crm_workspace_activity(uuid,text,jsonb),crm_contacts_snapshot(uuid) TO authenticated;

-- Existing permission booleans and guardian verification are historical facts,
-- not authority to contact a newly corrected destination.
CREATE OR REPLACE FUNCTION crm_reply_identity_allowed(d jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT COALESCE(d->>'crm_recipient_review_required','false')<>'true' AND
  (COALESCE((d->>'verified')::boolean,false) OR COALESCE((d->>'contact_reviewed')::boolean,false));
$$;
DO $$ BEGIN
 IF to_regprocedure('crm_google_reply_reason_before_workspace(uuid,uuid,text,jsonb)') IS NULL THEN
  ALTER FUNCTION crm_google_reply_reason(uuid,uuid,text,jsonb) RENAME TO crm_google_reply_reason_before_workspace;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION crm_google_reply_reason(p_location uuid,p_thread uuid,p_email text,p_policy jsonb) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE recipient text;
BEGIN
 SELECT lower(data->>'email') INTO recipient FROM crm_threads WHERE id=p_thread AND location_id=p_location;
 IF recipient IS DISTINCT FROM lower(p_email) THEN
  RETURN 'Historical email correspondent differs from the CRM destination. Review a new message to the corrected address; the old reply cannot be redirected';
 END IF;
 RETURN crm_google_reply_reason_before_workspace(p_location,p_thread,p_email,p_policy);
END; $$;
REVOKE ALL ON FUNCTION crm_google_reply_reason_before_workspace(uuid,uuid,text,jsonb),crm_google_reply_reason(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_google_reply_reason(uuid,uuid,text,jsonb) TO service_role;
-- Preserve the legacy dispatch implementations and their original permissions.
DO $$ DECLARE f text; needle text; BEGIN
 SELECT pg_get_functiondef('crm_execute_core(uuid,jsonb)'::regprocedure) INTO f;
 IF position('crm_recipient_review_required' IN f)=0 THEN
  needle:='ELSIF NOT (COALESCE((d->>''verified'')::boolean,false)';
  IF position(needle IN f)=0 THEN RAISE EXCEPTION 'Core dispatch contract changed; review recipient guard before installation'; END IF;
  f:=replace(f,needle, 'ELSIF d->>''crm_recipient_review_required''=''true'' THEN reason:=''Corrected destination requires manager permission review''; '||needle);
  EXECUTE f;
 END IF;
END $$;

-- Serialize preparation/begin with recipient corrections. An already-started
-- attempt must be reconciled; a merely queued attempt may never be redirected.
CREATE OR REPLACE FUNCTION crm_workspace_attempt_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE t crm_threads%ROWTYPE; tid uuid; endpoint text; mail jsonb;
BEGIN
 IF TG_TABLE_NAME='crm_google_send_attempts' THEN
  SELECT data INTO mail FROM crm_suite_records WHERE id=NEW.message_id AND location_id=NEW.location_id;
  tid:=(mail->>'thread_id')::uuid;
 ELSE tid:=NEW.thread_id; END IF;
 SELECT * INTO t FROM crm_threads WHERE id=tid AND location_id=NEW.location_id FOR UPDATE;
 IF TG_TABLE_NAME='crm_messaging_attempts' THEN
  IF TG_OP='UPDATE' AND (NEW.endpoint IS DISTINCT FROM OLD.endpoint OR NEW.thread_id IS DISTINCT FROM OLD.thread_id)
   THEN RAISE EXCEPTION 'Historical destination is immutable'; END IF;
  endpoint:=CASE WHEN NEW.channel='sms' THEN t.phone ELSE lower(t.data->>'email') END;
  IF NEW.status IN ('queued','attempting') AND (endpoint IS DISTINCT FROM NEW.endpoint OR t.data->>'crm_recipient_review_required'='true')
   THEN RAISE EXCEPTION 'Corrected destination requires fresh review'; END IF;
 ELSIF NEW.status='attempting' AND (t.data->>'crm_recipient_review_required'='true' OR
  lower(CASE WHEN mail->>'direction'='inbound' THEN mail->>'from' ELSE mail->>'to' END) IS DISTINCT FROM lower(t.data->>'email')) THEN
  RAISE EXCEPTION 'Corrected email destination requires a newly reviewed message; historical replies cannot be redirected';
 END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS crm_workspace_attempt_guard ON crm_google_send_attempts;
CREATE TRIGGER crm_workspace_attempt_guard BEFORE INSERT OR UPDATE ON crm_google_send_attempts FOR EACH ROW EXECUTE FUNCTION crm_workspace_attempt_guard();
DO $$ BEGIN
 IF to_regclass('public.crm_messaging_attempts') IS NOT NULL THEN
  DROP TRIGGER IF EXISTS crm_workspace_attempt_guard ON crm_messaging_attempts;
  CREATE TRIGGER crm_workspace_attempt_guard BEFORE INSERT OR UPDATE ON crm_messaging_attempts FOR EACH ROW EXECUTE FUNCTION crm_workspace_attempt_guard();
 END IF;
END $$;

-- Frozen implementation: scripts/fixtures/crm-custom-data.sql
CREATE TABLE IF NOT EXISTS crm_custom_catalog (
 location_id uuid NOT NULL REFERENCES crm_locations(location_id), id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('definition','folder')), data jsonb NOT NULL,
 version int NOT NULL DEFAULT 1, PRIMARY KEY(location_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_custom_stable_key ON crm_custom_catalog(location_id,(data->>'key')) WHERE kind='definition';
CREATE TABLE IF NOT EXISTS crm_custom_values (
 location_id uuid NOT NULL, definition_id uuid NOT NULL, subject_id text NOT NULL,
 value jsonb NOT NULL, version bigint NOT NULL,
 PRIMARY KEY(location_id,definition_id,subject_id),
 FOREIGN KEY(location_id,definition_id) REFERENCES crm_custom_catalog(location_id,id)
);
CREATE TABLE IF NOT EXISTS crm_custom_history (
 sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, location_id uuid NOT NULL,
 actor uuid NOT NULL, kind text NOT NULL, identity text NOT NULL, before_data jsonb, after_data jsonb,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE SEQUENCE IF NOT EXISTS crm_custom_revision;
ALTER TABLE crm_custom_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_custom_values ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_custom_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON crm_custom_catalog,crm_custom_values,crm_custom_history,crm_custom_revision FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION crm_custom_access(p_location uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM crm_locations WHERE location_id=p_location AND crm_can_access(tenant_id,p_location))
 THEN RAISE EXCEPTION 'Location not authorized'; END IF;
END $$;
CREATE OR REPLACE FUNCTION crm_custom_subject(p_location uuid,p_scope text,p_subject text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 PERFORM crm_custom_access(p_location);
 IF p_scope='location' AND p_subject=p_location::text THEN RETURN;
 ELSIF p_scope='contact' THEN
  PERFORM crm_workspace_profile(p_location,p_subject); RETURN;
 -- The current SuiteOpportunity.id is the persisted thread UUID, not the
 -- metadata record UUID. Match the existing projection exactly.
 ELSIF p_scope='opportunity' AND EXISTS(SELECT 1 FROM crm_threads WHERE location_id=p_location
  AND id::text=p_subject) THEN RETURN;
 END IF;
 RAISE EXCEPTION 'Subject not available in this location';
END $$;

CREATE OR REPLACE FUNCTION crm_custom_validate(d jsonb,v jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $$
DECLARE t text:=d->>'type'; s text:=v#>>'{}'; item jsonb;
BEGIN
 IF COALESCE((d->>'archived')::boolean,true) THEN RAISE EXCEPTION 'Definition archived'; END IF;
 IF t='number' THEN
  IF jsonb_typeof(v) IS DISTINCT FROM 'number' OR abs(s::numeric)>1.7976931348623157e308 THEN RAISE EXCEPTION 'Finite number required'; END IF;
 ELSIF t='boolean' THEN
  IF jsonb_typeof(v) IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Boolean required'; END IF;
 ELSIF t='multi_select' THEN
  IF jsonb_typeof(v) IS DISTINCT FROM 'array' OR jsonb_array_length(v)>100 THEN RAISE EXCEPTION 'Selection array required'; END IF;
  IF (SELECT count(DISTINCT x) FROM jsonb_array_elements(v) x)<>jsonb_array_length(v) THEN RAISE EXCEPTION 'Duplicate option'; END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(v) LOOP
   IF jsonb_typeof(item)<>'string' OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(d->'options') o
    WHERE o->>'id'=item#>>'{}' AND o->'archived'='false') THEN RAISE EXCEPTION 'Missing or archived option'; END IF;
  END LOOP;
 ELSE
  IF jsonb_typeof(v) IS DISTINCT FROM 'string' OR length(s)>(CASE WHEN t='long_text' THEN 10000 ELSE 2000 END) THEN RAISE EXCEPTION 'Text required or too long'; END IF;
  IF s='' THEN RETURN; END IF;
  IF t='single_select' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(d->'options') o WHERE o->>'id'=s AND o->'archived'='false') THEN RAISE EXCEPTION 'Missing or archived option'; END IF;
  IF t='date' AND (s !~ '^\d{4}-\d{2}-\d{2}$' OR to_char(s::date,'YYYY-MM-DD')<>s) THEN RAISE EXCEPTION 'Calendar date required'; END IF;
  IF t='email' AND (length(s)>254 OR s !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') THEN RAISE EXCEPTION 'Valid email required'; END IF;
  IF t='phone' AND s !~ '^\+[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'E.164 phone required'; END IF;
  IF t='url' AND s !~* '^https?://[^[:space:]/?#]+[^[:space:]]*$' THEN RAISE EXCEPTION 'HTTP or HTTPS URL required'; END IF;
 END IF;
 IF v IS NULL OR v='null' THEN RAISE EXCEPTION 'Use unset rather than null'; END IF;
END $$;

CREATE OR REPLACE FUNCTION crm_custom_snapshot(p_location uuid,p_scope text DEFAULT 'location',p_subject text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE subject text:=COALESCE(p_subject,p_location::text);
BEGIN
 PERFORM crm_custom_subject(p_location,p_scope,subject);
 RETURN jsonb_build_object(
  'manage',COALESCE(crm_suite_manager(p_location),false),
  'definitions',COALESCE((SELECT jsonb_agg(data||jsonb_build_object('id',id,'version',version) ORDER BY (data->>'order')::int,data->>'label')
   FROM crm_custom_catalog WHERE location_id=p_location AND kind='definition'),'[]'),
  'folders',COALESCE((SELECT jsonb_agg(data||jsonb_build_object('id',id,'version',version) ORDER BY (data->>'order')::int,data->>'label')
   FROM crm_custom_catalog WHERE location_id=p_location AND kind='folder'),'[]'),
  'values',COALESCE((SELECT jsonb_agg(to_jsonb(v)-'location_id') FROM crm_custom_values v JOIN crm_custom_catalog d
   ON d.location_id=v.location_id AND d.id=v.definition_id WHERE v.location_id=p_location
   AND d.data->>'scope'=p_scope AND v.subject_id=subject),'[]'));
END $$;

CREATE OR REPLACE FUNCTION crm_custom_dependencies(p_location uuid,p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object(
 'stored_values',(SELECT count(*) FROM crm_custom_values WHERE location_id=p_location AND definition_id=p_id),
 'smart_lists',(SELECT count(*) FROM crm_contact_lists WHERE location_id=p_location AND filters::text LIKE '%'||p_id||'%'),
 'templates_workflows_history',(SELECT count(*) FROM crm_suite_records WHERE location_id=p_location
   AND kind IN ('template','workflow','proposal','run') AND data::text LIKE '%'||p_id||'%'));
$$;

CREATE OR REPLACE FUNCTION crm_custom_execute(p_location uuid,p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE k text:=p_command->>'kind'; d jsonb:=p_command->'data'; old crm_custom_catalog%ROWTYPE;
 prior crm_custom_values%ROWTYPE; def crm_custom_catalog%ROWTYPE; item jsonb; deps jsonb;
 rid uuid; subject text:=p_command->>'subject_id'; sc text; next_version bigint;
BEGIN
 PERFORM crm_custom_access(p_location);
 -- One location lock serializes catalog, archival, options, and value edits.
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-custom:'||p_location,0));
 IF k IN ('definition_save','folder_save') THEN
  IF NOT COALESCE(crm_suite_manager(p_location),false) THEN RAISE EXCEPTION 'Manager permission required'; END IF;
  rid:=(p_command->>'id')::uuid;
  SELECT * INTO old FROM crm_custom_catalog WHERE location_id=p_location AND id=rid;
  IF COALESCE(old.version,0) IS DISTINCT FROM (p_command->>'version')::int THEN RAISE EXCEPTION 'Definition changed; refresh before saving'; END IF;
  IF rid IS NULL OR jsonb_typeof(d) IS DISTINCT FROM 'object' OR COALESCE(length(trim(d->>'label')),0) NOT BETWEEN 1 AND 120
   OR jsonb_typeof(d->'order') IS DISTINCT FROM 'number' OR (d->>'order')::numeric<>trunc((d->>'order')::numeric)
   OR abs((d->>'order')::numeric)>100000 OR jsonb_typeof(d->'archived') IS DISTINCT FROM 'boolean'
   THEN RAISE EXCEPTION 'Invalid definition or folder'; END IF;
  IF old.id IS NOT NULL AND old.kind<>(CASE WHEN k='definition_save' THEN 'definition' ELSE 'folder' END) THEN RAISE EXCEPTION 'Identity already used'; END IF;
  IF k='definition_save' THEN
   IF COALESCE(d->>'key','') !~ '^[a-z][a-z0-9_]{0,63}$' OR COALESCE(d->>'scope','') NOT IN ('contact','opportunity','location')
    OR COALESCE(d->>'type','') NOT IN ('short_text','long_text','number','date','boolean','single_select','multi_select','email','phone','url')
    OR jsonb_typeof(d->'options') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'options')>100
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(d) x WHERE x NOT IN ('key','label','scope','type','folder_id','order','options','archived'))
    THEN RAISE EXCEPTION 'Unsupported field definition'; END IF;
   IF d->>'scope'='location' AND ((d->>'key')||' '||(d->>'label')) ~* 'password|secret|token|api_?key|credential|sender|from_email'
    THEN RAISE EXCEPTION 'Custom values are content, not credentials or sender configuration'; END IF;
   IF old.id IS NOT NULL AND (old.data->>'key' IS DISTINCT FROM d->>'key' OR old.data->>'scope' IS DISTINCT FROM d->>'scope' OR old.data->>'type' IS DISTINCT FROM d->>'type')
    THEN RAISE EXCEPTION 'Key, scope and type are immutable'; END IF;
   IF d->>'folder_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM crm_custom_catalog WHERE location_id=p_location
    AND id::text=d->>'folder_id' AND kind='folder' AND data->'archived'='false') THEN RAISE EXCEPTION 'Active location folder required'; END IF;
   IF d->>'type' NOT IN ('single_select','multi_select') AND jsonb_array_length(d->'options')>0 THEN RAISE EXCEPTION 'Options not supported for this type'; END IF;
   IF (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(d->'options') x)<>jsonb_array_length(d->'options') THEN RAISE EXCEPTION 'Unique option IDs required'; END IF;
   FOR item IN SELECT * FROM jsonb_array_elements(d->'options') LOOP
    IF COALESCE(item->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR COALESCE(length(trim(item->>'label')),0) NOT BETWEEN 1 AND 120 OR jsonb_typeof(item->'archived') IS DISTINCT FROM 'boolean'
     THEN RAISE EXCEPTION 'Invalid option'; END IF;
   END LOOP;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(old.data->'options','[]')) o
    WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(d->'options') n WHERE n->>'id'=o->>'id')) THEN RAISE EXCEPTION 'Archive options rather than deleting them'; END IF;
   IF d->'archived'='true' AND old.data->'archived'='false' THEN
    deps:=crm_custom_dependencies(p_location,rid);
    IF EXISTS(SELECT 1 FROM jsonb_each(deps) x WHERE (x.value#>>'{}')::int>0) THEN RAISE EXCEPTION 'Archive blocked by dependencies: %',deps; END IF;
   END IF;
  ELSE
   IF EXISTS(SELECT 1 FROM jsonb_object_keys(d) x WHERE x NOT IN ('label','order','archived')) THEN RAISE EXCEPTION 'Invalid folder'; END IF;
   IF d->'archived'='true' AND EXISTS(SELECT 1 FROM crm_custom_catalog WHERE location_id=p_location AND kind='definition'
    AND data->>'folder_id'=rid::text AND data->'archived'='false') THEN RAISE EXCEPTION 'Move active fields before archiving this folder'; END IF;
  END IF;
  INSERT INTO crm_custom_catalog(location_id,id,kind,data) VALUES(p_location,rid,CASE WHEN k='definition_save' THEN 'definition' ELSE 'folder' END,d)
   ON CONFLICT(location_id,id) DO UPDATE SET data=EXCLUDED.data,version=crm_custom_catalog.version+1;
  INSERT INTO crm_custom_history(location_id,actor,kind,identity,before_data,after_data) VALUES(p_location,auth.uid(),k,rid::text,old.data,d);
  RETURN crm_custom_snapshot(p_location);
 ELSIF k='value_save' THEN
  rid:=(p_command->>'definition_id')::uuid;
  SELECT * INTO def FROM crm_custom_catalog WHERE location_id=p_location AND id=rid AND kind='definition';
  IF def.id IS NULL THEN RAISE EXCEPTION 'Definition not available in this location'; END IF;
  sc:=def.data->>'scope';
  PERFORM crm_custom_subject(p_location,sc,subject);
  IF sc='location' AND NOT COALESCE(crm_suite_manager(p_location),false) THEN RAISE EXCEPTION 'Manager permission required'; END IF;
  IF def.data->'archived'='true' THEN RAISE EXCEPTION 'Definition archived'; END IF;
  SELECT * INTO prior FROM crm_custom_values WHERE location_id=p_location AND definition_id=rid AND subject_id=subject;
  IF COALESCE(prior.version,0) IS DISTINCT FROM (p_command->>'version')::bigint THEN RAISE EXCEPTION 'Value changed; refresh before saving'; END IF;
  IF p_command->'unset'='true' THEN
   DELETE FROM crm_custom_values WHERE location_id=p_location AND definition_id=rid AND subject_id=subject;
  ELSE
   PERFORM crm_custom_validate(def.data,p_command->'value');
   next_version:=nextval('crm_custom_revision');
   INSERT INTO crm_custom_values VALUES(p_location,rid,subject,p_command->'value',next_version)
    ON CONFLICT(location_id,definition_id,subject_id) DO UPDATE SET value=EXCLUDED.value,version=EXCLUDED.version;
  END IF;
  INSERT INTO crm_custom_history(location_id,actor,kind,identity,before_data,after_data)
   VALUES(p_location,auth.uid(),k,rid||':'||subject,to_jsonb(prior),CASE WHEN p_command->'unset'='true' THEN NULL ELSE p_command->'value' END);
  RETURN crm_custom_snapshot(p_location,sc,subject);
 END IF;
 RAISE EXCEPTION 'Unsupported custom data action';
END $$;
REVOKE ALL ON FUNCTION crm_custom_access(uuid),crm_custom_subject(uuid,text,text),crm_custom_validate(jsonb,jsonb),
 crm_custom_dependencies(uuid,uuid),crm_custom_snapshot(uuid,text,text),crm_custom_execute(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_custom_snapshot(uuid,text,text),crm_custom_execute(uuid,jsonb) TO authenticated;

-- Additive adapter: preserve the existing Contacts filters and save permissions.
DO $$ BEGIN
 IF to_regprocedure('crm_contacts_snapshot_before_custom(uuid)') IS NULL THEN
  ALTER FUNCTION crm_contacts_snapshot(uuid) RENAME TO crm_contacts_snapshot_before_custom;
  ALTER FUNCTION crm_contacts_execute(uuid,jsonb) RENAME TO crm_contacts_execute_before_custom;
  ALTER FUNCTION crm_contacts_validate_filters(jsonb) RENAME TO crm_contacts_validate_filters_before_custom;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION crm_contacts_validate_filters(f jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $$
DECLARE clean jsonb:=f; g jsonb; r jsonb; gi int:=0; ri int;
BEGIN
 FOR g IN SELECT * FROM jsonb_array_elements(COALESCE(f->'advanced'->'groups','[]')) LOOP
  ri:=0;
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(g->'rules','[]')) LOOP
   IF left(r->>'field',7)='custom:' THEN
    IF r->>'field' !~* '^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR jsonb_typeof(r->'value') IS DISTINCT FROM 'string' OR length(r->>'value')>200
     OR COALESCE(r->>'op','') NOT IN ('eq','ne','contains','lte','gt','before','after') THEN RAISE EXCEPTION 'Invalid custom condition'; END IF;
    clean:=jsonb_set(clean,ARRAY['advanced','groups',gi::text,'rules',ri::text],
      r||'{"field":"name","op":"eq","value":"custom condition"}');
   END IF;
   ri:=ri+1;
  END LOOP;
  gi:=gi+1;
 END LOOP;
 PERFORM crm_contacts_validate_filters_before_custom(clean);
END $$;

CREATE OR REPLACE FUNCTION crm_contacts_snapshot(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE s jsonb; defs jsonb;
BEGIN
 PERFORM crm_custom_access(p_location);
 s:=crm_contacts_snapshot_before_custom(p_location);
 SELECT COALESCE(jsonb_agg(data||jsonb_build_object('id',id,'version',version)),'[]') INTO defs
  FROM crm_custom_catalog WHERE location_id=p_location AND kind='definition' AND data->>'scope'='contact';
 RETURN s||jsonb_build_object('custom_definitions',defs,'contacts',COALESCE((
  SELECT jsonb_agg(c||jsonb_build_object('custom_definitions',defs,'custom_values',COALESCE((
   SELECT jsonb_agg(to_jsonb(v)-'location_id') FROM crm_custom_values v JOIN crm_custom_catalog d
    ON d.location_id=v.location_id AND d.id=v.definition_id WHERE v.location_id=p_location AND d.data->>'scope'='contact'
     AND v.subject_id=c->>'id'),'[]'))) FROM jsonb_array_elements(s->'contacts') c),'[]'));
END $$;
CREATE OR REPLACE FUNCTION crm_contacts_execute(p_location uuid,p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r jsonb; def jsonb; operand jsonb; t text; op text;
BEGIN
 PERFORM crm_custom_access(p_location);
 -- Same ordering as custom writes: dependency checks cannot race list saves.
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-custom:'||p_location,0));
 IF p_command->>'kind' IN ('list_save','filter_preview') THEN
  PERFORM crm_contacts_validate_filters(p_command->'filters');
  FOR r IN SELECT rule FROM jsonb_array_elements(COALESCE(p_command->'filters'->'advanced'->'groups','[]')) g,
   LATERAL jsonb_array_elements(g->'rules') rule WHERE left(rule->>'field',7)='custom:' LOOP
   SELECT data INTO def FROM crm_custom_catalog WHERE location_id=p_location AND kind='definition'
    AND id::text=substr(r->>'field',8) AND data->>'scope'='contact' AND data->'archived'='false';
   IF def IS NULL THEN RAISE EXCEPTION 'Custom filter definition missing or archived in this location'; END IF;
   t:=def->>'type'; op:=r->>'op';
   IF (t='number' AND op NOT IN ('eq','ne','lte','gt')) OR (t='date' AND op NOT IN ('eq','ne','before','after'))
    OR (t IN ('boolean','single_select') AND op NOT IN ('eq','ne'))
    OR (t NOT IN ('number','date','boolean','single_select') AND op NOT IN ('eq','ne','contains')) THEN RAISE EXCEPTION 'Unsupported typed comparison'; END IF;
   operand:=CASE WHEN t='number' THEN to_jsonb((r->>'value')::numeric)
     WHEN t='boolean' THEN CASE WHEN r->>'value' IN ('true','false') THEN (r->>'value')::jsonb ELSE NULL END
     WHEN t='multi_select' THEN jsonb_build_array(r->>'value') ELSE r->'value' END;
   PERFORM crm_custom_validate(def,operand);
  END LOOP;
 END IF;
 PERFORM crm_contacts_execute_before_custom(p_location,p_command);
 RETURN crm_contacts_snapshot(p_location);
END $$;
REVOKE ALL ON FUNCTION crm_contacts_snapshot_before_custom(uuid),crm_contacts_execute_before_custom(uuid,jsonb),
 crm_contacts_validate_filters_before_custom(jsonb),crm_contacts_validate_filters(jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION crm_contacts_snapshot(uuid),crm_contacts_execute(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_contacts_snapshot(uuid),crm_contacts_execute(uuid,jsonb) TO authenticated;

-- Defense in depth for the normal-channel outbox: never let unresolved
-- tokens reach provider dispatch, including callers bypassing the web editor.
CREATE OR REPLACE FUNCTION crm_custom_outbound_wording() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.status<>'received' AND (NEW.body||COALESCE(NEW.subject,'')) ~ '\{\{|\}\}'
 THEN RAISE EXCEPTION 'Unresolved merge references block sending'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION crm_custom_outbound_wording() FROM PUBLIC,anon,authenticated;
DO $$ BEGIN
 IF to_regclass('public.crm_messaging_attempts') IS NOT NULL THEN
  DROP TRIGGER IF EXISTS crm_custom_outbound_wording ON crm_messaging_attempts;
  CREATE TRIGGER crm_custom_outbound_wording BEFORE INSERT OR UPDATE ON crm_messaging_attempts
   FOR EACH ROW EXECUTE FUNCTION crm_custom_outbound_wording();
 END IF;
END $$;

-- Frozen implementation: scripts/fixtures/crm-sales.sql
CREATE TABLE IF NOT EXISTS crm_sales_pipelines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), location_id uuid NOT NULL REFERENCES crm_locations(location_id),
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120), position integer NOT NULL DEFAULT 0,
 archived boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 1, is_default boolean NOT NULL DEFAULT false,
 UNIQUE(location_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_sales_one_default ON crm_sales_pipelines(location_id) WHERE is_default;
CREATE TABLE IF NOT EXISTS crm_sales_stages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), location_id uuid NOT NULL, pipeline_id uuid NOT NULL,
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80), position integer NOT NULL DEFAULT 0,
 archived boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 1,
 semantic text CHECK(semantic IN ('New inquiry','In follow-up','Evaluation booked','Evaluated','Decision pending','Enrolled','Lost')),
 FOREIGN KEY(location_id,pipeline_id) REFERENCES crm_sales_pipelines(location_id,id),
 UNIQUE(location_id,pipeline_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_sales_semantic ON crm_sales_stages(location_id,semantic) WHERE semantic IS NOT NULL;
ALTER TABLE crm_sales_stages ADD COLUMN IF NOT EXISTS aliases text[] NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS crm_sales_contacts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), location_id uuid NOT NULL REFERENCES crm_locations(location_id),
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120), phone text NOT NULL DEFAULT '', email text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(location_id,id)
);
CREATE TABLE IF NOT EXISTS crm_sales_opportunities (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), location_id uuid NOT NULL REFERENCES crm_locations(location_id),
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160), contact_id text NOT NULL,
 kid_id uuid REFERENCES kids(id), thread_id uuid REFERENCES crm_threads(id), pipeline_id uuid NOT NULL, stage_id uuid NOT NULL,
 status text NOT NULL DEFAULT 'Open' CHECK(status IN ('Open','Won','Lost','Abandoned')),
 owner_id uuid REFERENCES auth.users(id), source text NOT NULL DEFAULT '' CHECK(length(source)<=120),
 value numeric(18,2) CHECK(value>=0), currency text NOT NULL DEFAULT 'USD' CHECK(currency~'^[A-Z]{3}$'),
 expected_close date, next_action text NOT NULL DEFAULT '' CHECK(length(next_action)<=200),
 due_at timestamptz, loss_reason text NOT NULL DEFAULT '' CHECK(length(loss_reason)<=1000),
 version integer NOT NULL DEFAULT 1, legacy boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(location_id,pipeline_id,stage_id) REFERENCES crm_sales_stages(location_id,pipeline_id,id),
 CHECK(status<>'Lost' OR length(trim(loss_reason))>0)
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_sales_legacy_thread ON crm_sales_opportunities(thread_id) WHERE legacy;
CREATE INDEX IF NOT EXISTS crm_sales_board ON crm_sales_opportunities(location_id,pipeline_id,stage_id);
CREATE INDEX IF NOT EXISTS crm_sales_contact ON crm_sales_opportunities(location_id,contact_id);
CREATE TABLE IF NOT EXISTS crm_sales_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), location_id uuid NOT NULL REFERENCES crm_locations(location_id),
 opportunity_id uuid NOT NULL REFERENCES crm_sales_opportunities(id), contact_id text NOT NULL,
 pipeline_id uuid NOT NULL, previous_pipeline_id uuid, previous_stage_id uuid, stage_id uuid NOT NULL,
 previous_status text, status text NOT NULL, actor uuid, happened_at timestamptz NOT NULL DEFAULT now(),
 kind text NOT NULL, contract_version integer NOT NULL DEFAULT 1, before_data jsonb, after_data jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS crm_sales_event_cursor ON crm_sales_events(location_id,happened_at,id);
CREATE TABLE IF NOT EXISTS crm_sales_commands (
 location_id uuid NOT NULL REFERENCES crm_locations(location_id), key text NOT NULL, actor uuid NOT NULL,
 payload jsonb NOT NULL, result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(location_id,key)
);
DO $$ DECLARE tab text; BEGIN
 FOREACH tab IN ARRAY ARRAY['crm_sales_pipelines','crm_sales_stages','crm_sales_contacts','crm_sales_opportunities','crm_sales_events','crm_sales_commands'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('REVOKE ALL ON %I FROM PUBLIC,anon,authenticated',tab);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION crm_sales_contact_ref(p_location uuid,p_thread uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT CASE WHEN f.id IS NOT NULL AND (t.kid_id IS NULL OR EXISTS(SELECT 1 FROM kids k WHERE k.id=t.kid_id AND k.family_id=f.id))
 THEN 'family:'||f.id ELSE 'thread:'||t.id END
 FROM crm_threads t JOIN crm_locations l ON l.location_id=t.location_id AND l.tenant_id=t.tenant_id
 LEFT JOIN families f ON f.id=t.family_id AND f.tenant_id=l.tenant_id AND f.primary_location_id=p_location
 WHERE t.id=p_thread AND t.location_id=p_location;
$$;

-- Separate out the pre-sales projection to avoid recursive Contacts enrichment.
DO $$ BEGIN
 IF to_regprocedure('crm_contacts_snapshot_before_sales(uuid)') IS NULL THEN
  ALTER FUNCTION crm_contacts_snapshot(uuid) RENAME TO crm_contacts_snapshot_before_sales;
 END IF;
END $$;
-- Compose from the stable pre-workspace leaf, not a mutable public wrapper.
-- Registry and sales upgrades may be installed in either order; capturing one
-- another's public wrapper would create an indirect recursive Contacts call.
CREATE OR REPLACE FUNCTION crm_contacts_snapshot_before_sales(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE snap jsonb:=crm_contacts_snapshot_before_workspace(p_location); c jsonb; p jsonb; items jsonb:='[]';
 defs jsonb:='[]'; vals jsonb; has_custom boolean:=to_regclass('crm_custom_catalog') IS NOT NULL;
BEGIN
 IF has_custom THEN
  EXECUTE 'SELECT COALESCE(jsonb_agg(data||jsonb_build_object(''id'',id,''version'',version)),''[]''::jsonb)
   FROM crm_custom_catalog WHERE location_id=$1 AND kind=''definition'' AND data->>''scope''=''contact'''
   INTO defs USING p_location;
 END IF;
 FOR c IN SELECT * FROM jsonb_array_elements(snap->'contacts') LOOP
  p:=crm_workspace_profile(p_location,c->>'id')->'contact';
  c:=c||(p-'athletes'-'opportunities');
  IF has_custom THEN
   EXECUTE 'SELECT COALESCE(jsonb_agg(to_jsonb(v)-''location_id''),''[]''::jsonb) FROM crm_custom_values v JOIN crm_custom_catalog d
    ON d.location_id=v.location_id AND d.id=v.definition_id WHERE v.location_id=$1 AND v.subject_id=$2 AND d.data->>''scope''=''contact'''
    INTO vals USING p_location,c->>'id';
   c:=c||jsonb_build_object('custom_definitions',defs,'custom_values',vals);
  END IF;
  items:=items||jsonb_build_array(c);
 END LOOP;
 RETURN snap||jsonb_build_object('contacts',items)||CASE WHEN has_custom THEN jsonb_build_object('custom_definitions',defs) ELSE '{}'::jsonb END;
END $$;
-- Every saved-list writer, including older Contacts RPCs, shares this lock.
-- Row share locks also make repeatable-read callers serialize rather than
-- validate against an active stage that a concurrent archive has changed.
CREATE OR REPLACE FUNCTION crm_sales_list_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE reference text;
BEGIN
 IF TG_OP='UPDATE' AND NEW.location_id IS DISTINCT FROM OLD.location_id THEN
  RAISE EXCEPTION 'Saved lists cannot move between locations';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-contacts:'||NEW.location_id::text,0));
 FOR reference IN
  SELECT NEW.filters->>'stage'
  UNION SELECT r->>'value' FROM jsonb_array_elements(COALESCE(NEW.filters->'advanced'->'groups','[]')) g,
   LATERAL jsonb_array_elements(g->'rules') r WHERE r->>'field'='stage'
 LOOP
  IF COALESCE(reference,'')='' THEN CONTINUE; END IF;
  PERFORM s.id FROM crm_sales_stages s JOIN crm_sales_pipelines p ON p.id=s.pipeline_id AND p.location_id=s.location_id
   WHERE s.location_id=NEW.location_id AND NOT s.archived AND NOT p.archived
    AND (s.id::text=reference OR s.name=reference OR s.semantic=reference OR reference=ANY(s.aliases))
   FOR SHARE OF s,p;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sales filter stage unavailable or archived in this location'; END IF;
 END LOOP;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS crm_sales_list_reference_guard ON crm_contact_lists;
CREATE TRIGGER crm_sales_list_reference_guard BEFORE INSERT OR UPDATE OF filters,location_id ON crm_contact_lists
 FOR EACH ROW EXECUTE FUNCTION crm_sales_list_references();
REVOKE ALL ON FUNCTION crm_sales_list_references() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION crm_sales_contacts_for(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE s jsonb; result jsonb;
BEGIN
 s:=crm_contacts_snapshot_before_sales(p_location);
 SELECT COALESCE(jsonb_agg(c||jsonb_build_object('threads',COALESCE((
  SELECT jsonb_agg(jsonb_build_object('id',t.id,'label',COALESCE(t.data->>'athlete','Contact conversation')))
  FROM crm_threads t WHERE t.location_id=p_location AND crm_workspace_contact_id(p_location,t.id)=c->>'id'
 ),'[]'::jsonb))),'[]') INTO result FROM jsonb_array_elements(s->'contacts') c;
 RETURN result||COALESCE((SELECT jsonb_agg(jsonb_build_object('id','sales:'||id,'name',name,'phone',phone,
  'email',email,'athletes','[]'::jsonb,'threads','[]'::jsonb)) FROM crm_sales_contacts WHERE location_id=p_location),'[]');
END $$;

CREATE OR REPLACE FUNCTION crm_sales_snapshot(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 RETURN jsonb_build_object('manage',crm_suite_manager(p_location),'generated_at',now(),
 'custom_fields_ready',to_regprocedure('crm_custom_snapshot(uuid,text,text)') IS NOT NULL,
 'pipelines',COALESCE((SELECT jsonb_agg(to_jsonb(p)-'location_id' ORDER BY position,id) FROM crm_sales_pipelines p WHERE location_id=p_location),'[]'),
 'stages',COALESCE((SELECT jsonb_agg(to_jsonb(s)-'location_id' ORDER BY position,id) FROM crm_sales_stages s WHERE location_id=p_location),'[]'),
 'opportunities',COALESCE((SELECT jsonb_agg((to_jsonb(o)-'location_id')||jsonb_build_object('value',value::text) ORDER BY created_at DESC,id)
  FROM crm_sales_opportunities o WHERE location_id=p_location),'[]'),
 'contacts',(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',c->>'id','name',c->>'name','phone',c->>'phone','threads',c->'threads',
  'athletes',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a->>'id','name',a->>'name')) FROM jsonb_array_elements(c->'athletes') a),'[]'::jsonb))),'[]')
  FROM jsonb_array_elements(crm_sales_contacts_for(p_location)) c),
 'owners',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',u.id,'name',COALESCE(NULLIF(u.raw_user_meta_data->>'full_name',''),'Staff '||right(u.id::text,8))) ORDER BY u.id)
  FROM auth.users u JOIN staff_locations g ON g.user_id=u.id AND g.location_id=p_location
  WHERE crm_pilot_operator_allowed(u.id,l.tenant_id,p_location)),'[]'));
END $$;

-- Every persisted opportunity mutation produces one immutable before/after event.
-- Metadata edits never update opportunities, so renaming/reordering is not a transition.
CREATE OR REPLACE FUNCTION crm_sales_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' AND (to_jsonb(NEW)-ARRAY['version','updated_at'])=(to_jsonb(OLD)-ARRAY['version','updated_at']) THEN RETURN NEW; END IF;
 INSERT INTO crm_sales_events(location_id,opportunity_id,contact_id,pipeline_id,previous_pipeline_id,
  previous_stage_id,stage_id,previous_status,status,actor,kind,before_data,after_data)
 VALUES(NEW.location_id,NEW.id,NEW.contact_id,NEW.pipeline_id,CASE WHEN TG_OP='UPDATE' THEN OLD.pipeline_id END,
  CASE WHEN TG_OP='UPDATE' THEN OLD.stage_id END,NEW.stage_id,CASE WHEN TG_OP='UPDATE' THEN OLD.status END,NEW.status,auth.uid(),
  CASE WHEN TG_OP='INSERT' THEN 'opportunity.created' WHEN NEW.pipeline_id<>OLD.pipeline_id OR NEW.stage_id<>OLD.stage_id
   THEN 'opportunity.stage_changed' WHEN NEW.status<>OLD.status THEN 'opportunity.status_changed' ELSE 'opportunity.updated' END,
  CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD) END,to_jsonb(NEW));
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS crm_sales_event ON crm_sales_opportunities;
CREATE TRIGGER crm_sales_event AFTER INSERT OR UPDATE ON crm_sales_opportunities FOR EACH ROW EXECUTE FUNCTION crm_sales_event();

CREATE OR REPLACE FUNCTION crm_sales_thread_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE target uuid; pid uuid;
BEGIN
 -- Native booking/enrollment and legacy stage changes affect only the mapped
 -- evaluation opportunity, never every independent deal sharing a conversation.
 IF TG_OP='UPDATE' THEN
  UPDATE crm_sales_opportunities SET contact_id=crm_sales_contact_ref(NEW.location_id,NEW.id),
   kid_id=CASE WHEN EXISTS(SELECT 1 FROM kids k JOIN families f ON f.id=k.family_id WHERE k.id=NEW.kid_id AND f.id=NEW.family_id
    AND f.tenant_id=NEW.tenant_id AND f.primary_location_id=NEW.location_id) THEN NEW.kid_id END,
   version=version+1,updated_at=now()
  WHERE location_id=NEW.location_id AND legacy AND thread_id=NEW.id
   AND (NEW.family_id IS DISTINCT FROM OLD.family_id OR NEW.kid_id IS DISTINCT FROM OLD.kid_id);
  IF NEW.data->>'stage' IS NOT DISTINCT FROM OLD.data->>'stage' THEN RETURN NEW; END IF;
 END IF;
 SELECT id,pipeline_id INTO target,pid FROM crm_sales_stages WHERE location_id=NEW.location_id AND semantic=NEW.data->>'stage';
 IF target IS NOT NULL THEN
  IF TG_OP='INSERT' THEN
   INSERT INTO crm_sales_opportunities(id,location_id,name,contact_id,kid_id,thread_id,pipeline_id,stage_id,legacy)
   VALUES(NEW.id,NEW.location_id,left(COALESCE(NULLIF(NEW.data->>'athlete',''),NEW.data->>'parent','Evaluation')||' · Evaluation',160),
    crm_sales_contact_ref(NEW.location_id,NEW.id),
    CASE WHEN EXISTS(SELECT 1 FROM kids k JOIN families f ON f.id=k.family_id WHERE k.id=NEW.kid_id AND f.id=NEW.family_id
     AND f.tenant_id=NEW.tenant_id AND f.primary_location_id=NEW.location_id) THEN NEW.kid_id END,NEW.id,pid,target,true);
  END IF;
  UPDATE crm_sales_opportunities SET stage_id=target,version=version+1,updated_at=now()
   WHERE location_id=NEW.location_id AND legacy AND thread_id=NEW.id AND stage_id<>target;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS crm_sales_thread_sync ON crm_threads;
CREATE TRIGGER crm_sales_thread_sync AFTER INSERT OR UPDATE OF data,family_id,kid_id ON crm_threads FOR EACH ROW EXECUTE FUNCTION crm_sales_thread_sync();

-- Intake/import writes its source/next action after creating the conversation.
CREATE OR REPLACE FUNCTION crm_sales_legacy_details() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.kind='opportunity' THEN
  UPDATE crm_sales_opportunities o SET source=left(COALESCE(NEW.data->>'source',o.source),120),
   next_action=left(COALESCE(NEW.data->>'next_action',o.next_action),200),
   due_at=CASE WHEN NEW.data?'due_at' THEN NULLIF(NEW.data->>'due_at','')::timestamptz ELSE o.due_at END,
   version=version+1,updated_at=now()
  WHERE o.location_id=NEW.location_id AND o.legacy AND o.thread_id::text=NEW.external_key AND
   (o.source IS DISTINCT FROM left(COALESCE(NEW.data->>'source',o.source),120)
    OR o.next_action IS DISTINCT FROM left(COALESCE(NEW.data->>'next_action',o.next_action),200)
    OR (NEW.data?'due_at' AND o.due_at IS DISTINCT FROM NULLIF(NEW.data->>'due_at','')::timestamptz));
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS crm_sales_legacy_details ON crm_suite_records;
CREATE TRIGGER crm_sales_legacy_details AFTER INSERT OR UPDATE OF data ON crm_suite_records FOR EACH ROW EXECUTE FUNCTION crm_sales_legacy_details();

CREATE OR REPLACE FUNCTION crm_sales_event_feed(p_location uuid,p_after timestamptz DEFAULT '1970-01-01',p_after_id uuid DEFAULT '00000000-0000-0000-0000-000000000000') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT COALESCE(crm_can_access((SELECT tenant_id FROM crm_locations WHERE location_id=p_location),p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(to_jsonb(e) ORDER BY happened_at,id) FROM (
  SELECT * FROM crm_sales_events WHERE location_id=p_location AND (happened_at,id)>(p_after,p_after_id)
   ORDER BY happened_at,id LIMIT 100) e),'[]');
END $$;

CREATE OR REPLACE FUNCTION crm_sales_impact(p_location uuid,p_entity text,p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE ids text[]; names text[]; n int; rules int; reports int; protected boolean; fingerprint text;
BEGIN
 IF p_entity='pipeline' THEN
  SELECT array_agg(id::text),COALESCE(bool_or(semantic IS NOT NULL),false) INTO ids,protected FROM crm_sales_stages WHERE location_id=p_location AND pipeline_id=p_id;
  SELECT count(*) INTO n FROM crm_sales_opportunities WHERE location_id=p_location AND pipeline_id=p_id;
  protected:=protected OR COALESCE((SELECT is_default FROM crm_sales_pipelines WHERE location_id=p_location AND id=p_id),false);
 ELSE
  ids:=ARRAY[p_id::text];
  SELECT semantic IS NOT NULL INTO protected FROM crm_sales_stages WHERE location_id=p_location AND id=p_id;
  SELECT count(*) INTO n FROM crm_sales_opportunities WHERE location_id=p_location AND stage_id=p_id;
 END IF;
 SELECT array_agg(label) INTO names FROM crm_sales_stages st CROSS JOIN LATERAL unnest(ARRAY[st.name,st.semantic]||st.aliases) label
  WHERE location_id=p_location AND id::text=ANY(ids) AND label IS NOT NULL;
 -- Conservative safe block: inspect complete drafts, published versions, pinned
 -- runs and saved reports/lists. Never silently rewrite an automation dependency.
 SELECT count(*) INTO rules FROM crm_suite_records r WHERE location_id=p_location AND kind IN ('workflow','run') AND
  (r.data::text LIKE '%'||p_id||'%' OR EXISTS(SELECT 1 FROM unnest(ids) x WHERE r.data::text LIKE '%'||x||'%')
   OR EXISTS(SELECT 1 FROM unnest(names) x WHERE r.data::text LIKE '%'||x||'%')
   OR (protected AND r.data::text ~ '"stage"'));
 SELECT count(*) INTO reports FROM crm_contact_lists r WHERE location_id=p_location AND
  (r.filters::text LIKE '%'||p_id||'%' OR EXISTS(SELECT 1 FROM unnest(ids) x WHERE r.filters::text LIKE '%'||x||'%')
   OR EXISTS(SELECT 1 FROM unnest(names) x WHERE r.filters::text LIKE '%'||x||'%'));
 SELECT md5(COALESCE(string_agg(id||':'||version,',' ORDER BY id),'')) INTO fingerprint
  FROM crm_sales_opportunities WHERE location_id=p_location AND (stage_id::text=ANY(ids) OR (p_entity='pipeline' AND pipeline_id=p_id));
 RETURN jsonb_build_object('opportunities',n,'rules',rules,'reports',reports,'blocked',COALESCE(protected,false) OR rules>0 OR reports>0,
  'cohort',fingerprint,
  'records',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',q.id,'name',q.name)) FROM (
   SELECT id,name FROM crm_sales_opportunities WHERE location_id=p_location AND stage_id::text=ANY(ids) ORDER BY id LIMIT 20) q),'[]'::jsonb),
  'dependencies',COALESCE((SELECT jsonb_agg(to_jsonb(q)) FROM (
   SELECT r.id,COALESCE(r.data->>'name',r.kind||' '||right(r.id::text,8)) AS name,r.kind
   FROM crm_suite_records r WHERE location_id=p_location AND kind IN ('workflow','run') AND
    (r.data::text LIKE '%'||p_id||'%' OR EXISTS(SELECT 1 FROM unnest(ids) x WHERE r.data::text LIKE '%'||x||'%')
     OR EXISTS(SELECT 1 FROM unnest(names) x WHERE r.data::text LIKE '%'||x||'%')
     OR (protected AND r.data::text ~ '"stage"'))
   UNION ALL SELECT r.id,r.name,'saved list' FROM crm_contact_lists r WHERE location_id=p_location AND
    (r.filters::text LIKE '%'||p_id||'%' OR EXISTS(SELECT 1 FROM unnest(ids) x WHERE r.filters::text LIKE '%'||x||'%')
     OR EXISTS(SELECT 1 FROM unnest(names) x WHERE r.filters::text LIKE '%'||x||'%'))
   ORDER BY id LIMIT 20) q),'[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION crm_sales_execute(p_location uuid,p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; k text:=p_command->>'kind'; cmdkey text:=p_command->>'key'; v_id uuid:=NULLIF(p_command->>'id','')::uuid;
 prior crm_sales_commands%ROWTYPE; p crm_sales_pipelines%ROWTYPE; s crm_sales_stages%ROWTYPE; o crm_sales_opportunities%ROWTYPE;
 dest crm_sales_stages%ROWTYPE; c jsonb; d jsonb; extra jsonb:='{}'; impact jsonb; cid text; tid uuid; kid uuid; oid uuid;
 v_status text; legacy_thread crm_threads%ROWTYPE; new_id uuid; checkversion int; pos int;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 IF COALESCE(length(cmdkey),0) NOT BETWEEN 1 AND 180 OR octet_length(p_command::text)>16000 THEN RAISE EXCEPTION 'Bounded command and stable key required'; END IF;
 IF k NOT IN ('pipeline_save','stage_save','archive_preview','archive_apply','opportunity_save','opportunity_move') THEN RAISE EXCEPTION 'Unsupported sales command'; END IF;
 IF k IN ('pipeline_save','stage_save','archive_preview','archive_apply') AND NOT crm_suite_manager(p_location) THEN RAISE EXCEPTION 'Manager permission required'; END IF;
 -- Match existing operational lock order; serialize previews, archive and moves.
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||p_location::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-contacts:'||p_location::text,0));
 SELECT * INTO prior FROM crm_sales_commands WHERE location_id=p_location AND key=cmdkey;
 IF FOUND THEN
  IF prior.actor<>auth.uid() OR prior.payload<>p_command THEN RAISE EXCEPTION 'Action key reused with different actor or arguments'; END IF;
  RETURN crm_sales_snapshot(p_location)||prior.result;
 END IF;
 IF k='pipeline_save' THEN
  pos:=(p_command->>'position')::int;
  IF pos IS NULL OR pos NOT BETWEEN 0 AND 1000 THEN RAISE EXCEPTION 'Order must be between 0 and 1000'; END IF;
  SELECT * INTO p FROM crm_sales_pipelines WHERE location_id=p_location AND crm_sales_pipelines.id=v_id FOR UPDATE;
  IF v_id IS NOT NULL AND (p.id IS NULL OR p.archived OR p.version IS DISTINCT FROM (p_command->>'version')::int) THEN RAISE EXCEPTION 'Pipeline changed or unavailable; refresh first'; END IF;
  IF p.id IS NULL THEN
   UPDATE crm_sales_pipelines SET position=position+1,version=version+1 WHERE location_id=p_location AND NOT archived AND position>=pos;
   INSERT INTO crm_sales_pipelines(location_id,name,position) VALUES(p_location,trim(p_command->>'name'),(p_command->>'position')::int) RETURNING * INTO p;
  ELSE
   UPDATE crm_sales_pipelines SET position=position+CASE WHEN pos<p.position THEN 1 ELSE -1 END,version=version+1
    WHERE location_id=p_location AND NOT archived AND crm_sales_pipelines.id<>p.id
     AND CASE WHEN pos<p.position THEN position>=pos AND position<p.position ELSE position>p.position AND position<=pos END;
   UPDATE crm_sales_pipelines SET name=trim(p_command->>'name'),position=(p_command->>'position')::int,version=version+1 WHERE crm_sales_pipelines.id=p.id;
  END IF;
 ELSIF k='stage_save' THEN
  pos:=(p_command->>'position')::int;
  IF pos IS NULL OR pos NOT BETWEEN 0 AND 1000 THEN RAISE EXCEPTION 'Order must be between 0 and 1000'; END IF;
  SELECT * INTO p FROM crm_sales_pipelines WHERE location_id=p_location AND crm_sales_pipelines.id=(p_command->>'pipeline_id')::uuid AND NOT archived;
  IF p.id IS NULL THEN RAISE EXCEPTION 'Active pipeline required'; END IF;
  SELECT * INTO s FROM crm_sales_stages WHERE location_id=p_location AND crm_sales_stages.id=v_id AND pipeline_id=p.id FOR UPDATE;
  IF v_id IS NOT NULL AND (s.id IS NULL OR s.archived OR s.version IS DISTINCT FROM (p_command->>'version')::int) THEN RAISE EXCEPTION 'Stage changed or unavailable; refresh first'; END IF;
  IF s.id IS NULL THEN
   UPDATE crm_sales_stages SET position=position+1,version=version+1 WHERE location_id=p_location AND pipeline_id=p.id AND NOT archived AND position>=pos;
   INSERT INTO crm_sales_stages(location_id,pipeline_id,name,position) VALUES(p_location,p.id,trim(p_command->>'name'),(p_command->>'position')::int);
  ELSE
   UPDATE crm_sales_stages SET position=position+CASE WHEN pos<s.position THEN 1 ELSE -1 END,version=version+1
    WHERE location_id=p_location AND pipeline_id=p.id AND NOT archived AND crm_sales_stages.id<>s.id
     AND CASE WHEN pos<s.position THEN position>=pos AND position<s.position ELSE position>s.position AND position<=pos END;
   UPDATE crm_sales_stages SET aliases=CASE WHEN name<>trim(p_command->>'name') AND NOT name=ANY(aliases) THEN array_append(aliases,name) ELSE aliases END,
    name=trim(p_command->>'name'),position=(p_command->>'position')::int,version=version+1 WHERE crm_sales_stages.id=s.id;
   IF s.semantic IS NOT NULL THEN
    -- Existing reports/events still use canonical semantics, not display text.
    PERFORM crm_suite_record(p_location,'stage','main',COALESCE((SELECT data FROM crm_suite_records
     WHERE location_id=p_location AND kind='stage' AND external_key='main'),'{}'::jsonb)||jsonb_build_object(
      'labels',COALESCE((SELECT data->'labels' FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main'),'{}'::jsonb)||
       jsonb_build_object(s.semantic,trim(p_command->>'name'))));
   END IF;
  END IF;
 ELSIF k IN ('archive_preview','archive_apply') THEN
  IF COALESCE(p_command->>'entity','') NOT IN ('pipeline','stage') THEN RAISE EXCEPTION 'Pipeline or stage required'; END IF;
  IF p_command->>'entity'='pipeline' THEN
   SELECT version INTO checkversion FROM crm_sales_pipelines WHERE location_id=p_location AND crm_sales_pipelines.id=v_id AND NOT archived FOR UPDATE;
  ELSE
   SELECT version INTO checkversion FROM crm_sales_stages WHERE location_id=p_location AND crm_sales_stages.id=v_id AND NOT archived FOR UPDATE;
  END IF;
  IF checkversion IS NULL THEN RAISE EXCEPTION 'Active configuration not available'; END IF;
  impact:=crm_sales_impact(p_location,p_command->>'entity',v_id);
  extra:=jsonb_build_object('impact',impact,'preview_key',cmdkey);
  IF k='archive_apply' THEN
   SELECT * INTO prior FROM crm_sales_commands WHERE location_id=p_location AND key=p_command->>'preview_key' AND actor=auth.uid()
    AND payload->>'kind'='archive_preview' AND payload->>'id'=v_id::text AND payload->>'entity'=p_command->>'entity' AND created_at>now()-interval '15 minutes';
   IF prior.key IS NULL OR prior.result->'impact' IS DISTINCT FROM impact OR checkversion IS DISTINCT FROM (p_command->>'version')::int THEN
    RAISE EXCEPTION 'Review a fresh impact preview before archiving'; END IF;
   IF (impact->>'blocked')::boolean THEN RAISE EXCEPTION 'Archive blocked by operational semantics, rules or saved reports'; END IF;
   IF (impact->>'opportunities')::int>0 THEN
    SELECT st.* INTO dest FROM crm_sales_stages st JOIN crm_sales_pipelines pl ON pl.id=st.pipeline_id AND NOT pl.archived
     WHERE st.location_id=p_location AND st.id=(p_command->>'destination_stage_id')::uuid AND NOT st.archived AND st.semantic IS NULL
      AND CASE WHEN p_command->>'entity'='pipeline' THEN st.pipeline_id<>v_id ELSE st.id<>v_id END;
    IF dest.id IS NULL THEN RAISE EXCEPTION 'Active non-operational destination stage required for affected records'; END IF;
    UPDATE crm_sales_opportunities SET pipeline_id=dest.pipeline_id,stage_id=dest.id,version=version+1,updated_at=now()
     WHERE location_id=p_location AND CASE WHEN p_command->>'entity'='pipeline' THEN pipeline_id=v_id ELSE stage_id=v_id END;
   END IF;
   IF p_command->>'entity'='pipeline' THEN
    UPDATE crm_sales_pipelines SET archived=true,version=version+1 WHERE crm_sales_pipelines.id=v_id;
    UPDATE crm_sales_stages SET archived=true,version=version+1 WHERE pipeline_id=v_id;
   ELSE UPDATE crm_sales_stages SET archived=true,version=version+1 WHERE crm_sales_stages.id=v_id;
   END IF;
  END IF;
 ELSE
  SELECT * INTO o FROM crm_sales_opportunities WHERE location_id=p_location AND crm_sales_opportunities.id=v_id FOR UPDATE;
  IF v_id IS NOT NULL AND (o.id IS NULL OR o.version IS DISTINCT FROM (p_command->>'version')::int) THEN RAISE EXCEPTION 'Opportunity changed or unavailable; refresh before saving'; END IF;
  IF k='opportunity_move' THEN
   IF o.id IS NULL THEN RAISE EXCEPTION 'Opportunity required'; END IF;
   d:=to_jsonb(o)||jsonb_build_object('stage_id',p_command->>'stage_id');
  ELSE d:=p_command;
  END IF;
  SELECT st.* INTO s FROM crm_sales_stages st JOIN crm_sales_pipelines pl ON pl.id=st.pipeline_id AND NOT pl.archived
   WHERE st.location_id=p_location AND st.id=(d->>'stage_id')::uuid AND st.pipeline_id=(d->>'pipeline_id')::uuid AND NOT st.archived;
  IF s.id IS NULL THEN RAISE EXCEPTION 'Active stage in selected pipeline required'; END IF;
  cid:=d->>'contact_id'; tid:=NULLIF(d->>'thread_id','')::uuid; kid:=NULLIF(d->>'kid_id','')::uuid;
  IF o.id IS NOT NULL AND d?'new_contact' THEN RAISE EXCEPTION 'New contact is only supported when creating an opportunity'; END IF;
  IF o.id IS NULL AND d?'new_contact' THEN
   c:=d->'new_contact';
   IF length(trim(COALESCE(c->>'name',''))) NOT BETWEEN 1 AND 120 OR
     (COALESCE(c->>'phone','')<>'' AND c->>'phone'!~'^\+[1-9][0-9]{7,14}$') OR
     length(COALESCE(c->>'email',''))>254 OR
     (COALESCE(c->>'email','')<>'' AND c->>'email'!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') THEN RAISE EXCEPTION 'Valid new contact name, optional E.164 phone and email required'; END IF;
   INSERT INTO crm_sales_contacts(location_id,name,phone,email) VALUES(p_location,trim(c->>'name'),COALESCE(c->>'phone',''),COALESCE(c->>'email','')) RETURNING crm_sales_contacts.id INTO new_id;
   cid:='sales:'||new_id;
  END IF;
  SELECT x INTO c FROM jsonb_array_elements(crm_sales_contacts_for(p_location)) x WHERE x->>'id'=cid;
  IF c IS NULL THEN RAISE EXCEPTION 'Exact contact not available in this location'; END IF;
  IF kid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(c->'athletes') x WHERE x->>'id'=kid::text) THEN RAISE EXCEPTION 'Athlete not linked to selected contact'; END IF;
  IF tid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(c->'threads') x WHERE x->>'id'=tid::text) THEN RAISE EXCEPTION 'Conversation not linked to selected contact'; END IF;
  IF tid IS NOT NULL AND kid IS NOT NULL AND EXISTS(SELECT 1 FROM crm_threads tr WHERE tr.id=tid AND tr.kid_id IS NOT NULL AND tr.kid_id<>kid) THEN
   RAISE EXCEPTION 'Conversation belongs to another athlete; choose the exact conversation or leave it unlinked'; END IF;
  IF o.legacy AND (cid<>o.contact_id OR tid IS DISTINCT FROM o.thread_id OR kid IS DISTINCT FROM o.kid_id OR s.pipeline_id<>o.pipeline_id) THEN
   RAISE EXCEPTION 'Mapped evaluation identity and pipeline are protected; create a separate deal instead'; END IF;
  oid:=NULLIF(d->>'owner_id','')::uuid;
  IF oid IS NOT NULL AND NOT crm_pilot_operator_allowed(oid,l.tenant_id,p_location) THEN RAISE EXCEPTION 'Owner requires eligible CRM capability and location grant'; END IF;
  v_status:=d->>'status';
  IF COALESCE(v_status,'') NOT IN ('Open','Won','Lost','Abandoned') THEN RAISE EXCEPTION 'Independent opportunity status required'; END IF;
  IF NULLIF(d->>'value','') IS NOT NULL AND d->>'value'!~'^[0-9]{1,16}(\.[0-9]{1,2})?$' THEN
   RAISE EXCEPTION 'Estimate must be a nonnegative decimal with at most two fractional digits'; END IF;
  IF s.semantic='Lost' AND length(trim(COALESCE(d->>'loss_reason','')))=0 THEN RAISE EXCEPTION 'Evaluation Lost stage requires an actual loss reason'; END IF;
  -- Explicit canonical semantic, never name matching or positional matching.
  IF s.semantic IN ('Evaluation booked','Evaluated','Decision pending') AND NOT EXISTS(
   SELECT 1 FROM bookings b JOIN crm_evaluation_services es ON es.location_id=b.location_id AND es.session_type_id=b.session_type_id
   WHERE b.location_id=p_location AND b.tenant_id=l.tenant_id AND
    ((tid IS NOT NULL AND b.crm_prospect_id=tid AND (kid IS NULL OR EXISTS(
      SELECT 1 FROM crm_threads tr WHERE tr.id=tid AND tr.kid_id=kid)))
     OR (kid IS NOT NULL AND b.kid_id=kid))
    AND b.status=CASE WHEN s.semantic='Evaluation booked' THEN 'confirmed' ELSE 'completed' END) THEN
   RAISE EXCEPTION 'Verified evaluation booking or attendance required; sales edits cannot create operational evidence';
  END IF;
  IF s.semantic='Enrolled' AND NOT EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=l.tenant_id AND m.kid_id=kid AND m.status='active') THEN
   RAISE EXCEPTION 'Verified native enrollment required; sales edits cannot create membership'; END IF;
  IF o.id IS NULL THEN
   INSERT INTO crm_sales_opportunities(location_id,name,contact_id,kid_id,thread_id,pipeline_id,stage_id,status,owner_id,source,value,currency,expected_close,next_action,due_at,loss_reason)
   VALUES(p_location,trim(d->>'name'),cid,kid,tid,s.pipeline_id,s.id,v_status,oid,COALESCE(d->>'source',''),NULLIF(d->>'value','')::numeric,
    d->>'currency',NULLIF(d->>'expected_close','')::date,COALESCE(d->>'next_action',''),NULLIF(d->>'due_at','')::timestamptz,COALESCE(d->>'loss_reason','')) RETURNING * INTO o;
  ELSE
   UPDATE crm_sales_opportunities SET name=trim(d->>'name'),contact_id=cid,kid_id=kid,thread_id=tid,pipeline_id=s.pipeline_id,stage_id=s.id,
    status=v_status,owner_id=oid,source=COALESCE(d->>'source',''),value=NULLIF(d->>'value','')::numeric,currency=d->>'currency',
    expected_close=NULLIF(d->>'expected_close','')::date,next_action=COALESCE(d->>'next_action',''),due_at=NULLIF(d->>'due_at','')::timestamptz,
    loss_reason=COALESCE(d->>'loss_reason',''),version=version+1,updated_at=now() WHERE crm_sales_opportunities.id=o.id RETURNING * INTO o;
  END IF;
  IF o.legacy AND s.semantic IS NOT NULL THEN
   SELECT * INTO legacy_thread FROM crm_threads WHERE crm_threads.id=o.thread_id AND location_id=p_location FOR UPDATE;
   IF legacy_thread.data->>'stage' IS DISTINCT FROM s.semantic THEN
    UPDATE crm_threads SET data=data||jsonb_build_object('stage',s.semantic,'revision',COALESCE((data->>'revision')::int,0)+1,
     'events',COALESCE(data->'events','[]')||crm_event('stage','staff','Evaluation stage changed through stable stage ID','audited sales edit; operational evidence checked',l.connection='simulated'))
     WHERE crm_threads.id=o.thread_id;
    PERFORM crm_suite_emit(p_location,'stage_changed',o.thread_id,'sales:'||cmdkey);
   END IF;
   UPDATE crm_suite_records SET data=data||jsonb_build_object('next_action',o.next_action,'due_at',o.due_at,'loss_reason',o.loss_reason),
    updated_at=now() WHERE location_id=p_location AND kind='opportunity' AND external_key=o.thread_id::text;
  END IF;
 END IF;
 INSERT INTO crm_sales_commands(location_id,key,actor,payload,result) VALUES(p_location,cmdkey,auth.uid(),p_command,extra);
 RETURN crm_sales_snapshot(p_location)||extra;
END $$;

-- Exact-ID opportunity projection in Contacts, including multiple deals per thread.
CREATE OR REPLACE FUNCTION crm_contacts_snapshot(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE snap jsonb:=crm_contacts_snapshot_before_sales(p_location); c jsonb; items jsonb:='[]'; linked jsonb; custom_values jsonb;
BEGIN
 FOR c IN SELECT * FROM jsonb_array_elements(crm_sales_contacts_for(p_location)) LOOP
  IF c->>'id' LIKE 'sales:%' AND to_regclass('crm_custom_values') IS NOT NULL THEN
   EXECUTE 'SELECT COALESCE(jsonb_agg(to_jsonb(v)-''location_id''),''[]''::jsonb) FROM crm_custom_values v JOIN crm_custom_catalog d
    ON d.location_id=v.location_id AND d.id=v.definition_id WHERE v.location_id=$1 AND v.subject_id=$2 AND d.data->>''scope''=''contact'''
    INTO custom_values USING p_location,c->>'id';
   c:=c||jsonb_build_object('custom_definitions',COALESCE(snap->'custom_definitions','[]'::jsonb),'custom_values',custom_values);
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,'thread_id',COALESCE(o.thread_id::text,''),
   'kid_id',o.kid_id,'athlete',COALESCE((SELECT concat_ws(' ',first_name,last_name) FROM kids WHERE id=o.kid_id),''),
   'stage',s.name,'stage_keys',to_jsonb(array_remove(ARRAY[s.id::text,s.name,s.semantic]||s.aliases,NULL)),
   'pipeline_id',o.pipeline_id,'stage_id',o.stage_id,'status',o.status,
   'owner',o.owner_id,'source',o.source,'program',o.name,'next_action',o.next_action,'updated_at',o.updated_at) ORDER BY o.created_at,o.id),'[]') INTO linked
   FROM crm_sales_opportunities o JOIN crm_sales_stages s ON s.id=o.stage_id WHERE o.location_id=p_location AND o.contact_id=c->>'id';
  items:=items||jsonb_build_array(jsonb_build_object('family_id',NULL,'version',0,'note','','owner','','source','','email','',
   'updated_at',NULL,'created_at',NULL,'last_activity_at',NULL,'tags','[]'::jsonb)||c||jsonb_build_object('opportunities',linked));
 END LOOP;
 RETURN snap||jsonb_build_object('contacts',items);
END $$;

-- Optional custom-data integration: ordinary sales do not require the registry.
-- If present, retain its authorization and extend exact subject identity only.
DO $$ BEGIN
 IF to_regprocedure('crm_custom_subject(uuid,text,text)') IS NOT NULL THEN
  EXECUTE $function$CREATE OR REPLACE FUNCTION crm_custom_subject(p_location uuid,p_scope text,p_subject text) RETURNS void
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $body$
  BEGIN
   PERFORM crm_custom_access(p_location);
   IF p_scope='location' AND p_subject=p_location::text THEN RETURN;
   ELSIF p_scope='contact' THEN
    IF EXISTS(SELECT 1 FROM crm_sales_contacts WHERE location_id=p_location AND 'sales:'||id=p_subject) THEN RETURN; END IF;
    PERFORM crm_workspace_profile(p_location,p_subject); RETURN;
   ELSIF p_scope='opportunity' AND (EXISTS(SELECT 1 FROM crm_sales_opportunities WHERE location_id=p_location AND id::text=p_subject)
    OR EXISTS(SELECT 1 FROM crm_threads WHERE location_id=p_location AND id::text=p_subject)) THEN RETURN;
   END IF;
   RAISE EXCEPTION 'Subject not available in this location';
  END $body$;$function$;
  REVOKE ALL ON FUNCTION crm_custom_subject(uuid,text,text) FROM PUBLIC,anon,authenticated;
 END IF;
END $$;

-- Only the authenticated, location-checked entry points are exposed.
REVOKE ALL ON FUNCTION crm_sales_thread_sync(),crm_sales_event(),
 crm_sales_legacy_details(),crm_sales_contact_ref(uuid,uuid),crm_sales_contacts_for(uuid),crm_sales_impact(uuid,text,uuid),crm_contacts_snapshot_before_sales(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION crm_sales_event_feed(uuid,timestamptz,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_sales_event_feed(uuid,timestamptz,uuid) TO authenticated;
REVOKE ALL ON FUNCTION crm_sales_execute(uuid,jsonb),crm_sales_snapshot(uuid),crm_contacts_snapshot(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_sales_execute(uuid,jsonb),crm_sales_snapshot(uuid),crm_contacts_snapshot(uuid) TO authenticated;

-- Separately approved, exact-location mapping in the SAME transaction.
-- Included ONLY inside the candidate's transaction, after approved locations
-- and locks. No public mapping RPC is created. No all-locations fixture loader.
DO $mapping$
DECLARE l record; label text; pid uuid; sid uuid; i integer;
BEGIN
 IF EXISTS(SELECT 1 FROM crm_threads t JOIN approved_crm_locations a USING(location_id)
  WHERE t.data->>'stage' IS NULL OR t.data->>'stage' NOT IN
  ('New inquiry','In follow-up','Evaluation booked','Evaluated','Decision pending','Enrolled','Lost')) THEN
  RAISE EXCEPTION 'Unknown/null canonical stage: reconcile exact rows before approval';
 END IF;
 IF EXISTS(SELECT 1 FROM crm_suite_records r JOIN approved_crm_locations a USING(location_id)
  WHERE r.kind IN ('opportunity','stage') GROUP BY r.location_id,r.kind,r.external_key HAVING count(*)>1) THEN
  RAISE EXCEPTION 'Ambiguous source opportunity/stage metadata';
 END IF;
 FOR l IN SELECT * FROM approved_crm_locations ORDER BY location_id LOOP
  pid:=md5(l.location_id||':evaluation')::uuid;
  INSERT INTO crm_sales_pipelines(id,location_id,name,is_default)
   VALUES(pid,l.location_id,'Evaluation',true) ON CONFLICT(id) DO NOTHING;
  IF NOT EXISTS(SELECT 1 FROM crm_sales_pipelines WHERE id=pid AND location_id=l.location_id AND is_default AND NOT archived) THEN
   RAISE EXCEPTION 'Default pipeline identity collision';
  END IF;
  i:=0;
  FOREACH label IN ARRAY ARRAY['New inquiry','In follow-up','Evaluation booked','Evaluated','Decision pending','Enrolled','Lost'] LOOP
   sid:=md5(l.location_id||':evaluation:'||label)::uuid;
   INSERT INTO crm_sales_stages(id,location_id,pipeline_id,name,position,semantic)
   VALUES(sid,l.location_id,pid,COALESCE((SELECT data->'labels'->>label FROM crm_suite_records
    WHERE location_id=l.location_id AND kind='stage' AND external_key='main'),label),i,label)
   ON CONFLICT(id) DO NOTHING;
   IF NOT EXISTS(SELECT 1 FROM crm_sales_stages WHERE id=sid AND location_id=l.location_id
    AND pipeline_id=pid AND semantic=label AND NOT archived) THEN RAISE EXCEPTION 'Stage identity collision'; END IF;
   i:=i+1;
  END LOOP;
  -- Explicit columns preserve the historical thread UUID and leave status Open,
  -- value NULL, and USD as denomination only (not inferred cash).
  INSERT INTO crm_sales_opportunities(id,location_id,name,contact_id,kid_id,thread_id,
   pipeline_id,stage_id,owner_id,source,next_action,due_at,legacy)
  SELECT t.id,l.location_id,
   left(COALESCE(NULLIF(t.data->>'athlete',''),t.data->>'parent','Evaluation')||' · Evaluation',160),
   crm_sales_contact_ref(l.location_id,t.id),
   CASE WHEN EXISTS(SELECT 1 FROM kids k JOIN families f ON f.id=k.family_id
    WHERE k.id=t.kid_id AND f.id=t.family_id AND f.tenant_id=t.tenant_id
     AND f.primary_location_id=l.location_id) THEN t.kid_id END,
   t.id,pid,s.id,
   CASE WHEN t.data->>'owner' ~ '^[0-9a-fA-F-]{36}$'
    AND crm_pilot_operator_allowed((t.data->>'owner')::uuid,t.tenant_id,l.location_id)
    THEN (t.data->>'owner')::uuid END,
   COALESCE(r.data->>'source','Unknown'),
   left(COALESCE(r.data->>'next_action',t.data->'callback'->>'reason','Review inquiry'),200),
   NULLIF(COALESCE(r.data->>'due_at',t.data->'callback'->>'due'),'')::timestamptz,true
  FROM crm_threads t JOIN crm_sales_stages s
   ON s.location_id=l.location_id AND s.semantic=t.data->>'stage'
  LEFT JOIN crm_suite_records r ON r.location_id=l.location_id
   AND r.kind='opportunity' AND r.external_key=t.id::text
  WHERE t.location_id=l.location_id AND t.tenant_id=l.tenant_id
  ON CONFLICT(id) DO NOTHING;
  -- Reruns do not overwrite edited deals or emit duplicate creation events.
  -- Exact identity conflicts fail the transaction, never silently drop a row.
  IF EXISTS(SELECT 1 FROM crm_threads t WHERE t.location_id=l.location_id
   AND NOT EXISTS(SELECT 1 FROM crm_sales_opportunities o WHERE o.id=t.id
    AND o.location_id=l.location_id AND o.thread_id=t.id AND o.legacy)) THEN
   RAISE EXCEPTION 'Missing or conflicting exact legacy opportunity identity';
  END IF;
 END LOOP;
END $mapping$;

-- Normalize ALL new/replaced function ACLs, including trigger helpers and
-- captured aliases, so custom default function ACLs cannot leak private RPCs.
DO $acl$
DECLARE f record; a record;
BEGIN
 FOR f IN SELECT p.oid,p.proowner FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname=ANY(ARRAY['crm_contacts_execute','crm_contacts_execute_before_custom','crm_contacts_execute_before_workspace','crm_contacts_snapshot','crm_contacts_snapshot_before_custom','crm_contacts_snapshot_before_sales','crm_contacts_snapshot_before_workspace','crm_contacts_validate_filters','crm_contacts_validate_filters_before_custom','crm_custom_access','crm_custom_dependencies','crm_custom_execute','crm_custom_outbound_wording','crm_custom_snapshot','crm_custom_subject','crm_custom_validate','crm_google_reply_reason','crm_google_reply_reason_before_workspace','crm_reply_identity_allowed','crm_sales_contact_ref','crm_sales_contacts_for','crm_sales_event','crm_sales_event_feed','crm_sales_execute','crm_sales_impact','crm_sales_legacy_details','crm_sales_list_references','crm_sales_snapshot','crm_sales_thread_sync','crm_workspace_activity','crm_workspace_attempt_guard','crm_workspace_contact_id','crm_workspace_execute','crm_workspace_outbox_guard','crm_workspace_profile']) LOOP
  FOR a IN SELECT DISTINCT x.grantee,r.rolname FROM pg_proc p
   CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) x
   LEFT JOIN pg_roles r ON r.oid=x.grantee
   WHERE p.oid=f.oid AND x.grantee<>f.proowner LOOP
   EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %s',f.oid::regprocedure,
    CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE quote_ident(a.rolname) END);
  END LOOP;
 END LOOP;
END $acl$;
GRANT EXECUTE ON FUNCTION crm_workspace_contact_id(uuid,uuid),crm_workspace_profile(uuid,text),crm_workspace_execute(uuid,jsonb),crm_workspace_activity(uuid,text,jsonb),crm_contacts_snapshot(uuid),crm_contacts_execute(uuid,jsonb),crm_custom_snapshot(uuid,text,text),crm_custom_execute(uuid,jsonb),crm_sales_event_feed(uuid,timestamptz,uuid),crm_sales_execute(uuid,jsonb),crm_sales_snapshot(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION crm_google_reply_reason(uuid,uuid,text,jsonb) TO service_role;
REVOKE ALL ON SEQUENCE crm_custom_history_sequence_seq FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
