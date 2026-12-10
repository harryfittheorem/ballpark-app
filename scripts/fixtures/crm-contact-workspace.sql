-- Private rehearsal only. Promotion to shared migrations requires separate approval.
BEGIN;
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

DO $$ BEGIN
 IF to_regclass('public.payment_events') IS NOT NULL THEN
  EXECUTE $view$CREATE OR REPLACE VIEW crm_workspace_payment_activity AS
   SELECT id,tenant_id,membership_id,amount_cents,payment_method,status,created_at FROM payment_events$view$;
 ELSE
  CREATE OR REPLACE VIEW crm_workspace_payment_activity AS SELECT
   NULL::uuid AS id,NULL::uuid AS tenant_id,NULL::uuid AS membership_id,NULL::integer AS amount_cents,
   NULL::text AS payment_method,NULL::text AS status,NULL::timestamptz AS created_at WHERE false;
 END IF;
END $$;
REVOKE ALL ON crm_workspace_payment_activity FROM PUBLIC,anon,authenticated;

DO $$ BEGIN
 IF to_regclass('public.membership_admin_events') IS NOT NULL THEN
  EXECUTE $view$CREATE OR REPLACE VIEW crm_workspace_membership_admin_activity AS
   SELECT id,tenant_id,membership_id,event_type,note,created_by,created_at FROM membership_admin_events$view$;
 ELSE
  CREATE OR REPLACE VIEW crm_workspace_membership_admin_activity AS SELECT
   NULL::uuid AS id,NULL::uuid AS tenant_id,NULL::uuid AS membership_id,NULL::text AS event_type,
   NULL::text AS note,NULL::text AS created_by,NULL::timestamptz AS created_at WHERE false;
 END IF;
END $$;
REVOKE ALL ON crm_workspace_membership_admin_activity FROM PUBLIC,anon,authenticated;

DO $$ BEGIN
 IF to_regclass('public.crm_voice_calls') IS NOT NULL THEN
  EXECUTE $view$CREATE OR REPLACE VIEW crm_workspace_call_activity AS
   SELECT id,tenant_id,location_id,thread_id,actor_id,method,phase,customer_status,customer_joined,created_at,ended_at FROM crm_voice_calls$view$;
 ELSE
  CREATE OR REPLACE VIEW crm_workspace_call_activity AS SELECT
   NULL::uuid AS id,NULL::uuid AS tenant_id,NULL::uuid AS location_id,NULL::uuid AS thread_id,
   NULL::uuid AS actor_id,NULL::text AS method,NULL::text AS phase,NULL::text AS customer_status,
   NULL::boolean AS customer_joined,NULL::timestamptz AS created_at,NULL::timestamptz AS ended_at WHERE false;
 END IF;
