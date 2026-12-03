-- Synthetic-only upgrade. crm-preview.py never connects to shared Supabase.
UPDATE locations SET name='Frisco Academy · Synthetic staging'
WHERE id='20000000-0000-0000-0000-000000000001';
INSERT INTO auth.users(id,raw_user_meta_data) VALUES
 ('90000000-0000-0000-0000-000000000010','{"app_role":"admin","tenant_slug":"one"}'),
 ('90000000-0000-0000-0000-000000000011','{}'),
 ('90000000-0000-0000-0000-000000000012','{}'),
 ('90000000-0000-0000-0000-000000000013','{"app_role":"admin","tenant_slug":"one"}')
ON CONFLICT(id) DO NOTHING;
INSERT INTO coaches(id,user_id,tenant_id,first_name,last_name) VALUES
 ('50000000-0000-0000-0000-000000000011','90000000-0000-0000-0000-000000000011','10000000-0000-0000-0000-000000000001','Staging','Front desk'),
 ('50000000-0000-0000-0000-000000000012','90000000-0000-0000-0000-000000000012','10000000-0000-0000-0000-000000000001','Other location','Front desk')
ON CONFLICT(id) DO NOTHING;
INSERT INTO staff_locations(user_id,location_id)
SELECT u::uuid,l::uuid FROM (VALUES
 ('90000000-0000-0000-0000-000000000010','20000000-0000-0000-0000-000000000001'),
 ('90000000-0000-0000-0000-000000000011','20000000-0000-0000-0000-000000000001'),
 ('90000000-0000-0000-0000-000000000012','20000000-0000-0000-0000-000000000002'),
 ('90000000-0000-0000-0000-000000000013','20000000-0000-0000-0000-000000000001'),
 ('90000000-0000-0000-0000-000000000013','20000000-0000-0000-0000-000000000002')
) x(u,l) WHERE NOT EXISTS(SELECT 1 FROM staff_locations WHERE user_id=u::uuid AND location_id=l::uuid);
INSERT INTO crm_operators(user_id,tenant_id,location_id,access_role,can_export)
SELECT u::uuid,'10000000-0000-0000-0000-000000000001',l::uuid,r,e FROM (VALUES
 ('90000000-0000-0000-0000-000000000010','20000000-0000-0000-0000-000000000001','manager',true),
 ('90000000-0000-0000-0000-000000000011','20000000-0000-0000-0000-000000000001','front_desk',false),
 ('90000000-0000-0000-0000-000000000012','20000000-0000-0000-0000-000000000002','front_desk',false),
 ('90000000-0000-0000-0000-000000000013','20000000-0000-0000-0000-000000000001','corporate',false),
 ('90000000-0000-0000-0000-000000000013','20000000-0000-0000-0000-000000000002','corporate',false)
) x(u,l,r,e) ON CONFLICT(user_id,location_id) DO NOTHING;
CREATE TABLE IF NOT EXISTS crm_staging_accounts(user_id uuid PRIMARY KEY REFERENCES auth.users(id),email text UNIQUE NOT NULL,password_hash text NOT NULL,active boolean NOT NULL DEFAULT true);
CREATE TABLE IF NOT EXISTS crm_staging_sessions(id text PRIMARY KEY,user_id uuid REFERENCES crm_staging_accounts(user_id),expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS crm_staging_attempts(identity_hash text PRIMARY KEY,window_at timestamptz NOT NULL,attempts int NOT NULL);
REVOKE ALL ON crm_staging_accounts,crm_staging_sessions,crm_staging_attempts FROM PUBLIC,anon,authenticated,service_role;
SELECT crm_suite_record('20000000-0000-0000-0000-000000000001','source','staging-native',
 '{"name":"Synthetic website inquiry","kind":"native","enabled":true,"status":"ready","reason":"Isolated form; no contact permission inferred"}')
WHERE NOT EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id='20000000-0000-0000-0000-000000000001' AND kind='source' AND external_key='staging-native');
INSERT INTO crm_pilot_config(location_id,operator_id,staff_handset,approved_numbers,approval,updated_by)
SELECT '20000000-0000-0000-0000-000000000001','90000000-0000-0000-0000-000000000011','+15005550115',
 ARRAY['+15005550006','+15005550101','+15005550102','+15005550115','+15005550120','+15005550121','+15005550122'],
 'Synthetic isolated fixtures only; NOT authorization for real transport','90000000-0000-0000-0000-000000000010'
WHERE current_setting('crm.fixture_profile',true)='staging'
ON CONFLICT(location_id) DO NOTHING;
-- Editable templates ship as drafts, not published journeys or live approval.
SELECT crm_suite_record('20000000-0000-0000-0000-000000000001','workflow','starter:'||slug,
 jsonb_build_object('name',name,'trigger',event,'version',1,'status','draft','pause_new',true,'pause_outbound',true,
 'authority','draft','approved_sms',false,'reentry','never','published_steps','[]'::jsonb,
 'steps',jsonb_build_array(jsonb_build_object('id','review','type','draft','text',wording),jsonb_build_object('id','finish','type','exit'))))
FROM (VALUES
 ('inquiry','New inquiry','lead_created','Thanks for your interest. A staff member can help find an eligible evaluation opening.'),
 ('no-show','Evaluation no-show recovery','stage_changed','Would you like staff to review another evaluation time?'),
 ('camp','Seasonal camp interest','tag_changed','Staff can review your camp interest. Dates, availability and offers require confirmation.')
) x(slug,name,event,wording)
WHERE NOT EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id='20000000-0000-0000-0000-000000000001' AND kind='workflow' AND external_key='starter:'||slug);
SELECT crm_suite_record('20000000-0000-0000-0000-000000000001','source','meta:91000:91010',
 '{"name":"Signed Meta adapter rehearsal","kind":"meta","page_id":"91000","form_id":"91010","enabled":true,"status":"test-adapter",
 "reason":"Isolated fixture only; no Graph API retrieval or live Meta verification","approved_test_lead_ids":["910001"],
 "fixture_lead":{"field_data":[{"name":"full_name","values":["Synthetic Meta Guardian"]},{"name":"phone_number","values":["+15005550121"]},
 {"name":"athlete_name","values":["Synthetic Meta Athlete"]},{"name":"athlete_age","values":["11"]},{"name":"program","values":["Evaluation"]}]}}')
WHERE NOT EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id='20000000-0000-0000-0000-000000000001' AND kind='source' AND external_key='meta:91000:91010');
