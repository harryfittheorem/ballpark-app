-- Drops the read function and the extra bookings index.
-- Does not change booking rows.
BEGIN;
DROP FUNCTION IF EXISTS public.calendar_events(uuid[], timestamptz, timestamptz);
DROP INDEX IF EXISTS public.idx_bookings_tenant_location_scheduled_start;
COMMIT;
