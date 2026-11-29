BEGIN;
CREATE OR REPLACE FUNCTION public.crm_lead_summary(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('id',a.id,'starts_at',b.scheduled_start,'status',b.status,
   'duration',round(extract(epoch FROM b.scheduled_end-b.scheduled_start)/60)::int,
   'calendar_name',a.calendar_snapshot->>'name','location',l.name,'host',h.first_name||' '||h.last_name)
 FROM crm_lead_appointments a JOIN bookings b ON b.id=a.booking_id JOIN crm_lead_calendars c ON c.id=a.calendar_id
 JOIN locations l ON l.id=c.location_id JOIN coaches h ON h.id=b.coach_id WHERE a.id=p_id;
$$;
COMMENT ON FUNCTION public.crm_lead_summary(uuid) IS 'Management duration is taken from the persisted appointment';
REVOKE ALL ON FUNCTION public.crm_lead_summary(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
