import { crmContext } from '@/lib/crm/context';
import { suiteHandlers } from '@/lib/crm/suite';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const { GET, POST } = suiteHandlers(crmContext);
