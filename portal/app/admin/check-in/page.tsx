import { ownerPage } from '@/lib/owner/scope';
import { schedulingActor } from '@/lib/scheduling';
import { StaffPage, StaffPageHeader } from '@/components/staff/StaffUI';
import { CheckInBoard } from './CheckInBoard';
import { fetchCheckInRoster, fetchCheckInWaitlistCounts } from './actions';

export const dynamic = 'force-dynamic';

async function CheckInPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { tenantId, role } = await schedulingActor();
  const { redirectLegacyCalendar } = await import('@/lib/calendar/go');
  redirectLegacyCalendar('/admin/check-in', await searchParams, role === 'admin' ? 'admin' : 'owner');
  const start = new Date(); start.setUTCHours(0, 0, 0, 0);
  const end = new Date(); end.setUTCDate(end.getUTCDate() + 1); end.setUTCHours(12, 0, 0, 0);
  const [bookings, waitlistCounts] = await Promise.all([
    fetchCheckInRoster(start.toISOString(), end.toISOString()),
    fetchCheckInWaitlistCounts(start.toISOString(), end.toISOString()),
  ]);
  return (
    <StaffPage>
      <StaffPageHeader
        eyebrow="Today’s roster"
        title="Check-In"
        description="Today’s roster · Manual attendance · Scheduled and actual instructors tracked separately"
      />
      <CheckInBoard initialBookings={bookings} waitlistCounts={waitlistCounts} tenantId={tenantId} />
    </StaffPage>
  );
}

export default ownerPage(CheckInPage);
