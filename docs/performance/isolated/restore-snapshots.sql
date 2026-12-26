-- Reviewed function bodies only; never drop boards, opportunities or stages.
-- Run only in the matching release transaction after checking for later changes.
DROP TRIGGER perf_seed_archive ON public.crm_sales_pipelines;
DROP TRIGGER perf_seed ON public.crm_locations;
CREATE OR REPLACE FUNCTION public.crm_contacts_snapshot(p_location uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
END $function$;
CREATE OR REPLACE FUNCTION public.crm_contacts_snapshot_before_sales(p_location uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
END $function$;
CREATE OR REPLACE FUNCTION public.crm_contacts_snapshot_before_workspace(p_location uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE s jsonb:=crm_contacts_snapshot_base(p_location); c jsonb; a jsonb; enriched jsonb:='[]'; athletes jsonb;
 tags jsonb; athlete_tags jsonb; catalog jsonb; family_target uuid; adult_target uuid; kid_target uuid;
 created timestamptz; changed timestamptz; activity timestamptz; manager boolean:=COALESCE(crm_suite_manager(p_location),false);
BEGIN
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'name',data->>'name','entity',data->>'entity') ORDER BY lower(data->>'name')),'[]')
 INTO catalog FROM crm_suite_records WHERE location_id=p_location AND kind='tag'
  AND data->>'entity' IN ('family','adult','athlete') AND COALESCE(data->>'archived','false')<>'true';
 FOR c IN SELECT * FROM jsonb_array_elements(s->'contacts') LOOP
  family_target:=crm_contacts_tag_target(p_location,c,'family');
  adult_target:=crm_contacts_tag_target(p_location,c,'adult');
  SELECT min(t.created_at),greatest(max(t.created_at),max(crm_contacts_timestamp(e->>'at'))),
   max(crm_contacts_timestamp(e->>'at'))
  INTO created,changed,activity
  FROM crm_threads t LEFT JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t.data->'events')='array' THEN t.data->'events' ELSE '[]'::jsonb END) e ON true
  WHERE t.location_id=p_location AND EXISTS(SELECT 1 FROM jsonb_array_elements(c->'opportunities') o WHERE o->>'thread_id'=t.id::text);
  -- Native creation timestamps are optional in the isolated schema. Unknown stays unknown.
  IF created IS NULL AND family_target IS NOT NULL THEN SELECT crm_contacts_timestamp(to_jsonb(f)->>'created_at') INTO created FROM families f WHERE id=family_target; END IF;
  changed:=greatest(changed,crm_contacts_timestamp(c->>'updated_at'));
  SELECT greatest(changed,max(log.created_at)) INTO changed FROM crm_actions log
   WHERE log.location_id=p_location AND (log.payload->>'contact_id'=c->>'id' OR EXISTS(
    SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(log.payload->'targets')='array' THEN log.payload->'targets' ELSE '[]'::jsonb END) target WHERE target->>'contact_id'=c->>'id'));
  SELECT greatest(activity,max(COALESCE(crm_contacts_timestamp(mail.data->>'received_at'),mail.created_at)))
   INTO activity FROM crm_suite_records mail WHERE mail.location_id=p_location AND mail.kind='email'
    AND EXISTS(SELECT 1 FROM jsonb_array_elements(c->'opportunities') o WHERE o->>'thread_id'=mail.data->>'thread_id');
  changed:=greatest(changed,activity);
  SELECT COALESCE(jsonb_agg(tag ORDER BY tag->>'name'),'[]') INTO tags FROM jsonb_array_elements(catalog) tag
  WHERE EXISTS(SELECT 1 FROM crm_suite_records x WHERE x.location_id=p_location AND x.kind='tagging'
   AND x.data->>'tag_id'=tag->>'id' AND COALESCE(x.data->>'removed','false')<>'true'
   AND ((tag->>'entity'='family' AND x.data->>'entity_type'='family' AND x.data->>'entity_id'=family_target::text)
    OR (tag->>'entity'='adult' AND x.data->>'entity_type'='adult' AND x.data->>'entity_id'=adult_target::text)));
  athletes:='[]';
  FOR a IN SELECT * FROM jsonb_array_elements(c->'athletes') LOOP
   kid_target:=(a->>'id')::uuid;
   SELECT COALESCE(jsonb_agg(tag ORDER BY tag->>'name'),'[]') INTO athlete_tags FROM (
    SELECT tag FROM jsonb_array_elements(catalog) tag WHERE tag->>'entity'='athlete'
    AND EXISTS(SELECT 1 FROM crm_suite_records x WHERE x.location_id=p_location AND x.kind='tagging'
     AND x.data->>'tag_id'=tag->>'id' AND x.data->>'entity_type'='athlete' AND x.data->>'entity_id'=kid_target::text
     AND COALESCE(x.data->>'removed','false')<>'true')) tagged;
   -- Keep each athlete's original membership projection, never a sibling's data.
   athletes:=athletes||jsonb_build_array(a||jsonb_build_object('tags',athlete_tags));
  END LOOP;
  enriched:=enriched||jsonb_build_array(c||jsonb_build_object('tags',tags,'athletes',athletes,'created_at',created,
   'tag_scopes',jsonb_build_object('family',family_target IS NOT NULL,'adult',adult_target IS NOT NULL),
   'updated_at',changed,'last_activity_at',activity,
   'sms_permission',CASE WHEN NOT EXISTS(SELECT 1 FROM jsonb_array_elements(c->'opportunities')) THEN 'unknown'
    WHEN NOT EXISTS(SELECT 1 FROM crm_threads t WHERE t.location_id=p_location
      AND EXISTS(SELECT 1 FROM jsonb_array_elements(c->'opportunities') o WHERE o->>'thread_id'=t.id::text)
      AND COALESCE(t.data->>'consent','false')<>'true') THEN 'recorded' ELSE 'not_recorded' END));
 END LOOP;
 RETURN s||jsonb_build_object('contacts',enriched,'tags',catalog,
  'permissions',jsonb_build_object('manage_tags',manager,'bulk_tags',manager,'share_lists',manager),
  'lists',COALESCE((SELECT jsonb_agg((to_jsonb(l)-'tenant_id'-'location_id'-'user_id')||
    jsonb_build_object('can_edit',l.user_id=auth.uid() OR l.scope='location' AND manager) ORDER BY lower(l.name))
   FROM crm_contact_lists l WHERE l.location_id=p_location AND (l.user_id=auth.uid() OR l.scope='location')),'[]'));
