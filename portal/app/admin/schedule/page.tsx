import { SchedulePageContent } from '@/app/owner/schedule/SchedulePageContent';
import { redirectLegacyCalendar } from '@/lib/calendar/go';

export default async function AdminSchedulePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirectLegacyCalendar('/admin/schedule', await searchParams, 'admin');
  return <SchedulePageContent basePath="/admin/schedule" />;
}
