\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ;
DO $test$
DECLARE f uuid:=gen_random_uuid(); kid1 uuid:=gen_random_uuid(); kid2 uuid:=gen_random_uuid();
BEGIN
 PERFORM set_config('crm.test_family',f::text,true);
 PERFORM set_config('crm.test_kid',kid1::text,true);
 PERFORM set_config('crm.test_shared',gen_random_uuid()::text,true);
 PERFORM set_config('crm.test_private',gen_random_uuid()::text,true);
 INSERT INTO families(id,tenant_id,primary_location_id) VALUES(f,'10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001');
 INSERT INTO kids(id,family_id,first_name,last_name) VALUES(kid1,f,'Rollback','Athlete one'),(kid2,f,'Rollback','Athlete two');
 INSERT INTO crm_threads(tenant_id,location_id,phone,family_id,kid_id,data)
 SELECT '10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','+15005550993',f,kid,
  jsonb_build_object('parent','Rollback-only tag family','stage','New inquiry','consent',false,'revision',0,
   'events',jsonb_build_array(crm_event('inbound','staff','Synthetic rollback-only event','received',true)),
   'nurture',jsonb_build_object('status','paused'))
 FROM unnest(ARRAY[kid1,kid2]) kid;
END $test$;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims='{"sub":"90000000-0000-0000-0000-000000000010","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}';
DO $test$
DECLARE l uuid:='20000000-0000-0000-0000-000000000001'; f uuid:=current_setting('crm.test_family')::uuid;
 kid uuid:=current_setting('crm.test_kid')::uuid; tag uuid; athlete_tag uuid; s jsonb; c jsonb; cmd jsonb;
 rules jsonb:='{"segment":"all","sort":"recent","advanced":{"version":1,"join":"AND","groups":[{"id":"dates","join":"AND","rules":[{"id":"created","field":"created","op":"before","value":"2027-01-01"}]}],"tagScope":"contact","tagMode":"any","tagIds":[]}}';
BEGIN
 s:=crm_contacts_snapshot(l);
 IF NOT (s->'permissions'->>'manage_tags')::boolean THEN RAISE EXCEPTION 'Expected manager tag permission'; END IF;
 PERFORM crm_contacts_execute(l,jsonb_build_object('kind','tag_define','key','rollback-family-tag','entity','family','name','rollback-household-'||f));
 PERFORM crm_contacts_execute(l,jsonb_build_object('kind','tag_define','key','rollback-athlete-tag','entity','athlete','name','rollback-athlete-'||f));
 s:=crm_contacts_snapshot(l);
 SELECT (t->>'id')::uuid INTO tag FROM jsonb_array_elements(s->'tags') t WHERE t->>'name'='rollback-household-'||f;
 SELECT (t->>'id')::uuid INTO athlete_tag FROM jsonb_array_elements(s->'tags') t WHERE t->>'name'='rollback-athlete-'||f;
 IF tag IS NULL OR athlete_tag IS NULL THEN RAISE EXCEPTION 'Tags were not persisted'; END IF;
 PERFORM set_config('crm.test_tag',tag::text,true);
 cmd:=jsonb_build_object('kind','tag_update','key','rollback-label-add','operation','add','tag_id',tag,
  'targets',jsonb_build_array(jsonb_build_object('contact_id','family:'||f)));
 PERFORM crm_contacts_execute(l,cmd); PERFORM crm_contacts_execute(l,cmd);
 PERFORM crm_contacts_execute(l,jsonb_build_object('kind','tag_update','key','rollback-athlete-add','operation','add','tag_id',athlete_tag,
  'targets',jsonb_build_array(jsonb_build_object('contact_id','family:'||f,'athlete_id',kid))));
 s:=crm_contacts_snapshot(l);
 SELECT x INTO c FROM jsonb_array_elements(s->'contacts') x WHERE x->>'id'='family:'||f;
 IF jsonb_array_length(c->'tags')<>1 THEN RAISE EXCEPTION 'Tag retry duplicated assignment'; END IF;
 IF c->>'created_at' IS NULL OR c->>'updated_at' IS NULL OR c->>'last_activity_at' IS NULL THEN RAISE EXCEPTION 'Known CRM dates were missing'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(c->'athletes') a WHERE a->>'id'=kid::text AND jsonb_array_length(a->'tags')=1)
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(c->'athletes') a WHERE a->>'id'<>kid::text AND jsonb_array_length(a->'tags')<>0)
  THEN RAISE EXCEPTION 'Athlete tag leaked to a sibling'; END IF;
 BEGIN
  PERFORM crm_contacts_execute(l,jsonb_build_object('kind','tag_update','key','rollback-atomic-remove','operation','remove','tag_id',tag,
   'targets',jsonb_build_array(jsonb_build_object('contact_id','family:'||f),jsonb_build_object('contact_id','family:'||gen_random_uuid()))));
  RAISE EXCEPTION 'TEST FAILURE: partial invalid bulk accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 s:=crm_contacts_snapshot(l);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'contacts') x WHERE x->>'id'='family:'||f AND jsonb_array_length(x->'tags')=1)
  THEN RAISE EXCEPTION 'Invalid bulk partially changed labels'; END IF;
 PERFORM crm_contacts_execute(l,jsonb_build_object('kind','list_save','id',current_setting('crm.test_shared'),
  'name','Rollback shared list','version',0,'scope','location','filters',rules));
 PERFORM crm_contacts_execute(l,jsonb_build_object('kind','list_save','id',current_setting('crm.test_private'),
  'name','Rollback private list','version',0,'scope','private','filters',rules));
 BEGIN
  PERFORM crm_contacts_execute(l,jsonb_build_object('kind','list_save','id',gen_random_uuid(),'name','Invalid rule',
   'filters',jsonb_set(rules,'{advanced,groups,0,rules,0,field}','"send_sms"')));
  RAISE EXCEPTION 'TEST FAILURE: invalid rule accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 BEGIN
  PERFORM crm_contacts_execute(l,jsonb_build_object('kind','filter_preview','filters',jsonb_set(rules,'{advanced,groups,0,rules,0,op}','"execute"')));
  RAISE EXCEPTION 'TEST FAILURE: invalid comparison accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
