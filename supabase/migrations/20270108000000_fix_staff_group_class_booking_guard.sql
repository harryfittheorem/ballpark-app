-- Allow authorized staff (owner, admin, super_admin) to book regular Group Class
-- sessions from the Owner mobile app and portal even when camp_events rows exist
-- in the tenant referencing the same group session_type_id.
-- Camp-only session types (named Camp/Clinic) and scheduled non-archived camp
-- event day windows remain protected by the camp fulfillment workflow.

CREATE OR REPLACE FUNCTION public.guard_camp_booking()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_category text;
  v_name text;
  v_role text := COALESCE(auth.jwt()->>'app_role', '');
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT type_category, name INTO v_category, v_name
    FROM public.session_types
    WHERE id = NEW.session_type_id;

    IF v_category = 'group'
      AND (auth.jwt()->>'role' IS DISTINCT FROM 'service_role'
        OR COALESCE(current_setting('app.camp_fulfillment', true), '') <> 'on')
      AND NOT EXISTS (
        SELECT 1 FROM public.staff_waitlist_promote_permit p
        WHERE p.txid = txid_current()
          AND p.tenant_id = NEW.tenant_id
          AND p.kid_id = NEW.kid_id
          AND p.session_type_id = NEW.session_type_id
          AND p.scheduled_start = NEW.scheduled_start
      )
      AND NOT (
        v_role IN ('owner', 'admin', 'super_admin')
        AND COALESCE(v_name, '') !~* '\m(camp|clinic)\M'
        AND NOT EXISTS (
          SELECT 1
          FROM public.camp_events c
          JOIN public.camp_event_days d ON d.event_id = c.id
          WHERE c.session_type_id = NEW.session_type_id
            AND c.tenant_id = NEW.tenant_id
            AND c.location_id = NEW.location_id
            AND c.status <> 'archived'
            AND d.starts_at < NEW.scheduled_end
            AND d.ends_at > NEW.scheduled_start
        )
      ) THEN
      RAISE EXCEPTION 'camp_or_clinic_event_workflow_required';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.camp_roster_entries WHERE booking_id = OLD.id) THEN
    IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
      RAISE EXCEPTION 'camp_cancellation_policy_required';
    END IF;
    IF ROW(NEW.tenant_id, NEW.location_id, NEW.kid_id, NEW.session_type_id, NEW.coach_id, NEW.scheduled_start, NEW.scheduled_end, NEW.cage_number)
      IS DISTINCT FROM ROW(OLD.tenant_id, OLD.location_id, OLD.kid_id, OLD.session_type_id, OLD.coach_id, OLD.scheduled_start, OLD.scheduled_end, OLD.cage_number)
    THEN
      RAISE EXCEPTION 'camp_schedule_locked';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
