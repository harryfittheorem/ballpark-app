-- Prepared only; separate approval is required before applying to shared targets.
BEGIN;
ALTER TABLE public.crm_google_oauth_states ADD COLUMN IF NOT EXISTS correlation_id uuid;
CREATE OR REPLACE FUNCTION public.crm_normal_mailbox(
 p_tenant uuid,p_actor uuid,p_role text,p_location uuid,p_operation text,p_args jsonb DEFAULT '{}'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE m crm_google_mailboxes%ROWTYPE; n crm_google_oauth_states%ROWTYPE;
 lease uuid; expected integer; changed integer;
BEGIN
 IF p_role NOT IN ('owner','admin','coach') THEN RAISE EXCEPTION 'Staff sign-in required'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'tenant_id',p_tenant,'app_role',p_role,'role','authenticated')::text,true);
 IF NOT EXISTS(SELECT 1 FROM crm_locations WHERE location_id=p_location AND tenant_id=p_tenant)
   OR NOT COALESCE(crm_can_access(p_tenant,p_location),false)
   OR (p_operation NOT IN ('grant_lock','grant_refresh','grant_release','grant_invalid','grant_renew') AND NOT COALESCE(crm_suite_manager(p_location),false))
 THEN RAISE EXCEPTION 'Connection manager permission required'; END IF;
 -- Serialize all normal mailbox mutations including OAuth reservation/consume.
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-normal-mailbox:'||p_location,0));
 SELECT * INTO m FROM crm_google_mailboxes WHERE location_id=p_location AND tenant_id=p_tenant FOR UPDATE;
 IF p_operation='read' THEN RETURN CASE WHEN m.location_id IS NULL THEN NULL ELSE to_jsonb(m) END; END IF;
 IF p_operation='grant_lock' THEN
  IF (m.info->>'state' IS DISTINCT FROM 'connected' AND NOT (COALESCE(p_args->>'reconcile'='true',false) AND m.info->>'state' IN ('disconnected','authorization_required')))
   OR m.encrypted_grant IS NULL OR m.busy_until>now()
   THEN RAISE EXCEPTION 'Mailbox disconnected or busy'; END IF;
  UPDATE crm_google_mailboxes SET lease_id=(p_args->>'lease')::uuid,busy_until=now()+interval '120 seconds' WHERE location_id=p_location;
  RETURN to_jsonb(m);
 ELSIF p_operation IN ('grant_refresh','grant_release','grant_invalid','grant_renew') THEN
  IF m.lease_id IS DISTINCT FROM (p_args->>'lease')::uuid OR m.busy_until<=now()
   OR (m.info->>'state' IS DISTINCT FROM 'connected' AND NOT (COALESCE(p_args->>'reconcile'='true',false) AND m.info->>'state' IN ('disconnected','authorization_required')))
   THEN RAISE EXCEPTION 'Mailbox operation changed'; END IF;
  IF p_operation='grant_renew' THEN
   UPDATE crm_google_mailboxes SET busy_until=now()+interval '120 seconds' WHERE location_id=p_location;
  ELSIF p_operation='grant_refresh' THEN
   UPDATE crm_google_mailboxes SET encrypted_grant=p_args->>'encrypted_grant' WHERE location_id=p_location;
  ELSIF p_operation='grant_invalid' THEN
   UPDATE crm_google_mailboxes SET info=CASE WHEN info->>'state'='disconnected' THEN info ELSE info||'{"state":"authorization_required"}' END,
    busy_until=NULL,lease_id=NULL WHERE location_id=p_location;
  ELSE UPDATE crm_google_mailboxes SET busy_until=NULL,lease_id=NULL WHERE location_id=p_location;
  END IF;
  RETURN 'true'::jsonb;
 END IF;
 IF p_operation='begin' THEN
  expected:=(p_args->>'revision')::integer;
  IF expected IS DISTINCT FROM COALESCE(m.revision,0) OR m.busy_until>now()
   THEN RAISE EXCEPTION 'Mailbox changed or busy'; END IF;
  IF EXISTS(SELECT 1 FROM crm_google_send_attempts WHERE location_id=p_location AND status IN ('attempting','unknown'))
   THEN RAISE EXCEPTION 'Reconcile uncertain sends before reconnect'; END IF;
  IF to_regclass('public.crm_messaging_attempts') IS NOT NULL THEN
   IF EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel='email' AND status IN ('attempting','unknown'))
    AND (NULLIF(m.info->>'mailbox','') IS NULL OR p_args#>>'{info,mailbox}' IS DISTINCT FROM m.info->>'mailbox')
    THEN RAISE EXCEPTION 'Reconnect the same mailbox to reconcile uncertain sends before changing accounts'; END IF;
   -- Fresh consent to the independently verified SAME mailbox can recover a
   -- revoked/lost grant for reconciliation. A new epoch invalidates the old
   -- sending scope; this never retries or promotes an uncertain attempt.
  END IF;
  DELETE FROM crm_google_oauth_states WHERE location_id=p_location OR expires_at<now();
  INSERT INTO crm_google_mailboxes(location_id,tenant_id,revision,epoch,info,encrypted_grant)
   VALUES(p_location,p_tenant,expected+1,(p_args->>'epoch')::uuid,p_args->'info',NULL)
   ON CONFLICT(location_id) DO UPDATE SET revision=expected+1,epoch=EXCLUDED.epoch,info=EXCLUDED.info,
    encrypted_grant=NULL,updated_at=now();
  INSERT INTO crm_google_oauth_states(id,location_id,tenant_id,actor_id,session_hash,encrypted_verifier,redirect_uri,revision,correlation_id)
   VALUES(p_args->>'state_hash',p_location,p_tenant,p_actor,p_args->>'session_hash',p_args->>'encrypted_verifier',
    p_args->>'redirect_uri',expected+1,(p_args->>'reference')::uuid);
  RETURN to_jsonb(expected+1);
 ELSIF p_operation='consume' THEN
  DELETE FROM crm_google_oauth_states WHERE id=p_args->>'state_hash' AND location_id=p_location AND tenant_id=p_tenant
   AND actor_id=p_actor AND session_hash=p_args->>'session_hash' AND expires_at>now()
   AND redirect_uri=p_args->>'redirect_uri' AND revision=m.revision RETURNING * INTO n;
  IF n.id IS NULL OR m.info->>'state'<>'authorizing' OR m.busy_until>now()
   THEN RAISE EXCEPTION 'Authorization expired or replaced'; END IF;
  lease:=(p_args->>'lease')::uuid;
  UPDATE crm_google_mailboxes SET lease_id=lease,busy_until=now()+interval '120 seconds' WHERE location_id=p_location;
  RETURN to_jsonb(n)||jsonb_build_object('epoch',m.epoch,'mailbox',m.info->>'mailbox');
 ELSIF p_operation IN ('complete','failed') THEN
  IF m.lease_id IS DISTINCT FROM (p_args->>'lease')::uuid OR m.busy_until<=now()
    OR m.revision IS DISTINCT FROM (p_args->>'revision')::integer
    OR m.info->>'state'<>'authorizing' THEN RAISE EXCEPTION 'Mailbox authorization changed'; END IF;
  UPDATE crm_google_mailboxes SET
   encrypted_grant=CASE WHEN p_operation='complete' THEN p_args->>'encrypted_grant' ELSE NULL END,
   info=info||jsonb_build_object('state',CASE WHEN p_operation='complete' THEN 'connected' ELSE 'authorization_required' END,
    'error',p_args->>'error','checked_at',CASE WHEN p_operation='complete' THEN now() ELSE NULL END),
   busy_until=NULL,lease_id=NULL,updated_at=now() WHERE location_id=p_location;
  RETURN 'true'::jsonb;
 ELSIF p_operation='disconnect' THEN
  IF m.location_id IS NULL OR m.revision IS DISTINCT FROM (p_args->>'revision')::integer
   THEN RAISE EXCEPTION 'Mailbox changed'; END IF;
  IF m.busy_until>now() THEN RAISE EXCEPTION 'Another mailbox operation is busy'; END IF;
  lease:=(p_args->>'lease')::uuid;
  UPDATE crm_google_mailboxes SET revision=revision+1,
   info=info||'{"state":"disconnected"}',lease_id=lease,busy_until=now()+interval '120 seconds',updated_at=now()
   WHERE location_id=p_location;
  DELETE FROM crm_google_oauth_states WHERE location_id=p_location;
  -- Keep the grant encrypted for explicit revoke/reconciliation, never for sync.
  RETURN to_jsonb(m);
 ELSIF p_operation='finish_disconnect' THEN
  IF m.lease_id IS DISTINCT FROM (p_args->>'lease')::uuid OR m.busy_until<=now()
   THEN RAISE EXCEPTION 'Mailbox operation changed'; END IF;
  UPDATE crm_google_mailboxes SET encrypted_grant=CASE WHEN p_args->>'revoked'='true' THEN NULL ELSE encrypted_grant END,
   info=info||jsonb_build_object('revocation_confirmed',p_args->>'revoked'='true'),
   lease_id=NULL,busy_until=NULL WHERE location_id=p_location;
  RETURN 'true'::jsonb;
 END IF;
 RAISE EXCEPTION 'Unsupported mailbox operation';
END; $$;
REVOKE ALL ON FUNCTION public.crm_normal_mailbox(uuid,uuid,text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_normal_mailbox(uuid,uuid,text,uuid,text,jsonb) TO service_role;
COMMIT;
