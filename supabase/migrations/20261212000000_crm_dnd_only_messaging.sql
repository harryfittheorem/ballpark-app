-- Switch live CRM messaging policy to GoHighLevel-style DND:
-- only STOP (opt-out / DND), channel readiness, valid destination, and daily caps block sending.
-- Removes manual identity review, manual consent entry, and unresolved-timezone holds.

CREATE OR REPLACE FUNCTION public.crm_messaging_policy_reason(
  p_location uuid,
  p_channel text,
  p_thread uuid,
  p_endpoint text
)
RETURNS text
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  c crm_messaging_channels%ROWTYPE;
  t crm_threads%ROWTYPE;
  tz text;
  attempts integer;
  cap integer;
BEGIN
  SELECT * INTO c FROM crm_messaging_channels WHERE location_id = p_location AND channel = p_channel;
  SELECT * INTO t FROM crm_threads WHERE location_id = p_location AND id = p_thread AND tenant_id = c.tenant_id;
  IF c.mode NOT IN ('test', 'live') OR c.mode IS NULL THEN RETURN 'Messaging is off or paused'; END IF;
  IF c.generation IS DISTINCT FROM crm_messaging_generation(p_location, p_channel) THEN RETURN 'Connection changed; repeat testing'; END IF;
  IF EXISTS (
    SELECT 1 FROM crm_messaging_attempts
    WHERE location_id = p_location AND channel = p_channel AND status IN ('attempting', 'unknown')
  ) THEN
    RETURN 'Reconcile uncertain sends before sending another message';
  END IF;
  IF c.mode = 'test' AND (c.expires_at IS NULL OR c.expires_at <= now()) THEN RETURN 'Testing expired'; END IF;
  IF t.id IS NULL THEN RETURN 'Contact not found'; END IF;
  IF t.data->>'hold' = 'STOP' THEN RETURN 'Contact is on DND (replied STOP)'; END IF;
  IF p_channel = 'sms' AND NULLIF(trim(COALESCE(p_endpoint, '')), '') IS NULL THEN RETURN 'Phone number is required'; END IF;
  IF p_channel = 'email' AND NULLIF(trim(COALESCE(p_endpoint, '')), '') IS NULL THEN RETURN 'Email address is required'; END IF;
  IF c.mode = 'test' THEN
    SELECT timezone INTO tz FROM crm_messaging_test_recipients
    WHERE location_id = p_location AND channel = p_channel
      AND generation = c.generation AND thread_id = p_thread AND endpoint = p_endpoint;
    IF tz IS NULL THEN RETURN 'Only explicitly approved staff test recipients are allowed'; END IF;
  ELSE
    IF t.data->>'contact_kind' = 'staff_test' THEN RETURN 'Staff test messages cannot be promoted to live'; END IF;
  END IF;
  cap := CASE WHEN c.mode = 'test' THEN LEAST(5, COALESCE((c.policy->>'daily_cap')::int, 5)) ELSE COALESCE((c.policy->>'daily_cap')::int, 500) END;
  SELECT count(*) INTO attempts FROM crm_messaging_attempts
  WHERE location_id = p_location AND channel = p_channel
    AND attempted_at IS NOT NULL AND created_at > now() - interval '24 hours';
  IF attempts >= cap THEN RETURN 'Location channel daily limit reached'; END IF;
  RETURN NULL;
END;
$function$;

-- Clear non-STOP manual review holds and recipient-review flags while preserving every STOP (DND) opt-out.
UPDATE public.crm_threads
SET data = (data - 'crm_recipient_review_required') || jsonb_build_object(
  'hold', CASE WHEN data->>'hold' = 'STOP' THEN 'STOP' ELSE NULL END
)
WHERE (NULLIF(data->>'hold', '') IS NOT NULL AND data->>'hold' <> 'STOP')
   OR data ? 'crm_recipient_review_required';

