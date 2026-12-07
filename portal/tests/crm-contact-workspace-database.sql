\set ON_ERROR_STOP on
-- Private rehearsal, rollback-only. No providers or shared target.
BEGIN;
DO $setup$
DECLARE f uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); t2 uuid:=gen_random_uuid(); f2 uuid:=gen_random_uuid();
BEGIN
 PERFORM set_config('cw.family',f::text,true); PERFORM set_config('cw.thread',t::text,true);
 PERFORM set_config('cw.family_empty',f2::text,true);
 INSERT INTO families(id,tenant_id,primary_location_id) VALUES
  (f,'10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001'),
  (f2,'10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001');
 INSERT INTO kids(id,family_id,first_name,last_name) VALUES(k,f,'Workspace','Test'),(gen_random_uuid(),f2,'No','Thread');
 INSERT INTO crm_threads(id,tenant_id,location_id,phone,family_id,kid_id,data)
 SELECT tid,'10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','+15005550941',f,k,
  jsonb_build_object('parent','Workspace original','email','original-workspace@example.test','recipient_timezone','America/New_York',
   'stage','New inquiry','athlete','Workspace Test','revision',0,'hold',NULL,'verified',true,
   'consent',true,'voice_consent',true,'email_consent',true,'contact_reviewed',true,'events','[]'::jsonb,
   'offered','[]'::jsonb,'nurture',jsonb_build_object('status','paused'))
 FROM unnest(ARRAY[t,t2]) tid;
 INSERT INTO crm_outbox(tenant_id,location_id,thread_id,logical_key,revision,author,body)
 VALUES('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',t,'workspace-rollback-queued',0,'staff','Do not send; rollback-only');
 INSERT INTO crm_contact_workspace_events(tenant_id,location_id,contact_id,actor,kind,evidence,created_at)
 SELECT '10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','family:'||f,
  CASE WHEN n%2=0 THEN '90000000-0000-0000-0000-000000000010'::uuid END,'note',
  jsonb_build_object('summary','Rollback-only persisted note '||n),now()-n*interval '1 minute' FROM generate_series(1,65) n;
END $setup$;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims='{"sub":"90000000-0000-0000-0000-000000000010","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}';
DO $test$
DECLARE l uuid:='20000000-0000-0000-0000-000000000001'; cid text:='family:'||current_setting('cw.family');
 w jsonb; c jsonb; d jsonb; p1 jsonb; p2 jsonb; original jsonb; result jsonb;
