import { ownerPage } from '@/lib/owner/scope';
import { schedulingActor } from '@/lib/scheduling';
import { fetchCheckInInstructors } from '@/app/admin/check-in/actions';
import { CalendarHub } from '@/components/calendar/CalendarHub';
import { readPortalLocation } from '@/lib/portalLocations';

export const dynamic = 'force-dynamic';

async function AdminCalendarPage() {
  const [{ client, tenantId }, locationId] = await Promise.all([
    schedulingActor(), readPortalLocation().catch(() => ''),
  ]);
  // Only the browser knows the restored span, time zone and member filter.
  // Stream instructors separately so they don't queue ahead of the grid POST.
  const instructors = locationId ? fetchCheckInInstructors(locationId).catch(() => []) : undefined;
  const [tenant, location] = await Promise.all([
    client.from('tenants').select('slug').eq('id', tenantId).maybeSingle(),
    locationId ? client.from('locations').select('timezone').eq('id', locationId).maybeSingle() : null,
  ]);
  return (
    <CalendarHub
      roleBase="/admin"
      tenantId={tenantId}
      locationId={locationId}
      memberBookingPath={tenant.data?.slug ? `/book/${tenant.data.slug}` : null}
      timeZone={location?.data?.timezone || 'America/Chicago'}
      initialBookings={[]}
      instructors={instructors}
    />
  );
}

export default ownerPage(AdminCalendarPage);
