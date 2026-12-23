-- Rehearsal only. Run transactionally after configurable pipelines. Existing
-- functions are replaced in place (retain their explicit execute privileges).
CREATE OR REPLACE FUNCTION public.perf_seed_board(p_location uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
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
END $$;
REVOKE ALL ON FUNCTION public.perf_seed_board(uuid) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.perf_location_board() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN PERFORM public.perf_seed_board(NEW.location_id); RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.perf_location_board() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS perf_seed ON public.crm_locations;
CREATE TRIGGER perf_seed AFTER INSERT ON public.crm_locations FOR EACH ROW EXECUTE FUNCTION public.perf_location_board();
-- archive_apply used to call the mutating sales snapshot at the end of
-- the command. Keep identical default creation (and uniqueness failures)
-- on that write, not on subsequent reads.
DROP TRIGGER IF EXISTS perf_seed_archive ON public.crm_sales_pipelines;
CREATE TRIGGER perf_seed_archive AFTER UPDATE OF archived ON public.crm_sales_pipelines
 FOR EACH ROW WHEN (NEW.archived AND NOT OLD.archived) EXECUTE FUNCTION public.perf_location_board();
SELECT public.perf_seed_board(location_id) FROM public.crm_locations ORDER BY location_id;

CREATE OR REPLACE FUNCTION public.crm_suite_snapshot(p_location uuid,p_filter jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; corp boolean; manage boolean; opps jsonb; records jsonb; workflows jsonb;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 corp:=crm_suite_corporate(p_location); manage:=crm_suite_manager(p_location);
 IF l.location_id IS NULL OR NOT (crm_can_access(l.tenant_id,p_location) OR corp) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC),'[]') INTO records FROM crm_suite_records r
  WHERE location_id=p_location AND (NOT corp OR kind IN ('template','proposal'));
 IF corp THEN opps:='[]';workflows:='[]';
 ELSE
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',t.id,'thread_id',t.id,'adult',t.data->>'parent',
   'athlete',t.data->>'athlete','phone',t.phone,'program',COALESCE(r.data->>'program','Evaluation'),
   'source',COALESCE(r.data->>'source','legacy — source unknown'),'stage',COALESCE((SELECT data->'labels'->>(t.data->>'stage')
    FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main'),t.data->>'stage'),'owner',t.data->>'owner',
   'next_action',COALESCE(r.data->>'next_action',t.data->'callback'->>'reason','Review inquiry'),
   'due_at',COALESCE(r.data->>'due_at',t.data->'callback'->>'due'),'booking_id',t.data->'booking'->>'id',
   'appointment_outcome',COALESCE(r.data->>'appointment_outcome',t.data->'booking'->>'status','awaiting reconciliation'),
   'enrollment_id',enrolled.id,
   'reconciliation',CASE WHEN t.kid_id IS NULL THEN 'No verified native athlete/enrollment link' ELSE 'Native identity linked; evidence required for lifecycle outcomes' END)
   ORDER BY t.created_at NULLS LAST,t.id),'[]') INTO opps FROM crm_threads t
   LEFT JOIN (
    SELECT m.kid_id,CASE WHEN count(*)=1 THEN (array_agg(m.id))[1]
      ELSE (SELECT id FROM memberships WHERE kid_id=m.kid_id AND tenant_id=l.tenant_id AND status='active' LIMIT 1)
      END AS id
    FROM memberships m WHERE m.tenant_id=l.tenant_id AND m.status='active'
      AND m.kid_id IN (SELECT kid_id FROM crm_threads WHERE location_id=p_location)
    GROUP BY m.kid_id
   ) enrolled USING(kid_id)
   LEFT JOIN crm_suite_records r
   ON r.location_id=p_location AND r.kind='opportunity' AND r.external_key=t.id::text WHERE t.location_id=p_location;
  SELECT COALESCE(jsonb_agg(data||jsonb_build_object('id',id) ORDER BY created_at),'[]') INTO workflows
   FROM crm_suite_records WHERE location_id=p_location AND kind='workflow';
 END IF;
 RETURN jsonb_build_object('capabilities',jsonb_build_object('manage',manage,'corporate',corp,'export',manage AND EXISTS(
  SELECT 1 FROM crm_operators WHERE user_id=auth.uid() AND location_id=p_location AND can_export)),
  'opportunities',opps,'workflows',workflows,'records',records,'stages',COALESCE((SELECT data->'stages'
  FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main'),
  '["New inquiry","In follow-up","Evaluation booked","Evaluated","Decision pending","Enrolled","Lost"]'),
  'reports',CASE WHEN corp THEN '[]'::jsonb ELSE crm_suite_reports(p_location,p_filter) END,
  'timezone',l.timezone,'generated_at',now());
END; $$;
CREATE OR REPLACE FUNCTION crm_contacts_snapshot_before_workspace(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE s jsonb:=crm_contacts_snapshot_base(p_location); enriched jsonb:='[]'; athletes jsonb;
 tags jsonb; athlete_tags jsonb; catalog jsonb; family_target uuid; adult_target uuid; kid_target uuid;
 created timestamptz; changed timestamptz; activity timestamptz; manager boolean:=COALESCE(crm_suite_manager(p_location),false);
BEGIN
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'name',data->>'name','entity',data->>'entity') ORDER BY lower(data->>'name')),'[]')
 INTO catalog FROM crm_suite_records WHERE location_id=p_location AND kind='tag'
  AND data->>'entity' IN ('family','adult','athlete') AND COALESCE(data->>'archived','false')<>'true';
 WITH contacts AS MATERIALIZED (
  SELECT c,n,c->>'id' cid,(c->>'family_id')::uuid fid,crm_contacts_tag_target(p_location,c,'adult') aid
  FROM jsonb_array_elements(s->'contacts') WITH ORDINALITY x(c,n)
 ), links AS (
  SELECT cid,o->>'thread_id' tid FROM contacts CROSS JOIN LATERAL jsonb_array_elements(c->'opportunities') o
 ), dates AS (
  SELECT cid,min(t.created_at) first_seen,max(t.created_at) last_seen,max(crm_contacts_timestamp(e->>'at')) last_event,
   bool_or(COALESCE(t.data->>'consent','false')<>'true') missing
  FROM links JOIN crm_threads t ON t.id::text=tid AND t.location_id=p_location
  LEFT JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t.data->'events')='array' THEN t.data->'events' ELSE '[]'::jsonb END) e ON true GROUP BY cid
 ), mail AS (
  SELECT cid,max(COALESCE(crm_contacts_timestamp(r.data->>'received_at'),r.created_at)) last_mail
  FROM links JOIN crm_suite_records r ON r.location_id=p_location AND r.kind='email' AND r.data->>'thread_id'=tid GROUP BY cid
 ), edits AS (
  SELECT target->>'contact_id' cid,max(log.created_at) last_edit FROM crm_actions log
  CROSS JOIN LATERAL jsonb_array_elements(jsonb_build_array(log.payload)||CASE WHEN jsonb_typeof(log.payload->'targets')='array' THEN log.payload->'targets' ELSE '[]'::jsonb END) target
  WHERE log.location_id=p_location GROUP BY 1
 ), assigned AS MATERIALIZED (
  SELECT DISTINCT tag,x.data->>'entity_id' target FROM jsonb_array_elements(catalog) tag JOIN crm_suite_records x
   ON x.data->>'tag_id'=tag->>'id' AND x.data->>'entity_type'=tag->>'entity'
   WHERE x.location_id=p_location AND x.kind='tagging' AND COALESCE(x.data->>'removed','false')<>'true'
 )
 SELECT COALESCE(jsonb_agg(c||jsonb_build_object(
  'tags',COALESCE((SELECT jsonb_agg(tag ORDER BY tag->>'name') FROM assigned WHERE (tag->>'entity'='family' AND target=fid::text) OR (tag->>'entity'='adult' AND target=aid::text)),'[]'),
  'athletes',COALESCE((SELECT jsonb_agg(a||jsonb_build_object('tags',COALESCE((SELECT jsonb_agg(tag ORDER BY tag->>'name') FROM assigned WHERE tag->>'entity'='athlete' AND target=a->>'id'),'[]')) ORDER BY i) FROM jsonb_array_elements(c->'athletes') WITH ORDINALITY y(a,i)),'[]'),
  'created_at',COALESCE(first_seen,crm_contacts_timestamp(to_jsonb(f)->>'created_at')),
  'tag_scopes',jsonb_build_object('family',fid IS NOT NULL,'adult',aid IS NOT NULL),
  'updated_at',greatest(last_seen,last_event,last_mail,last_edit,crm_contacts_timestamp(c->>'updated_at')),
  'last_activity_at',greatest(last_event,last_mail),
  'sms_permission',CASE WHEN jsonb_array_length(c->'opportunities')=0 THEN 'unknown' WHEN missing THEN 'not_recorded' ELSE 'recorded' END
 ) ORDER BY n),'[]') INTO enriched FROM contacts LEFT JOIN dates USING(cid) LEFT JOIN mail USING(cid) LEFT JOIN edits USING(cid) LEFT JOIN families f ON f.id=fid;
 RETURN s||jsonb_build_object('contacts',enriched,'tags',catalog,
  'permissions',jsonb_build_object('manage_tags',manager,'bulk_tags',manager,'share_lists',manager),
  'lists',COALESCE((SELECT jsonb_agg((to_jsonb(l)-'tenant_id'-'location_id'-'user_id')||
    jsonb_build_object('can_edit',l.user_id=auth.uid() OR l.scope='location' AND manager) ORDER BY lower(l.name))
   FROM crm_contact_lists l WHERE l.location_id=p_location AND (l.user_id=auth.uid() OR l.scope='location')),'[]'));
