import { crmContext } from '@/lib/crm/context';
import { calendarHandlers } from '@/lib/crm/calendars';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const { GET, POST } = calendarHandlers(crmContext);
