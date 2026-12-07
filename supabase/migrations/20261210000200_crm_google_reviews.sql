-- Production setup for objects that previously lived only in local-preview fixtures.
-- Additive only: creates new tables, indexes, functions, and triggers.
-- Does not DROP or TRUNCATE existing tables, does not update or delete existing rows,
-- and does not load demo data. Location checks live in SECURITY DEFINER functions
-- with a fixed search_path. Direct table access is revoked; authenticated receives
-- EXECUTE only on the entry points the app calls.
-- Rollback: supabase/rollbacks/20261210_crm_full_database_setup.sql
-- Never records review text. service_role only; the app authorizes the caller first.
BEGIN;
CREATE TABLE IF NOT EXISTS public.crm_review_connections (
 location_id uuid PRIMARY KEY REFERENCES public.crm_locations(location_id),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 revision integer NOT NULL DEFAULT 0,
 lease_id uuid, busy_until timestamptz,
 document jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_review_location_binding
 ON public.crm_review_connections ((document#>>'{mapping,location}'))
 WHERE document#>>'{mapping,location}' IS NOT NULL;
ALTER TABLE public.crm_review_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_review_connections FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.crm_review_connections TO service_role;

CREATE OR REPLACE FUNCTION public.crm_reviews_purge() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 UPDATE crm_review_connections SET document=document-'temporary'-'temporary_expires'
 WHERE (document->>'temporary_expires')::timestamptz <= now();
 UPDATE crm_review_connections SET document=document-'oauth'
 WHERE (document#>>'{oauth,expires}')::timestamptz <= now();
 -- Only operation fingerprints/outcomes are retained, for at most 30 days.
 UPDATE crm_review_connections SET document=document-'operation'
 WHERE (document#>>'{operation,expires}')::timestamptz <= now();
 UPDATE crm_review_connections SET document=jsonb_set(document,'{receipts}',
   COALESCE((SELECT jsonb_agg(value) FROM jsonb_array_elements(document->'receipts')
     WHERE (value->>'expires')::timestamptz>now()),'[]'::jsonb))
 WHERE document ? 'receipts';
END; $$;

CREATE OR REPLACE FUNCTION public.crm_reviews_store(
 p_action text,p_location uuid,p_tenant uuid,p_lease uuid DEFAULT NULL,p_doc jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r crm_review_connections%ROWTYPE;
BEGIN
 PERFORM crm_reviews_purge();
 IF p_action='acquire' THEN
  IF NOT EXISTS(SELECT 1 FROM crm_locations WHERE location_id=p_location AND tenant_id=p_tenant)
   THEN RAISE EXCEPTION 'Location not authorized'; END IF;
  INSERT INTO crm_review_connections(location_id,tenant_id) VALUES(p_location,p_tenant) ON CONFLICT DO NOTHING;
  UPDATE crm_review_connections SET lease_id=p_lease,busy_until=now()+interval '120 seconds'
   WHERE location_id=p_location AND tenant_id=p_tenant AND (busy_until IS NULL OR busy_until<now())
   RETURNING * INTO r;
  IF r.location_id IS NULL THEN RAISE EXCEPTION 'Review connection busy'; END IF;
 ELSIF p_action='save' THEN
  IF p_doc ? 'temporary' AND (NOT p_doc ? 'temporary_expires' OR
    (p_doc->>'temporary_expires')::timestamptz>now()+interval '1 day') THEN RAISE EXCEPTION 'Invalid content expiry'; END IF;
  UPDATE crm_review_connections SET document=p_doc,revision=revision+1
   WHERE location_id=p_location AND tenant_id=p_tenant AND lease_id=p_lease AND busy_until>now()
   RETURNING * INTO r;
  IF r.location_id IS NULL THEN RAISE EXCEPTION 'Review lease expired'; END IF;
 ELSIF p_action='release' THEN
  UPDATE crm_review_connections SET lease_id=NULL,busy_until=NULL
   WHERE location_id=p_location AND tenant_id=p_tenant AND lease_id=p_lease;
  RETURN NULL;
 ELSIF p_action='read' THEN
  SELECT * INTO r FROM crm_review_connections WHERE location_id=p_location AND tenant_id=p_tenant;
 ELSE RAISE EXCEPTION 'Unsupported review store action';
 END IF;
 IF r.location_id IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('revision',r.revision,'document',r.document);
END; $$;
REVOKE ALL ON FUNCTION public.crm_reviews_store(text,uuid,uuid,uuid,jsonb),public.crm_reviews_purge() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_reviews_store(text,uuid,uuid,uuid,jsonb),public.crm_reviews_purge() TO service_role;
COMMIT;
