import { schedulingActor } from '@/lib/scheduling';
import { fetchScheduleRange } from '@/app/owner/schedule/actions';
import { labelsForTenant } from '@/lib/labels';
import { CalendarHub } from '@/components/calendar/CalendarHub';

export const dynamic = 'force-dynamic';

export default async function AdminCalendarPage() {
  const { client, tenantId } = await schedulingActor();
  const tenant = await client.from('tenants').select('name, slug').eq('id', tenantId).maybeSingle();
  const labels = labelsForTenant(tenant.data);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date();
  end.setHours(23, 59, 59, 999);
  let bookings: Awaited<ReturnType<typeof fetchScheduleRange>>['bookings'] = [];
  try {
    bookings = (await fetchScheduleRange(start.toISOString(), end.toISOString())).bookings;
  } catch {
    bookings = [];
  }
  return (
    <CalendarHub
      roleBase="/admin"
      tenantId={tenantId}
      labels={labels}
      memberBookingPath={tenant.data?.slug ? `/book/${tenant.data.slug}` : null}
      followUpsAllowed={false}
      initialBookings={bookings}
    />
  );
}
