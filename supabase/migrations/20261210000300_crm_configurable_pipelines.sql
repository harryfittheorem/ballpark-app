-- Production setup for objects that previously lived only in local-preview fixtures.
-- Additive only: creates new tables, indexes, functions, and triggers.
-- Does not DROP or TRUNCATE existing tables, does not update or delete existing rows,
-- and does not load demo data. Location checks live in SECURITY DEFINER functions
-- with a fixed search_path. Direct table access is revoked; authenticated receives
-- EXECUTE only on the entry points the app calls.
-- Rollback: supabase/rollbacks/20261210_crm_full_database_setup.sql
-- New empty board only. crm_sales_map_local is retained for the fixture contract
-- but is not invoked and is not granted, so existing threads are not copied onto the board.
BEGIN;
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
 IF NOT EXISTS (SELECT 1 FROM crm_sales_pipelines WHERE location_id=NEW.location_id AND NOT archived) THEN
  RETURN NEW;
 END IF;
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
  -- A location with no active pipeline must still save lists. Labels that are
  -- not sales stages (the previous evaluation board) are not rejected.
  IF NOT EXISTS (
    SELECT 1 FROM crm_sales_stages s
    WHERE s.location_id=NEW.location_id
     AND (s.id::text=reference OR s.name=reference OR s.semantic=reference OR reference=ANY(s.aliases))
  ) THEN CONTINUE; END IF;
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
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 -- Empty default board for a location that has never opened Pipeline. No lead copy.
 IF NOT EXISTS (SELECT 1 FROM crm_sales_pipelines WHERE location_id=p_location AND NOT archived) THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('crm-sales-default:'||p_location::text,0));
  IF NOT EXISTS (SELECT 1 FROM crm_sales_pipelines WHERE location_id=p_location AND NOT archived) THEN
   INSERT INTO crm_sales_pipelines(id,location_id,name,position,is_default)
   VALUES (md5(p_location::text||':default-sales')::uuid,p_location,'Sales',0,true);
   INSERT INTO crm_sales_stages(id,location_id,pipeline_id,name,position)
   SELECT md5(p_location::text||':default-sales:'||n)::uuid,p_location,md5(p_location::text||':default-sales')::uuid,n,i
   FROM (VALUES (0,'New'),(1,'Contacted'),(2,'Qualified'),(3,'Closed')) AS v(i,n);
  END IF;
 END IF;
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

