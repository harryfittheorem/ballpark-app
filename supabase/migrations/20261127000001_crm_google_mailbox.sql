-- Private rehearsal applies this incrementally. Shared targets require review.
BEGIN;
CREATE TABLE public.crm_google_mailboxes (
 location_id uuid PRIMARY KEY REFERENCES crm_locations(location_id),
 tenant_id uuid NOT NULL REFERENCES tenants(id),
 revision integer NOT NULL DEFAULT 1,
 epoch uuid NOT NULL DEFAULT gen_random_uuid(),
 info jsonb NOT NULL DEFAULT '{}'::jsonb,
 encrypted_grant text,
 busy_until timestamptz,
 lease_id uuid,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.crm_google_oauth_states (
 id text PRIMARY KEY CHECK(id~'^[a-f0-9]{64}$'),
 location_id uuid NOT NULL REFERENCES crm_google_mailboxes(location_id),
 tenant_id uuid NOT NULL REFERENCES tenants(id), actor_id uuid NOT NULL,
 session_hash text NOT NULL, encrypted_verifier text NOT NULL,
 redirect_uri text NOT NULL, revision integer NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes'
);
CREATE TABLE public.crm_google_send_attempts (
 id uuid PRIMARY KEY,
 location_id uuid NOT NULL REFERENCES crm_google_mailboxes(location_id),
 tenant_id uuid NOT NULL REFERENCES tenants(id),
 epoch uuid NOT NULL, actor_id uuid NOT NULL, message_id uuid NOT NULL REFERENCES crm_suite_records(id),
 payload_hash text NOT NULL, rfc_message_id text NOT NULL,
 status text NOT NULL CHECK(status IN ('attempting','accepted','rejected','unknown')),
 provider_id text, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE crm_google_mailboxes ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_google_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_google_send_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON crm_google_mailboxes,crm_google_oauth_states,crm_google_send_attempts FROM PUBLIC,anon,authenticated;
GRANT ALL ON crm_google_mailboxes,crm_google_oauth_states,crm_google_send_attempts TO service_role;
CREATE FUNCTION public.crm_contact_attempt_count(p_location uuid,p_thread uuid,p_phone text,p_email text DEFAULT NULL) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT
 (SELECT count(*) FROM crm_outbox o JOIN crm_threads t ON t.id=o.thread_id
   WHERE o.location_id=p_location AND o.attempted_at>now()-interval '24 hours' AND (t.id=p_thread OR t.phone=p_phone)) +
 (SELECT count(*) FROM crm_google_send_attempts a JOIN crm_suite_records e ON e.id=a.message_id
   JOIN crm_threads t ON t.id=(e.data->>'thread_id')::uuid AND t.location_id=a.location_id
   WHERE a.location_id=p_location AND a.created_at>now()-interval '24 hours'
     AND (t.id=p_thread OR t.phone=p_phone OR e.data->>'from'=p_email));
$$;
REVOKE ALL ON FUNCTION crm_contact_attempt_count(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_contact_attempt_count(uuid,uuid,text,text) TO service_role;
-- Preserve the existing dispatch engines, adding email attempts to their
-- current shared-adult contact budget. Fail rather than silently skip drift.
DO $upgrade$ DECLARE f text; needle text; BEGIN
 SELECT pg_get_functiondef('crm_execute_core(uuid,jsonb)'::regprocedure) INTO f;
 needle:=$q$(SELECT count(*) FROM crm_outbox WHERE location_id=p_location AND thread_id IN (SELECT id FROM crm_threads WHERE location_id=p_location AND phone=t.phone) AND attempted_at>now()-interval '24 hours')$q$;
 IF position(needle IN f)=0 THEN RAISE EXCEPTION 'Review CRM core contact-count contract before Gmail upgrade'; END IF;
 EXECUTE replace(f,needle,'crm_contact_attempt_count(p_location,t.id,t.phone)');
 SELECT pg_get_functiondef('crm_pilot_reason(crm_locations,crm_threads,crm_outbox,crm_pilot_config)'::regprocedure) INTO f;
 needle:=$q$(SELECT count(*) FROM crm_outbox WHERE location_id=l.location_id AND thread_id IN (SELECT id FROM crm_threads WHERE location_id=l.location_id AND phone=t.phone)
  AND attempted_at>now()-interval '24 hours')$q$;
 IF position(needle IN f)=0 THEN RAISE EXCEPTION 'Review CRM pilot contact-count contract before Gmail upgrade'; END IF;
 EXECUTE replace(f,needle,'crm_contact_attempt_count(l.location_id,t.id,t.phone)');
END $upgrade$;
CREATE FUNCTION public.crm_google_reply_reason(p_location uuid,p_thread uuid,p_email text,p_policy jsonb) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; t crm_threads%ROWTYPE; hours integer; attempts integer; tz text;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 SELECT * INTO t FROM crm_threads WHERE id=p_thread AND location_id=p_location AND tenant_id=l.tenant_id;
 IF t.id IS NULL OR NOT COALESCE((t.data->>'verified')::boolean,false) THEN RETURN 'Verified private-thread guardian required'; END IF;
 IF t.data->>'hold'='STOP' THEN RETURN 'STOP suppresses this reply'; END IF;
 IF NULLIF(p_policy->>'approval','') IS NULL THEN RETURN 'Approved email contact policy required'; END IF;
 tz:=t.data->>'recipient_timezone';
 IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=tz) THEN RETURN 'Recipient timezone unresolved'; END IF;
 hours:=extract(hour FROM now() AT TIME ZONE l.timezone);
 IF hours<(p_policy->>'start_hour')::int OR hours>=(p_policy->>'end_hour')::int THEN RETURN 'Outside approved facility email contact hours'; END IF;
 hours:=extract(hour FROM now() AT TIME ZONE tz);
 IF hours<(p_policy->>'start_hour')::int OR hours>=(p_policy->>'end_hour')::int THEN RETURN 'Outside approved recipient email contact hours'; END IF;
 attempts:=crm_contact_attempt_count(p_location,t.id,t.phone,p_email);
 IF attempts >= COALESCE((p_policy->>'daily_cap')::int,0) THEN RETURN 'Approved staff contact cap reached'; END IF;
 RETURN NULL;
END; $$;
REVOKE ALL ON FUNCTION crm_google_reply_reason(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_google_reply_reason(uuid,uuid,text,jsonb) TO service_role;
COMMIT;
