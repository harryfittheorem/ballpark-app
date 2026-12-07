import { schedulingActor } from '@/lib/scheduling';
import { fetchScheduleRange } from '@/app/owner/schedule/actions';
import { CalendarHub } from '@/components/calendar/CalendarHub';

export const dynamic = 'force-dynamic';

export default async function OwnerCalendarPage() {
  const { client, tenantId } = await schedulingActor();
  const tenant = await client.from('tenants').select('slug').eq('id', tenantId).maybeSingle();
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
      roleBase="/owner"
      tenantId={tenantId}
      memberBookingPath={tenant.data?.slug ? `/book/${tenant.data.slug}` : null}
      initialBookings={bookings}
    />
  );
}
