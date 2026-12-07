\set ON_ERROR_STOP on
BEGIN;
SET LOCAL request.jwt.claims='{"sub":"90000000-0000-0000-0000-000000000010","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}';
DO $test$
DECLARE l uuid:='20000000-0000-0000-0000-000000000001'; other_l uuid:='20000000-0000-0000-0000-000000000002';
 p uuid; s1 uuid; s2 uuid; s3 uuid; deal uuid; deal2 uuid; cid text; contact jsonb; t uuid; base jsonb;
 response jsonb; cmd jsonb; before_count int; event_count int; threads_count int; version int; default_s uuid; default_p uuid;
 f uuid; child uuid; native_thread uuid; independent uuid; custom_scope text; custom_id uuid; subject text;
BEGIN
 SELECT count(*) INTO before_count FROM crm_sales_opportunities WHERE location_id=l;
 PERFORM crm_sales_map_local(l);
 IF before_count<>(SELECT count(*) FROM crm_sales_opportunities WHERE location_id=l) THEN RAISE EXCEPTION 'Mapping was not replay-safe'; END IF;
 IF EXISTS(SELECT 1 FROM crm_threads t WHERE t.location_id=l AND NOT EXISTS(SELECT 1 FROM crm_sales_opportunities o WHERE o.id=t.id AND o.legacy)) THEN RAISE EXCEPTION 'Legacy record missing'; END IF;
 SELECT id INTO default_p FROM crm_sales_pipelines WHERE location_id=l AND is_default;
 SELECT id INTO default_s FROM crm_sales_stages WHERE pipeline_id=default_p AND semantic='Enrolled';
 PERFORM crm_sales_execute(l,'{"kind":"pipeline_save","key":"sales-test-p","name":"Repeat sales TEST","position":1}');
 SELECT id INTO p FROM crm_sales_pipelines WHERE location_id=l AND name='Repeat sales TEST';
 PERFORM crm_sales_execute(l,jsonb_build_object('kind','stage_save','key','sales-test-s1','pipeline_id',p,'name','Enrolled','position',0));
 PERFORM crm_sales_execute(l,jsonb_build_object('kind','stage_save','key','sales-test-s2','pipeline_id',p,'name','Review TEST','position',1));
 PERFORM crm_sales_execute(l,jsonb_build_object('kind','stage_save','key','sales-test-s3','pipeline_id',p,'name','Unused TEST','position',2));
 SELECT id INTO s1 FROM crm_sales_stages WHERE pipeline_id=p AND name='Enrolled';
 SELECT id INTO s2 FROM crm_sales_stages WHERE pipeline_id=p AND name='Review TEST';
 SELECT id INTO s3 FROM crm_sales_stages WHERE pipeline_id=p AND name='Unused TEST';
 SELECT count(*) INTO threads_count FROM crm_threads WHERE location_id=l;
 base:=jsonb_build_object('kind','opportunity_save','name','Repeat lesson TEST','pipeline_id',p,'stage_id',s1,'status','Open',
  'source','Referral','value','125.50','currency','USD','next_action','Call','expected_close','2027-01-10','due_at','2027-01-01T12:00:00Z',
  'owner_id','90000000-0000-0000-0000-000000000011','loss_reason','');
 cmd:=base||'{"key":"sales-test-create","new_contact":{"name":"Independent TEST","phone":"+15005550991","email":"sales-test@example.test"}}';
 PERFORM crm_sales_execute(l,cmd);
 SELECT id,contact_id INTO deal,cid FROM crm_sales_opportunities WHERE location_id=l AND name='Repeat lesson TEST';
 IF deal IS NULL OR cid NOT LIKE 'sales:%' THEN RAISE EXCEPTION 'Independent contact was not created'; END IF;
 IF (SELECT count(*) FROM crm_threads WHERE location_id=l)<>threads_count THEN RAISE EXCEPTION 'Sales creation duplicated a conversation'; END IF;
 IF (SELECT count(*) FROM memberships WHERE kid_id IS NULL)>0 THEN RAISE EXCEPTION 'Invalid fixture'; END IF;
 IF (SELECT stage_id FROM crm_sales_opportunities WHERE id=deal)<>s1 THEN RAISE EXCEPTION 'Custom Enrolled label was treated as enrollment'; END IF;
 SELECT count(*) INTO event_count FROM crm_sales_events;
 PERFORM crm_sales_execute(l,cmd);
 IF (SELECT count(*) FROM crm_sales_events)<>event_count THEN RAISE EXCEPTION 'Replay duplicated event'; END IF;
 BEGIN PERFORM crm_sales_execute(l,cmd||'{"name":"Conflict"}'); RAISE EXCEPTION 'TEST FAILURE key conflict accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE%' THEN RAISE; END IF; END;
 PERFORM crm_sales_execute(l,base||jsonb_build_object('key','sales-test-repeat','name','Second TEST','contact_id',cid,'currency','EUR'));
 SELECT id INTO deal2 FROM crm_sales_opportunities WHERE location_id=l AND name='Second TEST';
  IF to_regprocedure('crm_custom_execute(uuid,jsonb)') IS NOT NULL THEN
   FOR custom_scope,subject IN SELECT * FROM (VALUES('contact',cid),('opportunity',deal::text)) x LOOP
    custom_id:=gen_random_uuid();
    PERFORM crm_custom_execute(l,jsonb_build_object('kind','definition_save','id',custom_id,'version',0,'data',
     jsonb_build_object('key','sales_test_'||custom_scope,'label','Sales integration','scope',custom_scope,'type','boolean','order',0,'archived',false,'options','[]'::jsonb)));
    PERFORM crm_custom_execute(l,jsonb_build_object('kind','value_save','definition_id',custom_id,'subject_id',subject,'version',0,'value',false));
    IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(crm_custom_snapshot(l,custom_scope,subject)->'values') v
     WHERE v->>'definition_id'=custom_id::text AND v->'value'='false'::jsonb) THEN RAISE EXCEPTION 'Independent sales custom value missing'; END IF;
    IF custom_scope='contact' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(crm_contacts_snapshot(l)->'contacts') c,
     jsonb_array_elements(c->'custom_values') v WHERE c->>'id'=cid AND v->>'definition_id'=custom_id::text AND v->'value'='false'::jsonb)
     THEN RAISE EXCEPTION 'Sales contact projection lost optional custom data'; END IF;
   END LOOP;
  END IF;
 IF (SELECT count(*) FROM crm_sales_opportunities WHERE contact_id=cid)<>2 THEN RAISE EXCEPTION 'Multiple independent opportunities missing'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(crm_contacts_snapshot(l)->'contacts') c WHERE c->>'id'=cid AND jsonb_array_length(c->'opportunities')=2) THEN
  RAISE EXCEPTION 'Contact opportunity projection missing'; END IF;
 PERFORM crm_sales_execute(l,jsonb_build_object('kind','opportunity_move','key','sales-test-move','id',deal,'version',1,'stage_id',s2));
 IF (SELECT stage_id FROM crm_sales_opportunities WHERE id=deal2)<>s1 THEN RAISE EXCEPTION 'Move changed another deal'; END IF;
 BEGIN PERFORM crm_sales_execute(l,jsonb_build_object('kind','opportunity_move','key','sales-test-stale','id',deal,'version',1,'stage_id',s1));
  RAISE EXCEPTION 'TEST FAILURE concurrent stale move accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE%' THEN RAISE; END IF; END;
 SELECT count(*) INTO event_count FROM crm_sales_events;
 PERFORM crm_sales_execute(l,jsonb_build_object('kind','stage_save','key','sales-test-rename','id',s2,'version',1,'pipeline_id',p,'name','Renamed TEST','position',0));
 IF (SELECT count(*) FROM crm_sales_events)<>event_count THEN RAISE EXCEPTION 'Rename emitted false transition'; END IF;
 IF (SELECT position FROM crm_sales_stages WHERE id=s1)<>1 THEN RAISE EXCEPTION 'Reorder did not shift adjacent stage'; END IF;
 SELECT to_jsonb(o)-'id'-'location_id' INTO cmd FROM crm_sales_opportunities o WHERE id=deal;
 BEGIN PERFORM crm_sales_execute(l,cmd||jsonb_build_object('kind','opportunity_save','key','sales-test-no-reason','id',deal,'status','Lost','loss_reason',''));
  RAISE EXCEPTION 'TEST FAILURE loss reason omitted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM crm_sales_execute(l,cmd||jsonb_build_object('kind','opportunity_save','key','sales-test-lost','id',deal,'status','Lost','loss_reason','Not interested'));
 IF NOT EXISTS(SELECT 1 FROM crm_sales_events WHERE opportunity_id=deal AND previous_status='Open' AND status='Lost'
  AND contact_id=cid AND actor=auth.uid() AND before_data->>'stage_id'=s2::text AND after_data->>'stage_id'=s2::text) THEN
  RAISE EXCEPTION 'Exact durable before/after event missing'; END IF;
 -- Stage semantics are stable IDs: renaming a default stage never removes the check.
 SELECT st.version INTO version FROM crm_sales_stages st WHERE id=default_s;
 PERFORM crm_sales_execute(l,jsonb_build_object('kind','stage_save','key','sales-test-default-rename','id',default_s,'version',version,
  'pipeline_id',default_p,'name','Not a payment','position',5));
 BEGIN PERFORM crm_sales_execute(l,base||jsonb_build_object('key','sales-test-fake-enrolled','contact_id',cid,'pipeline_id',default_p,'stage_id',default_s));
  RAISE EXCEPTION 'TEST FAILURE default semantic bypassed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE%' THEN RAISE; END IF; END;
 -- Impact, stale-preview rejection, and explicit reassignment.
 response:=crm_sales_execute(l,jsonb_build_object('kind','archive_preview','key','sales-test-preview','entity','stage','id',s2));
 IF response->'impact'->>'opportunities'<>'1' OR response->'impact'->>'blocked'<>'false' OR response->>'preview_key'<>'sales-test-preview' THEN RAISE EXCEPTION 'Impact inaccurate'; END IF;
 SELECT st.version INTO version FROM crm_sales_stages st WHERE id=s2;
 BEGIN PERFORM crm_sales_execute(l,jsonb_build_object('kind','archive_apply','key','sales-test-no-dest','entity','stage','id',s2,'version',version,'preview_key','sales-test-preview'));
  RAISE EXCEPTION 'TEST FAILURE archive lost records';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE%' THEN RAISE; END IF; END;
 PERFORM crm_sales_execute(l,jsonb_build_object('kind','archive_apply','key','sales-test-archive','entity','stage','id',s2,'version',version,'preview_key','sales-test-preview','destination_stage_id',s1));
 IF NOT (SELECT archived FROM crm_sales_stages WHERE id=s2) OR (SELECT stage_id FROM crm_sales_opportunities WHERE id=deal)<>s1 THEN RAISE EXCEPTION 'Archive reassignment failed'; END IF;
 IF (SELECT count(*) FROM crm_sales_opportunities WHERE contact_id=cid)<>2 THEN RAISE EXCEPTION 'Archive deleted deals'; END IF;
 -- Dependency block includes IDs in pinned workflow snapshots and label-based legacy lists.
 PERFORM crm_suite_record(l,'workflow','sales-test-rule',jsonb_build_object('name','Dependency','stage_id',s3,'steps','[]'::jsonb,'published_steps','[]'::jsonb));
 response:=crm_sales_execute(l,jsonb_build_object('kind','archive_preview','key','sales-test-rules','entity','stage','id',s3));
 IF response->'impact'->>'blocked'<>'true' OR (response->'impact'->>'rules')::int<1 THEN RAISE EXCEPTION 'Rule dependency not protected'; END IF;
 response:=crm_sales_execute(l,jsonb_build_object('kind','archive_preview','key','sales-test-default','entity','pipeline','id',default_p));
 IF response->'impact'->>'blocked'<>'true' THEN RAISE EXCEPTION 'Default evaluation archive allowed'; END IF;
 -- A preview is invalid when the same-sized cohort changes revision.
 PERFORM crm_sales_execute(l,jsonb_build_object('kind','archive_preview','key','sales-test-cohort','entity','stage','id',s1));
 SELECT to_jsonb(o)-'id'-'location_id' INTO cmd FROM crm_sales_opportunities o WHERE id=deal2;
 PERFORM crm_sales_execute(l,cmd||jsonb_build_object('kind','opportunity_save','key','sales-test-cohort-edit','id',deal2,'name','Changed cohort TEST'));
 SELECT st.version INTO version FROM crm_sales_stages st WHERE id=s1;
 BEGIN PERFORM crm_sales_execute(l,jsonb_build_object('kind','archive_apply','key','sales-test-cohort-stale','entity','stage','id',s1,
   'version',version,'preview_key','sales-test-cohort','destination_stage_id',s3));
  RAISE EXCEPTION 'TEST FAILURE changed cohort accepted stale preview';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE%' THEN RAISE; END IF; END;
 -- Exact contact/thread identity rejects a conversation from a different contact.
 SELECT x INTO contact FROM jsonb_array_elements(crm_sales_contacts_for(l)) x WHERE jsonb_array_length(x->'threads')>0 LIMIT 1;
 t:=(contact->'threads'->0->>'id')::uuid;
 IF t IS NOT NULL THEN
  BEGIN PERFORM crm_sales_execute(l,base||jsonb_build_object('key','sales-test-wrong-thread','contact_id',cid,'thread_id',t));
   RAISE EXCEPTION 'TEST FAILURE cross-contact thread accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE%' THEN RAISE; END IF; END;
  PERFORM crm_sales_execute(l,base||jsonb_build_object('key','sales-test-linked1','name','Linked one TEST','contact_id',contact->>'id','thread_id',t));
  PERFORM crm_sales_execute(l,base||jsonb_build_object('key','sales-test-linked2','name','Linked two TEST','contact_id',contact->>'id','thread_id',t));
  IF (SELECT count(*) FROM crm_threads WHERE location_id=l)<>threads_count THEN RAISE EXCEPTION 'Repeat deals duplicated threads'; END IF;
 END IF;
 -- Exercise the actual native active-membership observer, with an exact
 -- family/athlete link. Only the mapped evaluation follows that observer.
 f:=gen_random_uuid(); child:=gen_random_uuid(); native_thread:=gen_random_uuid();
 INSERT INTO families(id,tenant_id,primary_location_id) VALUES(f,'10000000-0000-0000-0000-000000000001',l);
 INSERT INTO kids(id,family_id,first_name,last_name) VALUES(child,f,'Native','Sales TEST');
 INSERT INTO crm_threads(id,tenant_id,location_id,phone,family_id,kid_id,data)
 VALUES(native_thread,'10000000-0000-0000-0000-000000000001',l,'+15005550998',f,child,
  '{"parent":"Native Sales TEST","athlete":"Native Sales TEST","stage":"New inquiry","revision":0,"events":[],"nurture":{"status":"paused"}}');
 PERFORM crm_sales_execute(l,base||jsonb_build_object('key','sales-test-native-independent','name','Independent native TEST','contact_id','family:'||f,
  'thread_id',native_thread,'kid_id',child));
 SELECT id INTO independent FROM crm_sales_opportunities WHERE name='Independent native TEST' AND location_id=l;
 INSERT INTO memberships(id,tenant_id,kid_id,status) VALUES(gen_random_uuid(),'10000000-0000-0000-0000-000000000001',child,'active');
 IF (SELECT stage_id FROM crm_sales_opportunities WHERE id=native_thread)<>default_s THEN RAISE EXCEPTION 'Native enrollment did not reach mapped evaluation'; END IF;
 IF (SELECT stage_id FROM crm_sales_opportunities WHERE id=independent)<>s1 THEN RAISE EXCEPTION 'Native enrollment moved unrelated deal'; END IF;
 IF (SELECT status FROM crm_sales_opportunities WHERE id=independent)<>'Open' THEN RAISE EXCEPTION 'Native enrollment changed sales status'; END IF;
 IF NOT EXISTS(SELECT 1 FROM crm_sales_events WHERE opportunity_id=native_thread AND stage_id=default_s AND previous_stage_id IS NOT NULL) THEN RAISE EXCEPTION 'Native event not durably captured'; END IF;
 BEGIN PERFORM crm_sales_execute(l,base||jsonb_build_object('key','sales-test-ineligible','contact_id',cid,'owner_id','90000000-0000-0000-0000-000000000013'));
  RAISE EXCEPTION 'TEST FAILURE corporate owner accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE%' THEN RAISE; END IF; END;
 -- Front desk has sales write, but no configuration authority.
 PERFORM set_config('request.jwt.claims','{"sub":"90000000-0000-0000-0000-000000000011","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}',true);
 PERFORM crm_sales_execute(l,base||jsonb_build_object('key','sales-test-staff','contact_id',cid));
 BEGIN PERFORM crm_sales_execute(l,'{"kind":"pipeline_save","key":"sales-test-staff-denied","name":"No","position":0}');
  RAISE EXCEPTION 'TEST FAILURE staff configured pipeline';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE%' THEN RAISE; END IF; END;
 BEGIN PERFORM crm_sales_snapshot(other_l); RAISE EXCEPTION 'TEST FAILURE location leak';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE%' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claims','{"sub":"90000000-0000-0000-0000-000000000013","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}',true);
 BEGIN PERFORM crm_sales_snapshot(l); RAISE EXCEPTION 'TEST FAILURE corporate private access';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE%' THEN RAISE; END IF; END;
 RAISE NOTICE 'Sales identity, replay, concurrency, semantics, lifecycle, archive and isolation acceptance passed';
END $test$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM * FROM crm_sales_events; RAISE EXCEPTION 'TEST FAILURE direct audit read allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM crm_sales_map_local('20000000-0000-0000-0000-000000000001'); RAISE EXCEPTION 'TEST FAILURE direct mapping allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
