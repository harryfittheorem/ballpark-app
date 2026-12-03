BEGIN;
CREATE FUNCTION public.crm_calendar_reschedule(p_location uuid,p_id uuid,p_start timestamptz,p_key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c crm_lead_calendars%ROWTYPE; a crm_lead_appointments%ROWTYPE;
BEGIN
 SELECT * INTO c FROM crm_lead_calendars WHERE location_id=p_location AND id=(
   SELECT calendar_id FROM crm_lead_appointments WHERE id=p_id);
 IF NOT FOUND OR NOT COALESCE(crm_can_access(c.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 SELECT * INTO a FROM crm_lead_appointments WHERE id=p_id;
 PERFORM crm_lead_execute(c.slug,jsonb_build_object('kind','reschedule','key',p_key,'starts_at',p_start),a.token_hash);
 INSERT INTO crm_activity(tenant_id,location_id,thread_id,actor,kind,evidence)
 VALUES(c.tenant_id,p_location,a.thread_id,auth.uid(),'staff_reschedule',jsonb_build_object('appointment_id',a.id,'starts_at',p_start,'key',p_key));
 RETURN crm_calendar_snapshot(p_location);
END; $$;
REVOKE ALL ON FUNCTION crm_calendar_reschedule(uuid,uuid,timestamptz,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_calendar_reschedule(uuid,uuid,timestamptz,uuid) TO authenticated;
COMMIT;
