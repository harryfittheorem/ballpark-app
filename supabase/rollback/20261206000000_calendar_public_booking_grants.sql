-- Rolls back the public-booking grants and the rate-limit table.
-- Does not delete calendars, appointments, or bookings.
-- After this runs, the portal cannot call the public booking functions
-- with the service-role key. Existing management links remain in place
-- but the server can no longer redeem them through Supabase.
BEGIN;
REVOKE EXECUTE ON FUNCTION public.crm_calendar_public(text, date) FROM service_role;
REVOKE EXECUTE ON FUNCTION public.crm_lead_execute(text, jsonb, text) FROM service_role;
REVOKE EXECUTE ON FUNCTION public.crm_lead_booking_allow(text, text) FROM service_role;
REVOKE EXECUTE ON FUNCTION public.crm_calendar_booking_context(text) FROM service_role;
DROP FUNCTION IF EXISTS public.crm_lead_booking_allow(text, text);
DROP FUNCTION IF EXISTS public.crm_calendar_booking_context(text);
DROP TABLE IF EXISTS public.crm_lead_booking_limits;
COMMENT ON FUNCTION public.crm_lead_execute(text, jsonb, text) IS
  'Calendar configuration is read under the common reservation lock';
COMMIT;
