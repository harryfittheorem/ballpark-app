import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from "@/lib/crm/context";
import { customDataHandlers } from "@/lib/crm/custom-data-http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const handlers = customDataHandlers(crmContext);
export const GET = ownerRoute(handlers.GET, { crm: true });
export const POST = ownerRoute(handlers.POST, { crm: true });
