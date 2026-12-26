import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from "@/lib/crm/context";
import { formsStaffHandlers } from "@/lib/crm/forms-http";

export const runtime = "nodejs";
const handlers = formsStaffHandlers(crmContext);
export const GET = ownerRoute(handlers.GET, { crm: true });
export const POST = ownerRoute(handlers.POST, { crm: true });
