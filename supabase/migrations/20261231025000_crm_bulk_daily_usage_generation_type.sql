-- Fix: 20261224170000 redeclared crm_bulk_daily_usage with `g uuid`, but
-- crm_messaging_generation() and crm_messaging_channels.generation are text.
-- Any location with an active SMS/email channel failed with
-- "operator does not exist: text = uuid", which the portal showed as
-- "Bulk messaging requires the prepared database release".
BEGIN;

CREATE OR REPLACE FUNCTION public.crm_bulk_daily_usage(
  p_location uuid,
  p_channel text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c public.crm_messaging_channels%ROWTYPE;
  g text;
  used integer := 0;
  cap integer := 1000000;
  is_ready boolean := false;
  reason text := NULL;
BEGIN
  SELECT * INTO c
  FROM public.crm_messaging_channels
  WHERE location_id = p_location AND channel = p_channel;

  g := public.crm_messaging_generation(p_location, p_channel);

  IF c.location_id IS NULL OR c.mode NOT IN ('test', 'live') THEN
    reason := CASE WHEN c.mode = 'paused' THEN 'Messaging is paused' ELSE 'Messaging is off or paused' END;
  ELSIF c.generation IS DISTINCT FROM g THEN
    reason := 'Connection changed; repeat testing';
  ELSIF c.mode = 'test' AND (c.expires_at IS NULL OR c.expires_at <= now()) THEN
    reason := 'Testing expired';
  ELSIF EXISTS (
    SELECT 1 FROM public.crm_messaging_attempts
    WHERE location_id = p_location AND channel = p_channel AND status IN ('attempting', 'unknown')
  ) THEN
    reason := 'Reconcile uncertain sends before sending another message';
  ELSE
    is_ready := true;
  END IF;

  SELECT count(*)::int INTO used
  FROM public.crm_messaging_attempts
  WHERE location_id = p_location
    AND channel = p_channel
    AND attempted_at IS NOT NULL
    AND created_at > now() - interval '24 hours';

  RETURN jsonb_build_object(
    'mode', COALESCE(c.mode, 'off'),
    'sender', c.sender,
    'ready', is_ready,
    'reason', reason,
    'daily_cap', cap,
    'used_today', used,
    'remaining_today', GREATEST(0, cap - used)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.crm_bulk_daily_usage(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_daily_usage(uuid, text) TO service_role;

COMMIT;
