import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from '@/lib/crm/context';
import { calendarHandlers } from '@/lib/crm/calendars';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const handlers = calendarHandlers(crmContext);
export const GET = ownerRoute(handlers.GET, { crm: true });
export const POST = ownerRoute(handlers.POST, { crm: true });
