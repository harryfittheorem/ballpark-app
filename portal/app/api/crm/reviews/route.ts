import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from '@/lib/crm/context';
import { reviewsHandlers } from '@/lib/crm/reviews';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const handlers = reviewsHandlers(crmContext);
export const GET = ownerRoute(handlers.GET, { crm: true });
export const POST = ownerRoute(handlers.POST, { crm: true });
