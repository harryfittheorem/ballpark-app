-- Fix CRM browser calling webhook callback_url and remove leftover voice_consent gate in crm_pilot_reason:
-- 1) crm_voice_internal: append /api/crm/calls/media when media_origin is a bare origin so voiceBase() accepts it.
-- 2) crm_pilot_reason: follow DND-only policy (STOP + valid E.164 phone) for voice-ready locations, matching crm_contact_call_status.
BEGIN;

CREATE OR REPLACE FUNCTION public.crm_pilot_reason(l public.crm_locations, t public.crm_threads, o public.crm_outbox, p public.crm_pilot_config)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE d jsonb:=t.data; h int; channel text;
BEGIN
 IF o.purpose='call' AND public.crm_location_calling_open(l) THEN
  IF l.connection='missing' OR l.sender IS NULL OR l.account_sid IS NULL THEN RETURN 'Location disconnected; reconnect and review before release'; END IF;
  IF d->>'hold'='STOP' THEN RETURN 'STOP suppression'; END IF;
  IF COALESCE(t.phone,'') !~ '^\+[1-9][0-9]{7,14}$' THEN RETURN 'Valid destination phone required'; END IF;
  RETURN NULL;
 END IF;
 IF NOT p.active OR p.paused THEN RETURN 'Pilot paused; queued work retained'; END IF;
 IF l.connection='missing' THEN RETURN 'Location disconnected; reconnect and review before release'; END IF;
 IF l.connection NOT IN ('simulated','rehearsal') THEN RETURN 'Unapproved pilot connection'; END IF;
 IF p.approval='' OR l.dispatch_policy IS NULL THEN RETURN 'Approved contact policy required'; END IF;
 IF NOT crm_pilot_operator_allowed(p.operator_id,l.tenant_id,l.location_id) THEN
  RETURN 'Designated operator role or location grant missing'; END IF;
 IF NOT l.sender=ANY(p.approved_numbers) OR NOT t.phone=ANY(p.approved_numbers) THEN
  RETURN 'Sender or destination is not an approved staff test identity'; END IF;
 IF o.author<>'staff' THEN RETURN 'Outbound pilot work requires explicit staff review'; END IF;
 IF NOT EXISTS(SELECT 1 FROM crm_actions a WHERE a.location_id=l.location_id
  AND a.key=o.logical_key AND a.actor=p.operator_id AND a.thread_id=t.id
  AND a.payload->>'kind' IN ('send','call')) THEN
  RETURN 'Designated operator review evidence required'; END IF;
 IF d->>'hold'='STOP' THEN RETURN 'STOP suppression'; END IF;
 IF NOT crm_reply_identity_allowed(d) THEN RETURN 'Contact details need review'; END IF;
 channel:=CASE WHEN o.purpose='call' THEN 'voice_consent' ELSE 'consent' END;
 IF NOT COALESCE((d->>channel)::boolean,false) THEN RETURN 'Recorded inquiry permission required'; END IF;
 IF o.revision<>(d->>'revision')::int THEN RETURN 'Conversation changed; staff review required'; END IF;
 IF o.purpose='inquiry' AND d->'booking'<>'null'::jsonb THEN RETURN 'Verified booking stopped sales follow-up'; END IF;
 IF o.purpose='call' AND (p.staff_handset IS NULL OR NOT p.staff_handset=ANY(p.approved_numbers)
  OR p.staff_handset IN (l.sender,t.phone)) THEN RETURN 'Distinct approved staff handset required'; END IF;
 IF NULLIF(d->>'recipient_timezone','') IS NULL THEN RETURN 'Recipient timezone unresolved'; END IF;
 h:=extract(hour FROM now() AT TIME ZONE l.timezone);
 IF h<(l.dispatch_policy->>'start_hour')::int OR h>=(l.dispatch_policy->>'end_hour')::int THEN
  RETURN 'Outside facility contact window'; END IF;
 h:=extract(hour FROM now() AT TIME ZONE (d->>'recipient_timezone'));
 IF h<(l.dispatch_policy->>'start_hour')::int OR h>=(l.dispatch_policy->>'end_hour')::int THEN
  RETURN 'Outside recipient contact window'; END IF;
 IF crm_contact_attempt_count(l.location_id,t.id,t.phone)>=(l.dispatch_policy->>'daily_cap')::int THEN
  RETURN 'Approved contact cap reached'; END IF;
 IF o.body='' OR o.body~'\{\{|\[[^]]*\]' THEN RETURN 'Reviewed resolved content required'; END IF;
 RETURN NULL;
END; $function$;

CREATE OR REPLACE FUNCTION public.crm_voice_internal(p_operation text, p_id uuid, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
   'callback_url',CASE WHEN c.media_origin ~ '^https://[^/]+$' THEN c.media_origin || '/api/crm/calls/media' ELSE c.media_origin END,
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
END; $function$;

COMMIT;
