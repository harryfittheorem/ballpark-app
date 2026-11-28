-- Contact correspondence is not proof of a guardian/athlete relationship.
-- Additive only: no provider connection, pilot approval or customer data changes.
BEGIN;
ALTER TABLE crm_outbox ADD COLUMN scheduled_at timestamptz;

CREATE FUNCTION public.crm_reply_identity_allowed(d jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT COALESCE((d->>'verified')::boolean,false) OR
   COALESCE((d->>'contact_reviewed')::boolean,false);
$$;
REVOKE ALL ON FUNCTION crm_reply_identity_allowed(jsonb) FROM PUBLIC,anon,authenticated;

-- Preserve all other dispatch gates. Automation still requires the existing
-- guardian checks; this exception is for explicitly reviewed staff replies only.
DO $upgrade$ DECLARE f text; needle text; BEGIN
 SELECT pg_get_functiondef('crm_pilot_reason(crm_locations,crm_threads,crm_outbox,crm_pilot_config)'::regprocedure) INTO f;
 needle:=$q$IF NOT COALESCE((d->>'verified')::boolean,false) THEN RETURN 'Guardian unresolved'; END IF;$q$;
 IF position(needle IN f)=0 THEN RAISE EXCEPTION 'Pilot contact eligibility upgrade drift'; END IF;
 EXECUTE replace(f,needle,$q$IF NOT crm_reply_identity_allowed(d) THEN RETURN 'Contact details need review'; END IF;$q$);
 SELECT pg_get_functiondef('crm_execute_core(uuid,jsonb)'::regprocedure) INTO f;
 needle:=$q$ELSIF NOT (d->>'verified')::boolean THEN reason:='Guardian unresolved';$q$;
 IF position(needle IN f)=0 THEN RAISE EXCEPTION 'Core contact eligibility upgrade drift'; END IF;
 EXECUTE replace(f,needle,$q$ELSIF NOT (COALESCE((d->>'verified')::boolean,false) OR (o.author='staff' AND crm_reply_identity_allowed(d))) THEN reason:='Contact details need review';$q$);
 SELECT pg_get_functiondef('crm_pilot_prepare(uuid,uuid,boolean)'::regprocedure) INTO f;
 needle:=$q$status='queued'$q$;
 IF position(needle IN f)=0 THEN RAISE EXCEPTION 'Scheduled dispatch upgrade drift'; END IF;
 EXECUTE replace(f,needle,$q$status='queued' AND (scheduled_at IS NULL OR scheduled_at<=now())$q$);
 SELECT pg_get_functiondef('crm_google_reply_reason(uuid,uuid,text,jsonb)'::regprocedure) INTO f;
 needle:=$q$IF t.id IS NULL OR NOT COALESCE((t.data->>'verified')::boolean,false) THEN RETURN 'Verified private-thread guardian required'; END IF;$q$;
 IF position(needle IN f)=0 THEN RAISE EXCEPTION 'Email contact eligibility upgrade drift'; END IF;
 EXECUTE replace(f,needle,$q$IF t.id IS NULL OR NOT crm_reply_identity_allowed(t.data) THEN RETURN 'Reviewed private contact required'; END IF;$q$);
END $upgrade$;

ALTER FUNCTION public.crm_execute(uuid,jsonb) RENAME TO crm_execute_before_experience;
REVOKE ALL ON FUNCTION crm_execute_before_experience(uuid,jsonb) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.crm_execute(p_location uuid,p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; t crm_threads%ROWTYPE; p crm_pilot_config%ROWTYPE;
 o crm_outbox%ROWTYPE; a crm_actions%ROWTYPE; k text:=p_command->>'kind';
 action_key text:=p_command->>'key'; d jsonb; effective jsonb:=p_command; due timestamptz;
BEGIN
 IF k NOT IN ('contact_review','cancel_message','release_message','send_later') THEN
  RETURN crm_execute_before_experience(p_location,p_command);
 END IF;
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 IF p_command->>'source'='agent' THEN RAISE EXCEPTION 'Explicit staff action required'; END IF;
 IF NULLIF(trim(action_key),'') IS NULL OR length(action_key)>200 THEN RAISE EXCEPTION 'Stable action key required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||p_location::text,0));
 IF k IN ('release_message','send_later') THEN effective:=p_command||'{"kind":"send"}'::jsonb; END IF;
 SELECT * INTO a FROM crm_actions WHERE location_id=p_location AND key=action_key;
 IF FOUND THEN
  IF a.payload IS DISTINCT FROM effective THEN RAISE EXCEPTION 'Action key reused with different arguments'; END IF;
  RETURN crm_snapshot(p_location);
 END IF;
 SELECT * INTO t FROM crm_threads WHERE id=(p_command->>'thread_id')::uuid AND location_id=p_location FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Conversation not found'; END IF;
 IF (p_command->>'revision')::int IS DISTINCT FROM (t.data->>'revision')::int THEN RAISE EXCEPTION 'Conversation changed. Reload and review your draft.'; END IF;
 SELECT * INTO p FROM crm_pilot_config WHERE location_id=p_location;
 d:=t.data;
 IF k='contact_review' THEN
  IF NULLIF(trim(p_command->>'contact_name'),'') IS NULL OR length(p_command->>'contact_name')>120
   OR NULLIF(trim(p_command->>'text'),'') IS NULL THEN RAISE EXCEPTION 'Contact name and review evidence required'; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_command->>'recipient_timezone') THEN RAISE EXCEPTION 'Choose a valid recipient timezone'; END IF;
  IF COALESCE((p_command->>'staff_test')::boolean,false) AND
   (p.location_id IS NULL OR NOT crm_suite_manager(p_location) OR NOT t.phone=ANY(p.approved_numbers) OR t.phone=l.sender)
   THEN RAISE EXCEPTION 'Staff test requires manager approval and an existing approved staff phone'; END IF;
  d:=d||jsonb_build_object('parent',trim(p_command->>'contact_name'),'contact_reviewed',true,
    'contact_kind',CASE WHEN COALESCE((p_command->>'staff_test')::boolean,false) THEN 'staff_test' ELSE 'lead' END,
    'recipient_timezone',p_command->>'recipient_timezone','revision',(d->>'revision')::int+1,
    'events',(d->'events')||crm_event('contact review','staff',left(p_command->>'text',1000),
      'Contact reviewed; guardian verification and channel consent unchanged',l.connection='simulated'));
  UPDATE crm_threads SET data=d WHERE id=t.id;
 ELSIF k='send_later' THEN
  IF p.location_id IS NULL THEN RAISE EXCEPTION 'Scheduled sending requires the configured dispatch worker'; END IF;
  due:=(p_command->>'scheduled_at')::timestamptz;
  IF due IS NULL OR due<=now() OR due>now()+interval '90 days' THEN RAISE EXCEPTION 'Choose a future time within 90 days'; END IF;
  PERFORM crm_execute_before_experience(p_location,p_command||'{"kind":"send"}'::jsonb);
  UPDATE crm_actions SET payload=effective WHERE location_id=p_location AND key=action_key;
  UPDATE crm_outbox SET scheduled_at=due WHERE location_id=p_location AND logical_key=action_key AND status='queued' AND attempted_at IS NULL;
  RETURN crm_snapshot(p_location);
 ELSE
  SELECT * INTO o FROM crm_outbox WHERE id=(p_command->>'message_id')::uuid AND thread_id=t.id AND location_id=p_location FOR UPDATE;
  IF NOT FOUND OR o.author<>'staff' OR o.attempted_at IS NOT NULL OR o.provider_sid IS NOT NULL OR o.status NOT IN ('queued','held') OR
   EXISTS(SELECT 1 FROM crm_pilot_attempts WHERE outbox_id=o.id AND phase IN ('attempting','finished'))
   THEN RAISE EXCEPTION 'Only unattempted pending messages can be changed; uncertain outcomes require reconciliation'; END IF;
  IF p.location_id IS NOT NULL AND auth.uid()<>p.operator_id THEN RAISE EXCEPTION 'Designated staff operator required'; END IF;
  IF k='cancel_message' THEN
   UPDATE crm_outbox SET status='suppressed',reason='Cancelled by staff' WHERE id=o.id;
  ELSE
   IF d->>'hold'='STOP' OR NOT crm_reply_identity_allowed(d) OR NOT COALESCE((d->>'consent')::boolean,false) THEN RAISE EXCEPTION 'Review contact permission before sending'; END IF;
   UPDATE crm_outbox SET status='queued',reason=NULL,scheduled_at=NULL,revision=(d->>'revision')::int,logical_key=action_key WHERE id=o.id;
   DELETE FROM crm_pilot_attempts WHERE outbox_id=o.id AND phase IN ('prepared','blocked');
  END IF;
 END IF;
 INSERT INTO crm_actions(tenant_id,location_id,key,thread_id,payload,actor)
 VALUES(l.tenant_id,p_location,action_key,t.id,effective,auth.uid());
 RETURN crm_snapshot(p_location);
END; $$;
REVOKE ALL ON FUNCTION crm_execute(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_execute(uuid,jsonb) TO authenticated;
CREATE FUNCTION public.crm_message_status(p_location uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; result jsonb;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 SELECT COALESCE(jsonb_agg(row_to_json(v) ORDER BY v.created_at),'[]') INTO result FROM
 (SELECT id,thread_id,purpose,body,status,reason,scheduled_at,created_at,attempted_at
  FROM crm_outbox WHERE location_id=p_location ORDER BY created_at DESC LIMIT 150) v;
 RETURN jsonb_build_object('messages',result,'contacts',(
  SELECT COALESCE(jsonb_agg(jsonb_build_object('thread_id',t.id,
   'adult_entity_id',crm_suite_entity(p_location,'adult',t.id))),'[]')
  FROM crm_threads t WHERE t.location_id=p_location));
END; $$;
REVOKE ALL ON FUNCTION crm_message_status(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_message_status(uuid) TO authenticated;
CREATE FUNCTION public.crm_contact_experience_version() RETURNS integer
LANGUAGE sql IMMUTABLE AS $$ SELECT 1; $$;
COMMIT;
