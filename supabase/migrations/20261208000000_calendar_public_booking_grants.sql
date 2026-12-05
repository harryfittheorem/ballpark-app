-- Additive. Does not drop or rewrite bookings, calendars, or lead rows.
-- Not applied by the agent. Harry reviews and applies this file.
--
-- SECURITY: crm_calendar_public and crm_lead_execute were deliberately
-- revoked from PUBLIC, anon, authenticated, and (for crm_lead_execute)
-- service_role in 20261129000002, 20261129000004, and 20261129000006.
-- The grants below reverse only the service_role revoke so the portal
-- server can call them with the service-role key. They are not a public
-- API. anon and authenticated stay revoked. Do not grant
-- crm_lead_execute_reservation; the wrapper is the only entry point.
BEGIN;

CREATE TABLE public.crm_lead_booking_limits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket text NOT NULL CHECK (bucket IN ('phone', 'slug')),
  subject_hash text NOT NULL,
  day date NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bucket, subject_hash, day)
);
ALTER TABLE public.crm_lead_booking_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_lead_booking_limits FROM PUBLIC, anon, authenticated, service_role;

-- Per-phone and per-slug daily attempt caps for public lead booking.
-- Stores md5 buckets only, never the phone. Caps are 6 attempts per phone
-- and 80 attempts per slug per UTC day. A rejected attempt is not counted:
-- the check runs before the increment, and a raise rolls the transaction back.
-- Adjust the numbers in this function before applying if a location needs more.
CREATE FUNCTION public.crm_lead_booking_allow(p_slug text, p_phone text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_day date := (now() AT TIME ZONE 'utc')::date;
  v_phone integer;
  v_slug integer;
BEGIN
  IF COALESCE(auth.jwt()->>'role', '') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'permission denied';
  END IF;
  IF COALESCE(p_slug, '') !~ '^[a-z0-9][a-z0-9-]{2,99}$'
     OR COALESCE(p_phone, '') !~ '^\+[1-9][0-9]{7,14}$' THEN
    RAISE EXCEPTION 'Calendar slug and phone required';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lead-book-slug:' || lower(p_slug), 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('lead-book-phone:' || md5(p_phone), 0));
  DELETE FROM crm_lead_booking_limits WHERE day < v_day - 14;
  SELECT attempts INTO v_phone FROM crm_lead_booking_limits
    WHERE bucket = 'phone' AND subject_hash = md5(p_phone) AND day = v_day;
  SELECT attempts INTO v_slug FROM crm_lead_booking_limits
    WHERE bucket = 'slug' AND subject_hash = md5(lower(p_slug)) AND day = v_day;
  IF COALESCE(v_phone, 0) >= 6 OR COALESCE(v_slug, 0) >= 80 THEN
    RAISE EXCEPTION 'booking_limit';
  END IF;
  INSERT INTO crm_lead_booking_limits(bucket, subject_hash, day, attempts)
  VALUES ('phone', md5(p_phone), v_day, 1)
  ON CONFLICT (bucket, subject_hash, day)
  DO UPDATE SET attempts = crm_lead_booking_limits.attempts + 1, updated_at = now();
  INSERT INTO crm_lead_booking_limits(bucket, subject_hash, day, attempts)
  VALUES ('slug', md5(lower(p_slug)), v_day, 1)
  ON CONFLICT (bucket, subject_hash, day)
  DO UPDATE SET attempts = crm_lead_booking_limits.attempts + 1, updated_at = now();
END; $$;

-- Service role only. Returns tenant identity so the server can choose a
-- label preset. The portal must not send tenant_id to the browser.
CREATE FUNCTION public.crm_calendar_booking_context(p_slug text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT jsonb_build_object(
    'tenant_id', t.id,
    'tenant_slug', t.slug,
    'tenant_name', t.name,
    'active', (c.data->>'active')::boolean
  )
  FROM crm_lead_calendars c
  JOIN tenants t ON t.id = c.tenant_id
  WHERE c.slug = p_slug;
$$;

REVOKE ALL ON FUNCTION public.crm_lead_booking_allow(text, text),
  public.crm_calendar_booking_context(text) FROM PUBLIC, anon, authenticated, service_role;

-- Reopens the closed service_role boundary for these two functions only.
-- anon and authenticated are not granted.
COMMENT ON FUNCTION public.crm_calendar_public(text, date) IS
  'Public slot listing. EXECUTE is granted to service_role only so the portal server can call it. anon and authenticated remain revoked.';
COMMENT ON FUNCTION public.crm_lead_execute(text, jsonb, text) IS
  'Calendar configuration is read under the common reservation lock. EXECUTE is granted to service_role only for the portal public-booking adapter. anon and authenticated stay revoked. This reverses the deliberate service_role revoke and is not a public API.';

GRANT EXECUTE ON FUNCTION public.crm_calendar_public(text, date) TO service_role;
GRANT EXECUTE ON FUNCTION public.crm_lead_execute(text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.crm_lead_booking_allow(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.crm_calendar_booking_context(text) TO service_role;
COMMIT;
