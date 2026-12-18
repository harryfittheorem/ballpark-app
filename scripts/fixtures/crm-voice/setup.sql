BEGIN;
CREATE OR REPLACE FUNCTION crm_voice_admin(p_tenant uuid,p_actor uuid,p_role text,p_location uuid,p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE cfg crm_voice_config%ROWTYPE;
BEGIN
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'role','authenticated','app_role',p_role,'tenant_id',p_tenant)::text,true);
 IF NOT COALESCE(crm_can_access(p_tenant,p_location),false) OR NOT crm_suite_manager(p_location)
  THEN RAISE EXCEPTION 'Location manager not authorized'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-voice-setup:'||p_location::text,0));
 SELECT * INTO cfg FROM crm_voice_config WHERE location_id=p_location FOR UPDATE;
 IF p_action='begin' THEN
  IF cfg.state IN ('preparing','unknown') THEN RAISE EXCEPTION 'Provisioning outcome uncertain; reconcile existing resources before trying again'; END IF;
  IF cfg.state='ready' THEN RETURN to_jsonb(cfg); END IF;
  INSERT INTO crm_voice_config(location_id,tenant_id,state,updated_by) VALUES(p_location,p_tenant,'preparing',p_actor)
   ON CONFLICT(location_id) DO UPDATE SET state='preparing',updated_by=p_actor,updated_at=now() RETURNING * INTO cfg;
 ELSIF p_action='finish' THEN
  IF cfg.state<>'preparing' THEN RAISE EXCEPTION 'No setup operation is pending'; END IF;
  IF p_data->>'state'='ready' AND (
   p_data->>'application_sid'!~'^AP[0-9a-fA-F]{32}$' OR p_data->>'key_sid'!~'^SK[0-9a-fA-F]{32}$' OR
    p_data->>'encrypted_credentials'!~'^v1\.' OR COALESCE(p_data->>'media_origin','')!~'^https://[^/]+$') THEN RAISE EXCEPTION 'Protected voice credentials and verified media origin required'; END IF;
  UPDATE crm_voice_config SET state=CASE WHEN p_data->>'state' IN ('ready','failed','unknown') THEN p_data->>'state' ELSE 'unknown' END,
   application_sid=COALESCE(p_data->>'application_sid',application_sid),key_sid=COALESCE(p_data->>'key_sid',key_sid),
    encrypted_credentials=COALESCE(p_data->>'encrypted_credentials',encrypted_credentials),
    media_origin=COALESCE(p_data->>'media_origin',media_origin),enabled=p_data->>'state'='ready',updated_at=now()
   WHERE location_id=p_location RETURNING * INTO cfg;
   IF p_data->>'account_sid' IS NOT NULL THEN
    PERFORM public.crm_sync_location_twilio(p_location,p_tenant,p_data->>'account_sid',NULLIF(p_data->>'sender',''),NULLIF(p_data->>'webhook_url',''));
   END IF;
  ELSIF p_action='verify_origin' THEN
   IF cfg.state<>'ready' OR COALESCE(p_data->>'media_origin','')!~'^https://[^/]+$'
    OR (cfg.media_origin IS NOT NULL AND cfg.media_origin IS DISTINCT FROM p_data->>'media_origin')
    THEN RAISE EXCEPTION 'Existing voice application must be reconciled for this environment'; END IF;
   UPDATE crm_voice_config SET media_origin=p_data->>'media_origin',updated_at=now()
    WHERE location_id=p_location RETURNING * INTO cfg;
  ELSIF p_action='policy' THEN
  IF length(trim(COALESCE(p_data->>'disclosure',''))) NOT BETWEEN 20 AND 700 OR
   length(COALESCE(p_data->>'policy_version','')) NOT BETWEEN 1 AND 80 OR
   COALESCE((p_data->>'retention_days')::integer,0) NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'Approved disclosure, policy version and bounded retention required'; END IF;
  UPDATE crm_voice_config SET disclosure=p_data->>'disclosure',policy_version=p_data->>'policy_version',
   speech_approved=COALESCE((p_data->>'speech_approved')::boolean,false),
   recording_approved=COALESCE((p_data->>'recording_approved')::boolean,false),
   real_context_approved=COALESCE((p_data->>'real_context_approved')::boolean,false),
   retention_days=(p_data->>'retention_days')::integer,updated_by=p_actor,updated_at=now()
   WHERE location_id=p_location RETURNING * INTO cfg;
 ELSIF p_action='disable' THEN
  UPDATE crm_voice_config SET enabled=false,state='disabled',updated_by=p_actor,updated_at=now() WHERE location_id=p_location RETURNING * INTO cfg;
  UPDATE crm_voice_calls SET mode='off',listening=false,paused=true,speech_silenced=true,epoch=epoch+1 WHERE location_id=p_location AND ended_at IS NULL;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch) SELECT id,'sync','disable:'||epoch,epoch FROM crm_voice_calls
   WHERE location_id=p_location AND ended_at IS NULL ON CONFLICT DO NOTHING;
 ELSE RAISE EXCEPTION 'Unknown voice setup action'; END IF;
 RETURN to_jsonb(cfg);
