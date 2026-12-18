BEGIN;
CREATE OR REPLACE FUNCTION crm_voice_start(p_location uuid,p_thread uuid,p_key text,p_revision integer,p_options jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE base jsonb; c crm_voice_calls%ROWTYPE; cfg crm_voice_config%ROWTYPE; o crm_outbox%ROWTYPE;
 l crm_locations%ROWTYPE; p crm_pilot_config%ROWTYPE; method text:=p_options->>'method'; mode text:=p_options->>'mode';
BEGIN
 IF method NOT IN ('phone','browser') OR mode NOT IN ('off','listen','speak') OR method IS NULL OR mode IS NULL THEN RAISE EXCEPTION 'Invalid call options'; END IF;
 SELECT * INTO cfg FROM crm_voice_config WHERE location_id=p_location;
 IF NOT COALESCE(cfg.enabled AND cfg.state='ready' AND cfg.media_origin LIKE 'https://%',false) THEN RAISE EXCEPTION 'Voice setup is not ready'; END IF;
 IF mode<>'off' AND NOT cfg.speech_approved THEN RAISE EXCEPTION 'Speech processing has not been approved'; END IF;
 IF COALESCE((p_options->>'request_recording')::boolean,false) AND NOT cfg.recording_approved THEN RAISE EXCEPTION 'Recording has not been approved'; END IF;
 SELECT * INTO o FROM crm_outbox WHERE location_id=p_location AND logical_key=p_key;
 IF FOUND THEN
  c:=crm_voice_authorized(o.id,false);
  IF c.thread_id<>p_thread OR c.initial_options IS DISTINCT FROM p_options THEN RAISE EXCEPTION 'Call action key does not match the reviewed request'; END IF;
  RETURN crm_voice_snapshot(p_location,p_thread);
 END IF;
 -- Phone bridges need a callback number. Browser calling does not.
 IF method='phone' AND NOT COALESCE((crm_contact_call_status(p_location,p_thread)#>>'{methods,phone,ready}')::boolean,false) THEN
  RAISE EXCEPTION '%',COALESCE(crm_contact_call_status(p_location,p_thread)#>>'{methods,phone,reason}','My phone is not ready');
 END IF;
 -- Same durable outbox and authoritative ordinary calling rules, not another dial queue.
 base:=crm_contact_call_start(p_location,p_thread,p_key,p_revision);
 SELECT * INTO o FROM crm_outbox WHERE location_id=p_location AND logical_key=p_key;
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 SELECT * INTO p FROM crm_pilot_config WHERE location_id=p_location;
 IF mode<>'off' OR COALESCE((p_options->>'request_transcript')::boolean,false) THEN
  IF NOT EXISTS(SELECT 1 FROM crm_threads t WHERE t.id=p_thread AND t.location_id=p_location
   AND t.data->>'contact_kind'='staff_test' AND COALESCE((t.data->>'contact_reviewed')::boolean,false)
   AND t.phone=ANY(p.approved_numbers) AND p.operator_id=auth.uid()) THEN RAISE EXCEPTION 'Staff audio test identity not authorized'; END IF;
 END IF;
 INSERT INTO crm_voice_calls(id,tenant_id,location_id,thread_id,actor_id,method,requested_mode,initial_options,
  account_sid,sender,staff_handset,recipient,simulated,delete_after,media_origin,notice)
 SELECT o.id,l.tenant_id,p_location,p_thread,auth.uid(),method,mode,p_options,l.account_sid,l.sender,
  COALESCE(NULLIF(p.staff_handset,''), public.crm_staff_callback_phone(l.tenant_id)),t.phone,
  l.connection='simulated',now()+make_interval(days=>cfg.retention_days),cfg.media_origin,
  CASE WHEN mode<>'off' OR COALESCE((p_options->>'request_recording')::boolean,false)
   THEN 'Ordinary call first. Assistance and recording wait for the required disclosure and both people’s consent.' ELSE NULL END
 FROM crm_threads t WHERE t.id=p_thread AND t.location_id=p_location;
 IF method='browser' THEN
  UPDATE crm_outbox SET status='held',reason='Waiting for the signed-in staff browser to join' WHERE id=o.id;
 END IF;
 RETURN crm_voice_snapshot(p_location,p_thread);
END; $$;
REVOKE ALL ON FUNCTION crm_voice_start(uuid,uuid,text,integer,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_voice_start(uuid,uuid,text,integer,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION crm_voice_command(p_call uuid,p_key uuid,p_epoch integer,p_action text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_voice_calls%ROWTYPE; cfg crm_voice_config%ROWTYPE; previous crm_voice_effects%ROWTYPE;
 item crm_voice_messages%ROWTYPE; next_mode text; command jsonb:=jsonb_build_object('action',p_action,'epoch',p_epoch,'data',p_payload);
 next_epoch integer; evidence text;
BEGIN
 c:=crm_voice_authorized(p_call,false);
  IF p_action='delete' OR c.deleted_at IS NOT NULL OR c.delete_after<=now() THEN
   command:=jsonb_build_object('action',p_action,'epoch',p_epoch);
  END IF;
 PERFORM 1 FROM crm_voice_calls WHERE id=c.id FOR UPDATE;
 SELECT * INTO c FROM crm_voice_calls WHERE id=c.id;
 SELECT * INTO previous FROM crm_voice_effects WHERE call_id=c.id AND key='command:'||p_key::text;
 IF FOUND THEN
  IF previous.payload IS DISTINCT FROM command THEN RAISE EXCEPTION 'Operation key does not match'; END IF;
  RETURN crm_voice_session(c.id);
 END IF;
 IF p_action NOT IN ('consent','mode','pause','resume','remove','silence','ask','speak','recap','delete')
  THEN RAISE EXCEPTION 'Unknown call action'; END IF;
  IF p_action NOT IN ('delete','recap','remove') AND NOT (p_action='silence' AND COALESCE((p_payload->>'silenced')::boolean,false))
   AND (c.ended_at IS NOT NULL OR c.expires_at<=now() OR c.deleted_at IS NOT NULL)
  THEN RAISE EXCEPTION 'Call session ended or expired'; END IF;
 IF c.epoch IS DISTINCT FROM p_epoch THEN RAISE EXCEPTION 'Call assistance changed. Refresh before continuing'; END IF;
  IF c.epoch>=24 AND (p_action IN ('resume','mode') AND p_payload->>'mode' IS DISTINCT FROM 'off')
    THEN RAISE EXCEPTION 'Assistance session limit reached. Continue the ordinary human call.'; END IF;
 SELECT * INTO cfg FROM crm_voice_config WHERE location_id=c.location_id;
 next_epoch:=c.epoch;
 IF p_action IN ('consent','mode','pause','resume','remove','delete') THEN next_epoch:=next_epoch+1; END IF;
 IF p_action='consent' THEN
  evidence:=trim(p_payload->>'evidence');
  IF p_payload->>'policy_version' IS DISTINCT FROM cfg.policy_version OR length(COALESCE(evidence,'')) NOT BETWEEN 5 AND 500
   THEN RAISE EXCEPTION 'Approved disclosure and explicit consent evidence required'; END IF;
   IF c.staff_status<>'in-progress' OR c.customer_status<>'in-progress' OR c.staff_status IS NULL OR c.customer_status IS NULL OR NOT c.staff_joined OR NOT c.customer_joined
   THEN RAISE EXCEPTION 'Both human call legs must be connected before consent is attested'; END IF;
  IF (COALESCE((p_payload->>'listening')::boolean,false) OR COALESCE((p_payload->>'speaking')::boolean,false)) AND NOT cfg.speech_approved
   THEN RAISE EXCEPTION 'Speech processing has not been approved'; END IF;
  IF COALESCE((p_payload->>'recording')::boolean,false) AND NOT cfg.recording_approved THEN RAISE EXCEPTION 'Recording has not been approved'; END IF;
  IF COALESCE((p_payload->>'post_transcript')::boolean,false) AND
   (NOT cfg.recording_approved OR NOT cfg.speech_approved OR NOT COALESCE((p_payload->>'recording')::boolean,false))
   THEN RAISE EXCEPTION 'Post-call transcription needs separate recording and transcription consent'; END IF;
  c.consent:=jsonb_build_object('recording_at',CASE WHEN COALESCE((c.consent->>'recording')::boolean,false)
    AND COALESCE((p_payload->>'recording')::boolean,false) THEN COALESCE(c.consent->>'recording_at',c.consent->>'at') ELSE now()::text END,
   'listening',COALESCE((p_payload->>'listening')::boolean,false),
   'speaking',COALESCE((p_payload->>'speaking')::boolean,false),'recording',COALESCE((p_payload->>'recording')::boolean,false),
   'post_transcript',COALESCE((p_payload->>'post_transcript')::boolean,false),'evidence',evidence,
   'policy_version',cfg.policy_version,'at',now());
  c.mode:=CASE WHEN c.requested_mode='speak' AND (c.consent->>'speaking')::boolean AND (c.consent->>'listening')::boolean THEN 'speak'
   WHEN c.requested_mode<>'off' AND (c.consent->>'listening')::boolean THEN 'listen' ELSE 'off' END;
  c.paused:=false;
 ELSIF p_action='mode' THEN
  next_mode:=p_payload->>'mode';
  IF next_mode NOT IN ('off','listen','speak') OR next_mode IS NULL THEN RAISE EXCEPTION 'Invalid assistance mode'; END IF;
  c.requested_mode:=next_mode;c.paused:=false;
  c.mode:=CASE WHEN next_mode='speak' AND COALESCE((c.consent->>'listening')::boolean,false) AND COALESCE((c.consent->>'speaking')::boolean,false) THEN 'speak'
   WHEN next_mode<>'off' AND COALESCE((c.consent->>'listening')::boolean,false) THEN 'listen' ELSE 'off' END;
 ELSIF p_action='pause' THEN c.paused:=true;
 ELSIF p_action='resume' THEN
  IF c.mode='off' OR NOT COALESCE((c.consent->>'listening')::boolean,false) THEN RAISE EXCEPTION 'Invite and obtain consent before resuming'; END IF;
  c.paused:=false;
 ELSIF p_action='remove' THEN c.mode:='off';c.requested_mode:='off';c.paused:=true;
 ELSIF p_action='silence' THEN
  c.speech_silenced:=COALESCE((p_payload->>'silenced')::boolean,true);
  IF c.speech_silenced THEN c.output_version:=c.output_version+1; END IF;
 ELSIF p_action='ask' THEN
  IF c.mode='off' OR c.paused OR NOT COALESCE((c.consent->>'listening')::boolean,false) THEN RAISE EXCEPTION 'Call assistance is not listening'; END IF;
  IF length(trim(COALESCE(p_payload->>'text',''))) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'A short private question is required'; END IF;
  INSERT INTO crm_voice_jobs(call_id,epoch,source_key,question) VALUES(c.id,c.epoch,'staff:'||p_key,p_payload->>'text') ON CONFLICT DO NOTHING;
  INSERT INTO crm_voice_messages(call_id,kind,text,epoch) VALUES(c.id,'staff',p_payload->>'text',c.epoch);
 ELSIF p_action='speak' THEN
  IF c.mode<>'speak' OR c.paused OR c.speech_silenced OR NOT COALESCE((c.consent->>'speaking')::boolean,false)
   THEN RAISE EXCEPTION 'Speaking is not currently invited'; END IF;
  SELECT * INTO item FROM crm_voice_messages WHERE id=(p_payload->>'message_id')::uuid AND call_id=c.id AND kind='public_candidate' AND epoch=c.epoch;
  IF NOT FOUND OR item.text IS DISTINCT FROM p_payload->>'expected_text' OR length(item.text)>700 THEN RAISE EXCEPTION 'Review the exact current public response before speaking'; END IF;
  IF EXISTS(SELECT 1 FROM crm_voice_effects e WHERE call_id=c.id AND kind='speak' AND phase IN ('pending','dispatched','unknown')
   AND epoch=c.epoch AND COALESCE((e.payload->>'output_version')::integer,0)=c.output_version)
   THEN RAISE EXCEPTION 'Earlier speech is pending. Silence it before inviting another response'; END IF;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload) VALUES(c.id,'speak','speech:'||p_key,c.epoch,
   jsonb_build_object('message_id',item.id,'text',item.text,'output_version',c.output_version));
 ELSIF p_action='recap' THEN
  IF c.deleted_at IS NOT NULL OR (c.ended_at IS NOT NULL AND NOT COALESCE((c.consent->>'post_transcript')::boolean,false))
   THEN RAISE EXCEPTION 'No consented transcript is available. Use the normal manual note or composer'; END IF;
  INSERT INTO crm_voice_jobs(call_id,epoch,source_key,question) VALUES(c.id,c.epoch,'recap:'||p_key,
   'Prepare a private recap and a separate follow-up draft. Do not send or create anything.') ON CONFLICT DO NOTHING;
 ELSIF p_action='delete' THEN
  c.deleted_at:=COALESCE(c.deleted_at,now());c.mode:='off';c.requested_mode:='off';c.paused:=true;c.consent:=NULL;
  PERFORM crm_voice_scrub_content(c.id);
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload)
   SELECT c.id,'delete_recording','delete-recording:'||r.id,next_epoch,jsonb_build_object('recording_id',r.id,'sid',r.sid)
    FROM crm_voice_recordings r WHERE r.call_id=c.id AND r.deleted_at IS NULL
   ON CONFLICT(call_id,key) DO UPDATE SET phase='pending',cleanup_attempts=0,next_attempt_at=now(),updated_at=now()
    WHERE crm_voice_effects.phase IN ('failed','unknown') AND crm_voice_effects.cleanup_attempts>=5;
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload)
   SELECT c.id,'delete_transcript','delete-transcript:'||r.id,next_epoch,jsonb_build_object('recording_id',r.id,'sid',r.transcription_id)
    FROM crm_voice_recordings r WHERE r.call_id=c.id AND r.transcription_id IS NOT NULL ON CONFLICT DO NOTHING;
 END IF;
 IF next_epoch<>c.epoch THEN
  UPDATE crm_voice_jobs SET phase='cancelled' WHERE call_id=c.id AND phase='pending';
  UPDATE crm_voice_effects SET phase='cancelled',updated_at=now() WHERE call_id=c.id AND kind='speak' AND phase='pending';
  UPDATE crm_voice_proposals SET status='cancelled' WHERE call_id=c.id AND status='proposed';
  c.speech_silenced:=true;
 END IF;
 c.listening:=c.mode<>'off' AND NOT c.paused AND COALESCE((c.consent->>'listening')::boolean,false) AND c.ended_at IS NULL;
 UPDATE crm_voice_calls SET mode=c.mode,requested_mode=c.requested_mode,epoch=next_epoch,listening=c.listening,
  paused=c.paused,speech_silenced=c.speech_silenced,output_version=c.output_version,consent=c.consent,deleted_at=c.deleted_at,
  presence_until=CASE WHEN p_action IN ('consent','mode','resume') THEN now()+interval '30 seconds' ELSE presence_until END WHERE id=c.id;
 IF c.epoch>=24 AND p_action='consent' THEN
  UPDATE crm_voice_calls SET mode='off',requested_mode='off',listening=false,paused=true,speech_silenced=true WHERE id=c.id;
 END IF;
 IF p_action IN ('consent','mode','pause','resume','remove','silence','delete') THEN
  INSERT INTO crm_voice_effects(call_id,kind,key,epoch) VALUES(c.id,'sync','sync:'||p_key,next_epoch);
 END IF;
 INSERT INTO crm_voice_effects(call_id,kind,key,epoch,payload,phase) VALUES(c.id,'command','command:'||p_key,p_epoch,command,'succeeded');
 INSERT INTO crm_activity(tenant_id,location_id,thread_id,actor,kind,evidence)
 VALUES(c.tenant_id,c.location_id,c.thread_id,auth.uid(),'call_control',jsonb_build_object('call_id',c.id,'action',p_action,'epoch',next_epoch));
 RETURN crm_voice_session(c.id);
END; $$;
REVOKE ALL ON FUNCTION crm_voice_command(uuid,uuid,integer,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_voice_command(uuid,uuid,integer,text,jsonb) TO authenticated;
COMMIT;
