import { crmContext } from '@/lib/crm/context';
import { reviewsHandlers } from '@/lib/crm/reviews';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const { GET, POST } = reviewsHandlers(crmContext);
