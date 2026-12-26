import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from '@/lib/crm/context';
import { makeCRMHandlers } from '@/lib/crm/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const handlers = makeCRMHandlers(crmContext);
export const GET = ownerRoute(handlers.GET, { crm: true });
export const POST = ownerRoute(handlers.POST, { crm: true });
