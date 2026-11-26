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
 SELECT count(*) INTO attempts FROM crm_google_send_attempts a JOIN crm_suite_records e ON e.id=a.message_id
 WHERE a.location_id=p_location AND a.created_at>now()-interval '24 hours' AND e.data->>'from'=p_email;
 attempts:=attempts+(SELECT count(*) FROM crm_outbox o JOIN crm_threads related ON related.id=o.thread_id
  WHERE o.location_id=p_location AND o.attempted_at>now()-interval '24 hours' AND (related.id=t.id OR related.phone=t.phone));
 IF attempts >= COALESCE((p_policy->>'daily_cap')::int,0) THEN RETURN 'Approved staff contact cap reached'; END IF;
 RETURN NULL;
END; $$;
REVOKE ALL ON FUNCTION crm_google_reply_reason(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_google_reply_reason(uuid,uuid,text,jsonb) TO service_role;
COMMIT;
