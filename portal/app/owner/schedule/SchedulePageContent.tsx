import { schedulingActor } from '@/lib/scheduling';
import { fetchScheduleRange } from './actions';
import { ScheduleContent } from './ScheduleContent';

export async function SchedulePageContent({ basePath = '/owner/schedule', date }: { basePath?: string; /** YYYY-MM-DD to open on. */ date?: string }) {
  const { tenantId } = await schedulingActor();
  const start = new Date(); start.setUTCHours(0, 0, 0, 0);
  const end = new Date(); end.setUTCDate(end.getUTCDate() + 1); end.setUTCHours(12, 0, 0, 0);
  const result = await fetchScheduleRange(start.toISOString(), end.toISOString());
  const data = { bookings: result.bookings, totalToday: result.bookings.length, occupancyPct: 0, openSlots: 0 };
  return <ScheduleContent key={date ?? 'today'} initialDate={date} data={data} tenantId={tenantId} basePath={basePath} />;
}
