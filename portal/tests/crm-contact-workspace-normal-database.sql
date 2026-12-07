-- Run inside the private runner's rollback transaction, with actual lifecycle DDL.
DO $test$
DECLARE l uuid:='20000000-0000-0000-0000-000000000001'; tenant uuid:='10000000-0000-0000-0000-000000000001';
 tid uuid:=gen_random_uuid(); aid uuid:=gen_random_uuid(); cid text; w jsonb; d jsonb;
BEGIN
 INSERT INTO crm_threads(id,tenant_id,location_id,phone,data) VALUES(tid,tenant,l,'+15005550961',
  '{"parent":"Rollback normal recipient","email":"normal-workspace@example.test","recipient_timezone":"America/Chicago",
   "revision":0,"consent":true,"voice_consent":true,"verified":true,"hold":null,"events":[],"stage":"New inquiry"}');
 INSERT INTO crm_messaging_channels(location_id,tenant_id,channel,generation,sender)
  VALUES(l,tenant,'sms','synthetic-rollback','+15005550960') ON CONFLICT DO NOTHING;
 INSERT INTO crm_messaging_attempts(id,tenant_id,location_id,channel,generation,lifecycle_revision,thread_id,
  actor_id,mode,endpoint,fingerprint,body,sender,status)
 VALUES(aid,tenant,l,'sms','synthetic-rollback',1,tid,'90000000-0000-0000-0000-000000000010',
  'test','+15005550961','synthetic-only','Never sent; rollback-only','+15005550960','queued');
 PERFORM set_config('request.jwt.claims','{"sub":"90000000-0000-0000-0000-000000000010","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}',true);
 cid:='thread:'||tid; w:=crm_workspace_profile(l,cid);
 d:=jsonb_build_object('name','Rollback corrected','email','normal-workspace@example.test','phone','+15005550962',
  'timezone','America/Chicago','source','','owner','','note','');
 w:=crm_workspace_execute(l,jsonb_build_object('kind','profile_save','contact_id',cid,'version',w#>'{contact,version}',
  'data',d,'acknowledge_destination_change',true));
 IF (SELECT status FROM crm_messaging_attempts WHERE id=aid)<>'failed'
  OR (SELECT endpoint FROM crm_messaging_attempts WHERE id=aid)<>'+15005550961'
  THEN RAISE EXCEPTION 'Normal queued attempt was redirected'; END IF;
 BEGIN
  UPDATE crm_messaging_attempts SET endpoint='+15005550962' WHERE id=aid;
  RAISE EXCEPTION 'TEST FAILURE: historical attempt address changed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 IF crm_reply_identity_allowed((SELECT data FROM crm_threads WHERE id=tid)) THEN RAISE EXCEPTION 'Old guardian fact authorized new recipient'; END IF;
 w:=crm_workspace_execute(l,jsonb_build_object('kind','recipient_review','contact_id',cid,'version',w#>'{contact,version}',
  'confirmed',true,'reason','Documented permission review in rollback-only test'));
 UPDATE crm_messaging_attempts SET status='attempting' WHERE id=aid AND false; -- Never dispatch.
 -- An uncertain provider result cannot be fixed by simply changing the phone.
 UPDATE crm_messaging_attempts SET status='unknown' WHERE id=aid;
 BEGIN
  PERFORM crm_workspace_execute(l,jsonb_build_object('kind','profile_save','contact_id',cid,'version',w#>'{contact,version}',
   'data',d||'{"phone":"+15005550963"}','acknowledge_destination_change',true));
  RAISE EXCEPTION 'TEST FAILURE: unknown attempt allowed recipient correction';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 IF (SELECT phone FROM crm_threads WHERE id=tid)<>'+15005550962' THEN RAISE EXCEPTION 'Failed correction mutated recipient'; END IF;
END $test$;
