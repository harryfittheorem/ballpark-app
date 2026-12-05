BEGIN;
-- Service-only functions below are reached only after signature/worker checks.
CREATE OR REPLACE FUNCTION crm_voice_event(p_call uuid,p_leg text,p_kind text,p_epoch integer,p_event jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_voice_calls%ROWTYPE; sid text:=p_event->>'CallSid'; status text:=p_event->>'CallStatus';
 expected text; utterance text; final boolean; inserted uuid; source text; attempt uuid; r crm_voice_recordings%ROWTYPE;
 transcription crm_voice_effects%ROWTYPE; sequence bigint;
BEGIN
 SELECT * INTO c FROM crm_voice_calls WHERE id=p_call FOR UPDATE;
 IF NOT FOUND OR p_event->>'AccountSid' IS DISTINCT FROM c.account_sid OR p_leg NOT IN ('staff','customer','agent')
  THEN RAISE EXCEPTION 'Provider call binding rejected'; END IF;
 IF p_kind='entry' THEN
  IF c.ended_at IS NOT NULL OR c.expires_at<=now() OR NOT crm_pilot_operator_allowed(c.actor_id,c.tenant_id,c.location_id)
   OR EXISTS(SELECT 1 FROM crm_outbox WHERE id=c.id AND crm_outbox.status='suppressed')
   OR (p_leg='agent' AND (c.mode<>'speak' OR p_epoch<>c.epoch))
   THEN RETURN '{"allowed":false}'; END IF;
  IF p_leg='staff' AND c.method='browser' THEN
   IF (c.staff_sid IS NULL AND (c.browser_expires_at<=now() OR c.browser_nonce_hash IS DISTINCT FROM encode(sha256(convert_to(COALESCE(p_event->>'call_permit',''),'UTF8')),'hex')))
    OR p_event->>'From' IS DISTINCT FROM 'client:crm_'||replace(c.actor_id::text,'-','')||'_'||replace(c.id::text,'-','')
    THEN RAISE EXCEPTION 'Browser call permit rejected'; END IF;
  ELSIF p_leg IN ('staff','customer') THEN
   expected:=CASE WHEN p_leg='staff' THEN c.staff_handset ELSE c.recipient END;
   IF p_event->>'From' IS DISTINCT FROM c.sender OR p_event->>'To' IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Provider human leg rejected'; END IF;
  ELSIF NOT EXISTS(SELECT 1 FROM crm_voice_effects WHERE call_id=c.id AND kind='agent' AND phase IN ('dispatched','succeeded')
    AND epoch=c.epoch AND id::text=p_event->>'voice_effect')
   THEN RAISE EXCEPTION 'Agent participant not invited'; END IF;
  IF sid !~ '^CA[0-9a-fA-F]{32}$' AND NOT c.simulated THEN RAISE EXCEPTION 'Provider call identity rejected'; END IF;
  IF p_leg='staff' THEN
   IF c.staff_sid IS NOT NULL AND c.staff_sid<>sid THEN RETURN '{"allowed":false}'; END IF;
   UPDATE crm_voice_calls SET staff_sid=sid,staff_status='in-progress',phase='ringing' WHERE id=c.id;
   UPDATE crm_outbox SET provider_sid=COALESCE(provider_sid,sid),status=CASE WHEN crm_outbox.status='unknown' THEN 'accepted' ELSE crm_outbox.status END WHERE id=c.id;
   IF c.method='browser' THEN UPDATE crm_outbox SET status='queued',reason=NULL WHERE id=c.id AND crm_outbox.status='held' AND attempted_at IS NULL; END IF;
  ELSIF p_leg='customer' THEN
   IF c.customer_sid IS NOT NULL AND c.customer_sid<>sid THEN RETURN '{"allowed":false}'; END IF;
   UPDATE crm_voice_calls SET customer_sid=sid,customer_status='in-progress' WHERE id=c.id;
   UPDATE crm_voice_effects SET phase='succeeded',provider_sid=sid,result=COALESCE(result,'{}')||'{"signed_answer":true}'
    WHERE call_id=c.id AND kind='recipient' AND phase IN ('dispatched','unknown');
  ELSE
   IF c.agent_media_sid IS NOT NULL AND c.agent_media_sid<>sid THEN RETURN '{"allowed":false}'; END IF;
   UPDATE crm_voice_calls SET agent_media_sid=sid,agent_status='in-progress' WHERE id=c.id;
  END IF;
  RETURN '{"allowed":true}';
 END IF;
 expected:=CASE p_leg WHEN 'staff' THEN c.staff_sid WHEN 'customer' THEN c.customer_sid ELSE c.agent_sid END;
 IF (p_leg='agent' AND sid IS DISTINCT FROM c.agent_sid AND sid IS DISTINCT FROM c.agent_media_sid)
  OR (p_leg<>'agent' AND (expected IS NULL OR sid IS DISTINCT FROM expected)) THEN RAISE EXCEPTION 'Provider call identity rejected'; END IF;
 IF p_kind='conference' THEN
  IF p_event->>'FriendlyName' IS DISTINCT FROM 'crm-call-'||c.id::text OR
   (c.conference_sid IS NOT NULL AND p_event->>'ConferenceSid' IS DISTINCT FROM c.conference_sid)
   THEN RAISE EXCEPTION 'Conference identity rejected'; END IF;
  UPDATE crm_voice_calls SET conference_sid=p_event->>'ConferenceSid',
   staff_joined=staff_joined OR (p_leg='staff' AND p_event->>'StatusCallbackEvent'='participant-join'),
   customer_joined=customer_joined OR (p_leg='customer' AND p_event->>'StatusCallbackEvent'='participant-join')
   WHERE id=c.id;
  IF p_event->>'StatusCallbackEvent'='participant-join' AND p_leg='staff' THEN
   INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'recipient','recipient',c.epoch) ON CONFLICT DO NOTHING;
  END IF;
  UPDATE crm_voice_calls SET phase='connected' WHERE id=c.id AND staff_joined AND customer_joined AND ended_at IS NULL;
 ELSIF p_kind='status' THEN
  IF status NOT IN ('queued','initiated','ringing','in-progress','completed','busy','no-answer','failed','canceled')
   THEN RAISE EXCEPTION 'Unknown provider status'; END IF;
  IF COALESCE(p_event->>'CallDuration','')~'^[0-9]{1,6}$' THEN
   IF p_leg='staff' THEN UPDATE crm_voice_calls SET staff_duration_seconds=(p_event->>'CallDuration')::integer WHERE id=c.id;
   ELSIF p_leg='customer' THEN UPDATE crm_voice_calls SET customer_duration_seconds=(p_event->>'CallDuration')::integer WHERE id=c.id; END IF;
  END IF;
  IF status IN ('queued','initiated','ringing') AND
   COALESCE(array_position(ARRAY['queued','initiated','ringing','in-progress'],status),0)<
   COALESCE(array_position(ARRAY['queued','initiated','ringing','in-progress'],CASE p_leg WHEN 'staff' THEN c.staff_status WHEN 'customer' THEN c.customer_status ELSE c.agent_status END),0)
   THEN RETURN '{"ignored_late_status":true}'; END IF;
  IF p_leg='staff' AND COALESCE(c.staff_status,'') NOT IN ('completed','busy','no-answer','failed','canceled') THEN
   UPDATE crm_voice_calls SET staff_status=status,staff_observed_at=now() WHERE id=c.id;
  ELSIF p_leg='customer' AND COALESCE(c.customer_status,'') NOT IN ('completed','busy','no-answer','failed','canceled') THEN
   UPDATE crm_voice_calls SET customer_status=status,customer_observed_at=now() WHERE id=c.id;
  ELSIF p_leg='agent' AND COALESCE(c.agent_status,'') NOT IN ('completed','busy','no-answer','failed','canceled') THEN
   UPDATE crm_voice_calls SET agent_status=status,
    agent_sid=CASE WHEN status IN ('completed','busy','no-answer','failed','canceled') THEN NULL ELSE agent_sid END,
    agent_media_sid=CASE WHEN status IN ('completed','busy','no-answer','failed','canceled') THEN NULL ELSE agent_media_sid END WHERE id=c.id;
   IF status IN ('completed','busy','no-answer','failed','canceled') AND c.mode='speak' AND NOT c.paused THEN
    UPDATE crm_voice_calls SET mode='off',requested_mode='off',listening=false,paused=true,speech_silenced=true,epoch=epoch+1,
     notice='The invited agent disconnected. The human call continues normally.' WHERE id=c.id;
    INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'sync','agent-failed:'||sid,c.epoch+1) ON CONFLICT DO NOTHING;
   END IF;
  END IF;
  SELECT id INTO attempt FROM crm_pilot_attempts WHERE outbox_id=c.id;
  IF p_leg IN ('staff','customer') AND attempt IS NOT NULL THEN
   INSERT INTO crm_provider_events(tenant_id,location_id,event_key,provider_sid,kind,status,evidence)
    VALUES(c.tenant_id,c.location_id,'voice:'||sid||':'||status,sid,
     CASE WHEN p_leg='staff' THEN 'call_staff_status' ELSE 'call_recipient_status' END,status,
     jsonb_build_object('attempt_id',attempt,'CallDuration',p_event->>'CallDuration')) ON CONFLICT DO NOTHING;
  END IF;
  IF p_leg='staff' AND status IN ('completed','busy','no-answer','failed','canceled') THEN
   UPDATE crm_outbox SET status=CASE WHEN crm_outbox.status='suppressed' THEN crm_outbox.status ELSE 'completed' END,
    reason='Staff leg ended; customer outcome is recorded separately' WHERE id=c.id;
  END IF;
  IF status IN ('completed','busy','no-answer','failed','canceled') AND p_leg IN ('staff','customer') AND c.ended_at IS NULL THEN
   UPDATE crm_voice_calls SET phase='ended',ended_at=now(),listening=false,mode='off',paused=true,
    speech_silenced=true,epoch=epoch+1 WHERE id=c.id;
   UPDATE crm_voice_jobs SET phase='cancelled' WHERE call_id=c.id AND phase='pending';
   UPDATE crm_voice_effects SET phase='cancelled' WHERE call_id=c.id AND kind='speak' AND phase='pending';
   UPDATE crm_voice_proposals vp SET status='cancelled' WHERE call_id=c.id AND vp.status='proposed';
   INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'sync','ended',c.epoch+1) ON CONFLICT DO NOTHING;
   IF NOT COALESCE((c.consent->>'post_transcript')::boolean,false) THEN
    DELETE FROM crm_voice_utterances WHERE call_id=c.id;
    DELETE FROM crm_voice_messages WHERE call_id=c.id;
   END IF;
  END IF;
 ELSIF p_kind='transcript' THEN
  IF c.deleted_at IS NOT NULL OR c.ended_at IS NOT NULL OR c.presence_until<=now() OR NOT c.listening OR c.paused OR c.epoch<>p_epoch OR
   NOT COALESCE((c.consent->>'listening')::boolean,false) OR p_leg='agent' THEN RETURN '{"ignored":true}'; END IF;
  IF NOT c.speech_silenced AND EXISTS(SELECT 1 FROM crm_voice_effects e WHERE e.call_id=c.id AND e.kind='speak'
    AND e.epoch=c.epoch AND COALESCE((e.payload->>'output_version')::integer,0)=c.output_version
    AND (e.phase='dispatched' OR (e.phase='succeeded' AND e.updated_at>now()-interval '2 seconds')))
   THEN RETURN '{"ignored_ai_speech_window":true}'; END IF;
  IF p_event->>'Track' IS DISTINCT FROM 'inbound_track' THEN RAISE EXCEPTION 'Human input track required'; END IF;
  utterance:=left(trim(p_event->>'text'),4000); final:=p_event->>'Final'='true';
  IF COALESCE(p_event->>'SequenceId','')!~'^[0-9]{1,12}$' THEN RETURN '{"ignored":true}'; END IF;
  sequence:=(p_event->>'SequenceId')::bigint;
  SELECT * INTO transcription FROM crm_voice_effects e WHERE e.call_id=c.id AND e.kind='stt_'||p_leg AND e.epoch=c.epoch LIMIT 1;
  IF transcription.id IS NOT NULL THEN
   IF sequence<=COALESCE((transcription.result->>'last_sequence')::bigint,-1) THEN RETURN '{"duplicate":true}'; END IF;
   UPDATE crm_voice_effects SET result=COALESCE(result,'{}')||jsonb_build_object('last_sequence',sequence) WHERE id=transcription.id;
  END IF;
  source:=(p_event->>'TranscriptionSid')||':'||(p_event->>'SequenceId');
  IF source IS NULL OR utterance IS NULL OR utterance='' THEN RETURN '{"ignored":true}'; END IF;
  DELETE FROM crm_voice_utterances WHERE call_id=c.id AND source_key='partial:'||(p_event->>'TranscriptionSid')||':'||p_leg;
  IF NOT final THEN source:='partial:'||(p_event->>'TranscriptionSid')||':'||p_leg; END IF;
  IF (SELECT count(*) FROM crm_voice_utterances WHERE call_id=c.id)>=2000 THEN RETURN '{"buffer_full":true}'; END IF;
  INSERT INTO crm_voice_utterances(call_id,source_key,speaker,text,final,epoch,offset_ms)
   VALUES(c.id,source,CASE p_leg WHEN 'staff' THEN 'staff' ELSE 'customer' END,utterance,final,c.epoch,
    CASE WHEN p_event->>'offset_ms'~'^[0-9]{1,8}$' THEN (p_event->>'offset_ms')::integer ELSE NULL END)
   ON CONFLICT DO NOTHING RETURNING id INTO inserted;
  IF inserted IS NOT NULL AND final THEN
   UPDATE crm_voice_calls SET transcript_version=transcript_version+1 WHERE id=c.id;
   -- Partial packets never invoke a model or tool.
   INSERT INTO crm_voice_jobs(call_id,epoch,source_key,question)
    SELECT c.id,c.epoch,'utterance:'||source,'Privately assist with the latest final utterance. Never execute a write or speak automatically.'
    WHERE (SELECT count(*) FROM crm_voice_jobs WHERE call_id=c.id AND epoch=c.epoch AND phase IN ('pending','processing'))<3
    ON CONFLICT DO NOTHING;
  END IF;
 ELSIF p_kind='recording' THEN
  IF p_leg='agent' OR p_event->>'RecordingSid'!~'^RE[0-9a-fA-F]{32}$' THEN RAISE EXCEPTION 'Recording identity rejected'; END IF;
   IF p_epoch<1 OR NOT EXISTS(SELECT 1 FROM crm_voice_effects ve WHERE ve.call_id=c.id AND ve.kind='record_'||p_leg
    AND ve.epoch=p_epoch AND ve.phase IN ('dispatched','succeeded','unknown')
    AND (ve.provider_sid IS NULL OR ve.provider_sid=p_event->>'RecordingSid')) THEN
     RAISE EXCEPTION 'Recording generation rejected'; END IF;
   IF EXISTS(SELECT 1 FROM crm_voice_recordings vr WHERE vr.call_id=c.id AND vr.sid=p_event->>'RecordingSid'
    AND (vr.speaker<>p_leg OR vr.epoch NOT IN (0,p_epoch))) THEN RAISE EXCEPTION 'Recording generation changed'; END IF;
  INSERT INTO crm_voice_recordings(call_id,speaker,sid,epoch,status,duration_seconds)
   VALUES(c.id,p_leg,p_event->>'RecordingSid',p_epoch,CASE WHEN p_event->>'RecordingStatus'='completed' THEN 'ready'
     WHEN p_event->>'RecordingStatus'='absent' THEN 'unavailable' ELSE 'processing' END,
    CASE WHEN p_event->>'RecordingDuration'~'^[0-9]{1,7}$' THEN (p_event->>'RecordingDuration')::integer ELSE NULL END)
    ON CONFLICT ON CONSTRAINT crm_voice_recordings_call_id_sid_key DO UPDATE SET epoch=EXCLUDED.epoch,status=CASE
    WHEN crm_voice_recordings.status IN ('ready','deleted') THEN crm_voice_recordings.status
    WHEN crm_voice_recordings.status='stopped' AND EXCLUDED.status='processing' THEN 'stopped' ELSE EXCLUDED.status END,
    duration_seconds=COALESCE(EXCLUDED.duration_seconds,crm_voice_recordings.duration_seconds) RETURNING * INTO r;
  IF c.deleted_at IS NOT NULL OR c.delete_after<=now() THEN
   INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload) VALUES(c.id,'delete_recording','delete-recording:'||r.id,c.epoch,
     jsonb_build_object('recording_id',r.id,'sid',r.sid)) ON CONFLICT(call_id,key) DO UPDATE SET phase='pending',updated_at=now()
      WHERE crm_voice_effects.phase NOT IN ('pending','dispatched');
  ELSIF r.status='ready' AND COALESCE((c.consent->>'post_transcript')::boolean,false) AND NOT EXISTS(
    SELECT 1 FROM crm_voice_effects WHERE call_id=c.id AND epoch=r.epoch AND kind='stt_'||r.speaker AND phase IN ('succeeded','unknown','dispatched')) THEN
   INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload) VALUES(c.id,'batch_config','batch-config:'||r.id,c.epoch,
    jsonb_build_object('recording_id',r.id,'sid',r.sid,'speaker',r.speaker)) ON CONFLICT DO NOTHING;
  END IF;
 ELSIF p_kind='speech_error' THEN
  IF c.epoch<>p_epoch OR c.ended_at IS NOT NULL THEN RETURN '{"ignored":true}'; END IF;
  UPDATE crm_voice_calls SET mode='off',requested_mode='off',listening=false,paused=true,speech_silenced=true,epoch=epoch+1,
   notice='Live speech processing failed. The human call continues normally.' WHERE id=c.id;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'sync','stt-failed:'||c.epoch,c.epoch+1) ON CONFLICT DO NOTHING;
 ELSE RAISE EXCEPTION 'Unknown provider event'; END IF;
 RETURN '{"recorded":true}';
