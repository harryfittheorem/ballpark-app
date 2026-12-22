import { ownerPage } from '@/lib/owner/scope';
import { SchedulePageContent } from '@/app/owner/schedule/SchedulePageContent';
import { redirectLegacyCalendar } from '@/lib/calendar/go';

async function AdminSchedulePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirectLegacyCalendar('/admin/schedule', await searchParams, 'admin');
  return <SchedulePageContent basePath="/admin/schedule" />;
}

export default ownerPage(AdminSchedulePage);