END $test$;
SET LOCAL request.jwt.claims='{"sub":"90000000-0000-0000-0000-000000000011","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}';
DO $test$
DECLARE l uuid:='20000000-0000-0000-0000-000000000001'; s jsonb:=crm_contacts_snapshot(l); found_list jsonb;
BEGIN
 SELECT x INTO found_list FROM jsonb_array_elements(s->'lists') x WHERE x->>'id'=current_setting('crm.test_shared');
 IF found_list IS NULL OR (found_list->>'can_edit')::boolean THEN RAISE EXCEPTION 'Shared list visibility or staff edit permissions incorrect'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(s->'lists') x WHERE x->>'id'=current_setting('crm.test_private'))
  OR EXISTS(SELECT 1 FROM crm_contact_lists WHERE id=current_setting('crm.test_private')::uuid) THEN RAISE EXCEPTION 'Private list leaked to another login'; END IF;
 BEGIN
  PERFORM crm_contacts_execute(l,jsonb_build_object('kind','list_delete','id',current_setting('crm.test_shared'),'version',1));
  RAISE EXCEPTION 'TEST FAILURE: staff deleted shared list';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 BEGIN
  PERFORM crm_contacts_execute(l,jsonb_build_object('kind','tag_define','key','rollback-staff-define','name','Unauthorized','entity','family'));
  RAISE EXCEPTION 'TEST FAILURE: staff created tag definition';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 PERFORM crm_contacts_execute(l,jsonb_build_object('kind','tag_update','key','rollback-staff-remove','operation','remove','tag_id',current_setting('crm.test_tag'),
  'targets',jsonb_build_array(jsonb_build_object('contact_id','family:'||current_setting('crm.test_family')))));
 s:=crm_contacts_snapshot(l);
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(s->'contacts') x WHERE x->>'id'='family:'||current_setting('crm.test_family') AND jsonb_array_length(x->'tags')<>0)
  THEN RAISE EXCEPTION 'Staff individual tag removal did not persist'; END IF;
END $test$;
RESET ROLE;
DO $test$
DECLARE f uuid:=current_setting('crm.test_family')::uuid;
BEGIN
 IF (SELECT count(*) FROM crm_actions WHERE key='contacts:rollback-label-add')<>1 THEN RAISE EXCEPTION 'Retry duplicated audit action'; END IF;
 IF EXISTS(SELECT 1 FROM crm_outbox o JOIN crm_threads t ON t.id=o.thread_id WHERE t.family_id=f)
  OR EXISTS(SELECT 1 FROM crm_suite_records r JOIN crm_threads t ON r.data->>'thread_id'=t.id::text WHERE t.family_id=f AND r.kind='run')
  OR EXISTS(SELECT 1 FROM crm_threads WHERE family_id=f AND (data->>'consent'<>'false' OR data->'nurture'->>'status'<>'paused'))
  THEN RAISE EXCEPTION 'Manual label or list action changed outreach state'; END IF;
END $test$;
ROLLBACK;
\echo 'PASS: scoped tags, idempotent audit, real dates, shared/private lists, validation and no outreach; all writes rolled back.'
