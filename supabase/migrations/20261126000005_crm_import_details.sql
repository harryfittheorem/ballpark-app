BEGIN;
-- Normalized authorized export metadata never fabricates native enrollment,
-- attendance, relationships, account access, consent or provider delivery.
CREATE OR REPLACE FUNCTION public.crm_suite_import_details(p_location uuid,p_batch uuid,p_thread uuid,p_raw jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE t crm_threads%ROWTYPE; part jsonb; item jsonb; field text; idx int; body text; tag_id uuid;
 task_id uuid; due_at timestamptz; canonical_owner uuid; events jsonb;
BEGIN
 SELECT * INTO t FROM crm_threads WHERE id=p_thread AND location_id=p_location;
 IF t.id IS NULL OR NOT crm_suite_manager(p_location) THEN RAISE EXCEPTION 'Authorized import manager required';END IF;
 SELECT COALESCE(data->'events','[]') INTO events FROM crm_threads WHERE id=p_thread;
 FOREACH field IN ARRAY ARRAY['notes','messages','history'] LOOP
  idx:=0;
  FOR item IN SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_raw->field)='array' THEN p_raw->field ELSE '[]' END) LOOP
   idx:=idx+1;IF idx>100 THEN EXIT;END IF;
   body:=CASE WHEN jsonb_typeof(item)='string' THEN item#>>'{}' ELSE COALESCE(item->>'text',item->>'body') END;
   IF NULLIF(body,'') IS NULL THEN CONTINUE;END IF;
   events:=events||crm_event(CASE WHEN field='notes' THEN 'private note' ELSE 'historical message' END,'import',body,
    'Imported historical evidence, not new delivery. Original timestamp: '||COALESCE(item->>'at',item->>'timestamp','unavailable')||
    '. Original author: '||COALESCE(item->>'author','unavailable'),true);
  END LOOP;
 END LOOP;
 UPDATE crm_threads SET data=data||jsonb_build_object('events',events,'import_origin',jsonb_build_object('batch',p_batch,'external_contact_id',p_raw->'external_contact_id',
  'external_relationships',p_raw->'relationships','external_opportunity_id',p_raw->'external_opportunity_id',
  'original_stage',p_raw->'stage','original_created_at',p_raw->'created_at','consent_evidence',p_raw->'consent_evidence',
  'external_booking_references',COALESCE(p_raw->'appointments',p_raw->'external_booking_id'),'external_owner',COALESCE(p_raw->'owner_user_id',p_raw->'owner'),
  'history_limit','First 100 notes/messages/history per category displayed; full authorized export remains in immutable batch')) WHERE id=p_thread;
 IF COALESCE(p_raw->>'owner_user_id','')~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
  canonical_owner:=(p_raw->>'owner_user_id')::uuid;
  IF crm_pilot_operator_allowed(canonical_owner,t.tenant_id,p_location) THEN
   UPDATE crm_threads SET data=data||jsonb_build_object('owner',canonical_owner::text) WHERE id=p_thread;
  ELSE
   PERFORM crm_suite_record(p_location,'match','import-owner:'||p_batch||':'||p_thread,jsonb_build_object('status','unresolved',
    'thread_id',p_thread,'reason','Export owner has no canonical CRM/location grant; native ownership not changed','next_action','Manager maps owner explicitly'));
   canonical_owner:=NULL;
  END IF;
 ELSIF COALESCE(p_raw->>'owner_user_id',p_raw->>'owner','')<>'' THEN
  PERFORM crm_suite_record(p_location,'match','import-owner:'||p_batch||':'||p_thread,jsonb_build_object('status','unresolved',
   'thread_id',p_thread,'reason','Export owner requires explicit native mapping; native ownership not changed','next_action','Manager maps owner explicitly'));
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_raw->'tags')='array' THEN p_raw->'tags' ELSE '[]' END) LOOP
  body:=CASE WHEN jsonb_typeof(item)='string' THEN item#>>'{}' ELSE item->>'name' END;
  IF COALESCE(length(trim(body)),0) NOT BETWEEN 1 AND 80 THEN CONTINUE;END IF;
   SELECT id INTO tag_id FROM crm_suite_records WHERE location_id=p_location AND kind='tag' AND external_key='ghl:opportunity:'||lower(body);
   IF tag_id IS NULL THEN
    tag_id:=crm_suite_record(p_location,'tag','ghl:opportunity:'||lower(body),jsonb_build_object('name',body,'entity','opportunity',
     'archived',false,'source','ghl','status','active'));
   ELSIF EXISTS(SELECT 1 FROM crm_suite_records WHERE id=tag_id AND COALESCE((data->>'archived')::boolean,false)) THEN
    PERFORM crm_suite_record(p_location,'match','import-tag:'||p_batch||':'||p_thread||':'||tag_id,jsonb_build_object('status','unresolved',
     'thread_id',p_thread,'reason','Archived native tag not reapplied or reactivated by import','next_action','Manager reviews historical label'));
    CONTINUE;
   END IF;
  PERFORM crm_suite_record(p_location,'tagging',tag_id||':'||p_thread,jsonb_build_object('tag_id',tag_id,'entity_type','opportunity',
   'entity_id',p_thread,'thread_id',p_thread,'reason','Imported label only; never consent or automatic campaign entry','batch',p_batch));
 END LOOP;
 idx:=0;
 FOR item IN SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_raw->'tasks')='array' THEN p_raw->'tasks' ELSE '[]' END) LOOP
  idx:=idx+1;IF idx>100 THEN EXIT;END IF;due_at:=NULL;
  BEGIN due_at:=(item->>'due_at')::timestamptz;EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN due_at:=NULL;END;
  task_id:=crm_suite_record(p_location,'import_task','ghl-task:'||(p_raw->>'source_id')||':'||COALESCE(item->>'id',idx::text),
   jsonb_build_object('thread_id',p_thread,'source_id',p_raw->>'source_id','batch',p_batch,'owner',COALESCE(canonical_owner::text,t.data->>'owner'),
    'next_action',COALESCE(item->>'text',item->>'title','Review imported task'),'due_at',due_at,'original_due_at',item->>'due_at',
    'status',CASE WHEN item->>'status'='complete' THEN 'complete' ELSE 'open' END,'checked_at',now(),'raw',item));
  IF due_at IS NOT NULL AND item->>'status' IS DISTINCT FROM 'complete' AND
    (t.data->'callback'='null' OR due_at<COALESCE((t.data->'callback'->>'due')::timestamptz,'infinity')) THEN
   UPDATE crm_threads SET data=data||jsonb_build_object('callback',jsonb_build_object('id',task_id,'reason',COALESCE(item->>'text',item->>'title','Imported task'),
    'question','Historical task; no implied permission to contact','due',due_at,'status','due','owner',data->>'owner')) WHERE id=p_thread RETURNING * INTO t;
  END IF;
 END LOOP;
 UPDATE crm_suite_records SET data=data||jsonb_build_object('original_stage',p_raw->'stage','external_relationships',p_raw->'relationships',
  'external_booking_references',COALESCE(p_raw->'appointments',p_raw->'external_booking_id'),'consent_evidence',p_raw->'consent_evidence')
 WHERE location_id=p_location AND kind='opportunity' AND external_key=p_thread::text;
END; $$;
REVOKE ALL ON FUNCTION crm_suite_import_details(uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
COMMIT;
