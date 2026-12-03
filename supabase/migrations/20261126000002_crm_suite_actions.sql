BEGIN;
CREATE FUNCTION public.crm_suite_entity(p_location uuid,p_type text,p_id uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE t crm_threads%ROWTYPE; result uuid;
BEGIN
 SELECT * INTO t FROM crm_threads WHERE location_id=p_location AND (id=p_id OR kid_id=p_id OR family_id=p_id) ORDER BY id LIMIT 1;
 IF t.id IS NULL THEN RAISE EXCEPTION 'Entity is not available in this location'; END IF;
 CASE p_type WHEN 'opportunity' THEN result:=t.id;
 WHEN 'adult' THEN SELECT COALESCE(parent_user_id,t.id) INTO result FROM families WHERE id=t.family_id; result:=COALESCE(result,t.id);
 WHEN 'athlete' THEN result:=COALESCE(t.kid_id,t.id);
 WHEN 'family' THEN result:=t.family_id; IF result IS NULL THEN RAISE EXCEPTION 'Verified canonical family required'; END IF;
 ELSE RAISE EXCEPTION 'Unknown tag entity'; END CASE;
 RETURN result;
END; $$;

CREATE FUNCTION public.crm_suite_command(p_location uuid,p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
#variable_conflict use_column
DECLARE l crm_locations%ROWTYPE; t crm_threads%ROWTYPE; r crm_suite_records%ROWTYPE; ref crm_suite_records%ROWTYPE;
 k text:=p_command->>'kind'; cmdkey text:=p_command->>'key'; id uuid; tid uuid; entity uuid; target uuid;
 d jsonb; x jsonb; rows jsonb; summary jsonb; steps jsonb; item jsonb; simulation jsonb:='[]';
 a crm_actions%ROWTYPE; manage boolean; corp boolean; v int; i int:=0; imported int:=0; dup int:=0; quarantined int:=0;
 reason text; stage text; labels jsonb; canonical text[]:=ARRAY['New inquiry','In follow-up','Evaluation booked','Evaluated','Decision pending','Enrolled','Lost'];
 included jsonb:='[]'; excluded jsonb:='[]'; seen text[]:='{}'; identity_key text;
 result jsonb:='{}'; input jsonb; saved boolean:=false;
  cursor_index int; visits jsonb; virtual_time timestamptz; step_data jsonb; step_id text; next_id text;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 manage:=crm_suite_manager(p_location); corp:=crm_suite_corporate(p_location);
 IF l.location_id IS NULL OR NOT (crm_can_access(l.tenant_id,p_location) OR corp) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 IF COALESCE(length(cmdkey),0) NOT BETWEEN 1 AND 180 OR octet_length(p_command::text)>524288 THEN RAISE EXCEPTION 'Bounded payload and stable action key required'; END IF;
 IF corp AND k NOT IN ('template_save','template_propose') THEN RAISE EXCEPTION 'Corporate template access does not grant private CRM actions'; END IF;
 IF k IN ('workflow_save','workflow_publish','workflow_pause','tag_define','tag_archive','template_save',
 'template_adopt','import_preview','import_apply','import_rollback','source_save','stage_config','suite_tick','mail_test','mail_ingest','tag_bulk_preview','tag_bulk_apply')
 AND NOT (manage OR (corp AND k='template_save')) THEN RAISE EXCEPTION 'Manager permission required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||p_location::text,0));
 SELECT * INTO a FROM crm_actions WHERE location_id=p_location AND key='suite:'||cmdkey;
 IF FOUND THEN
  IF a.payload<>p_command THEN RAISE EXCEPTION 'Action key reused with different arguments'; END IF;
  RETURN COALESCE(a.result,'{}');
 END IF;
 IF NULLIF(p_command->>'id','') IS NOT NULL THEN
  SELECT * INTO r FROM crm_suite_records WHERE id=(p_command->>'id')::uuid AND location_id=p_location;
  IF NOT FOUND THEN RAISE EXCEPTION 'Record not available in this location'; END IF;
 END IF;
 IF NULLIF(p_command->>'thread_id','') IS NOT NULL THEN
  SELECT * INTO t FROM crm_threads WHERE id=(p_command->>'thread_id')::uuid AND location_id=p_location FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Thread not available in this location'; END IF;
 END IF;
 CASE k
 WHEN 'assistant_suggest' THEN
  IF t.id IS NULL OR COALESCE(length(trim(p_command->>'text')),0) NOT BETWEEN 1 AND 1600 THEN RAISE EXCEPTION 'Thread and bounded suggestion required'; END IF;
  PERFORM crm_suite_record(p_location,'assistant_draft',cmdkey,jsonb_build_object('thread_id',t.id,'text',p_command->>'text',
   'version',l.workflow->'version','knowledge_version',l.workflow->'version','sources',jsonb_build_array('Approved location knowledge'),
   'generated_at',now(),'actor',auth.uid(),'reason','Human draft preserved; deliberate replacement required'));
 WHEN 'intake' THEN
  tid:=crm_suite_intake(p_location,p_command-ARRAY['kind','key']);
  PERFORM crm_suite_emit(p_location,'lead_created',tid,'lead:'||tid);
  result:=jsonb_build_object('thread_id',tid);
 WHEN 'move_stage' THEN
  stage:=p_command->>'stage';
  SELECT data->'labels' INTO labels FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main';
  SELECT COALESCE((SELECT key FROM jsonb_each_text(COALESCE(labels,'{}')) WHERE value=stage),stage) INTO stage;
  IF t.id IS NULL OR stage NOT IN ('New inquiry','In follow-up','Evaluation booked','Evaluated','Decision pending','Enrolled','Lost')
   OR COALESCE(length(trim(p_command->>'reason')),0) NOT BETWEEN 1 AND 1000
   OR COALESCE(length(trim(p_command->>'next_action')),0) NOT BETWEEN 1 AND 200 THEN
   RAISE EXCEPTION 'Known stage, reason and next action required'; END IF;
  IF stage='Evaluation booked' AND NOT EXISTS(SELECT 1 FROM bookings WHERE location_id=p_location AND tenant_id=l.tenant_id
   AND (crm_prospect_id=t.id OR kid_id=t.kid_id) AND status='confirmed') THEN RAISE EXCEPTION 'Authoritative confirmed booking required'; END IF;
  IF stage IN ('Evaluated','Decision pending') AND NOT EXISTS(SELECT 1 FROM bookings WHERE location_id=p_location
   AND tenant_id=l.tenant_id AND (crm_prospect_id=t.id OR kid_id=t.kid_id) AND status='completed') THEN
   RAISE EXCEPTION 'Authoritative completed evaluation required; a stage edit cannot mark attendance'; END IF;
  IF stage='Enrolled' AND NOT EXISTS(SELECT 1 FROM memberships WHERE tenant_id=l.tenant_id AND kid_id=t.kid_id AND status='active') THEN
   RAISE EXCEPTION 'Verified native enrollment required; a stage edit cannot create membership'; END IF;
  IF NULLIF(p_command->>'owner','') IS NOT NULL AND NOT crm_pilot_operator_allowed((p_command->>'owner')::uuid,l.tenant_id,p_location)
   THEN RAISE EXCEPTION 'Assigned owner requires an eligible CRM capability and existing location grant'; END IF;
  UPDATE crm_threads SET data=data||jsonb_build_object('stage',stage,'owner',COALESCE(NULLIF(p_command->>'owner',''),data->>'owner',auth.uid()::text),
   'revision',(data->>'revision')::int+1,'events',(data->'events')||crm_event('stage','staff',
   'Stage: '||stage||'. Reason: '||(p_command->>'reason'),'audited display change; no enrollment or attendance mutation',l.connection='simulated'))
   WHERE crm_threads.id=t.id;
  SELECT * INTO ref FROM crm_suite_records WHERE location_id=p_location AND kind='opportunity' AND external_key=t.id::text;
  PERFORM crm_suite_record(p_location,'opportunity',t.id::text,COALESCE(ref.data,'{}')||jsonb_build_object(
   'thread_id',t.id,'next_action',p_command->>'next_action','due_at',NULLIF(p_command->>'due_at','')::timestamptz,'loss_reason',
   CASE WHEN stage='Lost' THEN p_command->>'reason' ELSE ref.data->>'loss_reason' END));
  PERFORM crm_suite_emit(p_location,'stage_changed',t.id,'stage:'||cmdkey);
 WHEN 'workflow_save' THEN
  IF p_command?'filters' AND (jsonb_typeof(p_command->'filters')<>'object' OR
   EXISTS(SELECT 1 FROM jsonb_object_keys(p_command->'filters') key WHERE key NOT IN ('source','program','stage'))) THEN RAISE EXCEPTION 'Unsupported workflow filter';END IF;
  IF r.id IS NOT NULL AND r.kind<>'workflow' THEN RAISE EXCEPTION 'Workflow required'; END IF;
  IF COALESCE(length(trim(p_command->>'name')),0) NOT BETWEEN 1 AND 120 OR COALESCE(p_command->>'trigger','') NOT IN
   ('lead_created','stage_changed','tag_changed','booking','attendance','enrollment') OR COALESCE(p_command->>'reentry','never') NOT IN ('never','after_exit') THEN
   RAISE EXCEPTION 'Name, supported trigger and explicit re-entry rule required'; END IF;
  PERFORM crm_suite_validate(p_command->'steps');
  IF COALESCE(p_command->>'authority','draft') NOT IN ('draft','delegated') OR
   (p_command->>'authority'='delegated' AND l.connection<>'simulated') THEN RAISE EXCEPTION 'Delegation is isolated staging only until separately approved'; END IF;
  v:=CASE WHEN r.id IS NULL THEN 1 WHEN r.data->>'status'='published' THEN (r.data->>'version')::int+1 ELSE (r.data->>'version')::int END;
  d:=COALESCE(r.data,'{}')||jsonb_build_object('name',trim(p_command->>'name'),'trigger',p_command->>'trigger',
   'steps',p_command->'steps','filters',COALESCE(p_command->'filters','{}'),'version',v,'status','draft','reentry',COALESCE(p_command->>'reentry','never'),
   'authority',COALESCE(p_command->>'authority','draft'),'approved_sms',COALESCE((p_command->>'approved_sms')::boolean,false),
   'intent',COALESCE(p_command->>'intent','campaign'),'pause_new',true,
   'pause_outbound',COALESCE((r.data->>'pause_outbound')::boolean,true),'published_steps',COALESCE(r.data->'published_steps','[]'));
  IF r.id IS NULL THEN id:=crm_suite_record(p_location,'workflow',gen_random_uuid()::text,d);
  ELSE UPDATE crm_suite_records SET data=d,updated_at=now() WHERE crm_suite_records.id=r.id; id:=r.id; END IF;
  result:=jsonb_build_object('id',id);
 WHEN 'workflow_publish' THEN
  IF r.kind IS DISTINCT FROM 'workflow' THEN RAISE EXCEPTION 'Workflow required'; END IF;
  IF r.data->>'status'='published' THEN RAISE EXCEPTION 'Save an edited draft before publishing another version'; END IF;
  PERFORM crm_suite_validate(r.data->'steps');
  identity_key:=md5(l.dispatch_policy::text);
  IF NOT EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='policy' AND external_key=identity_key) THEN
   PERFORM crm_suite_record(p_location,'policy',identity_key,jsonb_build_object('version',
    (SELECT count(*)+1 FROM crm_suite_records WHERE location_id=p_location AND kind='policy'),'dispatch_policy',l.dispatch_policy,
    'captured_at',now(),'status','captured — not business approval','reason','Current dispatch rules remain authoritative; a snapshot does not approve live contact'));
  END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('published_steps',data->'steps','status','published',
   'pause_new',false,'pause_outbound',false,'published_at',now(),'published_by',auth.uid(),
   'policy_fingerprint',identity_key,'policy_at_publish',l.dispatch_policy,
   'history',COALESCE(data->'history','[]')||jsonb_build_array(jsonb_build_object('version',data->'version','steps',data->'steps',
    'trigger',data->'trigger','authority',data->'authority','actor',auth.uid(),'published_at',now()))),updated_at=now() WHERE crm_suite_records.id=r.id;
 WHEN 'workflow_pause' THEN
  IF r.kind IS DISTINCT FROM 'workflow' OR NOT (p_command ? 'pause_new' AND p_command ? 'pause_outbound') THEN RAISE EXCEPTION 'Workflow and both pause decisions required'; END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('pause_new',(p_command->>'pause_new')::boolean,
   'pause_outbound',(p_command->>'pause_outbound')::boolean),updated_at=now() WHERE crm_suite_records.id=r.id;
  IF (p_command->>'pause_outbound')::boolean THEN
   UPDATE crm_outbox SET status='suppressed',reason='Journey outbound paused; never auto-release old queue'
   WHERE location_id=p_location AND status IN ('queued','held') AND EXISTS (
    SELECT 1 FROM crm_suite_records runs WHERE runs.location_id=p_location AND crm_outbox.logical_key LIKE 'run:'||runs.id||':%'
    AND runs.kind='run' AND runs.data->>'workflow_id'=r.id::text);
  END IF;
 WHEN 'workflow_enroll' THEN
  result:=jsonb_build_object('run_id',crm_suite_enroll(p_location,r.id,t.id,'manual:'||cmdkey));
 WHEN 'run_resume','run_cancel' THEN
  IF r.kind IS DISTINCT FROM 'run' OR COALESCE(length(trim(p_command->>'reason')),0)=0 THEN RAISE EXCEPTION 'Run and explicit reason required'; END IF;
  SELECT * INTO t FROM crm_threads WHERE id=(r.data->>'thread_id')::uuid AND location_id=p_location;
  IF k='run_resume' AND (t.id IS NULL OR t.data->>'hold' IS NOT NULL OR r.data->>'status'<>'held') THEN RAISE EXCEPTION 'Clear an eligible human hold first; STOP cannot be resumed'; END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('status',CASE WHEN k='run_resume' THEN 'active' ELSE 'exited' END,
   'reason',p_command->>'reason','next_at',now()),updated_at=now() WHERE crm_suite_records.id=r.id;
  IF k='run_cancel' THEN UPDATE crm_outbox SET status='suppressed',reason='Staff cancelled pending workflow intent'
   WHERE location_id=p_location AND status IN ('queued','held') AND logical_key LIKE 'run:'||r.id||':%'; END IF;
 WHEN 'workflow_simulate' THEN
  IF r.kind IS DISTINCT FROM 'workflow' OR t.id IS NULL THEN RAISE EXCEPTION 'Workflow and sample recipient required'; END IF;
  PERFORM crm_suite_validate(r.data->'steps');cursor_index:=0;visits:='{}';virtual_time:=now();
  FOR i IN 1..120 LOOP
   item:=r.data->'steps'->cursor_index;IF item IS NULL THEN EXIT;END IF;
   step_id:=item->>'id';next_id:=NULL;
   IF COALESCE((visits->>step_id)::int,0)>=3 THEN simulation:=simulation||jsonb_build_array(jsonb_build_object('id',step_id,'type',item->>'type','result','Bounded loop: human review','at',virtual_time));EXIT;END IF;
   visits:=jsonb_set(visits,ARRAY[step_id],to_jsonb(COALESCE((visits->>step_id)::int,0)+1));
   reason:=CASE WHEN t.data->>'hold' IS NOT NULL THEN 'Skipped: '||(t.data->>'hold')
    WHEN item->>'type'='sms' AND NOT COALESCE((t.data->>'consent')::boolean,false) THEN 'Skipped: consent missing'
    WHEN item->>'type' IN ('sms','draft') THEN 'Draft wording: '||(item->>'text')
    WHEN item->>'type'='branch' THEN 'Sample field '||(item->>'field')||' = '||COALESCE(t.data->>(item->>'field'),'unknown')||'; inspect yes/no/unknown targets'
    WHEN item->>'type' IN ('wait','reply_or_timeout') THEN 'Relative wait: '||(item->>'minutes')||' minutes'
    ELSE 'Would execute '||(item->>'type') END;
   IF item->>'type'='wait' THEN virtual_time:=virtual_time+make_interval(mins=>(item->>'minutes')::int);
   ELSIF item->>'type'='reply_or_timeout' THEN
    IF COALESCE((p_command->>'sample_reply')::boolean,false) THEN next_id:=item->>'yes';reason:='Sample reply path';
    ELSE virtual_time:=virtual_time+make_interval(mins=>(item->>'minutes')::int);next_id:=item->>'no';reason:='Simulated timeout path';END IF;
   ELSIF item->>'type'='branch' THEN
    step_data:=t.data->(CASE WHEN item->>'field'='verified' THEN 'guardian_verified' ELSE item->>'field' END);
    next_id:=CASE WHEN step_data IS NULL OR step_data='null' THEN item->>'unknown' WHEN step_data=item->'equals' THEN item->>'yes' ELSE item->>'no' END;
    reason:=CASE WHEN step_data IS NULL OR step_data='null' THEN 'Explicit unknown-value path' ELSE 'Evaluated branch path' END;
   END IF;
   simulation:=simulation||jsonb_build_array(jsonb_build_object('id',step_id,'type',item->>'type','result',reason,'at',virtual_time,
    'facility_time',to_char(virtual_time AT TIME ZONE l.timezone,'YYYY-MM-DD HH24:MI'),
    'recipient_time',CASE WHEN EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=t.data->>'recipient_timezone') THEN to_char(virtual_time AT TIME ZONE (t.data->>'recipient_timezone'),'YYYY-MM-DD HH24:MI') ELSE 'unknown — outbound blocked' END));
   IF item->>'type'='exit' THEN EXIT;END IF;
   next_id:=COALESCE(next_id,item->>'next');
   IF next_id IS NULL THEN cursor_index:=cursor_index+1;
   ELSE SELECT ordinality::int-1 INTO cursor_index FROM jsonb_array_elements(r.data->'steps') WITH ORDINALITY WHERE value->>'id'=next_id;END IF;
  END LOOP;
  result:=jsonb_build_object('simulation',jsonb_build_object('steps',simulation,'recipient',t.data->>'parent',
   'facility_time',to_char(now() AT TIME ZONE l.timezone,'YYYY-MM-DD HH24:MI')||' '||l.timezone,
   'recipient_time',CASE WHEN t.data->>'recipient_timezone' IS NULL THEN 'Unknown — outbound blocked' ELSE
   to_char(now() AT TIME ZONE (t.data->>'recipient_timezone'),'YYYY-MM-DD HH24:MI')||' '||(t.data->>'recipient_timezone') END,'side_effects',false));
 WHEN 'tag_define' THEN
  IF COALESCE(length(trim(p_command->>'name')),0) NOT BETWEEN 1 AND 80 OR p_command->>'entity' NOT IN ('adult','athlete','family','opportunity') THEN RAISE EXCEPTION 'Tag name and entity scope required'; END IF;
  PERFORM crm_suite_record(p_location,'tag',lower(p_command->>'entity'||':'||trim(p_command->>'name')),
   jsonb_build_object('name',trim(p_command->>'name'),'entity',p_command->>'entity','archived',false,'status','active'));
 WHEN 'tag_apply' THEN
  SELECT * INTO ref FROM crm_suite_records WHERE id=(p_command->>'tag_id')::uuid AND location_id=p_location AND kind='tag';
  IF ref.id IS NULL OR COALESCE((ref.data->>'archived')::boolean,false) OR ref.data->>'entity' IS DISTINCT FROM p_command->>'entity_type'
   OR COALESCE(length(trim(p_command->>'reason')),0) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Active matching tag and application reason required'; END IF;
  entity:=crm_suite_entity(p_location,p_command->>'entity_type',(p_command->>'entity_id')::uuid);
  PERFORM crm_suite_record(p_location,'tagging',ref.id||':'||entity,jsonb_build_object('tag_id',ref.id,
   'entity_type',p_command->>'entity_type','entity_id',entity,'reason',p_command->>'reason','actor',auth.uid()));
  FOR t IN SELECT * FROM crm_threads WHERE location_id=p_location LOOP
   BEGIN target:=crm_suite_entity(p_location,p_command->>'entity_type',t.id); EXCEPTION WHEN raise_exception THEN target:=NULL; END;
   IF target=entity THEN PERFORM crm_suite_emit(p_location,'tag_changed',t.id,'tag:'||cmdkey); END IF;
  END LOOP;
 WHEN 'tag_remove' THEN
  IF r.kind IS DISTINCT FROM 'tagging' OR COALESCE(length(trim(p_command->>'reason')),0)=0 THEN RAISE EXCEPTION 'Tag application and removal reason required'; END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('removed',true,'removal_reason',p_command->>'reason','removed_by',auth.uid()),updated_at=now() WHERE crm_suite_records.id=r.id;
 WHEN 'tag_bulk_preview','tag_bulk_apply' THEN
  IF jsonb_typeof(p_command->'entity_ids')<>'array' OR jsonb_array_length(p_command->'entity_ids') NOT BETWEEN 1 AND 100
   OR COALESCE(length(trim(p_command->>'reason')),0)=0 THEN RAISE EXCEPTION '1–100 explicit entities and reason required'; END IF;
  SELECT * INTO ref FROM crm_suite_records WHERE id=(p_command->>'tag_id')::uuid AND kind='tag' AND location_id=p_location;
  IF ref.id IS NULL OR ref.data->>'entity'<>p_command->>'entity_type' OR COALESCE((ref.data->>'archived')::boolean,false) THEN RAISE EXCEPTION 'Active matching tag required'; END IF;
  IF k='tag_bulk_apply' THEN
   SELECT * INTO a FROM crm_actions WHERE location_id=p_location AND key='suite:'||(p_command->>'preview_key')
    AND actor=auth.uid() AND payload->>'kind'='tag_bulk_preview';
   IF a.key IS NULL OR (a.payload-ARRAY['kind','key']) IS DISTINCT FROM (p_command-ARRAY['kind','key','preview_key']) THEN RAISE EXCEPTION 'Review an identical bulk preview before applying'; END IF;
  END IF;
  rows:='[]';
  FOR item IN SELECT * FROM jsonb_array_elements(p_command->'entity_ids') LOOP
   entity:=crm_suite_entity(p_location,p_command->>'entity_type',(item#>>'{}')::uuid);
   IF entity::text=ANY(seen) THEN CONTINUE; END IF;
   seen:=array_append(seen,entity::text);
   rows:=rows||jsonb_build_array(jsonb_build_object('entity_id',entity,'status','eligible'));
   IF k='tag_bulk_apply' THEN
    PERFORM crm_suite_command(p_location,jsonb_build_object('kind','tag_apply','key',cmdkey||':'||entity,
     'tag_id',ref.id,'entity_type',p_command->>'entity_type','entity_id',item#>>'{}','reason',p_command->>'reason'));
   END IF;
  END LOOP;
  result:=jsonb_build_object('bulk_preview',jsonb_build_object('key',cmdkey,'rows',rows,'applied',k='tag_bulk_apply'));
 WHEN 'tag_archive' THEN
  IF r.kind IS DISTINCT FROM 'tag' THEN RAISE EXCEPTION 'Tag required'; END IF;
  IF EXISTS(SELECT 1 FROM crm_suite_records w, LATERAL jsonb_array_elements(
   COALESCE(w.data->'steps','[]')||COALESCE(w.data->'published_steps','[]')) s
   WHERE w.location_id=p_location AND w.kind='workflow' AND s->>'tag_id'=r.id::text) THEN
   RAISE EXCEPTION 'Tag is referenced by a workflow version; archive blocked'; END IF;
  IF EXISTS(SELECT 1 FROM crm_suite_records w, LATERAL jsonb_array_elements(w.data->'snapshot'->'published_steps') s
   WHERE w.location_id=p_location AND w.kind='run' AND w.data->>'status' IN ('active','waiting','held') AND s->>'tag_id'=r.id::text) THEN
   RAISE EXCEPTION 'Tag is referenced by a pinned running version'; END IF;
  UPDATE crm_suite_records SET data=data||'{"archived":true,"status":"archived"}',updated_at=now() WHERE crm_suite_records.id=r.id;
 WHEN 'audience_preview' THEN
  stage:=p_command->>'stage';
  SELECT data->'labels' INTO labels FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main';
  SELECT COALESCE((SELECT key FROM jsonb_each_text(COALESCE(labels,'{}')) WHERE value=stage),stage) INTO stage;
  FOR t IN SELECT * FROM crm_threads WHERE location_id=p_location ORDER BY created_at NULLS LAST,id LOOP
   reason:=NULL;
   IF t.data->>'hold' IS NOT NULL THEN reason:='Hold: '||(t.data->>'hold');
   ELSIF NOT COALESCE((t.data->>'verified')::boolean,false) THEN reason:='Guardian unresolved';
   ELSIF NOT COALESCE((t.data->>'consent')::boolean,false) THEN reason:='No SMS permission';
   ELSIF NULLIF(stage,'') IS NOT NULL AND t.data->>'stage'<>stage THEN reason:='Stage excluded'; END IF;
   SELECT * INTO ref FROM crm_suite_records WHERE location_id=p_location AND kind='opportunity' AND external_key=t.id::text;
   IF reason IS NULL AND NULLIF(p_command->>'source','') IS NOT NULL AND COALESCE(ref.data->>'source','unknown')<>p_command->>'source' THEN reason:='Source excluded'; END IF;
   FOR item IN SELECT value FROM jsonb_array_elements(jsonb_build_array(p_command->>'include_tag',p_command->>'exclude_tag')) WITH ORDINALITY x(value,n) LOOP
    IF item<>'null'::jsonb AND item#>>'{}'<>'' THEN
     SELECT * INTO r FROM crm_suite_records WHERE id=(item#>>'{}')::uuid AND kind='tag' AND location_id=p_location;
     IF r.id IS NULL THEN RAISE EXCEPTION 'Audience tag unavailable'; END IF;
     BEGIN entity:=crm_suite_entity(p_location,r.data->>'entity',t.id); EXCEPTION WHEN raise_exception THEN entity:=NULL; END;
     saved:=EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='tagging' AND data->>'tag_id'=r.id::text AND data->>'entity_id'=entity::text AND NOT COALESCE((data->>'removed')::boolean,false));
     IF item#>>'{}'=p_command->>'include_tag' AND NOT saved THEN reason:=COALESCE(reason,'Include tag missing'); END IF;
     IF item#>>'{}'=p_command->>'exclude_tag' AND saved THEN reason:=COALESCE(reason,'Excluded tag present'); END IF;
    END IF;
   END LOOP;
   identity_key:=COALESCE(t.family_id::text,t.id::text)||CASE WHEN p_command->>'intent'='appointment' THEN ':'||COALESCE(t.data->'booking'->>'id',t.id::text) ELSE '' END;
   IF reason IS NULL AND identity_key=ANY(seen) THEN reason:='Same household/campaign intent already included'; END IF;
   x:=jsonb_build_object('thread_id',t.id,'adult',t.data->>'parent','athlete',t.data->>'athlete','reason',COALESCE(reason,'Qualified; preview only, no outreach'));
   IF reason IS NULL THEN included:=included||jsonb_build_array(x);seen:=array_append(seen,identity_key);
   ELSE excluded:=excluded||jsonb_build_array(x); END IF;
  END LOOP;
  result:=jsonb_build_object('audience',jsonb_build_object('included',included,'excluded',excluded));
 WHEN 'template_save' THEN
  IF r.id IS NOT NULL AND r.kind<>'template' THEN RAISE EXCEPTION 'Template required'; END IF;
  IF COALESCE(length(trim(p_command->>'name')),0) NOT BETWEEN 1 AND 120 OR COALESCE(length(trim(p_command->>'wording')),0) NOT BETWEEN 1 AND 1600 THEN RAISE EXCEPTION 'Named draft wording required'; END IF;
  d:=jsonb_build_object('name',p_command->>'name','wording',p_command->>'wording',
   'version',COALESCE((r.data->>'version')::int,0)+1,'status','draft','origin_location',p_location,'actor',auth.uid(),
   'history',COALESCE(r.data->'history','[]')||CASE WHEN r.id IS NOT NULL THEN jsonb_build_array(r.data-ARRAY['history']) ELSE '[]'::jsonb END);
  IF r.id IS NULL THEN PERFORM crm_suite_record(p_location,'template',gen_random_uuid()::text,d);
  ELSE UPDATE crm_suite_records SET data=d,updated_at=now() WHERE crm_suite_records.id=r.id; END IF;
 WHEN 'template_propose' THEN
  IF r.kind IS DISTINCT FROM 'template' OR NOT (corp OR auth.jwt()->>'app_role'='owner') THEN RAISE EXCEPTION 'Corporate distribution permission required'; END IF;
  target:=(p_command->>'target_location')::uuid;
  IF NOT EXISTS(SELECT 1 FROM crm_locations WHERE location_id=target AND tenant_id=l.tenant_id) OR NOT
   (crm_suite_corporate(target) OR (auth.jwt()->>'app_role'='owner' AND crm_can_access(l.tenant_id,target))) THEN RAISE EXCEPTION 'Explicit target location distribution grant required'; END IF;
  PERFORM crm_suite_record(target,'proposal',r.id||':'||(r.data->>'version'),r.data||jsonb_build_object(
   'origin_id',r.id,'origin_location',p_location,'status','pending','previous_wording','Local published wording remains unchanged until adopted'));
 WHEN 'template_adopt' THEN
  IF r.kind IS DISTINCT FROM 'proposal' OR p_command->>'decision' NOT IN ('accept','decline') THEN RAISE EXCEPTION 'Proposal and adoption decision required'; END IF;
  IF r.data->>'status'<>'pending' THEN RAISE EXCEPTION 'Proposal already decided'; END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('status',p_command->>'decision','decided_by',auth.uid()),updated_at=now() WHERE crm_suite_records.id=r.id;
  IF p_command->>'decision'='accept' THEN PERFORM crm_suite_record(p_location,'template','adopted:'||r.id,
   r.data||jsonb_build_object('status','adopted draft','local_override',false,'reason','Adoption does not republish workflows or change pinned runs')); END IF;
 WHEN 'stage_config' THEN
  IF jsonb_typeof(p_command->'stages')<>'array' OR jsonb_array_length(p_command->'stages')<>7
   OR COALESCE(length(trim(p_command->>'reason')),0)=0 THEN RAISE EXCEPTION 'Stage list and reason required'; END IF;
  IF (SELECT count(DISTINCT trim(value)) FROM jsonb_array_elements_text(p_command->'stages'))<>7 OR
   EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_command->'stages') WHERE length(trim(value)) NOT BETWEEN 1 AND 80) THEN RAISE EXCEPTION 'Seven distinct nonblank labels required'; END IF;
  SELECT jsonb_object_agg(canonical[n],label) INTO labels FROM jsonb_array_elements_text(p_command->'stages') WITH ORDINALITY x(label,n);
  IF EXISTS(SELECT 1 FROM jsonb_each_text(labels) WHERE value=ANY(canonical) AND value<>key) THEN RAISE EXCEPTION 'A canonical lifecycle name cannot label a different stage'; END IF;
  result:=jsonb_build_object('affected_records',(SELECT count(*) FROM crm_threads WHERE location_id=p_location),'mapping',labels,
   'preview',COALESCE((p_command->>'preview')::boolean,true),'preview_reason',p_command->>'reason','history_preserved',true);
  IF NOT COALESCE((p_command->>'preview')::boolean,true) THEN
   IF NOT EXISTS(SELECT 1 FROM crm_actions WHERE location_id=p_location AND actor=auth.uid() AND created_at>now()-interval '15 minutes'
    AND payload->>'kind'='stage_config' AND payload->>'preview'='true' AND payload->'stages'=p_command->'stages'
    AND payload->>'reason'=p_command->>'reason' AND result->'affected_records'=(SELECT to_jsonb(count(*)) FROM crm_threads WHERE location_id=p_location)) THEN
    RAISE EXCEPTION 'Preview this exact mapping, reason and affected cohort before applying'; END IF;
   SELECT * INTO ref FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main';
   PERFORM crm_suite_record(p_location,'stage','main',jsonb_build_object('stages',p_command->'stages','labels',labels,'reason',p_command->>'reason',
    'history',COALESCE(ref.data->'history','[]')||jsonb_build_array(jsonb_build_object('labels',labels,'actor',auth.uid(),'at',now(),'reason',p_command->>'reason'))));
  END IF;
 WHEN 'source_save' THEN
  IF r.id IS NOT NULL AND r.kind<>'source' THEN RAISE EXCEPTION 'Source mapping required'; END IF;
  IF p_command->>'kind_of_source' IS NOT NULL THEN RAISE EXCEPTION 'Use source_kind'; END IF;
  IF COALESCE(p_command->>'source_kind',p_command->>'type','manual') NOT IN ('manual','native','meta') OR
   COALESCE(length(trim(p_command->>'name')),0) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'Known source kind and name required'; END IF;
  stage:=COALESCE(p_command->>'source_kind',p_command->>'type','manual');
  identity_key:=CASE WHEN stage='meta' THEN 'meta:'||COALESCE(p_command->>'page_id','')||':'||COALESCE(p_command->>'form_id','') ELSE lower(stage||':'||(p_command->>'name')) END;
  IF stage='meta' AND COALESCE((p_command->>'enabled')::boolean,false) AND EXISTS(SELECT 1 FROM crm_suite_records
   WHERE kind='source' AND external_key=identity_key AND location_id<>p_location AND COALESCE((data->>'enabled')::boolean,false)) THEN RAISE EXCEPTION 'Page/form is already mapped; explicit transfer required'; END IF;
  d:=COALESCE(r.data,'{}')||jsonb_build_object('name',p_command->>'name','kind',stage,'page_id',p_command->>'page_id','form_id',p_command->>'form_id',
   'enabled',COALESCE((p_command->>'enabled')::boolean,false),'status',CASE WHEN NOT COALESCE((p_command->>'enabled')::boolean,false) THEN 'disabled' WHEN stage='meta' THEN 'disconnected' ELSE 'ready' END,
   'reason',CASE WHEN stage='meta' THEN 'Mapping stored; approved Meta credential/test lead still required' ELSE 'Native intake available; no consent assumed' END);
  IF r.id IS NULL THEN PERFORM crm_suite_record(p_location,'source',identity_key,d);
  ELSE UPDATE crm_suite_records SET data=d,external_key=identity_key,updated_at=now() WHERE crm_suite_records.id=r.id; END IF;
 WHEN 'import_preview' THEN
  IF COALESCE(length(trim(p_command->>'batch_key')),0) NOT BETWEEN 1 AND 120 OR jsonb_typeof(p_command->'rows')<>'array'
   OR jsonb_array_length(p_command->'rows')>500 THEN RAISE EXCEPTION 'Named batch with at most 500 normalized export rows required'; END IF;
  SELECT * INTO ref FROM crm_suite_records WHERE location_id=p_location AND kind='import' AND external_key=p_command->>'batch_key';
  IF ref.id IS NOT NULL THEN
   IF ref.data->'input'<>p_command->'rows' THEN RAISE EXCEPTION 'Batch identifier already used for different export'; END IF;
   result:=jsonb_build_object('id',ref.id); -- never overwrite applied/rolled-back state on replay
  ELSE
   rows:='[]';
   FOR item IN SELECT * FROM jsonb_array_elements(p_command->'rows') LOOP
    reason:=NULL;
     IF COALESCE(item->>'source_id','')='' OR COALESCE(item->>'adult_name','')='' OR COALESCE(item->>'athlete_name','')='' OR
      COALESCE(item->>'phone','')!~'^\+[1-9][0-9]{7,14}$' OR COALESCE(item->>'age','')!~'^[0-9]{1,3}$' THEN reason:='quarantined: missing identity/source fields';
     ELSIF NOT (item->>'age')::int BETWEEN 1 AND 120 THEN reason:='quarantined: invalid age';
    ELSIF EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='lead_event' AND external_key='ghl:'||(item->>'source_id')) THEN reason:='duplicate';
    ELSIF EXISTS(SELECT 1 FROM crm_threads WHERE location_id=p_location AND phone=item->>'phone') THEN reason:='quarantined: shared endpoint requires review';
    END IF;
    IF reason='duplicate' THEN dup:=dup+1; ELSIF reason IS NOT NULL THEN quarantined:=quarantined+1; END IF;
    rows:=rows||jsonb_build_array(item||jsonb_build_object('mapping',COALESCE(reason,'ready'),'source','ghl'));
   END LOOP;
   id:=crm_suite_record(p_location,'import',p_command->>'batch_key',jsonb_build_object('status','preview','input',p_command->'rows','rows',rows,
    'summary',jsonb_build_object('imported',0,'duplicate',dup,'quarantined',quarantined,'total',jsonb_array_length(rows)),
    'reason','Dry run only. Uncertain consent suppressed. Canonical bookings and memberships always win.',
    'unexportable_history','Only explicitly included exported history is retained; missing provider history is unavailable'));
   result:=jsonb_build_object('id',id);
  END IF;
 WHEN 'import_apply' THEN
  IF l.connection<>'simulated' THEN RAISE EXCEPTION 'Real-family import requires separately approved cutover; staging only'; END IF;
  IF r.kind IS DISTINCT FROM 'import' OR r.data->>'status' NOT IN ('preview','applied') THEN RAISE EXCEPTION 'Previewed staging batch required'; END IF;
  IF r.data->>'status'='preview' THEN
   rows:='[]';
   FOR item IN SELECT * FROM jsonb_array_elements(r.data->'rows') LOOP
    IF item->>'mapping'='ready' THEN
     input:=item-ARRAY['mapping','thread_id'];
     tid:=crm_suite_intake(p_location,input);
     UPDATE crm_threads SET data=data||jsonb_build_object('hold',CASE WHEN COALESCE((item->>'opt_out')::boolean,false) THEN 'STOP' ELSE 'import consent review' END,
      'consent',false,'nurture',(data->'nurture')||'{"status":"stopped","reason":"Import never enrolls a campaign"}',
      'events',(data->'events')||crm_event('import','staff','Authorized export source '||(item->>'source_id')||'; opt-out and unknown consent preserved.','imported; no outreach',true)) WHERE crm_threads.id=tid;
      PERFORM crm_suite_import_details(p_location,r.id,tid,item);
     item:=item||jsonb_build_object('thread_id',tid);imported:=imported+1;
    END IF;
    rows:=rows||jsonb_build_array(item);
   END LOOP;
   UPDATE crm_suite_records SET data=data||jsonb_build_object('status','applied','rows',rows,'summary',(data->'summary')||jsonb_build_object('imported',imported),
    'applied_by',auth.uid(),'applied_at',now()),updated_at=now() WHERE crm_suite_records.id=r.id;
  END IF;
 WHEN 'import_rollback' THEN
  IF l.connection<>'simulated' OR r.kind IS DISTINCT FROM 'import' OR r.data->>'status'<>'applied' THEN RAISE EXCEPTION 'Applied staging batch required'; END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(r.data->'rows') LOOP
   IF item->>'thread_id' IS NOT NULL THEN
    UPDATE crm_threads SET data=data||jsonb_build_object('hold',CASE WHEN data->>'hold'='STOP' THEN 'STOP' ELSE 'rollback review' END,
     'nurture',(data->'nurture')||'{"status":"stopped","reason":"Rollback paused dispatch; preserve history and canonical bookings"}')
     WHERE crm_threads.id=(item->>'thread_id')::uuid AND location_id=p_location;
    UPDATE crm_outbox SET status='suppressed',reason='Import rollback' WHERE thread_id=(item->>'thread_id')::uuid AND location_id=p_location AND status IN ('queued','held');
   END IF;
  END LOOP;
  UPDATE crm_suite_records SET data=data||'{"status":"rolled back","reason":"History, STOP, source IDs and committed bookings retained; dispatch paused"}',updated_at=now() WHERE crm_suite_records.id=r.id;
 WHEN 'mail_test' THEN
  IF l.connection<>'simulated' THEN RAISE EXCEPTION 'Mailbox provider is unapproved; test adapter only in isolated staging'; END IF;
  PERFORM crm_suite_record(p_location,'mailbox','main',jsonb_build_object('status',CASE WHEN COALESCE((p_command->>'enabled')::boolean,false) THEN 'test-adapter' ELSE 'disconnected' END,
   'enabled',COALESCE((p_command->>'enabled')::boolean,false),'reason','No Gmail/OAuth mailbox connected; bulk email unavailable'));
 WHEN 'mail_ingest','mail_reply' THEN
  IF t.id IS NULL OR l.connection<>'simulated' OR NOT EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='mailbox' AND data->>'status'='test-adapter') THEN RAISE EXCEPTION 'Scoped staging test mailbox required'; END IF;
   identity_key:=CASE WHEN k='mail_reply' THEN 'staff-reply:'||cmdkey ELSE p_command->>'provider_message_id' END;
   IF COALESCE(length(identity_key),0) NOT BETWEEN 1 AND 200 OR COALESCE(length(trim(p_command->>'text')),0) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Bounded message and provider identity required'; END IF;
   IF k='mail_reply' AND NULLIF(p_command->>'reply_to','') IS NULL THEN RAISE EXCEPTION 'An exact private-thread reply reference is required';END IF;
  IF NULLIF(p_command->>'reply_to','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='email'
   AND data->>'provider_message_id'=p_command->>'reply_to' AND data->>'thread_id'=t.id::text) THEN RAISE EXCEPTION 'Reply reference must belong to this exact private thread'; END IF;
   SELECT * INTO ref FROM crm_suite_records WHERE location_id=p_location AND kind='email' AND external_key=identity_key;
   d:=jsonb_build_object('thread_id',t.id,'provider_message_id',identity_key,'subject',left(p_command->>'subject',200),
    'text',p_command->>'text','reply_to',NULLIF(p_command->>'reply_to',''),'direction',CASE WHEN k='mail_reply' THEN 'outbound' ELSE 'inbound' END,'status','simulated; not delivered');
  IF ref.id IS NOT NULL AND ref.data<>d THEN RAISE EXCEPTION 'Provider message identity collision'; END IF;
  IF ref.id IS NULL THEN
    PERFORM crm_suite_record(p_location,'email',identity_key,d);
   UPDATE crm_threads SET data=data||jsonb_build_object('events',(data->'events')||crm_event('email','staff',p_command->>'text','test-adapter only; no provider delivery',true),'revision',(data->>'revision')::int+1) WHERE crm_threads.id=t.id;
  END IF;
 WHEN 'task_resolve' THEN
  IF r.kind IS DISTINCT FROM 'import_task' OR COALESCE(length(trim(p_command->>'reason')),0)=0 THEN RAISE EXCEPTION 'Imported task and completion reason required';END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('status','complete','completed_by',auth.uid(),'completed_at',now(),'reason',p_command->>'reason')
   WHERE crm_suite_records.id=r.id;
  UPDATE crm_threads SET data=jsonb_set(data,'{callback,status}','"complete"') WHERE location_id=p_location AND id=(r.data->>'thread_id')::uuid AND data->'callback'->>'id'=r.id::text;
 WHEN 'suite_tick' THEN PERFORM crm_suite_advance(p_location);
 ELSE RAISE EXCEPTION 'Unsupported CRM suite action';
 END CASE;
 INSERT INTO crm_actions(tenant_id,location_id,key,payload,actor,result)
 VALUES(l.tenant_id,p_location,'suite:'||cmdkey,p_command,auth.uid(),result);
 IF k NOT IN ('workflow_simulate','audience_preview') THEN
  PERFORM crm_suite_record(p_location,'audit',cmdkey,jsonb_build_object('kind',k,'actor',auth.uid(),'at',now(),
   'record_id',COALESCE(id,r.id),'thread_id',COALESCE(tid,t.id),'reason',COALESCE(p_command->>'reason','Explicit staff action')));
 END IF;
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION crm_suite_entity(uuid,text,uuid),crm_suite_command(uuid,jsonb) FROM PUBLIC,anon,authenticated;
-- The public execute wrapper is installed with the snapshot/report migration.
COMMIT;
