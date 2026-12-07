-- Rollback-only acceptance against the private rehearsal, never a shared target.
BEGIN;
INSERT INTO auth.users(id,raw_user_meta_data) VALUES('97000000-0000-0000-0000-000000000001',
 jsonb_build_object('app_role','owner','tenant_slug',(SELECT slug FROM tenants WHERE id='10000000-0000-0000-0000-000000000001')));
INSERT INTO staff_locations(user_id,location_id) VALUES('97000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001');
SELECT set_config('request.jwt.claims','{"sub":"97000000-0000-0000-0000-000000000001","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"owner","role":"authenticated"}',true);
CREATE FUNCTION pg_temp.expect_failure(statement text,pattern text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE failed boolean:=false;
BEGIN
 BEGIN EXECUTE statement;
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM !~* pattern THEN RAISE EXCEPTION 'Unexpected failure: % (expected %)',SQLERRM,pattern; END IF;
  failed:=true;
 END;
 IF NOT failed THEN RAISE EXCEPTION 'Expected rejection: %',statement; END IF;
END $$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE l uuid:='20000000-0000-0000-0000-000000000001'; d uuid:='97000000-0000-0000-0000-000000000002';
 folder uuid:='97000000-0000-0000-0000-000000000003'; opt uuid:='97000000-0000-0000-0000-000000000004';
 c text; opp text; s jsonb; data jsonb; rev bigint; result jsonb; typ text; val jsonb; n int:=10;
 rule jsonb; filters jsonb;
BEGIN
 SELECT x->>'id' INTO c FROM jsonb_array_elements(crm_contacts_snapshot(l)->'contacts') x LIMIT 1;
 SELECT x->>'id' INTO opp FROM jsonb_array_elements(crm_suite_snapshot(l)->'opportunities') x LIMIT 1;
 IF c IS NULL OR opp IS NULL THEN RAISE EXCEPTION 'Private fixture requires contact and existing opportunity'; END IF;
 PERFORM crm_custom_execute(l,jsonb_build_object('kind','folder_save','id',folder,'version',0,'data',jsonb_build_object('label','Test folder','order',0,'archived',false)));
 FOR typ,val IN SELECT * FROM (VALUES ('short_text','""'::jsonb),('long_text','"Long\ntext"'::jsonb),('number','0'::jsonb),
  ('date','"2028-02-29"'::jsonb),('boolean','false'::jsonb),('email','"test@example.test"'::jsonb),
  ('phone','"+15005550101"'::jsonb),('url','"https://example.test/book"'::jsonb),
  ('single_select',to_jsonb(opt::text)),('multi_select',jsonb_build_array(opt))) t LOOP
  d:=('97000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid; n:=n+1;
  data:=jsonb_build_object('key','test_'||typ,'label',typ,'scope','contact','type',typ,'folder_id',folder,'order',0,'archived',false,
    'options',CASE WHEN typ LIKE '%select' THEN jsonb_build_array(jsonb_build_object('id',opt,'label','Morning','archived',false)) ELSE '[]'::jsonb END);
  PERFORM crm_custom_execute(l,jsonb_build_object('kind','definition_save','id',d,'version',0,'data',data));
  s:=crm_custom_execute(l,jsonb_build_object('kind','value_save','definition_id',d,'subject_id',c,'version',0,'value',val));
  SELECT (x->>'version')::bigint INTO rev FROM jsonb_array_elements(s->'values') x WHERE x->>'definition_id'=d::text;
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'values') x WHERE x->>'definition_id'=d::text AND x->'value'=val)
   THEN RAISE EXCEPTION 'Lost typed value %',typ; END IF;
  PERFORM pg_temp.expect_failure(format('SELECT crm_custom_execute(%L,%L)',l,
   jsonb_build_object('kind','value_save','definition_id',d,'subject_id',c,'version',0,'value',val)),'changed');
  IF typ='number' THEN
   PERFORM pg_temp.expect_failure(format('SELECT crm_custom_execute(%L,%L)',l,
    jsonb_build_object('kind','value_save','definition_id',d,'subject_id',c,'version',rev,'value','not a number')),'number');
   rule:=jsonb_build_object('id','r','field','custom:'||d,'op','eq','value','0');
   filters:=jsonb_build_object('segment','all','sort','recent','advanced',jsonb_build_object('version',1,'join','AND','tagScope','contact','tagMode','any','tagIds','[]'::jsonb,
    'groups',jsonb_build_array(jsonb_build_object('id','g','join','AND','rules',jsonb_build_array(rule)))));
   s:=crm_contacts_execute(l,jsonb_build_object('kind','list_save','id','97000000-0000-0000-0000-000000000090','version',0,'name','Typed acceptance','scope','private','filters',filters));
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'lists') x WHERE x->'filters'=filters) THEN RAISE EXCEPTION 'Saved list lost stable reference'; END IF;
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'contacts') x,LATERAL jsonb_array_elements(x->'custom_values') v
     WHERE x->>'id'=c AND v->>'definition_id'=d::text AND v->'value'='0') THEN RAISE EXCEPTION 'Contacts did not reload typed values'; END IF;
  END IF;
  PERFORM pg_temp.expect_failure(format('SELECT crm_custom_execute(%L,%L)',l,
   jsonb_build_object('kind','definition_save','id',d,'version',1,'data',data||'{"archived":true}')),'dependencies');
  data:=data||'{"label":"Renamed field"}';
  PERFORM crm_custom_execute(l,jsonb_build_object('kind','definition_save','id',d,'version',1,'data',data));
  PERFORM pg_temp.expect_failure(format('SELECT crm_custom_execute(%L,%L)',l,
   jsonb_build_object('kind','definition_save','id',d,'version',2,'data',data||'{"key":"changed_key"}')),'immutable');
  IF typ='single_select' THEN
   PERFORM crm_custom_execute(l,jsonb_build_object('kind','definition_save','id',d,'version',2,'data',
    jsonb_set(data,'{options,0,archived}','true')));
   s:=crm_custom_snapshot(l,'contact',c);
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'values') x WHERE x->>'definition_id'=d::text AND x->'value'=val)
    THEN RAISE EXCEPTION 'Archival erased historical selection'; END IF;
   PERFORM pg_temp.expect_failure(format('SELECT crm_custom_execute(%L,%L)',l,
    jsonb_build_object('kind','value_save','definition_id',d,'subject_id',c,'version',rev,'value',val)),'archived option');
  END IF;
 END LOOP;
 -- Opportunity scope uses SuiteOpportunity.id (currently the thread UUID),
 -- never a newly invented opportunity or its metadata record UUID.
 d:='97000000-0000-0000-0000-000000000080';
 data:=jsonb_build_object('key','test_opportunity','label','Target','scope','opportunity','type','number','folder_id',NULL,'order',0,'options','[]'::jsonb,'archived',false);
 PERFORM crm_custom_execute(l,jsonb_build_object('kind','definition_save','id',d,'version',0,'data',data));
 s:=crm_custom_execute(l,jsonb_build_object('kind','value_save','definition_id',d,'subject_id',opp,'version',0,'value',0));
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'values') x WHERE x->>'subject_id'=opp AND x->'value'='0') THEN RAISE EXCEPTION 'Opportunity value lost'; END IF;
 SELECT (x->>'version')::bigint INTO rev FROM jsonb_array_elements(s->'values') x WHERE x->>'definition_id'=d::text;
 s:=crm_custom_execute(l,jsonb_build_object('kind','value_save','definition_id',d,'subject_id',opp,'version',rev,'unset',true));
 IF jsonb_array_length(s->'values')<>0 THEN RAISE EXCEPTION 'Unset still returned as a value'; END IF;
 PERFORM pg_temp.expect_failure(format('SELECT crm_custom_execute(%L,%L)',l,
  jsonb_build_object('kind','value_save','definition_id',d,'subject_id',opp,'version',rev,'value',1)),'changed');
 PERFORM pg_temp.expect_failure(format('SELECT crm_custom_snapshot(%L,%L,%L)',l,'contact','thread:97000000-0000-0000-0000-000000000099'),'not available');
 PERFORM pg_temp.expect_failure(format('SELECT crm_custom_snapshot(%L)', '20000000-0000-0000-0000-000000000002'),'not authorized');
 PERFORM pg_temp.expect_failure(format('SELECT crm_custom_execute(%L,%L)',l,
  jsonb_build_object('kind','folder_save','id',folder,'version',1,'data',jsonb_build_object('label','Folder','order',0,'archived',true))),'Move active');
 -- A reusable location value is content and follows the same typed persistence.
 d:='97000000-0000-0000-0000-000000000081';
 data:=data||'{"key":"booking_link","label":"Booking link","scope":"location","type":"url"}';
 PERFORM crm_custom_execute(l,jsonb_build_object('kind','definition_save','id',d,'version',0,'data',data));
 s:=crm_custom_execute(l,jsonb_build_object('kind','value_save','definition_id',d,'subject_id',l,'version',0,'value','https://example.test/book'));
 IF jsonb_array_length(s->'values')<>1 THEN RAISE EXCEPTION 'Location values missing or subject data leaked'; END IF;
 PERFORM pg_temp.expect_failure(format('SELECT crm_custom_execute(%L,%L)',l,
  jsonb_build_object('kind','definition_save','id','97000000-0000-0000-0000-000000000082','version',0,'data',data||'{"key":"api_key"}')),'credentials');