END $$;
REVOKE ALL ON crm_workspace_call_activity FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION crm_workspace_activity(p_location uuid,p_contact text,p_filters jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE w jsonb:=crm_workspace_profile(p_location,p_contact); l_tenant uuid; v_family_id uuid; ids uuid[]; rows jsonb; next_key text;
BEGIN
 SELECT tenant_id INTO l_tenant FROM crm_locations WHERE location_id=p_location;
 v_family_id:=NULLIF(w->'contact'->>'family_id','')::uuid;
 SELECT COALESCE(array_agg((x->>'id')::uuid),ARRAY[]::uuid[]) INTO ids FROM jsonb_array_elements(COALESCE(w->'threads','[]'::jsonb)) x;
 WITH authorized_memberships AS (
  SELECT m.id,m.tenant_id,m.kid_id,m.plan_name,m.status,to_jsonb(m) AS raw
  FROM memberships m
  WHERE m.tenant_id=l_tenant AND (
   (v_family_id IS NOT NULL AND (to_jsonb(m)->>'family_id'=v_family_id::text OR EXISTS(SELECT 1 FROM kids k WHERE k.id=m.kid_id AND k.family_id=v_family_id)))
   OR EXISTS(SELECT 1 FROM crm_threads t WHERE t.id=ANY(ids) AND t.tenant_id=l_tenant AND t.location_id=p_location AND t.kid_id IS NOT NULL AND t.kid_id=m.kid_id)
  )
 ), evidence AS (
  SELECT 'profile:'||id AS id,kind AS type,created_at AS at,actor::text AS actor,'CRM profile'::text AS source,
   'saved'::text AS outcome,evidence->>'summary' AS summary FROM crm_contact_workspace_events
   WHERE location_id=p_location AND contact_id=p_contact
  UNION ALL
  SELECT id,type,at,actor,source,outcome,summary FROM crm_workspace_normal_activity
   WHERE location_id=p_location AND thread_id=ANY(ids)
  UNION ALL
  SELECT 'audit:'||id,CASE WHEN kind ILIKE '%note%' THEN 'note' WHEN kind ILIKE '%tag%' THEN 'tag'
   WHEN kind ILIKE '%stage%' THEN 'opportunity' WHEN kind ILIKE '%callback%' THEN 'task'
   WHEN kind ILIKE '%call%' THEN 'call' WHEN kind ILIKE '%workflow%' THEN 'workflow' ELSE 'communication' END,
   created_at,actor::text,'CRM audit',COALESCE(evidence->>'status','recorded'),
   COALESCE(evidence->>'summary',evidence->>'reason',kind)
   FROM crm_activity WHERE location_id=p_location AND thread_id=ANY(ids)
  UNION ALL
  SELECT 'outbox:'||o.id,'communication',o.created_at,(SELECT actor::text FROM crm_actions WHERE location_id=p_location AND key=o.logical_key),'SMS queue',status,
   concat(left(body,1000),' · historical destination: ',COALESCE(destination_snapshot,'not recorded'))
   FROM crm_outbox o WHERE location_id=p_location AND thread_id=ANY(ids)
  UNION ALL
  SELECT 'action:'||key,CASE WHEN payload->>'kind' LIKE 'tag%' THEN 'tag' WHEN payload->>'kind'='move_stage' THEN 'opportunity'
   WHEN payload->>'kind' IN ('note','save_note') THEN 'note' WHEN payload->>'kind' LIKE '%callback%' THEN 'task'
   WHEN payload->>'kind'='call' THEN 'call' WHEN payload->>'kind' IN ('send','send_later','email') THEN 'communication' ELSE 'profile' END,
   created_at,actor::text,'CRM action',state,COALESCE(payload->>'reason',payload->>'text',payload->>'kind')
   FROM crm_actions WHERE location_id=p_location AND (thread_id=ANY(ids) OR payload->>'contact_id'=p_contact OR
    EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(payload->'targets')='array' THEN payload->'targets' ELSE '[]' END) x WHERE x->>'contact_id'=p_contact))
  UNION ALL
  SELECT 'event:'||t.id||':'||e.ordinality,CASE WHEN e.value->>'kind' ILIKE '%note%' THEN 'note'
   WHEN e.value->>'kind' ILIKE '%stage%' THEN 'opportunity' WHEN e.value->>'kind' ILIKE '%book%' THEN 'booking'
   WHEN e.value->>'kind' ILIKE '%callback%' THEN 'task' WHEN e.value->>'kind' ILIKE '%call%' THEN 'call'
   WHEN e.value->>'kind' ILIKE '%enrollment%' THEN 'membership' ELSE 'communication' END,
   crm_contacts_timestamp(e.value->>'at'),NULL,'Conversation event',e.value->>'status',
   concat(e.value->>'kind',': ',e.value->>'body')
   FROM crm_threads t CROSS JOIN LATERAL jsonb_array_elements(COALESCE(t.data->'events','[]')) WITH ORDINALITY e
   WHERE t.id=ANY(ids)
    AND NOT (e.value->>'author'='staff' AND (e.value->>'kind' ILIKE '%sms%' OR e.value->>'kind' ILIKE '%email%'
     OR e.value->>'kind' ILIKE '%sent%' OR e.value->>'kind'='send'))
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
  SELECT 'workflow_enter:'||r.id,'workflow',COALESCE(crm_contacts_timestamp(r.data->>'entered_at'),r.created_at),NULL,'CRM workflow','enrolled',
   concat('Enrolled in workflow: ',COALESCE(NULLIF(r.data->'snapshot'->>'name',''),'Workflow'))
   FROM crm_suite_records r WHERE r.location_id=p_location AND r.kind='run' AND r.data->>'thread_id'=ANY(SELECT unnest(ids)::text)
  UNION ALL
  SELECT 'workflow_exit:'||r.id,'workflow',COALESCE(r.updated_at,r.created_at),NULL,'CRM workflow',r.data->>'status',
   concat(CASE WHEN r.data->>'status'='exited' THEN 'Exited workflow: ' ELSE 'Workflow held: ' END,
    COALESCE(NULLIF(r.data->'snapshot'->>'name',''),'Workflow'),
    CASE WHEN NULLIF(r.data->>'reason','') IS NOT NULL THEN ' · '||(r.data->>'reason') ELSE '' END)
   FROM crm_suite_records r WHERE r.location_id=p_location AND r.kind='run'
    AND r.data->>'thread_id'=ANY(SELECT unnest(ids)::text) AND r.data->>'status' IN ('exited','held')
  UNION ALL
  SELECT 'call:'||c.id,'call',COALESCE(c.ended_at,c.created_at),c.actor_id::text,'CRM calling',
   CASE WHEN c.customer_status IN ('no-answer','busy','failed','canceled') THEN 'missed'
        WHEN c.phase='ended' AND COALESCE(c.customer_joined,false) THEN 'completed'
        WHEN c.phase='ended' THEN 'missed' ELSE COALESCE(NULLIF(c.customer_status,''),c.phase,'recorded') END,
   CASE WHEN c.customer_status IN ('no-answer','busy','failed','canceled') OR (c.phase='ended' AND NOT COALESCE(c.customer_joined,false))
         THEN concat('Missed call (',COALESCE(c.customer_status,'no answer'),')')
        WHEN c.phase='ended' AND COALESCE(c.customer_joined,false) THEN 'Completed call'
        ELSE concat('Call ',COALESCE(NULLIF(c.phase,''),'started')) END
   FROM crm_workspace_call_activity c WHERE c.tenant_id=l_tenant AND c.location_id=p_location AND c.thread_id=ANY(ids)
  UNION ALL
  SELECT 'booking:'||b.id,'booking',COALESCE(crm_contacts_timestamp(to_jsonb(b)->>'created_at'),crm_contacts_timestamp(to_jsonb(b)->>'updated_at'),
   crm_contacts_timestamp(to_jsonb(b)->>'scheduled_start')),NULL,'Native booking snapshot',b.status,
   concat('Booking · ',COALESCE(to_jsonb(b)->>'starts_at',to_jsonb(b)->>'scheduled_start',to_jsonb(b)->>'scheduled_at',to_jsonb(b)->>'start_time','time not recorded'))
   FROM bookings b WHERE b.location_id=p_location AND b.tenant_id=l_tenant
    AND (EXISTS(SELECT 1 FROM crm_threads t WHERE t.id=ANY(ids) AND t.kid_id=b.kid_id)
     OR EXISTS(SELECT 1 FROM kids k WHERE k.id=b.kid_id AND 'family:'||k.family_id=p_contact))
  UNION ALL
  SELECT 'membership_start:'||m.id,'membership',COALESCE(crm_contacts_timestamp(m.raw->>'started_at'),crm_contacts_timestamp(m.raw->>'created_at')),
   NULL,'Membership',COALESCE(m.status,'active'),concat('Membership enrolled: ',COALESCE(NULLIF(m.plan_name,''),'Membership'))
   FROM authorized_memberships m
  UNION ALL
  SELECT 'membership_pause:'||m.id,'membership',crm_contacts_timestamp(m.raw->>'paused_at'),NULL,'Membership','paused',
   concat('Membership paused: ',COALESCE(NULLIF(m.plan_name,''),'Membership'),
    CASE WHEN NULLIF(m.raw->>'pause_end','') IS NOT NULL THEN ' (until '||left(m.raw->>'pause_end',10)||')' ELSE '' END)
   FROM authorized_memberships m WHERE NULLIF(m.raw->>'paused_at','') IS NOT NULL
  UNION ALL
  SELECT 'membership_cancel:'||m.id,'membership',
   COALESCE(crm_contacts_timestamp(m.raw->>'cancel_effective_at'),crm_contacts_timestamp(m.raw->>'cancel_requested_at'),
    crm_contacts_timestamp(m.raw->>'cancelled_at'),crm_contacts_timestamp(m.raw->>'updated_at')),
   NULL,'Membership',CASE WHEN m.status='cancelled' THEN 'cancelled' ELSE 'cancel_requested' END,
   concat(CASE WHEN m.status='cancelled' THEN 'Membership cancelled: ' ELSE 'Cancellation requested: ' END,COALESCE(NULLIF(m.plan_name,''),'Membership'))
   FROM authorized_memberships m WHERE m.status='cancelled' OR NULLIF(m.raw->>'cancel_effective_at','') IS NOT NULL
    OR NULLIF(m.raw->>'cancel_requested_at','') IS NOT NULL OR NULLIF(m.raw->>'cancelled_at','') IS NOT NULL
  UNION ALL
  SELECT 'membership_admin:'||ae.id,'membership',ae.created_at,NULLIF(ae.created_by,''),'Membership admin',ae.event_type,
   concat(CASE ae.event_type WHEN 'pause' THEN 'Membership paused' WHEN 'resume' THEN 'Membership resumed'
    WHEN 'cancel' THEN 'Membership cancelled' WHEN 'reset_failure_count' THEN 'Payment failure count reset'
    WHEN 'eft_future_first_charge' THEN 'Scheduled first EFT charge' ELSE replace(ae.event_type,'_',' ') END,
    CASE WHEN NULLIF(ae.note,'') IS NOT NULL THEN ' · '||left(ae.note,200) ELSE '' END)
   FROM crm_workspace_membership_admin_activity ae JOIN authorized_memberships m ON m.id=ae.membership_id WHERE ae.tenant_id=l_tenant
  UNION ALL
  SELECT 'payment:'||pe.id,'payment',pe.created_at,NULL,'Billing',COALESCE(pe.status,'paid'),
   concat(CASE pe.status WHEN 'paid' THEN 'Payment received' WHEN 'failed' THEN 'Payment failed'
    WHEN 'refunded' THEN 'Payment refunded' ELSE 'Payment '||COALESCE(pe.status,'recorded') END,
    ' · $',to_char(COALESCE(pe.amount_cents,0)::numeric/100.0,'FM999999990.00'),
    CASE WHEN NULLIF(pe.payment_method,'') IS NOT NULL THEN ' · '||upper(pe.payment_method) ELSE '' END)
   FROM crm_workspace_payment_activity pe JOIN authorized_memberships m ON m.id=pe.membership_id WHERE pe.tenant_id=l_tenant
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
COMMIT;
