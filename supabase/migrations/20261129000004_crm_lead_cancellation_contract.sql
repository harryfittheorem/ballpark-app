BEGIN;
-- Lead appointments have no member credits/payment cancellation. Enter the
-- existing scheduler's explicit cancellation scope only through this private,
-- token-validated adapter (or its separately authorized staff outcome RPC).
-- Do not loosen the common cancellation trigger for member bookings.
ALTER FUNCTION public.crm_lead_execute(text,jsonb,text) RENAME TO crm_lead_execute_reservation;
REVOKE ALL ON FUNCTION public.crm_lead_execute_reservation(text,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.crm_lead_execute(p_slug text,p_cmd jsonb,p_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE result jsonb; previous text:=current_setting('app.booking_cancellation',true);
BEGIN
 IF p_cmd->>'kind'='cancel' THEN PERFORM set_config('app.booking_cancellation','on',true); END IF;
 result:=crm_lead_execute_reservation(p_slug,p_cmd,p_hash);
 PERFORM set_config('app.booking_cancellation',COALESCE(previous,'off'),true);
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION public.crm_lead_execute(text,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.crm_calendar_outcome(uuid,uuid,text) RENAME TO crm_calendar_outcome_reservation;
REVOKE ALL ON FUNCTION public.crm_calendar_outcome_reservation(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.crm_calendar_outcome(p_location uuid,p_id uuid,p_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE result jsonb; previous text:=current_setting('app.booking_cancellation',true);
BEGIN
 IF p_status='cancelled' THEN PERFORM set_config('app.booking_cancellation','on',true); END IF;
 result:=crm_calendar_outcome_reservation(p_location,p_id,p_status);
 PERFORM set_config('app.booking_cancellation',COALESCE(previous,'off'),true);
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION public.crm_calendar_outcome(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_calendar_outcome(uuid,uuid,text) TO authenticated;
COMMIT;
