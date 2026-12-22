import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from '@/lib/crm/context';
import { connectionHandlers } from '@/lib/crm/connections';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const handlers = connectionHandlers(crmContext, undefined, true);
export const GET = ownerRoute(handlers.GET, { crm: true });
export const POST = ownerRoute(handlers.POST, { crm: true });
