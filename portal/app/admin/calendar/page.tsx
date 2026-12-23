import { ownerPage } from '@/lib/owner/scope';
import { schedulingActor } from '@/lib/scheduling';
import { fetchScheduleRange } from '@/app/owner/schedule/actions';
import { CalendarHub } from '@/components/calendar/CalendarHub';
import { readPortalLocation } from '@/lib/portalLocations';

export const dynamic = 'force-dynamic';

async function AdminCalendarPage() {
  const { client, tenantId } = await schedulingActor();
  const locationId = await readPortalLocation().catch(() => '');
  const tenant = await client.from('tenants').select('slug').eq('id', tenantId).maybeSingle();
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date();
  end.setHours(23, 59, 59, 999);
  let bookings: Awaited<ReturnType<typeof fetchScheduleRange>>['bookings'] = [];
  try {
    bookings = (await fetchScheduleRange(start.toISOString(), end.toISOString(), locationId || undefined)).bookings;
  } catch {
    bookings = [];
  }
  const location = locationId
    ? await client.from('locations').select('timezone').eq('id', locationId).maybeSingle()
    : null;
  return (
    <CalendarHub
      roleBase="/admin"
      tenantId={tenantId}
      locationId={locationId}
      memberBookingPath={tenant.data?.slug ? `/book/${tenant.data.slug}` : null}
      initialBookings={bookings}
      timeZone={location?.data?.timezone || 'America/Chicago'}
    />
  );
}

export default ownerPage(AdminCalendarPage);