END; $$;
REVOKE ALL ON FUNCTION crm_voice_admin(uuid,uuid,text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_voice_admin(uuid,uuid,text,uuid,text,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION crm_voice_batch_result(p_recording uuid,p_result jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r crm_voice_recordings%ROWTYPE; c crm_voice_calls%ROWTYPE; sentence jsonb; index integer:=0;
BEGIN
 SELECT * INTO r FROM crm_voice_recordings WHERE id=p_recording FOR UPDATE;
 SELECT * INTO c FROM crm_voice_calls WHERE id=r.call_id FOR UPDATE;
 IF r.id IS NULL OR p_result->>'account_sid' IS DISTINCT FROM c.account_sid OR
  p_result->>'source_id' IS DISTINCT FROM r.sid OR
  (r.transcription_id IS NOT NULL AND r.transcription_id IS DISTINCT FROM p_result->>'id')
  THEN RAISE EXCEPTION 'Batch transcription binding rejected'; END IF;
 IF c.deleted_at IS NOT NULL OR c.delete_after<=now() OR r.deleted_at IS NOT NULL THEN
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload) VALUES(c.id,'delete_transcript','delete-transcript:'||r.id,c.epoch,
   jsonb_build_object('recording_id',r.id,'sid',p_result->>'id')) ON CONFLICT DO NOTHING;
  RETURN '{"ignored":true}';
 END IF;
 IF NOT COALESCE((c.consent->>'post_transcript')::boolean,false) THEN RETURN '{"ignored":true}'; END IF;
 IF r.transcription_status='completed' THEN RETURN '{"duplicate":true}'; END IF;
 UPDATE crm_voice_recordings SET transcription_id=p_result->>'id',transcription_status=p_result->>'status' WHERE id=r.id;
 IF p_result->>'status'<>'completed' THEN RETURN '{"recorded":true}'; END IF;
 FOR sentence IN SELECT value FROM jsonb_array_elements(COALESCE(p_result->'sentences','[]')) LOOP
  index:=index+1;
  IF index>500 THEN EXIT; END IF;
  INSERT INTO crm_voice_utterances(call_id,source_key,speaker,text,final,epoch,offset_ms)
   VALUES(c.id,'batch:'||r.id||':'||index,r.speaker,left(COALESCE(sentence->>'text',''),4000),true,c.epoch,
    CASE WHEN sentence->>'offset_ms'~'^[0-9]{1,8}$' THEN (sentence->>'offset_ms')::integer ELSE NULL END)
   ON CONFLICT DO NOTHING;
 END LOOP;
 UPDATE crm_voice_calls SET transcript_version=transcript_version+1 WHERE id=c.id;
 RETURN '{"recorded":true}';
END; $$;
REVOKE ALL ON FUNCTION crm_voice_batch_result(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_voice_batch_result(uuid,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION crm_voice_housekeeping(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_voice_calls%ROWTYPE;
BEGIN
 FOR c IN SELECT v.* FROM crm_voice_calls v JOIN crm_outbox o ON o.id=v.id WHERE v.location_id=p_location
  AND v.ended_at IS NULL AND o.status='suppressed' FOR UPDATE OF v LOOP
  UPDATE crm_voice_calls SET ended_at=now(),phase='ended',mode='off',listening=false,paused=true,speech_silenced=true,
   epoch=epoch+1,browser_nonce_hash=NULL WHERE id=c.id;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'sync','cancelled',c.epoch+1) ON CONFLICT DO NOTHING;
 END LOOP;
 FOR c IN SELECT v.* FROM crm_voice_calls v WHERE location_id=p_location AND ended_at IS NULL
  AND (NOT v.paused OR EXISTS(SELECT 1 FROM crm_voice_recordings r WHERE r.call_id=v.id AND r.status='processing'))
  AND NOT EXISTS(SELECT 1 FROM crm_voice_effects e WHERE e.call_id=v.id AND e.epoch=v.epoch AND e.key LIKE 'expiry:%' AND e.phase IN ('pending','dispatched','unknown'))
  AND (expires_at<=now() OR (v.listening AND v.presence_until<=now()) OR NOT crm_pilot_operator_allowed(actor_id,tenant_id,location_id)) FOR UPDATE LOOP
  UPDATE crm_voice_calls SET mode='off',requested_mode='off',listening=false,paused=true,speech_silenced=true,epoch=epoch+1,
   notice='Assistance stopped because its session expired or staff access changed. The human call is not redialed.' WHERE id=c.id;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'sync','expiry:'||c.epoch,c.epoch+1) ON CONFLICT DO NOTHING;
 END LOOP;
 FOR c IN SELECT * FROM crm_voice_calls WHERE location_id=p_location AND delete_after<=now() AND deleted_at IS NULL FOR UPDATE LOOP
  UPDATE crm_voice_calls SET deleted_at=now(),consent=NULL,listening=false,mode='off',paused=true,speech_silenced=true,epoch=epoch+1 WHERE id=c.id;
  PERFORM crm_voice_scrub_content(c.id);
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload)
   SELECT c.id,'delete_recording','delete-recording:'||id,c.epoch+1,jsonb_build_object('recording_id',id,'sid',sid)
    FROM crm_voice_recordings WHERE call_id=c.id AND deleted_at IS NULL ON CONFLICT DO NOTHING;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload)
   SELECT c.id,'delete_transcript','delete-transcript:'||id,c.epoch+1,jsonb_build_object('recording_id',id,'sid',transcription_id)
    FROM crm_voice_recordings WHERE call_id=c.id AND transcription_id IS NOT NULL ON CONFLICT DO NOTHING;
 END LOOP;
 -- Dispatched effects are never silently retried after a crash.
 UPDATE crm_voice_effects SET phase='unknown',updated_at=now() WHERE phase='dispatched' AND updated_at<now()-interval '90 seconds'
  AND call_id IN (SELECT id FROM crm_voice_calls WHERE location_id=p_location);
 -- Only exact-ID idempotent cleanup can retry; uncertain creates never do.
 UPDATE crm_voice_effects SET phase='pending',updated_at=now() WHERE kind='delete_recording'
  AND phase IN ('failed','unknown') AND cleanup_attempts<5 AND next_attempt_at<=now()
  AND call_id IN (SELECT id FROM crm_voice_calls WHERE location_id=p_location);
 UPDATE crm_voice_jobs SET phase='failed' WHERE phase='processing' AND created_at<now()-interval '2 minutes'
  AND call_id IN (SELECT id FROM crm_voice_calls WHERE location_id=p_location);
 RETURN '{"checked":true}';
END; $$;
REVOKE ALL ON FUNCTION crm_voice_housekeeping(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_voice_housekeeping(uuid) TO service_role;
CREATE OR REPLACE FUNCTION crm_voice_touch(p_call uuid,p_epoch integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_voice_calls%ROWTYPE;
BEGIN
 c:=crm_voice_authorized(p_call,true);
 IF c.epoch<>p_epoch OR NOT c.listening OR c.paused OR c.presence_until<=now() THEN RAISE EXCEPTION 'Call assistance changed'; END IF;
 UPDATE crm_voice_calls SET presence_until=now()+interval '30 seconds' WHERE id=c.id;
 RETURN '{"renewed":true}';
END; $$;
REVOKE ALL ON FUNCTION crm_voice_touch(uuid,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_voice_touch(uuid,integer) TO authenticated;
CREATE OR REPLACE FUNCTION crm_voice_schema_version() RETURNS integer LANGUAGE sql AS $$ SELECT 9 $$;
COMMIT;