-- Remove the manual recipient-review block from crm_workspace_attempt_guard
-- while preserving historical destination immutability and live endpoint matching.
CREATE OR REPLACE FUNCTION public.crm_workspace_attempt_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE t crm_threads%ROWTYPE; tid uuid; endpoint text; mail jsonb;
BEGIN
 IF TG_TABLE_NAME='crm_google_send_attempts' THEN
  SELECT data INTO mail FROM crm_suite_records WHERE id=NEW.message_id AND location_id=NEW.location_id;
  tid:=(mail->>'thread_id')::uuid;
 ELSE tid:=NEW.thread_id; END IF;
 SELECT * INTO t FROM crm_threads WHERE id=tid AND location_id=NEW.location_id FOR UPDATE;
 IF TG_TABLE_NAME='crm_messaging_attempts' THEN
  IF TG_OP='UPDATE' AND (NEW.endpoint IS DISTINCT FROM OLD.endpoint OR NEW.thread_id IS DISTINCT FROM OLD.thread_id)
   THEN RAISE EXCEPTION 'Historical destination is immutable'; END IF;
  endpoint:=CASE WHEN NEW.channel='sms' THEN t.phone ELSE lower(t.data->>'email') END;
  IF NEW.status IN ('queued','attempting') AND endpoint IS DISTINCT FROM NEW.endpoint
   THEN RAISE EXCEPTION 'Destination changed; retry with current contact details'; END IF;
 ELSIF NEW.status='attempting' AND
  lower(CASE WHEN mail->>'direction'='inbound' THEN mail->>'from' ELSE mail->>'to' END) IS DISTINCT FROM lower(t.data->>'email') THEN
  RAISE EXCEPTION 'Email destination changed; compose a new message to the current email';
 END IF;
 RETURN NEW;
END;
$function$;

-- Allow staff to toggle DND (hold = 'STOP' / NULL) directly from the Contact sidebar.
CREATE OR REPLACE FUNCTION public.crm_execute(p_location uuid, p_command jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE l crm_locations%ROWTYPE; t crm_threads%ROWTYPE; p crm_pilot_config%ROWTYPE;
 o crm_outbox%ROWTYPE; a crm_actions%ROWTYPE; k text:=p_command->>'kind';
 action_key text:=p_command->>'key'; d jsonb; effective jsonb:=p_command; due timestamptz; dnd_on boolean;
BEGIN
 IF k NOT IN ('contact_review','cancel_message','release_message','send_later','set_dnd') THEN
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
 IF k <> 'set_dnd' AND (p_command->>'revision')::int IS DISTINCT FROM (t.data->>'revision')::int THEN
  RAISE EXCEPTION 'Conversation changed. Reload and review your draft.';
 END IF;
 SELECT * INTO p FROM crm_pilot_config WHERE location_id=p_location;
 d:=t.data;
 IF k='set_dnd' THEN
  dnd_on := COALESCE((p_command->>'enabled')::boolean, false);
  d := d || jsonb_build_object(
    'hold', CASE WHEN dnd_on THEN 'STOP' ELSE NULL END,
    'revision', COALESCE((d->>'revision')::int, 1) + 1,
    'events', COALESCE(d->'events', '[]'::jsonb) || crm_event('dnd', 'staff',
      CASE WHEN dnd_on THEN 'Marked DND (Do Not Disturb)' ELSE 'Cleared DND (Do Not Disturb)' END,
      CASE WHEN dnd_on THEN 'DND enabled' ELSE 'DND disabled' END, l.connection='simulated')
  );
  UPDATE crm_threads SET data=d WHERE id=t.id;
 ELSIF k='contact_review' THEN
  IF NULLIF(trim(p_command->>'contact_name'),'') IS NULL OR length(p_command->>'contact_name')>120
   OR NULLIF(trim(p_command->>'text'),'') IS NULL THEN RAISE EXCEPTION 'Contact name and review evidence required'; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_command->>'recipient_timezone') THEN RAISE EXCEPTION 'Choose a valid recipient timezone'; END IF;
  IF COALESCE((p_command->>'staff_test')::boolean,false) AND
   (p.location_id IS NULL OR NOT crm_suite_manager(p_location) OR NOT t.phone=ANY(p.approved_numbers) OR t.phone=l.sender)
   THEN RAISE EXCEPTION 'Staff test requires manager approval and an existing approved staff phone'; END IF;
  d:=d||jsonb_build_object('parent',trim(p_command->>'contact_name'),'contact_reviewed',true,'hold',CASE WHEN d->>'hold'='Contact identity and permission need review' THEN NULL ELSE d->>'hold' END,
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
   IF d->>'hold'='STOP' THEN RAISE EXCEPTION 'Contact is on DND (replied STOP)'; END IF;
   UPDATE crm_outbox SET status='queued',reason=NULL,scheduled_at=NULL,revision=(d->>'revision')::int,logical_key=action_key WHERE id=o.id;
   DELETE FROM crm_pilot_attempts WHERE outbox_id=o.id AND phase IN ('prepared','blocked');
  END IF;
 END IF;
 INSERT INTO crm_actions(tenant_id,location_id,key,thread_id,payload,actor)
 VALUES(l.tenant_id,p_location,action_key,t.id,effective,auth.uid());
 RETURN crm_snapshot(p_location);
END;
$function$;
