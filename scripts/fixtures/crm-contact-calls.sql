-- ISOLATED REHEARSAL ONLY. Do not move into supabase/migrations without explicit
-- shared-schema approval: post-merge setup automatically pushes that directory.
-- Reuses the dispatch ledger; enables no routing, accounts or audio processing.
BEGIN;
CREATE FUNCTION public.crm_contact_call_status(p_location uuid,p_thread uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; p crm_pilot_config%ROWTYPE; t crm_threads%ROWTYPE;
 calls jsonb; blocked text;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN
  RAISE EXCEPTION 'Location not authorized'; END IF;
 IF p_thread IS NOT NULL THEN
  SELECT * INTO t FROM crm_threads WHERE id=p_thread AND location_id=p_location AND tenant_id=l.tenant_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conversation not found at this location'; END IF;
 END IF;
 SELECT * INTO p FROM crm_pilot_config WHERE location_id=p_location;
 blocked:=CASE
  WHEN p.location_id IS NULL OR l.connection NOT IN ('simulated','rehearsal') THEN 'Calling is not connected for this location.'
  WHEN p.operator_id IS DISTINCT FROM auth.uid() OR NOT crm_pilot_operator_allowed(auth.uid(),l.tenant_id,p_location)
   THEN 'Calling is not enabled for your staff account at this location.'
  WHEN NOT p.active OR p.paused THEN 'Calling is paused for this location.'
  WHEN p.staff_handset IS NULL THEN 'Your callback phone needs to be connected.'
  WHEN p.last_worker_at IS NULL OR p.last_worker_at<now()-interval '90 seconds'
   THEN 'The calling service is unavailable. Try refreshing shortly.'
  WHEN p_thread IS NOT NULL AND NOT t.phone=ANY(p.approved_numbers) THEN 'This recipient is not approved for the current calling connection.'
  WHEN p_thread IS NOT NULL AND t.data->>'hold'='STOP' THEN 'Calling is blocked for this contact.'
  WHEN p_thread IS NOT NULL AND NOT COALESCE((t.data->>'voice_consent')::boolean,false) THEN 'Voice call permission has not been recorded.'
  ELSE NULL END;
 SELECT COALESCE(jsonb_agg(row_to_json(c) ORDER BY c.created_at DESC),'[]') INTO calls FROM (
  SELECT o.id,o.thread_id,o.logical_key AS operation_key,COALESCE(ct.data->>'parent','Contact') AS contact_name,ct.phone,
   a.actor AS actor_id,o.status,o.reason,o.created_at,o.attempted_at,
   COALESCE(pa.request->>'account_sid' LIKE 'AC_SYNTH_%',l.connection='simulated') AS simulated,
   COALESCE(a.actor=auth.uid() AND p.operator_id=auth.uid()
    AND crm_pilot_operator_allowed(auth.uid(),l.tenant_id,p_location),false) AS can_control,
   (SELECT jsonb_build_object('status',e.status,'at',e.received_at,
     'duration_seconds',CASE WHEN e.evidence->>'CallDuration'~'^[0-9]{1,7}$' THEN (e.evidence->>'CallDuration')::int ELSE NULL END)
    FROM crm_provider_events e WHERE e.location_id=p_location AND e.tenant_id=l.tenant_id
     AND e.kind='call_staff_status' AND e.evidence->>'attempt_id'=pa.id::text
    ORDER BY CASE WHEN e.status IN ('completed','busy','no-answer','failed','canceled') THEN 0 ELSE 1 END,
     CASE e.status WHEN 'in-progress' THEN 0 WHEN 'ringing' THEN 1 ELSE 2 END,e.received_at DESC LIMIT 1) AS staff,
   (SELECT jsonb_build_object('status',e.status,'at',e.received_at,
     'duration_seconds',CASE WHEN e.evidence->>'CallDuration'~'^[0-9]{1,7}$' THEN (e.evidence->>'CallDuration')::int ELSE NULL END)
    FROM crm_provider_events e WHERE e.location_id=p_location AND e.tenant_id=l.tenant_id
     AND e.kind='call_recipient_status' AND e.evidence->>'attempt_id'=pa.id::text
    ORDER BY CASE WHEN e.status IN ('completed','busy','no-answer','failed','canceled') THEN 0 ELSE 1 END,
     CASE e.status WHEN 'in-progress' THEN 0 WHEN 'ringing' THEN 1 ELSE 2 END,e.received_at DESC LIMIT 1) AS recipient
  FROM crm_outbox o JOIN crm_threads ct ON ct.id=o.thread_id AND ct.location_id=p_location
   JOIN crm_actions a ON a.location_id=o.location_id AND a.key=o.logical_key AND a.thread_id=o.thread_id
   LEFT JOIN crm_pilot_attempts pa ON pa.outbox_id=o.id
  WHERE o.location_id=p_location AND o.tenant_id=l.tenant_id AND o.purpose='call'
   AND (p_thread IS NULL AND a.actor=auth.uid() OR o.thread_id=p_thread)
  ORDER BY o.created_at DESC LIMIT 50
 ) c;
 RETURN jsonb_build_object('actor_id',auth.uid(),'location_id',p_location,'caller',l.sender,
  'thread',CASE WHEN p_thread IS NULL THEN NULL ELSE jsonb_build_object(
    'id',t.id,'name',t.data->>'parent','phone',t.phone,'revision',(t.data->>'revision')::int,
    'voice_consent',COALESCE((t.data->>'voice_consent')::boolean,false)) END,
  'methods',jsonb_build_object('phone',jsonb_build_object('ready',blocked IS NULL,'reason',blocked),
    'browser',jsonb_build_object('ready',false,'reason','Browser calling is not connected yet. Use My phone when available.')),
  'agent',jsonb_build_object('ready',false,'reason','Live call assistance is not connected yet. You can still make an ordinary call.'),
  'calls',calls);
END; $$;
REVOKE ALL ON FUNCTION public.crm_contact_call_status(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_contact_call_status(uuid,uuid) TO authenticated;
-- Prevent a second call across contacts/tabs/locations atomically. Dispatch
-- still runs through the unchanged staff review, consent and transport rules.
CREATE FUNCTION public.crm_contact_call_start(p_location uuid,p_thread uuid,p_key text,p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; current_state jsonb; previous crm_actions%ROWTYPE;
 command jsonb:=jsonb_build_object('kind','call','key',p_key,'thread_id',p_thread,'revision',p_revision);
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN RAISE EXCEPTION 'Stable call action key required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-call:'||l.tenant_id::text||':'||auth.uid()::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||p_location::text,0));
 SELECT * INTO previous FROM crm_actions WHERE location_id=p_location AND key=p_key;
 IF FOUND THEN
  IF previous.actor IS DISTINCT FROM auth.uid() OR previous.payload IS DISTINCT FROM command
   THEN RAISE EXCEPTION 'Call action key does not match the reviewed request'; END IF;
  RETURN crm_contact_call_status(p_location,p_thread);
 END IF;
 current_state:=crm_contact_call_status(p_location,p_thread);
 IF NOT COALESCE((current_state#>>'{methods,phone,ready}')::boolean,false)
  THEN RAISE EXCEPTION '%',current_state#>>'{methods,phone,reason}'; END IF;
 IF EXISTS(
  SELECT 1 FROM crm_outbox o JOIN crm_actions a ON a.location_id=o.location_id AND a.key=o.logical_key
   LEFT JOIN crm_pilot_attempts pa ON pa.outbox_id=o.id
  WHERE o.tenant_id=l.tenant_id AND o.purpose='call' AND a.actor=auth.uid()
   AND o.status NOT IN ('suppressed','failed')
   AND NOT EXISTS(SELECT 1 FROM crm_provider_events e WHERE e.location_id=o.location_id
    AND e.tenant_id=l.tenant_id AND e.kind='call_staff_status' AND e.evidence->>'attempt_id'=pa.id::text
    AND e.status IN ('completed','busy','no-answer','failed','canceled'))
 ) THEN RAISE EXCEPTION 'A call is already pending, active or uncertain. Check it before dialing again.'; END IF;
 PERFORM crm_execute(p_location,command);
 RETURN crm_contact_call_status(p_location,p_thread);
END; $$;
REVOKE ALL ON FUNCTION public.crm_contact_call_start(uuid,uuid,text,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_contact_call_start(uuid,uuid,text,integer) TO authenticated;

-- Current original operator only. Provider identities come from the immutable
-- dispatch claim, never from an HTTP-supplied account, recipient, SID or URL.
CREATE FUNCTION public.crm_contact_call_target(p_location uuid,p_call uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; target jsonb;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false)
  OR NOT crm_pilot_operator_allowed(auth.uid(),l.tenant_id,p_location) THEN RAISE EXCEPTION 'Call control not authorized'; END IF;
 SELECT jsonb_build_object('thread_id',o.thread_id,'account',pa.request->>'account_sid',
  'sender',pa.request->>'sender','staff_handset',pa.request->>'staff_handset','recipient',pa.request->>'recipient',
  'staff_sid',o.provider_sid,'simulated',COALESCE(pa.request->>'account_sid' LIKE 'AC_SYNTH_%',l.connection='simulated'),
  'recipient_sid',(SELECT e.provider_sid FROM crm_provider_events e
   WHERE e.location_id=p_location AND e.tenant_id=l.tenant_id AND e.kind='call_recipient_status'
    AND e.evidence->>'attempt_id'=pa.id::text
   ORDER BY e.received_at DESC LIMIT 1)) INTO target
 FROM crm_outbox o JOIN crm_actions a ON a.location_id=o.location_id AND a.key=o.logical_key
  JOIN crm_pilot_attempts pa ON pa.outbox_id=o.id JOIN crm_pilot_config p ON p.location_id=o.location_id
 WHERE o.id=p_call AND o.location_id=p_location AND o.tenant_id=l.tenant_id
  AND o.purpose='call' AND a.actor=auth.uid() AND p.operator_id=auth.uid();
 IF target IS NULL THEN RAISE EXCEPTION 'Call control not authorized'; END IF;
 RETURN target;
END; $$;
REVOKE ALL ON FUNCTION public.crm_contact_call_target(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_contact_call_target(uuid,uuid) TO authenticated;
COMMIT;
