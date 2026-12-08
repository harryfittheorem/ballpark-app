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

-- Clear non-STOP manual review holds while preserving every STOP (DND) opt-out.
UPDATE public.crm_threads
SET data = data || jsonb_build_object('hold', NULL)
WHERE NULLIF(data->>'hold', '') IS NOT NULL
  AND data->>'hold' <> 'STOP';
