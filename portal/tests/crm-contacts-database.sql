-- Run only on the isolated staging fixture. Every test write rolls back.
BEGIN;
SET LOCAL request.jwt.claims='{"sub":"90000000-0000-0000-0000-000000000011","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$ <<checks>>
DECLARE l uuid:='20000000-0000-0000-0000-000000000001'; id uuid:=gen_random_uuid(); s jsonb; v jsonb;
 created uuid:=gen_random_uuid(); creation jsonb;
BEGIN
 s:=crm_contacts_execute(l,jsonb_build_object('kind','list_save','id',id,'name','Contacts rollback-only test','filters','{"segment":"package","plan":"Test plan","sort":"name"}'::jsonb));
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'lists') x WHERE x->>'id'=id::text AND x->'filters'->>'plan'='Test plan') THEN RAISE EXCEPTION 'Saved filter not returned'; END IF;
 s:=crm_contacts_snapshot(l);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'lists') x WHERE x->>'id'=id::text) THEN RAISE EXCEPTION 'Saved filter did not persist across reads'; END IF;
 PERFORM crm_contacts_execute(l,jsonb_build_object('kind','list_save','id',id,'version',1,'name','Contacts rollback-only renamed','filters','{"segment":"autopay","sort":"recent"}'::jsonb));
 BEGIN
  PERFORM crm_contacts_execute(l,jsonb_build_object('kind','list_save','id',id,'version',1,'name','Stale overwrite','filters','{}'::jsonb));
  RAISE EXCEPTION 'TEST FAILURE: stale saved filter accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 BEGIN
  PERFORM crm_contacts_execute(l,jsonb_build_object('kind','list_save','id',gen_random_uuid(),'name','Invalid fields','filters','{"untrusted":"value"}'::jsonb));
  RAISE EXCEPTION 'TEST FAILURE: invalid filter accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 -- A different authorized staff login cannot see or mutate this user's list.
 PERFORM set_config('request.jwt.claims','{"sub":"90000000-0000-0000-0000-000000000010","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}',true);
 s:=crm_contacts_snapshot(l);
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(s->'lists') x WHERE x->>'id'=id::text) THEN RAISE EXCEPTION 'Other user list leaked'; END IF;
 IF EXISTS(SELECT 1 FROM crm_contact_lists x WHERE x.id=checks.id) THEN RAISE EXCEPTION 'Saved list RLS leaked'; END IF;
 BEGIN
  PERFORM crm_contacts_execute(l,jsonb_build_object('kind','list_delete','id',id,'version',2));
  RAISE EXCEPTION 'TEST FAILURE: other user deletion accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 -- Wrong location, wrong tenant and corporate context all fail closed.
 BEGIN
  PERFORM crm_contacts_snapshot('20000000-0000-0000-0000-000000000002');
  RAISE EXCEPTION 'TEST FAILURE: cross-location read accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claims','{"sub":"90000000-0000-0000-0000-000000000011","tenant_id":"10000000-0000-0000-0000-000000000002","app_role":"coach","role":"authenticated"}',true);
 BEGIN
  PERFORM crm_contacts_snapshot(l); RAISE EXCEPTION 'TEST FAILURE: cross-tenant read accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claims','{"sub":"90000000-0000-0000-0000-000000000013","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}',true);
 BEGIN
  PERFORM crm_contacts_snapshot(l); RAISE EXCEPTION 'TEST FAILURE: corporate read accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claims','{"sub":"90000000-0000-0000-0000-000000000011","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}',true);
 creation:=jsonb_build_object('kind','contact_create','id',created,'name','Contact without athlete','phone','+15005550992','email','contact@example.test','source','Manual');
 PERFORM crm_contacts_execute(l,creation);
 v:=crm_workspace_profile(l,'thread:'||created::text)->'contact';
 IF v IS NULL THEN RAISE EXCEPTION 'Expected existing synthetic contacts'; END IF;
 PERFORM crm_workspace_execute(l,jsonb_build_object('kind','profile_save','contact_id',v->>'id','version',v->'version',
  'data',jsonb_build_object('name','Rollback-only contact name','email',v->>'email','phone',v->>'phone',
   'timezone','America/Chicago','note','Rollback-only profile','source','','owner','')));
 s:=crm_contacts_snapshot(l);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'contacts') x WHERE x->>'id'=v->>'id' AND x->>'name'='Rollback-only contact name' AND x->>'phone'=v->>'phone') THEN RAISE EXCEPTION 'Profile edit changed identity or did not persist'; END IF;
 BEGIN
  PERFORM crm_contacts_execute(l,jsonb_build_object('kind','contact_save','contact_id',v->>'id','version',0,'data','{"name":"Hijack","phone":"+15005550199"}'::jsonb));
  RAISE EXCEPTION 'TEST FAILURE: profile routing overwrite accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 PERFORM crm_contacts_execute(l,jsonb_build_object('kind','list_delete','id',id,'version',2));
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(crm_contacts_snapshot(l)->'lists') x WHERE x->>'id'=id::text) THEN RAISE EXCEPTION 'Saved filter was not deleted'; END IF;
 creation:=jsonb_build_object('kind','contact_create','id',created,'name','Contact without athlete','phone','+15005550992','email','contact@example.test','source','Manual');
 PERFORM crm_contacts_execute(l,creation);
 PERFORM crm_contacts_execute(l,creation);
 s:=crm_contacts_snapshot(l);
 IF (SELECT count(*) FROM jsonb_array_elements(s->'contacts') x WHERE x->>'id'='thread:'||created::text)<>1 THEN RAISE EXCEPTION 'Contact creation retry duplicated contact'; END IF;