END; $function$;
CREATE OR REPLACE FUNCTION public.crm_sales_contacts_for(p_location uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE s jsonb; result jsonb;
BEGIN
 s:=crm_contacts_snapshot_before_sales(p_location);
 SELECT COALESCE(jsonb_agg(c||jsonb_build_object('threads',COALESCE((
  SELECT jsonb_agg(jsonb_build_object('id',t.id,'label',COALESCE(t.data->>'athlete','Contact conversation')))
  FROM crm_threads t WHERE t.location_id=p_location AND crm_workspace_contact_id(p_location,t.id)=c->>'id'
 ),'[]'::jsonb))),'[]') INTO result FROM jsonb_array_elements(s->'contacts') c;
 RETURN result||COALESCE((SELECT jsonb_agg(jsonb_build_object('id','sales:'||id,'name',name,'phone',phone,
  'email',email,'athletes','[]'::jsonb,'threads','[]'::jsonb)) FROM crm_sales_contacts WHERE location_id=p_location),'[]');
END $function$;
CREATE OR REPLACE FUNCTION public.crm_sales_snapshot(p_location uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
END $function$;
CREATE OR REPLACE FUNCTION public.crm_suite_snapshot(p_location uuid, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
   'enrollment_id',(SELECT id FROM memberships WHERE kid_id=t.kid_id AND tenant_id=l.tenant_id AND status='active' LIMIT 1),
   'reconciliation',CASE WHEN t.kid_id IS NULL THEN 'No verified native athlete/enrollment link' ELSE 'Native identity linked; evidence required for lifecycle outcomes' END)
   ORDER BY t.created_at NULLS LAST,t.id),'[]') INTO opps FROM crm_threads t LEFT JOIN crm_suite_records r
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
END; $function$;
DROP FUNCTION public.perf_location_board();
DROP FUNCTION public.perf_seed_board(uuid);
DROP FUNCTION public.perf_sales_contacts(uuid,jsonb);
