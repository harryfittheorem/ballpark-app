-- Additive repair. Do not infer these objects exist from version 20261205000000:
-- that version also names a marketing migration. Do not rewrite applied history.
BEGIN;
CREATE TABLE IF NOT EXISTS public.crm_channel_diagnostics (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 tenant_id uuid NOT NULL, location_id uuid NOT NULL,
 channel text NOT NULL CHECK(channel IN ('twilio','gmail')),
 action text NOT NULL CHECK(action IN ('authorize','configure','health','disconnect','connect','sync','reply','reconcile','revoke','oauth','refresh','worker','dispatch','callback')),
 stage text NOT NULL CHECK(stage IN ('request','verification','inventory','routing','persistence','consent','token','profile','identity','storage','refresh','revocation','prepare','begin','finish','signature','evidence','cleanup')),
 outcome text NOT NULL CHECK(outcome IN ('started','succeeded','failed','blocked','unknown','accepted','rejected')),
 category text NOT NULL CHECK(category IN ('none','access','authorization','configuration','conflict','policy','provider','persistence','uncertain','platform')),
 actor_id uuid, system_identity text CHECK(system_identity IN ('worker','provider')),
 correlation_id uuid NOT NULL, evidence_id uuid,
 CHECK ((actor_id IS NOT NULL AND system_identity IS NULL) OR (actor_id IS NULL AND system_identity IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS crm_channel_diagnostics_scope ON public.crm_channel_diagnostics(tenant_id,location_id,created_at DESC,id);
CREATE INDEX IF NOT EXISTS crm_channel_diagnostics_correlation ON public.crm_channel_diagnostics(correlation_id,created_at);
CREATE INDEX IF NOT EXISTS crm_channel_diagnostics_retention ON public.crm_channel_diagnostics(created_at);
ALTER TABLE public.crm_channel_diagnostics ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_channel_diagnostics FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,DELETE ON public.crm_channel_diagnostics TO service_role;
CREATE OR REPLACE FUNCTION public.crm_channel_diagnostics_cleanup() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
 DELETE FROM crm_channel_diagnostics WHERE created_at < now()-interval '90 days';
 DELETE FROM crm_channel_diagnostics WHERE id IN (
  SELECT id FROM (SELECT id,row_number() OVER(PARTITION BY tenant_id,location_id ORDER BY created_at DESC,id DESC) n
   FROM crm_channel_diagnostics) ranked WHERE n>10000);
$$;
REVOKE ALL ON FUNCTION public.crm_channel_diagnostics_cleanup() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_channel_diagnostics_cleanup() TO service_role;
CREATE TABLE IF NOT EXISTS public.crm_channel_connection_leases (
 location_id uuid PRIMARY KEY, lease_id uuid NOT NULL, expires_at timestamptz NOT NULL
);
ALTER TABLE public.crm_channel_connection_leases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_channel_connection_leases FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.crm_channel_connection_leases TO service_role;
CREATE OR REPLACE FUNCTION public.crm_channel_connection_lease(p_location uuid,p_lease uuid,p_release boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF p_release THEN
  DELETE FROM crm_channel_connection_leases WHERE location_id=p_location AND lease_id=p_lease; RETURN true;
 END IF;
 INSERT INTO crm_channel_connection_leases VALUES(p_location,p_lease,now()+interval '120 seconds')
 ON CONFLICT(location_id) DO UPDATE SET lease_id=EXCLUDED.lease_id,expires_at=EXCLUDED.expires_at
 WHERE crm_channel_connection_leases.expires_at<now();
 RETURN FOUND;
END; $$;
REVOKE ALL ON FUNCTION public.crm_channel_connection_lease(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_channel_connection_lease(uuid,uuid,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.crm_connection_setup(uuid,jsonb,jsonb),
 public.crm_pilot_manage(uuid,text,jsonb),public.crm_pilot_status(uuid) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.crm_channel_internal(p_tenant uuid,p_actor uuid,p_role text,p_location uuid,p_operation text,p_args jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF p_role NOT IN ('owner','admin','coach') OR NOT EXISTS(
  SELECT 1 FROM crm_locations WHERE location_id=p_location AND tenant_id=p_tenant
 ) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'tenant_id',p_tenant,'app_role',p_role,'role','authenticated')::text,true);
 IF NOT COALESCE(crm_can_access(p_tenant,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 IF p_operation='status' THEN RETURN crm_pilot_status(p_location);
 ELSIF p_operation='manage' THEN RETURN crm_pilot_manage(p_location,p_args->>'action',COALESCE(p_args->'payload','{}'));
 ELSIF p_operation='setup' THEN RETURN crm_connection_setup(p_location,p_args->'binding',p_args->'config');
 ELSE RAISE EXCEPTION 'Unsupported internal channel operation'; END IF;
END; $$;
REVOKE ALL ON FUNCTION public.crm_channel_internal(uuid,uuid,text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_channel_internal(uuid,uuid,text,uuid,text,jsonb) TO service_role;
-- This function only inspects catalog metadata; it never touches providers or keys.
CREATE OR REPLACE FUNCTION public.crm_channel_release_readiness() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object(
 'twilio',to_regclass('public.crm_channel_connections') IS NOT NULL
   AND to_regclass('public.crm_channel_connection_leases') IS NOT NULL
   AND to_regclass('public.crm_channel_diagnostics') IS NOT NULL
   AND to_regprocedure('public.crm_channel_connection_lease(uuid,uuid,boolean)') IS NOT NULL
   AND to_regprocedure('public.crm_channel_internal(uuid,uuid,text,uuid,text,jsonb)') IS NOT NULL,
 'gmail',to_regclass('public.crm_channel_diagnostics') IS NOT NULL
   AND to_regclass('public.crm_google_mailboxes') IS NOT NULL
   AND to_regclass('public.crm_google_oauth_states') IS NOT NULL
   AND to_regprocedure('public.crm_normal_mailbox(uuid,uuid,text,uuid,text,jsonb)') IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION public.crm_channel_release_readiness() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_channel_release_readiness() TO service_role;
COMMIT;
