import { crmContext } from '@/lib/crm/context';
import { reviewRequestsHandlers } from '@/lib/crm/review-requests';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const { GET, POST } = reviewRequestsHandlers(crmContext);