BEGIN
 IF crm_workspace_contact_id(l,current_setting('cw.thread')::uuid)<>cid THEN RAISE EXCEPTION 'Exact family mapping failed'; END IF;
 w:=crm_workspace_profile(l,cid); c:=w->'contact';
 IF jsonb_array_length(w->'threads')<>2 THEN RAISE EXCEPTION 'Multiple threads lost'; END IF;
 d:=jsonb_build_object('name','Corrected Workspace','email','corrected-workspace@example.test','phone','+15005550942',
  'timezone','America/Chicago','note','Private CRM note','source','Referral','owner','Desk');
 BEGIN
  PERFORM crm_workspace_execute(l,jsonb_build_object('kind','profile_save','contact_id',cid,'version',c->'version','data',d));
  RAISE EXCEPTION 'TEST FAILURE: changed destination accepted without acknowledgement';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 w:=crm_workspace_execute(l,jsonb_build_object('kind','profile_save','contact_id',cid,'version',c->'version','data',d,'acknowledge_destination_change',true));
 IF w#>>'{contact,phone}'<>'+15005550942' OR w#>>'{contact,email}'<>'corrected-workspace@example.test'
  OR w#>>'{contact,timezone}'<>'America/Chicago' OR w#>>'{recipient_review_required}'<>'true'
  THEN RAISE EXCEPTION 'Recipient correction did not persist'; END IF;
 original:=w;
 BEGIN
  PERFORM crm_workspace_execute(l,jsonb_build_object('kind','profile_save','contact_id',cid,'version',c->'version','data',d));
  RAISE EXCEPTION 'TEST FAILURE: stale update accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 BEGIN
  PERFORM crm_workspace_execute(l,jsonb_build_object('kind','profile_save','contact_id',cid,'version',w#>'{contact,version}',
   'data',d||'{"phone":"+15005550101"}','acknowledge_destination_change',true));
  RAISE EXCEPTION 'TEST FAILURE: duplicate recipient accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 IF crm_workspace_profile(l,cid) IS DISTINCT FROM original THEN RAISE EXCEPTION 'Rejected edit mutated profile'; END IF;
 p1:=crm_workspace_activity(l,cid,'{"type":"note"}');
 IF jsonb_array_length(p1->'items')<>50 OR p1->>'next_cursor' IS NULL THEN RAISE EXCEPTION 'First activity page not bounded'; END IF;
 p2:=crm_workspace_activity(l,cid,jsonb_build_object('type','note','cursor',p1->>'next_cursor'));
 IF jsonb_array_length(p2->'items')<>15 OR p2->>'next_cursor' IS NOT NULL THEN RAISE EXCEPTION 'Second activity page incorrect'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p1->'items') a JOIN jsonb_array_elements(p2->'items') b ON a->>'id'=b->>'id')
  THEN RAISE EXCEPTION 'Pagination duplicated evidence'; END IF;
 p1:=crm_workspace_activity(l,cid,'{"type":"note","actor":"90000000-0000-0000-0000-000000000010"}');
 IF jsonb_array_length(p1->'items')<>32 THEN RAISE EXCEPTION 'Actor filter invented or lost attribution'; END IF;
 p1:=crm_workspace_activity(l,cid,'{"type":"note","actor":"unknown"}');
 IF jsonb_array_length(p1->'items')<>33 THEN RAISE EXCEPTION 'Missing actors did not remain unknown'; END IF;
 p1:=crm_workspace_activity(l,cid,'{"date_from":"2099-01-01"}');
 IF jsonb_array_length(p1->'items')<>0 THEN RAISE EXCEPTION 'Date filter failed'; END IF;
 PERFORM set_config('request.jwt.claims','{"sub":"90000000-0000-0000-0000-000000000011","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}',true);
 BEGIN
  PERFORM crm_workspace_execute(l,jsonb_build_object('kind','recipient_review','contact_id',cid,'version',w#>'{contact,version}',
   'reason','Front desk cannot approve this corrected destination','confirmed',true));
  RAISE EXCEPTION 'TEST FAILURE: front desk cleared recipient review';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claims','{"sub":"90000000-0000-0000-0000-000000000010","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}',true);
 w:=crm_workspace_execute(l,jsonb_build_object('kind','recipient_review','contact_id',cid,'version',w#>'{contact,version}',
  'reason','Synthetic correction permission confirmed in rollback-only test','confirmed',true));
 IF w->>'recipient_review_required'<>'false' THEN RAISE EXCEPTION 'Recipient review did not persist'; END IF;
 -- Family-only contact must not acquire an athlete identity by starting a thread.
 cid:='family:'||current_setting('cw.family_empty'); w:=crm_workspace_profile(l,cid);
 IF jsonb_array_length(w->'threads')<>0 THEN RAISE EXCEPTION 'Invented no-thread link'; END IF;
 w:=crm_workspace_execute(l,jsonb_build_object('kind','profile_save','contact_id',cid,'version',w#>'{contact,version}',
  'data',d||'{"phone":"+15005550943","email":"no-thread-workspace@example.test"}','acknowledge_destination_change',true));
 result:=crm_workspace_execute(l,jsonb_build_object('kind','conversation_start','contact_id',cid,'version',w#>'{contact,version}'));
 IF result->>'thread_id' IS NULL OR jsonb_array_length(result->'threads')<>1 THEN RAISE EXCEPTION 'Contact-only start failed'; END IF;
 w:=crm_workspace_profile(l,cid);
 p1:=crm_workspace_execute(l,jsonb_build_object('kind','conversation_start','contact_id',cid,'version',w#>'{contact,version}'));
 IF p1->>'thread_id'<>result->>'thread_id' THEN RAISE EXCEPTION 'Retry created duplicate conversation'; END IF;
 BEGIN
  PERFORM crm_workspace_profile('20000000-0000-0000-0000-000000000002',cid);
  RAISE EXCEPTION 'TEST FAILURE: wrong location exposed contact';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
END $test$;
RESET ROLE;
DO $test$
DECLARE t crm_threads%ROWTYPE; o crm_outbox%ROWTYPE;
BEGIN
 SELECT * INTO t FROM crm_threads WHERE id=current_setting('cw.thread')::uuid;
 IF t.phone<>'+15005550942' OR t.data->>'consent'<>'true' OR t.data->>'voice_consent'<>'true'
  OR t.data->>'verified'<>'true' OR t.family_id::text<>current_setting('cw.family')
  THEN RAISE EXCEPTION 'Correction changed protected identity or consent facts'; END IF;
 SELECT * INTO o FROM crm_outbox WHERE logical_key='workspace-rollback-queued';
 IF o.status<>'held' OR o.destination_snapshot<>'+15005550941' THEN RAISE EXCEPTION 'Queued message redirected or not held'; END IF;
 UPDATE crm_outbox SET status='queued',reason=NULL WHERE id=o.id;
 SELECT * INTO o FROM crm_outbox WHERE id=o.id;
 IF o.status<>'held' THEN RAISE EXCEPTION 'Old queue was releasable at new destination'; END IF;
 IF EXISTS(SELECT 1 FROM crm_threads WHERE family_id=current_setting('cw.family_empty')::uuid AND
  (kid_id IS NOT NULL OR COALESCE(data->>'athlete','')<>'' OR data->>'consent'<>'false'))
  THEN RAISE EXCEPTION 'Conversation start invented athlete or permission'; END IF;
 IF crm_google_reply_reason(t.location_id,t.id,'original-workspace@example.test','{}') NOT LIKE 'Historical email correspondent%' THEN
  RAISE EXCEPTION 'Historical Gmail reply could target the old email'; END IF;
 UPDATE crm_threads SET data=data||'{"hold":"STOP","crm_recipient_review_required":true}' WHERE id=t.id;
END $test$;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims='{"sub":"90000000-0000-0000-0000-000000000013","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}';
DO $test$ BEGIN
 BEGIN
  PERFORM crm_workspace_profile('20000000-0000-0000-0000-000000000001','family:'||current_setting('cw.family'));
  RAISE EXCEPTION 'TEST FAILURE: corporate exposed private contact';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
END $test$;
SET LOCAL request.jwt.claims='{"sub":"90000000-0000-0000-0000-000000000010","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}';
DO $test$
DECLARE l uuid:='20000000-0000-0000-0000-000000000001'; cid text:='family:'||current_setting('cw.family'); w jsonb;
BEGIN
 w:=crm_workspace_profile(l,cid);
 BEGIN
  PERFORM crm_workspace_execute(l,jsonb_build_object('kind','recipient_review','contact_id',cid,'version',w#>'{contact,version}',
   'reason','Even manager review cannot override a recorded STOP','confirmed',true));
  RAISE EXCEPTION 'TEST FAILURE: manager cleared STOP';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
END $test$;
ROLLBACK;
\echo 'Contact workspace rollback-only acceptance passed'
