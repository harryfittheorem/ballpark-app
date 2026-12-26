import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from '@/lib/crm/context';
import { suiteHandlers } from '@/lib/crm/suite';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const handlers = suiteHandlers(crmContext);
export const GET = ownerRoute(handlers.GET, { crm: true });
export const POST = ownerRoute(handlers.POST, { crm: true });
