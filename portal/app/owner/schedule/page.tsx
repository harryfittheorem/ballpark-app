import { ownerPage } from '@/lib/owner/scope';
import { SchedulePageContent } from './SchedulePageContent';
import { redirectLegacyCalendar } from '@/lib/calendar/go';

async function SchedulePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirectLegacyCalendar('/owner/schedule', await searchParams, 'owner');
  return <SchedulePageContent />;
}

export default ownerPage(SchedulePage);
