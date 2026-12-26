import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from '@/lib/crm/context';
import { gmailHandlers } from '@/lib/crm/gmail';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = ownerRoute(gmailHandlers(crmContext).callback, { crm: true });
