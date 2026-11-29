BEGIN;
CREATE OR REPLACE FUNCTION public.crm_lead_execute(p_slug text,p_cmd jsonb,p_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE result jsonb; tenant uuid; previous text:=current_setting('app.booking_cancellation',true);
BEGIN
 -- Lock before the adapter loads configuration. A save committed while a
 -- booking waits must not leave it reserving the old duration/buffer snapshot.
 SELECT tenant_id INTO tenant FROM crm_lead_calendars WHERE slug=p_slug;
 IF tenant IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||tenant::text,0)); END IF;
 IF p_cmd->>'kind'='cancel' THEN PERFORM set_config('app.booking_cancellation','on',true); END IF;
 result:=crm_lead_execute_reservation(p_slug,p_cmd,p_hash);
 PERFORM set_config('app.booking_cancellation',COALESCE(previous,'off'),true);
 RETURN result;
END; $$;
COMMENT ON FUNCTION public.crm_lead_execute(text,jsonb,text) IS 'Calendar configuration is read under the common reservation lock';
REVOKE ALL ON FUNCTION public.crm_lead_execute(text,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
