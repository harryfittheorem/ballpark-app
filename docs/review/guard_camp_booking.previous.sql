-- Saved from project exjcwvvglthnxerzpukw before the staff waitlist
-- promotion permit was added. Restore this function to remove that path.
-- This is not a migration.

CREATE OR REPLACE FUNCTION public.guard_camp_booking()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_category text;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT type_category INTO v_category FROM public.session_types WHERE id=NEW.session_type_id;
    IF v_category='group' AND (auth.jwt()->>'role' IS DISTINCT FROM 'service_role'
      OR COALESCE(current_setting('app.camp_fulfillment',true),'')<>'on') THEN
      RAISE EXCEPTION 'camp_or_clinic_event_workflow_required';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.camp_roster_entries WHERE booking_id=OLD.id) THEN
    IF NEW.status='cancelled' AND OLD.status<>'cancelled' THEN RAISE EXCEPTION 'camp_cancellation_policy_required'; END IF;
    IF ROW(NEW.tenant_id,NEW.location_id,NEW.kid_id,NEW.session_type_id,NEW.coach_id,NEW.scheduled_start,NEW.scheduled_end,NEW.cage_number)
      IS DISTINCT FROM ROW(OLD.tenant_id,OLD.location_id,OLD.kid_id,OLD.session_type_id,OLD.coach_id,OLD.scheduled_start,OLD.scheduled_end,OLD.cage_number)
      THEN RAISE EXCEPTION 'camp_schedule_locked'; END IF;
  END IF;
  RETURN NEW;
END;
$function$