-- Explicit local-only mapping: retain canonical thread state/history and suite records.
-- Deterministic IDs make retries/reversal reviewable; no name/phone family linkage.
CREATE OR REPLACE FUNCTION crm_sales_map_local(p_location uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE pid uuid:=md5(p_location||':evaluation')::uuid; label text; i int:=0; sid uuid;
BEGIN
 INSERT INTO crm_sales_pipelines(id,location_id,name,is_default) VALUES(pid,p_location,'Evaluation',true) ON CONFLICT DO NOTHING;
 FOREACH label IN ARRAY ARRAY['New inquiry','In follow-up','Evaluation booked','Evaluated','Decision pending','Enrolled','Lost'] LOOP
  sid:=md5(p_location||':evaluation:'||label)::uuid;
  INSERT INTO crm_sales_stages(id,location_id,pipeline_id,name,position,semantic)
  VALUES(sid,p_location,pid,COALESCE((SELECT data->'labels'->>label FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main'),label),i,label)
  ON CONFLICT DO NOTHING;
  i:=i+1;
 END LOOP;
 INSERT INTO crm_sales_opportunities(id,location_id,name,contact_id,kid_id,thread_id,pipeline_id,stage_id,owner_id,source,next_action,due_at,legacy)
 SELECT t.id,p_location,left(COALESCE(NULLIF(t.data->>'athlete',''),t.data->>'parent','Evaluation')||' · Evaluation',160),
  crm_sales_contact_ref(p_location,t.id),
  CASE WHEN EXISTS(SELECT 1 FROM kids k JOIN families f ON f.id=k.family_id WHERE k.id=t.kid_id AND f.id=t.family_id AND f.tenant_id=t.tenant_id AND f.primary_location_id=p_location) THEN t.kid_id END,
  t.id,pid,s.id,CASE WHEN t.data->>'owner'~'^[0-9a-fA-F-]{36}$' AND crm_pilot_operator_allowed((t.data->>'owner')::uuid,t.tenant_id,p_location) THEN (t.data->>'owner')::uuid END,
  COALESCE(r.data->>'source','Unknown'),left(COALESCE(r.data->>'next_action',t.data->'callback'->>'reason','Review inquiry'),200),
  NULLIF(COALESCE(r.data->>'due_at',t.data->'callback'->>'due'),'')::timestamptz,true
 FROM crm_threads t JOIN crm_sales_stages s ON s.location_id=p_location AND s.semantic=t.data->>'stage'
 LEFT JOIN crm_suite_records r ON r.location_id=p_location AND r.kind='opportunity' AND r.external_key=t.id::text
 WHERE t.location_id=p_location ON CONFLICT DO NOTHING;
 IF EXISTS(SELECT 1 FROM crm_threads t WHERE t.location_id=p_location AND NOT EXISTS(
  SELECT 1 FROM crm_sales_opportunities o WHERE o.id=t.id AND o.legacy)) THEN
  RAISE EXCEPTION 'Unmapped legacy evaluation stage; review mapping before continuing';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION crm_sales_thread_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE target uuid; pid uuid;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM crm_sales_pipelines WHERE location_id=NEW.location_id AND NOT archived) THEN
  RETURN NEW;
 END IF;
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
 IF NOT EXISTS (SELECT 1 FROM crm_sales_pipelines WHERE location_id=NEW.location_id AND NOT archived) THEN
  RETURN NEW;
 END IF;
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
-- Lead stages stay on the contact. New-board deals are added beside them.
-- A thread mapped by crm_sales_map_local (legacy=true) is shown once, as that deal.
CREATE OR REPLACE FUNCTION crm_contacts_snapshot(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE snap jsonb:=crm_contacts_snapshot_before_sales(p_location); c jsonb; items jsonb:='[]'; linked jsonb; leads jsonb; custom_values jsonb;
BEGIN
 FOR c IN SELECT * FROM jsonb_array_elements(crm_sales_contacts_for(p_location)) LOOP
  IF c->>'id' LIKE 'sales:%' AND to_regclass('crm_custom_values') IS NOT NULL THEN
   EXECUTE 'SELECT COALESCE(jsonb_agg(to_jsonb(v)-''location_id''),''[]''::jsonb) FROM crm_custom_values v JOIN crm_custom_catalog d
    ON d.location_id=v.location_id AND d.id=v.definition_id WHERE v.location_id=$1 AND v.subject_id=$2 AND d.data->>''scope''=''contact'''
    INTO custom_values USING p_location,c->>'id';
   c:=c||jsonb_build_object('custom_definitions',COALESCE(snap->'custom_definitions','[]'::jsonb),'custom_values',custom_values);
  END IF;
  SELECT COALESCE(jsonb_agg(lead ORDER BY lead->>'thread_id'),'[]') INTO leads
   FROM jsonb_array_elements(COALESCE(c->'opportunities','[]')) lead
   WHERE COALESCE(lead->>'thread_id','')='' OR NOT EXISTS (
    SELECT 1 FROM crm_sales_opportunities o
    WHERE o.location_id=p_location AND o.legacy AND o.thread_id::text=lead->>'thread_id');
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,'thread_id',COALESCE(o.thread_id::text,''),
   'kid_id',o.kid_id,'athlete',COALESCE((SELECT concat_ws(' ',first_name,last_name) FROM kids WHERE id=o.kid_id),''),
   'stage',s.name,'stage_keys',to_jsonb(array_remove(ARRAY[s.id::text,s.name,s.semantic]||s.aliases,NULL)),
   'pipeline_id',o.pipeline_id,'stage_id',o.stage_id,'status',o.status,
   'owner',o.owner_id,'source',o.source,'program',o.name,'next_action',o.next_action,'updated_at',o.updated_at) ORDER BY o.created_at,o.id),'[]') INTO linked
   FROM crm_sales_opportunities o JOIN crm_sales_stages s ON s.id=o.stage_id WHERE o.location_id=p_location AND o.contact_id=c->>'id';
  linked:=leads||linked;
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
REVOKE ALL ON FUNCTION crm_sales_map_local(uuid),crm_sales_thread_sync(),crm_sales_event(),
 crm_sales_legacy_details(),crm_sales_contact_ref(uuid,uuid),crm_sales_contacts_for(uuid),crm_sales_impact(uuid,text,uuid),crm_contacts_snapshot_before_sales(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION crm_sales_event_feed(uuid,timestamptz,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_sales_event_feed(uuid,timestamptz,uuid) TO authenticated;
REVOKE ALL ON FUNCTION crm_sales_execute(uuid,jsonb),crm_sales_snapshot(uuid),crm_contacts_snapshot(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_sales_execute(uuid,jsonb),crm_sales_snapshot(uuid),crm_contacts_snapshot(uuid) TO authenticated;
COMMIT;
