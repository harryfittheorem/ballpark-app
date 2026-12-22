import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from '@/lib/crm/context';
import { reviewRequestsHandlers } from '@/lib/crm/review-requests';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handlers = reviewRequestsHandlers(crmContext);
export const GET = ownerRoute(handlers.GET, { crm: true });
export const POST = ownerRoute(handlers.POST, { crm: true });
