import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from "@/lib/crm/context";
import { bulkMessagingHandlers } from "@/lib/crm/bulk-messaging";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = bulkMessagingHandlers(crmContext);
export const GET = ownerRoute(handlers.GET, { crm: true });
export const POST = ownerRoute(handlers.POST, { crm: true });