END; $$;
CREATE OR REPLACE FUNCTION crm_contacts_snapshot_before_sales(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE snap jsonb:=crm_contacts_snapshot_before_workspace(p_location);  items jsonb:='[]';
 defs jsonb:='[]'; vals jsonb:='{}'; has_custom boolean:=to_regclass('crm_custom_catalog') IS NOT NULL;
BEGIN
 IF has_custom THEN
  EXECUTE 'SELECT COALESCE(jsonb_agg(data||jsonb_build_object(''id'',id,''version'',version)),''[]''::jsonb)
   FROM crm_custom_catalog WHERE location_id=$1 AND kind=''definition'' AND data->>''scope''=''contact'''
   INTO defs USING p_location;
 END IF;
 IF has_custom THEN
  EXECUTE $query$SELECT COALESCE(jsonb_object_agg(subject_id,custom),'{}') FROM (
   SELECT subject_id,jsonb_agg(to_jsonb(v)-'location_id') custom FROM crm_custom_values v JOIN crm_custom_catalog d
    ON d.location_id=v.location_id AND d.id=v.definition_id WHERE v.location_id=$1 AND d.data->>'scope'='contact' GROUP BY subject_id) z$query$ INTO vals USING p_location;
 END IF;
 WITH threads AS MATERIALIZED (
  SELECT t.*,CASE WHEN f.id IS NOT NULL AND (t.kid_id IS NULL OR k.id IS NOT NULL) THEN 'family:'||f.id ELSE 'thread:'||t.id END cid
  FROM crm_threads t JOIN crm_locations l ON l.location_id=t.location_id AND t.tenant_id=l.tenant_id
  LEFT JOIN families f ON f.id=t.family_id AND f.tenant_id=l.tenant_id AND f.primary_location_id=p_location
  LEFT JOIN kids k ON k.id=t.kid_id AND k.family_id=f.id WHERE t.location_id=p_location
 ), latest AS (
  SELECT DISTINCT ON(cid) cid,data,phone,sum(COALESCE((data->>'revision')::int,0)) OVER(PARTITION BY cid)::int rev
  FROM threads ORDER BY cid,created_at DESC NULLS LAST,id
 )
 SELECT COALESCE(jsonb_agg(c||jsonb_build_object(
  'name',COALESCE(NULLIF(p.data->>'name',''),t.data->>'parent',to_jsonb(u)#>>'{raw_user_meta_data,full_name}',to_jsonb(u)#>>'{raw_user_meta_data,name}','Family contact'),
  'email',COALESCE(p.data->>'email',t.data->>'email',to_jsonb(u)->>'email',''),
  'phone',COALESCE(p.data->>'phone',t.phone,to_jsonb(u)->>'phone',''),
  'timezone',COALESCE(p.data->>'timezone',t.data->>'recipient_timezone',''),
  'version',COALESCE(p.version,0)+COALESCE(t.rev,0),'updated_at',p.updated_at)
  ||CASE WHEN has_custom THEN jsonb_build_object('custom_definitions',defs,'custom_values',COALESCE(vals->(c->>'id'),'[]')) ELSE '{}'::jsonb END ORDER BY n),'[]')
 INTO items FROM jsonb_array_elements(snap->'contacts') WITH ORDINALITY x(c,n)
 LEFT JOIN latest t ON t.cid=c->>'id' LEFT JOIN families f ON f.id=(c->>'family_id')::uuid
 LEFT JOIN auth.users u ON u.id=f.parent_user_id LEFT JOIN crm_contact_profiles p ON p.location_id=p_location AND p.contact_id=c->>'id';
 RETURN snap||jsonb_build_object('contacts',items)||CASE WHEN has_custom THEN jsonb_build_object('custom_definitions',defs) ELSE '{}'::jsonb END;
END $$;
CREATE OR REPLACE FUNCTION public.perf_sales_contacts(p_location uuid,s jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 WITH grouped AS (
  SELECT CASE WHEN f.id IS NOT NULL AND (t.kid_id IS NULL OR k.id IS NOT NULL) THEN 'family:'||f.id ELSE 'thread:'||t.id END cid,
   jsonb_agg(jsonb_build_object('id',t.id,'label',COALESCE(t.data->>'athlete','Contact conversation'))) items
  FROM crm_threads t JOIN crm_locations l ON l.location_id=t.location_id AND t.tenant_id=l.tenant_id
  LEFT JOIN families f ON f.id=t.family_id AND f.tenant_id=l.tenant_id AND f.primary_location_id=p_location
  LEFT JOIN kids k ON k.id=t.kid_id AND k.family_id=f.id WHERE t.location_id=p_location GROUP BY 1)
 SELECT COALESCE(jsonb_agg(c||jsonb_build_object('threads',COALESCE(g.items,'[]')) ORDER BY n),'[]') INTO result
 FROM jsonb_array_elements(s->'contacts') WITH ORDINALITY x(c,n) LEFT JOIN grouped g ON g.cid=c->>'id';
 RETURN result||COALESCE((SELECT jsonb_agg(jsonb_build_object('id','sales:'||id,'name',name,'phone',phone,
  'email',email,'athletes','[]'::jsonb,'threads','[]'::jsonb)) FROM crm_sales_contacts WHERE location_id=p_location),'[]');
END $$;
REVOKE ALL ON FUNCTION public.perf_sales_contacts(uuid,jsonb) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION crm_sales_contacts_for(p_location uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT perf_sales_contacts(p_location,crm_contacts_snapshot_before_sales(p_location));
$$;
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
  FROM (SELECT u.id,u.raw_user_meta_data,custom_access_token_hook(jsonb_build_object('user_id',u.id,'claims','{}'::jsonb))->'claims' claims
   FROM auth.users u JOIN staff_locations g ON g.user_id=u.id AND g.location_id=p_location OFFSET 0) u
  LEFT JOIN (SELECT user_id,bool_or(tenant_id=l.tenant_id AND access_role IN ('front_desk','manager')) eligible,bool_or(access_role='corporate') corp
   FROM crm_operators WHERE location_id=p_location GROUP BY user_id) a ON a.user_id=u.id
  WHERE claims->>'tenant_id'=l.tenant_id::text AND (claims->>'app_role' IN ('owner','admin') OR (claims->>'app_role'='coach' AND a.eligible)) AND NOT COALESCE(a.corp,false)),'[]'));
END $$;

CREATE OR REPLACE FUNCTION public.crm_contacts_snapshot(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE snap jsonb:=crm_contacts_snapshot_before_sales(p_location); items jsonb; custom jsonb;
BEGIN
 IF to_regclass('crm_custom_values') IS NOT NULL THEN
  EXECUTE $query$SELECT COALESCE(jsonb_object_agg(subject_id,vals),'{}') FROM (
   SELECT subject_id,jsonb_agg(to_jsonb(v)-'location_id') vals FROM crm_custom_values v JOIN crm_custom_catalog d
    ON d.location_id=v.location_id AND d.id=v.definition_id WHERE v.location_id=$1 AND v.subject_id LIKE 'sales:%'
    AND d.data->>'scope'='contact' GROUP BY subject_id) z$query$ INTO custom USING p_location;
 END IF;
 WITH contacts AS MATERIALIZED (
  SELECT c,n,c->>'id' cid FROM jsonb_array_elements(perf_sales_contacts(p_location,snap)) WITH ORDINALITY x(c,n)
 ), leads AS (
  SELECT cid,jsonb_agg(lead ORDER BY lead->>'thread_id') AS entries
  FROM contacts CROSS JOIN LATERAL jsonb_array_elements(COALESCE(c->'opportunities','[]')) lead
  WHERE COALESCE(lead->>'thread_id','')='' OR NOT EXISTS (
    SELECT 1 FROM crm_sales_opportunities o WHERE o.location_id=p_location AND o.legacy AND o.thread_id::text=lead->>'thread_id') GROUP BY cid
 ), linked AS (
  SELECT o.contact_id cid,jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,'thread_id',COALESCE(o.thread_id::text,''),
   'kid_id',o.kid_id,'athlete',concat_ws(' ',k.first_name,k.last_name),
   'stage',s.name,'stage_keys',to_jsonb(array_remove(ARRAY[s.id::text,s.name,s.semantic]||s.aliases,NULL)),
   'pipeline_id',o.pipeline_id,'stage_id',o.stage_id,'status',o.status,
   'owner',o.owner_id,'source',o.source,'program',o.name,'next_action',o.next_action,'updated_at',o.updated_at) ORDER BY o.created_at,o.id) AS entries
   FROM crm_sales_opportunities o JOIN crm_sales_stages s ON s.id=o.stage_id LEFT JOIN kids k ON k.id=o.kid_id
   WHERE o.location_id=p_location GROUP BY o.contact_id
 )
 SELECT COALESCE(jsonb_agg(jsonb_build_object('family_id',NULL,'version',0,'note','','owner','','source','','email','',
   'updated_at',NULL,'created_at',NULL,'last_activity_at',NULL,'tags','[]'::jsonb)||c||
   CASE WHEN cid LIKE 'sales:%' AND custom IS NOT NULL THEN jsonb_build_object('custom_definitions',COALESCE(snap->'custom_definitions','[]'),'custom_values',COALESCE(custom->cid,'[]')) ELSE '{}'::jsonb END||
   jsonb_build_object('opportunities',COALESCE(leads.entries,'[]')||COALESCE(linked.entries,'[]')) ORDER BY n),'[]') INTO items
 FROM contacts LEFT JOIN leads USING(cid) LEFT JOIN linked USING(cid);
 RETURN snap||jsonb_build_object('contacts',items);
END $$;
