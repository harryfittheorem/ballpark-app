import { permanentRedirect } from 'next/navigation';
import { calendarHubEnabled } from './flags';
import { legacyCalendarTarget, type CalendarRole } from './redirects';

/** Redirect only while CALENDAR_HUB_ENABLED is not "false". Old pages stay in place otherwise. */
export function redirectLegacyCalendar(
  pathname: string,
  search: Record<string, string | string[] | undefined>,
  role: CalendarRole,
): void {
  if (!calendarHubEnabled()) return;
  const target = legacyCalendarTarget(pathname, search, role);
  if (target) permanentRedirect(target);
}
