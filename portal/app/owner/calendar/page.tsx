import { ownerPage } from '@/lib/owner/scope';
import { schedulingActor } from '@/lib/scheduling';
import { fetchScheduleRange } from '@/app/owner/schedule/actions';
import { CalendarHub } from '@/components/calendar/CalendarHub';
import { readPortalLocation } from '@/lib/portalLocations';

export const dynamic = 'force-dynamic';

async function OwnerCalendarPage() {
  const [{ client, tenantId }, locationId] = await Promise.all([
    schedulingActor(),
    readPortalLocation().catch(() => ''),
  ]);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date();
  end.setHours(23, 59, 59, 999);
  const [tenant, bookings] = await Promise.all([
    client.from('tenants').select('slug').eq('id', tenantId).maybeSingle(),
    fetchScheduleRange(start.toISOString(), end.toISOString(), locationId || undefined)
      .then(result => result.bookings)
      .catch(() => [] as Awaited<ReturnType<typeof fetchScheduleRange>>['bookings']),
  ]);
  const location = locationId
    ? await client.from('locations').select('timezone').eq('id', locationId).maybeSingle()
    : null;
  return (
    <CalendarHub
      roleBase="/owner"
      tenantId={tenantId}
      locationId={locationId}
      memberBookingPath={tenant.data?.slug ? `/book/${tenant.data.slug}` : null}
      initialBookings={bookings}
      timeZone={location?.data?.timezone || 'America/Chicago'}
    />
  );
}

export default ownerPage(OwnerCalendarPage);
