import { crmContext } from '@/lib/crm/context';
import { connectionHandlers } from '@/lib/crm/connections';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const { GET, POST } = connectionHandlers(crmContext, undefined, true);