END $test$;
RESET ROLE;
DO $test$
BEGIN
 IF EXISTS(SELECT 1 FROM crm_threads t WHERE t.phone='+15005550992'
  AND (t.family_id IS NOT NULL OR t.kid_id IS NOT NULL OR (t.data->>'consent')::boolean OR (t.data->>'verified')::boolean OR t.data->'nurture'->>'status'<>'paused'))
  THEN RAISE EXCEPTION 'Contact-only create inferred identity, permission or enabled workflow'; END IF;
 IF EXISTS(SELECT 1 FROM crm_outbox o JOIN crm_threads t ON t.id=o.thread_id WHERE t.phone='+15005550992') THEN RAISE EXCEPTION 'Contact create queued outreach'; END IF;
END $test$;
-- Verify sibling rollup uses exact family keys and never a shared phone.
DO $test$
DECLARE f uuid:=gen_random_uuid(); k1 uuid:=gen_random_uuid(); k2 uuid:=gen_random_uuid();
 t1 uuid:=gen_random_uuid(); t2 uuid:=gen_random_uuid(); t3 uuid:=gen_random_uuid(); s jsonb; c jsonb;
BEGIN
 INSERT INTO families(id,tenant_id,primary_location_id) VALUES(f,'10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001');
 INSERT INTO kids(id,family_id,first_name,last_name) VALUES(k1,f,'Synthetic','Sibling one'),(k2,f,'Synthetic','Sibling two');
 INSERT INTO crm_threads(id,tenant_id,location_id,phone,family_id,kid_id,data)
 VALUES(t1,'10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','+15005550991',f,k1,'{"parent":"Synthetic family","athlete":"Sibling one","stage":"New inquiry","revision":0}'),
 (t2,'10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','+15005550991',f,k2,'{"parent":"Synthetic family","athlete":"Sibling two","stage":"New inquiry","revision":0}'),
 (t3,'10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','+15005550991',NULL,NULL,'{"parent":"Unresolved synthetic family","athlete":"Unresolved","stage":"New inquiry","revision":0}');
 s:=crm_contacts_snapshot('20000000-0000-0000-0000-000000000001');
 SELECT x INTO c FROM jsonb_array_elements(s->'contacts') x WHERE x->>'id'='family:'||f::text;
 IF jsonb_array_length(c->'athletes')<>2 OR jsonb_array_length(c->'opportunities')<>2 THEN RAISE EXCEPTION 'Siblings not grouped by exact family'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'contacts') x WHERE x->>'id'='thread:'||t3::text AND x->>'family_id' IS NULL) THEN RAISE EXCEPTION 'Unlinked shared phone incorrectly merged'; END IF;
END $test$;
ROLLBACK;
\echo 'PASS: saved-list persistence, isolation, RLS, conflicts, profile safety and exact sibling identity; all test writes rolled back.'
