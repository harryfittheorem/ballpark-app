import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from '@/lib/crm/context';
import { gmailHandlers } from '@/lib/crm/gmail';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const handlers = gmailHandlers(crmContext, { customerOnly: true });
export const GET = ownerRoute(handlers.GET, { crm: true });
export const POST = ownerRoute(handlers.POST, { crm: true });