END; $$;
REVOKE ALL ON FUNCTION crm_voice_event(uuid,text,text,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_voice_event(uuid,text,text,integer,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION crm_voice_internal(p_operation text,p_id uuid,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_voice_calls%ROWTYPE; e crm_voice_effects%ROWTYPE; j crm_voice_jobs%ROWTYPE; claims jsonb; reason text;
 l crm_locations%ROWTYPE; t crm_threads%ROWTYPE; o crm_outbox%ROWTYPE; pc crm_pilot_config%ROWTYPE;
BEGIN
 IF p_operation IN ('effect_claim','effect_finish') THEN SELECT * INTO e FROM crm_voice_effects WHERE id=p_id FOR UPDATE; SELECT * INTO c FROM crm_voice_calls WHERE id=e.call_id FOR UPDATE;
  ELSIF p_operation IN ('job_claim','job_finish','model_dispatch') THEN SELECT * INTO j FROM crm_voice_jobs WHERE id=p_id FOR UPDATE; SELECT * INTO c FROM crm_voice_calls WHERE id=j.call_id FOR UPDATE;
 ELSIF p_operation IN ('from_attempt','settle_attempt') THEN
  SELECT v.* INTO c FROM crm_voice_calls v JOIN crm_pilot_attempts a ON a.outbox_id=v.id WHERE a.id=p_id FOR UPDATE OF v;
 ELSE SELECT * INTO c FROM crm_voice_calls WHERE id=p_id FOR UPDATE; END IF;
 IF p_operation='list' THEN
   RETURN jsonb_build_object('effects',(SELECT COALESCE(jsonb_agg(id),'[]') FROM (SELECT ve.id FROM crm_voice_effects ve
     JOIN crm_voice_calls v ON v.id=ve.call_id WHERE v.location_id=p_id AND ve.phase='pending' AND ve.next_attempt_at<=now() AND ve.kind<>'command' ORDER BY ve.created_at LIMIT 12) q),
    'jobs',(SELECT COALESCE(jsonb_agg(id),'[]') FROM (SELECT vj.id FROM crm_voice_jobs vj JOIN crm_voice_calls v ON v.id=vj.call_id
     WHERE v.location_id=p_id AND vj.phase='pending' ORDER BY vj.created_at LIMIT 3) q));
 END IF;
 IF c.id IS NULL AND p_operation IN ('binding','from_attempt') THEN RETURN NULL; END IF;
 IF c.id IS NULL THEN RAISE EXCEPTION 'Voice resource unavailable'; END IF;
 IF p_operation='settle_attempt' THEN
   IF c.staff_sid IS NULL AND c.customer_sid IS NULL AND EXISTS(SELECT 1 FROM crm_pilot_attempts a WHERE a.outbox_id=c.id AND a.phase='finished' AND a.result->>'status'='failed') THEN
    UPDATE crm_voice_calls SET phase='ended',ended_at=COALESCE(ended_at,now()),mode='off',listening=false,paused=true,speech_silenced=true,
     notice='Call dispatch was rejected before a human leg connected.' WHERE id=c.id;
   END IF;
  IF c.staff_status IN ('completed','busy','no-answer','failed','canceled') THEN
   UPDATE crm_outbox SET status=CASE WHEN status='suppressed' THEN status ELSE 'completed' END WHERE id=c.id;
  END IF;
  RETURN '{"recorded":true}';
 ELSIF p_operation IN ('binding','from_attempt') THEN
  RETURN jsonb_build_object('call',to_jsonb(c),'config',(SELECT to_jsonb(x) FROM crm_voice_config x WHERE x.location_id=c.location_id),
   'callback_url',c.media_origin,
    'processing_eligible',EXISTS(SELECT 1 FROM crm_threads ct JOIN crm_pilot_config cp ON cp.location_id=ct.location_id
     WHERE ct.id=c.thread_id AND ct.data->>'contact_kind'='staff_test' AND COALESCE((ct.data->>'contact_reviewed')::boolean,false)
      AND ct.phone=ANY(cp.approved_numbers) AND cp.operator_id=c.actor_id AND cp.approval<>'' AND cp.active AND NOT cp.paused
     AND crm_pilot_operator_allowed(c.actor_id,c.tenant_id,c.location_id)),
    'effects',(SELECT COALESCE(jsonb_agg(to_jsonb(ve)),'[]') FROM crm_voice_effects ve WHERE ve.call_id=c.id AND ve.kind<>'command'),
   'attempt',(SELECT to_jsonb(a)-ARRAY['request','result'] FROM crm_pilot_attempts a WHERE a.outbox_id=c.id),
   'recordings',(SELECT COALESCE(jsonb_agg(to_jsonb(r)),'[]') FROM crm_voice_recordings r WHERE r.call_id=c.id));
 ELSIF p_operation='bind_leg' THEN
  IF p_data->>'leg'='staff' AND c.method='phone' THEN
   UPDATE crm_voice_calls SET staff_sid=COALESCE(staff_sid,p_data->>'sid'),staff_status=COALESCE(staff_status,'queued') WHERE id=c.id;
  ELSIF p_data->>'leg'='customer' THEN
   UPDATE crm_voice_calls SET customer_sid=COALESCE(customer_sid,p_data->>'sid'),customer_status=COALESCE(customer_status,'queued') WHERE id=c.id;
  ELSIF p_data->>'leg'='agent' THEN
   UPDATE crm_voice_calls SET agent_sid=COALESCE(agent_sid,p_data->>'sid'),agent_status=COALESCE(agent_status,'queued') WHERE id=c.id;
  ELSE RAISE EXCEPTION 'Leg binding rejected'; END IF;
  RETURN '{"bound":true}';
  ELSIF p_operation='agent_removed' THEN
   IF (c.agent_sid IS NOT NULL AND c.agent_sid=p_data->>'sid') OR
    (c.agent_sid IS NULL AND c.agent_media_sid IS NOT NULL AND c.agent_media_sid=p_data->>'media_sid') THEN
    UPDATE crm_voice_calls SET agent_sid=NULL,agent_media_sid=NULL,agent_status='completed' WHERE id=c.id;
    IF c.mode='speak' AND c.listening AND NOT c.paused AND c.ended_at IS NULL THEN
     INSERT INTO crm_voice_effects(call_id,kind,key,epoch)
      VALUES(c.id,'sync','agent-reconcile:'||COALESCE(p_data->>'sid',p_data->>'media_sid')||':'||c.epoch,c.epoch) ON CONFLICT DO NOTHING;
    END IF;
   END IF;
   RETURN '{"recorded":true}';
  ELSIF p_operation='record_stopped' THEN
   UPDATE crm_voice_recordings SET status='stopped' WHERE id=(p_data->>'recording_id')::uuid AND call_id=c.id AND status='processing';
   RETURN '{"recorded":true}';
  ELSIF p_operation='audit_playback' THEN
   IF c.deleted_at IS NOT NULL OR c.delete_after<=now() THEN RAISE EXCEPTION 'Recording unavailable'; END IF;
   IF NOT EXISTS(SELECT 1 FROM crm_voice_recordings WHERE id=(p_data->>'recording_id')::uuid AND call_id=c.id AND deleted_at IS NULL)
     THEN RAISE EXCEPTION 'Recording unavailable'; END IF;
   IF NOT EXISTS(SELECT 1 FROM crm_activity WHERE thread_id=c.thread_id AND kind='call_playback'
     AND evidence->>'recording_id'=p_data->>'recording_id' AND created_at>now()-interval '1 minute') THEN
    INSERT INTO crm_activity(tenant_id,location_id,thread_id,actor,kind,evidence)
     VALUES(c.tenant_id,c.location_id,c.thread_id,c.actor_id,'call_playback',jsonb_build_object('call_id',c.id,'recording_id',p_data->>'recording_id'));
   END IF;
   RETURN '{"recorded":true}';
  ELSIF p_operation='speech_started' THEN
  SELECT * INTO e FROM crm_voice_effects WHERE id=(p_data->>'effect_id')::uuid AND call_id=c.id AND kind='speak';
   IF e.phase<>'dispatched' OR e.epoch<>c.epoch OR c.speech_silenced OR c.mode<>'speak' OR c.paused OR c.ended_at IS NOT NULL
    OR c.presence_until<=now() OR c.expires_at<=now() OR NOT crm_pilot_operator_allowed(c.actor_id,c.tenant_id,c.location_id)
   OR COALESCE((e.payload->>'output_version')::integer,0)<>c.output_version THEN RETURN '{"allowed":false}'; END IF;
  INSERT INTO crm_voice_utterances(call_id,source_key,speaker,text,final,epoch)
   VALUES(c.id,'ai:'||e.id,'agent',left(e.payload->>'text',700),true,c.epoch) ON CONFLICT DO NOTHING;
  RETURN '{"allowed":true}';
 ELSIF p_operation='browser_permit' THEN
  IF c.method<>'browser' OR c.staff_sid IS NOT NULL OR c.ended_at IS NOT NULL OR c.expires_at<=now() THEN RAISE EXCEPTION 'Browser call cannot reconnect automatically'; END IF;
  UPDATE crm_voice_calls SET browser_nonce_hash=p_data->>'hash',browser_expires_at=now()+interval '90 seconds' WHERE id=c.id;
  RETURN jsonb_build_object('expires_at',now()+interval '90 seconds');
 ELSIF p_operation='effect_claim' THEN
   IF e.phase<>'pending' OR e.next_attempt_at>now() THEN RETURN NULL; END IF;
   IF e.kind='delete_recording' AND e.cleanup_attempts>=5 THEN
    UPDATE crm_voice_effects SET phase='failed' WHERE id=e.id; RETURN NULL; END IF;
   IF e.kind NOT IN ('sync','delete_recording','delete_transcript','stop_agent','stop_media') AND (
   c.deleted_at IS NOT NULL OR (c.ended_at IS NOT NULL AND e.kind NOT IN ('batch','batch_config')) OR c.expires_at<=now() AND e.kind NOT IN ('batch','batch_config')
   OR NOT crm_pilot_operator_allowed(c.actor_id,c.tenant_id,c.location_id) OR
    (e.epoch<>c.epoch AND e.kind NOT IN ('batch','batch_config')))
   THEN UPDATE crm_voice_effects SET phase='cancelled' WHERE id=e.id; RETURN NULL; END IF;
  IF e.kind='recipient' THEN
   IF NOT EXISTS(SELECT 1 FROM crm_pilot_attempts WHERE outbox_id=c.id AND phase IN ('attempting','finished')) THEN RETURN NULL; END IF;
   SELECT * INTO l FROM crm_locations WHERE location_id=c.location_id;
   SELECT * INTO t FROM crm_threads WHERE id=c.thread_id;
   SELECT * INTO o FROM crm_outbox WHERE id=c.id;
   SELECT * INTO pc FROM crm_pilot_config WHERE location_id=c.location_id;
   reason:=crm_pilot_reason(l,t,o,pc);
   IF NOT c.staff_joined OR c.staff_status<>'in-progress' OR reason IS NOT NULL THEN
    UPDATE crm_voice_calls SET notice='Customer was not dialed. Review current permission, calling window and contact state.' WHERE id=c.id;
    UPDATE crm_voice_effects SET phase='failed',result=jsonb_build_object('reason','Current call eligibility could not be confirmed') WHERE id=e.id;
    RETURN NULL;
   END IF;
  END IF;
  IF e.kind LIKE 'record_%' AND (SELECT count(*) FROM crm_voice_recordings WHERE call_id=c.id)>=120 THEN
   UPDATE crm_voice_effects SET phase='failed',result='{"reason":"Recording segment limit reached"}' WHERE id=e.id;
   UPDATE crm_voice_calls SET notice='Recording segment limit reached. The human call can continue without additional capture.' WHERE id=c.id;
   RETURN NULL;
  END IF;
   UPDATE crm_voice_effects SET phase='dispatched',updated_at=now(),
    cleanup_attempts=cleanup_attempts+CASE WHEN kind='delete_recording' THEN 1 ELSE 0 END WHERE id=e.id;
  RETURN to_jsonb(e)||jsonb_build_object('call',to_jsonb(c));
 ELSIF p_operation='effect_finish' THEN
  IF e.phase<>'dispatched' THEN RETURN NULL; END IF;
  UPDATE crm_voice_effects SET phase=CASE WHEN p_data->>'phase' IN ('succeeded','unknown','failed') THEN p_data->>'phase' ELSE 'unknown' END,
   result=CASE WHEN c.deleted_at IS NOT NULL OR c.delete_after<=now() THEN crm_voice_effect_metadata(p_data)
    ELSE COALESCE(result,'{}')||(p_data-'private') END,provider_sid=p_data->>'sid',updated_at=now(),
    next_attempt_at=CASE WHEN e.kind='delete_recording' AND p_data->>'phase'<>'succeeded'
     THEN now()+make_interval(secs=>LEAST(300,5*power(2,LEAST(e.cleanup_attempts,6)))::integer) ELSE next_attempt_at END WHERE id=e.id;
  IF p_data->>'phase'='succeeded' THEN
   IF e.kind='recipient' THEN UPDATE crm_voice_calls SET customer_sid=COALESCE(customer_sid,p_data->>'sid'),customer_status=COALESCE(customer_status,'queued') WHERE id=c.id;
    ELSIF e.kind='agent' THEN
     IF e.epoch=c.epoch AND c.mode='speak' AND NOT c.paused AND c.ended_at IS NULL THEN
      UPDATE crm_voice_calls SET agent_sid=COALESCE(agent_sid,p_data->>'sid'),agent_status='queued' WHERE id=c.id;
     ELSE INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload)
      VALUES(c.id,'stop_agent','stop-agent:'||(p_data->>'sid'),c.epoch,jsonb_build_object('sid',p_data->>'sid')) ON CONFLICT DO NOTHING; END IF;
    ELSIF e.kind LIKE 'record_%' AND p_data->>'sid'~'^RE[0-9a-fA-F]{32}$' THEN
     INSERT INTO crm_voice_recordings(call_id,speaker,sid,epoch,status)
      VALUES(c.id,e.payload->>'leg',p_data->>'sid',e.epoch,'processing') ON CONFLICT DO NOTHING;
     IF c.deleted_at IS NOT NULL THEN
      INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload)
       SELECT c.id,'delete_recording','delete-recording:'||r.id,c.epoch,jsonb_build_object('recording_id',r.id,'sid',r.sid)
       FROM crm_voice_recordings r WHERE r.call_id=c.id AND r.sid=p_data->>'sid' ON CONFLICT DO NOTHING;
     END IF;
   ELSIF e.kind='delete_recording' THEN UPDATE crm_voice_recordings SET deleted_at=now(),status='deleted' WHERE id=(e.payload->>'recording_id')::uuid;
   ELSIF e.kind='batch' THEN
    UPDATE crm_voice_recordings SET transcription_id=p_data->>'sid',transcription_status='pending' WHERE id=(e.payload->>'recording_id')::uuid;
    IF c.deleted_at IS NOT NULL OR c.delete_after<=now() THEN
     INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload)
      VALUES(c.id,'delete_transcript','delete-transcript:'||(e.payload->>'recording_id'),c.epoch,
       jsonb_build_object('recording_id',e.payload->>'recording_id','sid',p_data->>'sid')) ON CONFLICT DO NOTHING;
    END IF;
   END IF;
  ELSE
   UPDATE crm_voice_calls SET notice=CASE WHEN p_data->>'phase'='unknown' THEN 'Provider outcome uncertain. Refresh; no automatic redial or duplicate operation will be made.'
    ELSE 'Optional call service failed. The human call can continue; use normal manual tools.' END WHERE id=c.id;
    IF (e.kind LIKE 'stt_%' OR e.kind IN ('agent','speak','sync')) AND e.epoch=c.epoch THEN
     UPDATE crm_voice_calls SET mode='off',requested_mode='off',listening=false,paused=true,speech_silenced=true,epoch=epoch+1 WHERE id=c.id;
     IF e.kind<>'sync' THEN
      INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'sync','optional-failed:'||e.id,c.epoch+1) ON CONFLICT DO NOTHING;
     END IF;
    END IF;
  END IF;
  RETURN '{"recorded":true}';
 ELSIF p_operation='enqueue' THEN
   IF (c.deleted_at IS NOT NULL OR c.delete_after<=now()) AND p_data->>'kind' NOT IN ('delete_recording','delete_transcript','sync','stop_media','stop_agent')
    THEN RETURN '{"ignored":true}'; END IF;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload)
    VALUES(c.id,p_data->>'kind',p_data->>'key',c.epoch,CASE WHEN c.deleted_at IS NOT NULL OR c.delete_after<=now()
     THEN crm_voice_effect_metadata(p_data->'payload') ELSE COALESCE(p_data->'payload','{}') END) ON CONFLICT DO NOTHING;
  RETURN '{"queued":true}';
  ELSIF p_operation='model_dispatch' THEN
    IF j.phase<>'processing' OR j.epoch<>c.epoch OR j.review_version IS DISTINCT FROM c.transcript_version OR c.deleted_at IS NOT NULL OR c.delete_after<=now() OR c.model_requests>=120
    OR NOT crm_pilot_operator_allowed(c.actor_id,c.tenant_id,c.location_id)
    OR (c.ended_at IS NULL AND (NOT c.listening OR c.paused OR c.mode='off' OR c.presence_until<=now() OR c.expires_at<=now()))
    OR (c.ended_at IS NOT NULL AND (j.source_key NOT LIKE 'recap:%' OR NOT COALESCE((c.consent->>'post_transcript')::boolean,false)))
    THEN RETURN '{"allowed":false}'; END IF;
   UPDATE crm_voice_calls SET model_requests=model_requests+1 WHERE id=c.id;
   RETURN '{"allowed":true}';
  ELSIF p_operation='job_claim' THEN
  IF j.phase<>'pending' THEN RETURN NULL; END IF;
   IF c.deleted_at IS NOT NULL OR c.delete_after<=now() OR j.epoch<>c.epoch OR NOT crm_pilot_operator_allowed(c.actor_id,c.tenant_id,c.location_id)
   OR (c.ended_at IS NULL AND (NOT c.listening OR c.paused OR c.mode='off' OR c.presence_until<=now())) OR
   (c.ended_at IS NOT NULL AND NOT COALESCE((c.consent->>'post_transcript')::boolean,false)) THEN
   UPDATE crm_voice_jobs SET phase='cancelled' WHERE id=j.id; RETURN NULL;
  END IF;
  UPDATE crm_voice_jobs SET phase='processing',review_version=c.transcript_version WHERE id=j.id;
  j.review_version:=c.transcript_version;
  RETURN to_jsonb(j)||jsonb_build_object('call',to_jsonb(c),'config',(SELECT to_jsonb(v) FROM crm_voice_config v WHERE v.location_id=c.location_id),
   'transcript',(SELECT COALESCE(jsonb_agg(to_jsonb(u)-ARRAY['call_id','source_key'] ORDER BY u.at),'[]') FROM
     (SELECT * FROM crm_voice_utterances WHERE call_id=c.id AND final ORDER BY at DESC LIMIT 24) u));
 ELSIF p_operation='job_finish' THEN
  IF j.phase<>'processing' THEN RETURN NULL; END IF;
   IF j.epoch<>c.epoch OR j.review_version IS DISTINCT FROM c.transcript_version OR c.deleted_at IS NOT NULL OR c.delete_after<=now() OR NOT crm_pilot_operator_allowed(c.actor_id,c.tenant_id,c.location_id) THEN
   UPDATE crm_voice_jobs SET phase='cancelled' WHERE id=j.id; RETURN NULL; END IF;
  UPDATE crm_voice_jobs SET phase=CASE WHEN p_data->>'error' IS NULL THEN 'completed' ELSE 'failed' END WHERE id=j.id;
  IF p_data->>'error' IS NOT NULL AND c.ended_at IS NULL THEN
   UPDATE crm_voice_calls SET mode='off',requested_mode='off',listening=false,paused=true,speech_silenced=true,epoch=epoch+1,
    notice='Assistance failed and is stopping. The human call continues normally; use the ordinary calendar or composer.' WHERE id=c.id;
   UPDATE crm_voice_jobs SET phase='cancelled' WHERE call_id=c.id AND phase='pending';
   UPDATE crm_voice_proposals SET status='cancelled' WHERE call_id=c.id AND status='proposed';
   INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'sync','model-failed:'||j.id,c.epoch+1) ON CONFLICT DO NOTHING;
   c.epoch:=c.epoch+1;
  END IF;
  INSERT INTO crm_voice_messages(call_id,kind,text,epoch)
   SELECT c.id,CASE WHEN value->>'kind' IN ('suggestion','public_candidate','recap','followup','error') THEN value->>'kind' ELSE 'suggestion' END,
    left(value->>'text',4000),c.epoch FROM jsonb_array_elements(COALESCE(p_data->'messages','[]'))
    WHERE length(COALESCE(value->>'text',''))>0;
  RETURN '{"recorded":true}';
 ELSIF p_operation='worker_scope' THEN
  IF NOT crm_pilot_operator_allowed(c.actor_id,c.tenant_id,c.location_id) THEN RAISE EXCEPTION 'Staff permission revoked'; END IF;
  SELECT public.custom_access_token_hook(jsonb_build_object('user_id',c.actor_id,'claims','{}'::jsonb))->'claims' INTO claims;
  RETURN jsonb_build_object('user_id',c.actor_id,'role',claims->>'app_role','tenant_id',c.tenant_id,'location_id',c.location_id);
 ELSE RAISE EXCEPTION 'Unsupported voice store operation'; END IF;
END; $$;
REVOKE ALL ON FUNCTION crm_voice_internal(text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_voice_internal(text,uuid,jsonb) TO service_role;
COMMIT;
