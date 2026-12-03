BEGIN;
-- Preserve the current helper (including camp holds when installed) and extend
-- it with buffered lead reservations for every existing resource consumer.
ALTER FUNCTION public.is_scheduling_resource_free(uuid,uuid,text,timestamptz,timestamptz,uuid,uuid)
 RENAME TO is_scheduling_resource_free_without_lead_buffers;
REVOKE ALL ON FUNCTION public.is_scheduling_resource_free_without_lead_buffers(uuid,uuid,text,timestamptz,timestamptz,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.is_scheduling_resource_free(
 p_tenant uuid,p_location uuid,p_cage text,p_start timestamptz,p_end timestamptz,
 p_exclude_booking uuid DEFAULT NULL,p_exclude_camp_day uuid DEFAULT NULL
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT is_scheduling_resource_free_without_lead_buffers(p_tenant,p_location,p_cage,p_start,p_end,p_exclude_booking,p_exclude_camp_day)
 AND NOT EXISTS(SELECT 1 FROM bookings b JOIN crm_lead_appointments a ON a.id=b.lead_appointment_id
   WHERE b.tenant_id=p_tenant AND b.location_id=p_location AND b.cage_number=p_cage
   AND b.id IS DISTINCT FROM p_exclude_booking AND b.status NOT IN ('cancelled','no_show')
   AND b.scheduled_start-make_interval(mins=>a.before_minutes)<p_end
   AND b.scheduled_end+make_interval(mins=>a.after_minutes)>p_start);
$$;
REVOKE ALL ON FUNCTION public.is_scheduling_resource_free(uuid,uuid,text,timestamptz,timestamptz,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