END $$;
-- Staff reads/individual values are distinct from catalog management.
RESET ROLE;
UPDATE auth.users SET raw_user_meta_data=raw_user_meta_data||'{"app_role":"coach"}' WHERE id='97000000-0000-0000-0000-000000000001';
INSERT INTO crm_operators(tenant_id,location_id,user_id,access_role) VALUES(
 '10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','97000000-0000-0000-0000-000000000001','front_desk');
SELECT set_config('request.jwt.claims','{"sub":"97000000-0000-0000-0000-000000000001","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT crm_custom_snapshot('20000000-0000-0000-0000-000000000001')->'manage' = 'false'::jsonb AS staff_not_manager;
SELECT pg_temp.expect_failure($q$SELECT crm_custom_execute('20000000-0000-0000-0000-000000000001',
 '{"kind":"folder_save","id":"97000000-0000-0000-0000-000000000099","version":0,"data":{"label":"Forbidden","order":0,"archived":false}}')$q$,'Manager permission');
SELECT pg_temp.expect_failure('SELECT * FROM crm_custom_history','permission denied');
RESET ROLE;
CREATE TEMP TABLE crm_custom_wording_test(body text,subject text,status text);
CREATE TRIGGER custom_wording_test BEFORE INSERT OR UPDATE ON crm_custom_wording_test
 FOR EACH ROW EXECUTE FUNCTION crm_custom_outbound_wording();
SELECT pg_temp.expect_failure($q$INSERT INTO crm_custom_wording_test VALUES('{{custom.missing}}','','queued')$q$,'Unresolved merge');
SELECT pg_temp.expect_failure($q$INSERT INTO crm_custom_wording_test VALUES('Hello','{{custom.missing}}','attempting')$q$,'Unresolved merge');
INSERT INTO crm_custom_wording_test VALUES('Inbound {{literal}}','','received'),('Resolved 0 false','','queued');
DO $$ BEGIN
 IF (SELECT count(*) FROM crm_custom_history WHERE actor='97000000-0000-0000-0000-000000000001')<25 THEN RAISE EXCEPTION 'Audit history missing'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS custom data persistence, types, conflicts, scopes, archival, lists and history';
