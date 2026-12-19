-- Multiple locations may share one Twilio account and sender.
-- Voice-ready locations can place calls without the staff-only pilot gate.
-- Do not apply until Harry approves. Dev and prod share one database.
-- Idempotent: constraint drop, CREATE OR REPLACE, and guarded function rewrites.

BEGIN;

CREATE OR REPLACE FUNCTION public.crm_staff_callback_phone(p_tenant uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE n text;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM information_schema.columns
  WHERE table_schema='public' AND table_name='coaches' AND column_name='phone') THEN RETURN NULL; END IF;
 EXECUTE 'SELECT phone FROM public.coaches WHERE user_id=$1 AND tenant_id=$2 AND phone ~ ''^\+[1-9][0-9]{7,14}$'' LIMIT 1'
  INTO n USING auth.uid(), p_tenant;
 RETURN n;
END; $$;
REVOKE ALL ON FUNCTION public.crm_staff_callback_phone(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_staff_callback_phone(uuid) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.crm_location_calling_open(l crm_locations) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 RETURN l.connection IN ('simulated','rehearsal')
  AND l.account_sid IS NOT NULL AND l.sender IS NOT NULL AND l.credential_ref IS NOT NULL
  AND EXISTS(SELECT 1 FROM crm_voice_config c WHERE c.location_id=l.location_id AND c.tenant_id=l.tenant_id
   AND c.enabled AND c.state='ready' AND c.application_sid IS NOT NULL AND c.key_sid IS NOT NULL
   AND c.media_origin LIKE 'https://%'
   AND length(trim(COALESCE(c.disclosure,''))) BETWEEN 20 AND 700
   AND c.retention_days BETWEEN 1 AND 30);
END; $$;
REVOKE ALL ON FUNCTION public.crm_location_calling_open(crm_locations) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_location_calling_open(crm_locations) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.crm_sync_location_twilio(
 p_location uuid, p_tenant uuid, p_account text, p_sender text, p_webhook text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE next_sender text; next_connection text;
BEGIN
 IF p_account IS NULL OR (p_account !~ '^AC[0-9a-fA-F]{32}$' AND left(p_account, 9)<>'AC_SYNTH_') THEN RETURN; END IF;
 SELECT CASE WHEN p_sender ~ '^\+[1-9][0-9]{7,14}$' THEN p_sender ELSE sender END INTO next_sender
  FROM crm_locations WHERE location_id=p_location AND tenant_id=p_tenant;
 IF next_sender IS NULL THEN RETURN; END IF;
 next_connection:=CASE WHEN left(p_account, 9)='AC_SYNTH_' THEN 'simulated' ELSE 'rehearsal' END;
 UPDATE crm_locations SET account_sid=p_account, sender=next_sender,
  credential_ref=CASE WHEN credential_ref IS NULL OR credential_ref='isolated-signer' THEN 'CRM_TWILIO_VAULT' ELSE credential_ref END,
  webhook_url=COALESCE(NULLIF(p_webhook,''), webhook_url),
  connection=next_connection
  WHERE location_id=p_location AND tenant_id=p_tenant;
END; $$;
REVOKE ALL ON FUNCTION public.crm_sync_location_twilio(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_sync_location_twilio(uuid,uuid,text,text,text) TO service_role;

-- Drop the single-location account lock. Same-tenant locations may share it.
DO $$
DECLARE c name;
BEGIN
 SELECT conname INTO c FROM pg_constraint
  WHERE conrelid='public.crm_locations'::regclass AND contype='u'
   AND pg_get_constraintdef(oid) ILIKE '%account_sid%';
 IF c IS NOT NULL THEN
  EXECUTE format('ALTER TABLE public.crm_locations DROP CONSTRAINT %I', c);
 END IF;
END $$;
CREATE INDEX IF NOT EXISTS crm_locations_account_sender_idx
 ON public.crm_locations (account_sid, sender) WHERE account_sid IS NOT NULL AND connection<>'missing';

-- Phone number first. A shared sender resolves only when one location already knows the other party.
CREATE OR REPLACE FUNCTION public.crm_resolve_twilio_location(p_account text, p_phone text, p_peer text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE ids uuid[]; peer_ids uuid[];
BEGIN
 SELECT array_agg(location_id ORDER BY location_id) INTO ids FROM crm_locations
  WHERE account_sid=p_account AND sender=p_phone AND connection<>'missing';
 IF COALESCE(cardinality(ids),0)=1 THEN RETURN ids[1]; END IF;
 IF COALESCE(cardinality(ids),0)>1 THEN
  IF p_peer IS NOT NULL THEN
   SELECT array_agg(DISTINCT t.location_id ORDER BY t.location_id) INTO peer_ids
    FROM crm_threads t WHERE t.location_id=ANY(ids) AND t.phone=p_peer;
   IF COALESCE(cardinality(peer_ids),0)=1 THEN RETURN peer_ids[1]; END IF;
  END IF;
  RETURN NULL;
 END IF;
 SELECT array_agg(location_id ORDER BY location_id) INTO ids FROM crm_locations
  WHERE account_sid=p_account AND connection<>'missing';
 IF COALESCE(cardinality(ids),0)=1 THEN RETURN ids[1]; END IF;
 -- A disconnected binding still receives STOP. Do not guess among shared disconnected senders.
 SELECT array_agg(location_id ORDER BY location_id) INTO ids FROM crm_locations
  WHERE account_sid=p_account AND sender=p_phone AND connection='missing';
 IF COALESCE(cardinality(ids),0)=1 THEN RETURN ids[1]; END IF;
 IF COALESCE(cardinality(ids),0)>1 AND p_peer IS NOT NULL THEN
  SELECT array_agg(DISTINCT t.location_id ORDER BY t.location_id) INTO peer_ids
   FROM crm_threads t WHERE t.location_id=ANY(ids) AND t.phone=p_peer;
  IF COALESCE(cardinality(peer_ids),0)=1 THEN RETURN peer_ids[1]; END IF;
 END IF;
 RETURN NULL;
END; $$;
REVOKE ALL ON FUNCTION public.crm_resolve_twilio_location(text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_resolve_twilio_location(text,text,text) TO service_role;

-- Open calls do not use the pilot daily cap. The staff-pilot cap still counts
-- through crm_contact_attempt_count; rechecking one call must not count that
-- same outbox row when the inline cap query is still present.
CREATE OR REPLACE FUNCTION public.crm_open_call_prepare(p_location uuid, p_thread uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
<<open_prepare>>
DECLARE l crm_locations%ROWTYPE; t crm_threads%ROWTYPE; o crm_outbox%ROWTYPE;
 reason text; v_id uuid; result jsonb:='[]'::jsonb; payload jsonb; handset text; empty_pilot crm_pilot_config%ROWTYPE;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF l.location_id IS NULL OR NOT public.crm_location_calling_open(l) THEN RETURN '[]'::jsonb; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||p_location::text,0));
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 FOR o IN SELECT * FROM crm_outbox WHERE location_id=p_location AND purpose='call' AND status='queued'
   AND (scheduled_at IS NULL OR scheduled_at<=now())
   AND (p_thread IS NULL OR thread_id=p_thread) ORDER BY created_at FOR UPDATE LOOP
  SELECT * INTO t FROM crm_threads WHERE id=o.thread_id AND location_id=p_location FOR UPDATE;
  reason:=public.crm_pilot_reason(l,t,o,empty_pilot);
  IF reason IS NOT NULL THEN
   UPDATE crm_outbox SET status=CASE WHEN open_prepare.reason='STOP suppression' THEN 'suppressed' ELSE 'held' END,
    reason=open_prepare.reason WHERE id=o.id;
   CONTINUE;
  END IF;
  SELECT COALESCE(NULLIF(staff_handset,''), public.crm_staff_callback_phone(l.tenant_id)) INTO handset
   FROM crm_voice_calls WHERE id=o.id;
  payload:=jsonb_build_object('account_sid',l.account_sid,'sender',l.sender,'recipient',t.phone,
   'staff_handset',handset,'credential_ref',l.credential_ref,'callback_url',l.webhook_url,
   'kind','call','body',o.body,'approval','location-voice','approved_numbers','[]'::jsonb,'open_calling',true);
  INSERT INTO crm_pilot_attempts(location_id,outbox_id,policy_revision,request)
   VALUES(p_location,o.id,0,payload)
   ON CONFLICT(outbox_id) DO UPDATE SET phase='prepared',request=EXCLUDED.request,
    policy_revision=EXCLUDED.policy_revision,result=NULL
    WHERE crm_pilot_attempts.phase IN ('prepared','blocked')
   RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN result:=result||to_jsonb(v_id); END IF;
 END LOOP;
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION public.crm_open_call_prepare(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_open_call_prepare(uuid,uuid) TO service_role;

-- calling-open-v1 on the contact status function.
DO $patch$
DECLARE f text;
BEGIN
 SELECT pg_get_functiondef('public.crm_contact_call_status(uuid,uuid)'::regprocedure) INTO f;
 IF position('calling-open-v1' IN f)>0 THEN RETURN; END IF;
 IF position('calls jsonb; blocked text;' IN f)=0
  OR position('WHEN p.location_id IS NULL OR l.connection NOT IN (''simulated'',''rehearsal'') THEN ''Calling is not connected for this location.''' IN f)=0
  OR position('COALESCE(a.actor=auth.uid() AND p.operator_id=auth.uid()' IN f)=0
  OR position('''methods'',jsonb_build_object(''phone'',jsonb_build_object(''ready'',blocked IS NULL,''reason'',blocked),' IN f)=0
  THEN RAISE EXCEPTION 'crm_contact_call_status drift; shared calling was not applied'; END IF;
 f:=replace(f,'calls jsonb; blocked text;','calls jsonb; blocked text; phone_reason text; handset text;');
 f:=replace(f,$old$SELECT * INTO p FROM crm_pilot_config WHERE location_id=p_location;
 blocked:=CASE
  WHEN p.location_id IS NULL OR l.connection NOT IN ('simulated','rehearsal') THEN 'Calling is not connected for this location.'$old$,
 $new$SELECT * INTO p FROM crm_pilot_config WHERE location_id=p_location;
 handset:=COALESCE(NULLIF(p.staff_handset,''), public.crm_staff_callback_phone(l.tenant_id));
 -- calling-open-v1: voice-ready locations do not use the staff-only pilot gate.
 blocked:=CASE
  WHEN public.crm_location_calling_open(l) THEN CASE
    WHEN p_thread IS NOT NULL AND COALESCE(t.phone,'') !~ '^\+[1-9][0-9]{7,14}$' THEN 'A valid destination phone is required.'
    WHEN p_thread IS NOT NULL AND t.data->>'hold'='STOP' THEN 'Calling is blocked for this contact.'
    WHEN p_thread IS NOT NULL AND NOT COALESCE((t.data->>'voice_consent')::boolean,false) THEN 'Voice call permission has not been recorded.'
    ELSE NULL END
  WHEN p.location_id IS NULL OR l.connection NOT IN ('simulated','rehearsal') THEN 'Calling is not connected for this location.'$new$);
 f:=replace(f,$old$ ELSE NULL END;
 SELECT COALESCE(jsonb_agg(row_to_json(c) ORDER BY c.created_at DESC),'[]') INTO calls FROM ($old$,
 $new$ ELSE NULL END;
 phone_reason:=CASE
  WHEN blocked IS NOT NULL THEN blocked
  WHEN public.crm_location_calling_open(l) AND handset IS NULL
   THEN 'Add a callback phone on your staff profile to use My phone. Browser calling is available.'
  ELSE NULL END;
 SELECT COALESCE(jsonb_agg(row_to_json(c) ORDER BY c.created_at DESC),'[]') INTO calls FROM ($new$);
 f:=replace(f,$old$COALESCE(a.actor=auth.uid() AND p.operator_id=auth.uid()
    AND crm_pilot_operator_allowed(auth.uid(),l.tenant_id,p_location),false) AS can_control,$old$,
 $new$COALESCE(a.actor=auth.uid() AND crm_can_access(l.tenant_id,p_location) AND
    (public.crm_location_calling_open(l) OR (p.operator_id=auth.uid()
     AND crm_pilot_operator_allowed(auth.uid(),l.tenant_id,p_location))),false) AS can_control,$new$);
 f:=replace(f,'''methods'',jsonb_build_object(''phone'',jsonb_build_object(''ready'',blocked IS NULL,''reason'',blocked),',
  '''eligibility'',jsonb_build_object(''ready'',blocked IS NULL,''reason'',blocked),'||E'\n  '||
  '''methods'',jsonb_build_object(''phone'',jsonb_build_object(''ready'',phone_reason IS NULL,''reason'',phone_reason),');
 EXECUTE f;
END $patch$;

DO $patch$
DECLARE f text;
BEGIN
 SELECT pg_get_functiondef('public.crm_contact_call_start(uuid,uuid,text,integer)'::regprocedure) INTO f;
 IF position('eligibility,ready' IN f)>0 THEN RETURN; END IF;
 IF position('methods,phone,ready' IN f)=0 THEN RAISE EXCEPTION 'crm_contact_call_start drift; shared calling was not applied'; END IF;
 f:=replace(f,$old$IF NOT COALESCE((current_state#>>'{methods,phone,ready}')::boolean,false)
  THEN RAISE EXCEPTION '%',current_state#>>'{methods,phone,reason}'; END IF;$old$,
 $new$IF NOT COALESCE((current_state#>>'{eligibility,ready}')::boolean,(current_state#>>'{methods,phone,ready}')::boolean,false)
  THEN RAISE EXCEPTION '%',COALESCE(current_state#>>'{eligibility,reason}',current_state#>>'{methods,phone,reason}'); END IF;$new$);
 EXECUTE f;
END $patch$;

DO $patch$
DECLARE f text;
BEGIN
 SELECT pg_get_functiondef('public.crm_contact_call_target(uuid,uuid)'::regprocedure) INTO f;
 IF position('crm_location_calling_open' IN f)>0 THEN RETURN; END IF;
 IF position('JOIN crm_pilot_config p ON p.location_id=o.location_id' IN f)=0
  OR position('AND p.operator_id=auth.uid();' IN f)=0
  THEN RAISE EXCEPTION 'crm_contact_call_target drift; shared calling was not applied'; END IF;
 f:=replace(f,'JOIN crm_pilot_config p ON p.location_id=o.location_id','LEFT JOIN crm_pilot_config p ON p.location_id=o.location_id');
 f:=replace(f,'AND p.operator_id=auth.uid();','AND (p.operator_id=auth.uid() OR public.crm_location_calling_open(l));');
 EXECUTE f;
END $patch$;

DO $patch$
DECLARE f text;
BEGIN
 SELECT pg_get_functiondef('public.crm_voice_snapshot(uuid,uuid)'::regprocedure) INTO f;
 IF position('eligibility' IN f)>0 AND position('base->''eligibility''' IN f)>0 THEN RETURN; END IF;
 IF position('ready AND COALESCE((base->''methods''->''phone''->>''ready'')::boolean,false)' IN f)=0
  THEN RAISE EXCEPTION 'crm_voice_snapshot drift; shared calling was not applied'; END IF;
 f:=replace(f,
  'jsonb_build_object(''ready'',ready AND COALESCE((base->''methods''->''phone''->>''ready'')::boolean,false),'||E'\n   ''reason'',CASE WHEN NOT ready THEN why ELSE base->''methods''->''phone''->>''reason'' END)',
  'jsonb_build_object(''ready'',ready AND COALESCE((base->''eligibility''->>''ready'')::boolean,(base->''methods''->''phone''->>''ready'')::boolean,false),'||E'\n   ''reason'',CASE WHEN NOT ready THEN why'||E'\n    WHEN COALESCE((base->''eligibility''->>''ready'')::boolean,(base->''methods''->''phone''->>''ready'')::boolean,false) THEN NULL'||E'\n    ELSE COALESCE(base->''eligibility''->>''reason'',base->''methods''->''phone''->>''reason'') END)');
 EXECUTE f;
END $patch$;

DO $patch$
DECLARE f text;
BEGIN
 SELECT pg_get_functiondef('public.crm_voice_start(uuid,uuid,text,integer,jsonb)'::regprocedure) INTO f;
 IF position('crm_staff_callback_phone' IN f)>0 THEN RETURN; END IF;
 IF position('base:=crm_contact_call_start(p_location,p_thread,p_key,p_revision);' IN f)=0
  OR position('OR COALESCE((p_options->>''request_recording'')::boolean,false) OR COALESCE((p_options->>''request_transcript'')::boolean,false)' IN f)=0
  OR position('l.account_sid,l.sender,p.staff_handset,t.phone,' IN f)=0
  THEN RAISE EXCEPTION 'crm_voice_start drift; shared calling was not applied'; END IF;
 f:=replace(f,$old$ END IF;
 -- Same durable outbox and authoritative ordinary calling rules, not another dial queue.
 base:=crm_contact_call_start(p_location,p_thread,p_key,p_revision);$old$,
 $new$ END IF;
 IF method='phone' AND NOT COALESCE((crm_contact_call_status(p_location,p_thread)#>>'{methods,phone,ready}')::boolean,false) THEN
  RAISE EXCEPTION '%',COALESCE(crm_contact_call_status(p_location,p_thread)#>>'{methods,phone,reason}','My phone is not ready');
 END IF;
 -- Same durable outbox and authoritative ordinary calling rules, not another dial queue.
 base:=crm_contact_call_start(p_location,p_thread,p_key,p_revision);$new$);
 f:=replace(f,
  'IF mode<>''off'' OR COALESCE((p_options->>''request_recording'')::boolean,false) OR COALESCE((p_options->>''request_transcript'')::boolean,false) THEN',
  'IF mode<>''off'' OR COALESCE((p_options->>''request_transcript'')::boolean,false) THEN');
 f:=replace(f,'l.account_sid,l.sender,p.staff_handset,t.phone,',
  'l.account_sid,l.sender,COALESCE(NULLIF(p.staff_handset,''''), public.crm_staff_callback_phone(l.tenant_id)),t.phone,');
 EXECUTE f;
END $patch$;

DO $patch$
DECLARE f text;
BEGIN
 SELECT pg_get_functiondef('public.crm_voice_admin(uuid,uuid,text,uuid,text,jsonb)'::regprocedure) INTO f;
 IF position('crm_sync_location_twilio' IN f)>0 THEN RETURN; END IF;
 IF position('OR NOT crm_pilot_operator_allowed(p_actor,p_tenant,p_location) THEN RAISE EXCEPTION ''Location manager not authorized'';' IN f)=0
  OR position('WHERE location_id=p_location RETURNING * INTO cfg;'||E'\n  ELSIF p_action=''verify_origin'' THEN' IN f)=0
  THEN RAISE EXCEPTION 'crm_voice_admin drift; shared calling was not applied'; END IF;
 f:=replace(f,' OR NOT crm_pilot_operator_allowed(p_actor,p_tenant,p_location) THEN RAISE EXCEPTION ''Location manager not authorized'';',
  ' THEN RAISE EXCEPTION ''Location manager not authorized'';');
 f:=replace(f,'WHERE location_id=p_location RETURNING * INTO cfg;'||E'\n  ELSIF p_action=''verify_origin'' THEN',
  'WHERE location_id=p_location RETURNING * INTO cfg;'||E'\n   IF p_data->>''account_sid'' IS NOT NULL THEN'||E'\n    PERFORM public.crm_sync_location_twilio(p_location,p_tenant,p_data->>''account_sid'',NULLIF(p_data->>''sender'',''''),NULLIF(p_data->>''webhook_url'',''''));'||E'\n   END IF;'||E'\n  ELSIF p_action=''verify_origin'' THEN');
 EXECUTE f;
END $patch$;

DO $patch$
DECLARE f text;
BEGIN
 SELECT pg_get_functiondef('public.crm_pilot_reason(crm_locations,crm_threads,crm_outbox,crm_pilot_config)'::regprocedure) INTO f;
 IF position('crm_location_calling_open' IN f)=0 THEN
  IF position('IF NOT p.active OR p.paused THEN RETURN ''Pilot paused; queued work retained''; END IF;' IN f)=0
   THEN RAISE EXCEPTION 'crm_pilot_reason drift; shared calling was not applied'; END IF;
  f:=replace(f,$old$IF NOT p.active OR p.paused THEN RETURN 'Pilot paused; queued work retained'; END IF;$old$,
 $new$IF o.purpose='call' AND public.crm_location_calling_open(l) THEN
  IF l.connection='missing' OR l.sender IS NULL OR l.account_sid IS NULL THEN RETURN 'Location disconnected; reconnect and review before release'; END IF;
  IF d->>'hold'='STOP' THEN RETURN 'STOP suppression'; END IF;
  IF COALESCE(t.phone,'') !~ '^\+[1-9][0-9]{7,14}$' THEN RETURN 'Valid destination phone required'; END IF;
  IF NOT COALESCE((d->>'voice_consent')::boolean,false) THEN RETURN 'Recorded inquiry permission required'; END IF;
  RETURN NULL;
 END IF;
 IF NOT p.active OR p.paused THEN RETURN 'Pilot paused; queued work retained'; END IF;$new$);
 END IF;
 -- A call attempt reserves one cap unit. Rechecking that same row must not count it again.
 IF position('id IS DISTINCT FROM o.id' IN f)=0 AND position('AND attempted_at>now()' IN f)>0 THEN
  f:=replace(f,'AND attempted_at>now()','AND id IS DISTINCT FROM o.id AND attempted_at>now()');
 END IF;
 EXECUTE f;
END $patch$;

DO $patch$
DECLARE f text;
BEGIN
 SELECT pg_get_functiondef('public.crm_pilot_prepare(uuid,uuid,boolean)'::regprocedure) INTO f;
 IF position('crm_open_call_prepare' IN f)>0 THEN RETURN; END IF;
 IF position('IF l.location_id IS NULL OR p.location_id IS NULL THEN RETURN ''[]''; END IF;' IN f)=0
  THEN RAISE EXCEPTION 'crm_pilot_prepare drift; shared calling was not applied'; END IF;
 f:=replace(f,$old$IF l.location_id IS NULL OR p.location_id IS NULL THEN RETURN '[]'; END IF;$old$,
 $new$IF l.location_id IS NULL THEN RETURN '[]'; END IF;
 IF p.location_id IS NULL THEN
  IF NOT public.crm_location_calling_open(l) THEN RETURN '[]'; END IF;
  IF NOT p_worker AND NOT COALESCE(public.crm_can_access(l.tenant_id,p_location),false) THEN
   RAISE EXCEPTION 'Location not authorized'; END IF;
  RETURN public.crm_open_call_prepare(p_location,p_thread);
 END IF;$new$);
 EXECUTE f;
END $patch$;

DO $patch$
DECLARE f text;
BEGIN
 SELECT pg_get_functiondef('public.crm_execute_inquiry(uuid,jsonb)'::regprocedure) INTO f;
 IF position('crm_location_calling_open' IN f)>0 THEN RETURN; END IF;
 IF position('k IN (''send'',''call'') AND' IN f)=0
  OR position('ELSIF p.location_id IS NOT NULL AND k=''call'' THEN' IN f)=0
  OR position('IF auth.uid()<>p.operator_id OR p_command->>''source''=''agent'' THEN RAISE EXCEPTION ''Designated staff operator must initiate calls''; END IF;' IN f)=0
  THEN RAISE EXCEPTION 'crm_execute_inquiry drift; shared calling was not applied'; END IF;
 f:=replace(f,'k IN (''send'',''call'') AND','k IN (''send'',''call'') AND NOT (k=''call'' AND public.crm_location_calling_open(l)) AND');
 f:=replace(f,'ELSIF p.location_id IS NOT NULL AND k=''call'' THEN','ELSIF k=''call'' AND (p.location_id IS NOT NULL OR public.crm_location_calling_open(l)) THEN');
 f:=replace(f,'IF auth.uid()<>p.operator_id OR p_command->>''source''=''agent'' THEN RAISE EXCEPTION ''Designated staff operator must initiate calls''; END IF;',
  'IF NOT public.crm_location_calling_open(l) AND (auth.uid()<>p.operator_id OR p_command->>''source''=''agent'') THEN RAISE EXCEPTION ''Designated staff operator must initiate calls''; END IF;');
 EXECUTE f;
END $patch$;

DO $patch$
DECLARE f text; needle text; repl text;
BEGIN
 IF to_regprocedure('public.crm_provider_event(text,text,jsonb)') IS NULL THEN RETURN; END IF;
 SELECT pg_get_functiondef('public.crm_provider_event(text,text,jsonb)'::regprocedure) INTO f;
 IF position('crm_resolve_twilio_location' IN f)>0 THEN RETURN; END IF;
 needle:='SELECT * INTO l FROM crm_locations WHERE account_sid = p_account AND sender = p_destination AND connection <> ''missing'';';
 repl:='SELECT * INTO l FROM crm_locations WHERE location_id = public.crm_resolve_twilio_location(p_account, p_destination, CASE WHEN p_event->>''kind'' IN (''inbound'',''inbound_call'') THEN p_event->>''From'' ELSE p_event->>''To'' END);';
 IF position(needle IN f)=0 THEN
  needle:='SELECT * INTO l FROM crm_locations WHERE account_sid=p_account AND sender=p_destination AND connection<>''missing'';';
  IF position(needle IN f)=0 THEN RAISE EXCEPTION 'crm_provider_event location lookup drift'; END IF;
 END IF;
 EXECUTE replace(f, needle, repl);
END $patch$;

DO $patch$
DECLARE f text;
BEGIN
 SELECT pg_get_functiondef('public.crm_pilot_inbound(text,jsonb)'::regprocedure) INTO f;
 IF position('crm_resolve_twilio_location' IN f)>0 THEN RETURN; END IF;
 IF position('SELECT * INTO l FROM crm_locations WHERE account_sid=p_account;' IN f)=0
  THEN RAISE EXCEPTION 'crm_pilot_inbound drift; shared calling was not applied'; END IF;
 f:=replace(f,$old$SELECT * INTO l FROM crm_locations WHERE account_sid=p_account;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));$old$,
 $new$SELECT * INTO l FROM crm_locations WHERE location_id=public.crm_resolve_twilio_location(p_account, p_event->>'To', p_event->>'From');
 IF l.location_id IS NULL THEN RAISE EXCEPTION 'Provider pilot identities not authorized'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));$new$);
 f:=replace(f,$old$IF p.location_id IS NULL OR sid IS NULL OR p_event->>'To' IS DISTINCT FROM l.sender
  OR NOT COALESCE(l.sender=ANY(p.approved_numbers),false)
  OR NOT COALESCE((p_event->>'From')=ANY(p.approved_numbers),false) THEN
  RAISE EXCEPTION 'Provider pilot identities not authorized'; END IF;$old$,
 $new$IF sid IS NULL OR p_event->>'To' IS DISTINCT FROM l.sender
  OR COALESCE(p_event->>'From','') !~ '^\+[1-9][0-9]{7,14}$'
  OR (NOT public.crm_location_calling_open(l) AND (p.location_id IS NULL
   OR NOT COALESCE(l.sender=ANY(p.approved_numbers),false)
   OR NOT COALESCE((p_event->>'From')=ANY(p.approved_numbers),false))) THEN
  RAISE EXCEPTION 'Provider pilot identities not authorized'; END IF;$new$);
 EXECUTE f;
END $patch$;

DO $patch$
DECLARE f text;
BEGIN
 IF to_regprocedure('public.crm_messaging_enable(uuid,uuid,text,uuid,text,jsonb)') IS NULL THEN RETURN; END IF;
 SELECT pg_get_functiondef('public.crm_messaging_enable(uuid,uuid,text,uuid,text,jsonb)'::regprocedure) INTO f;
 IF position('mc.tenant_id<>p_tenant' IN f)>0 THEN RETURN; END IF;
 IF position('mc.sender=v_sender AND mc.location_id<>p_location) THEN' IN f)=0
  THEN RAISE EXCEPTION 'crm_messaging_enable sender ownership drift'; END IF;
 EXECUTE replace(f,'mc.sender=v_sender AND mc.location_id<>p_location) THEN',
  'mc.sender=v_sender AND mc.location_id<>p_location AND mc.tenant_id<>p_tenant) THEN');
END $patch$;

COMMIT;
