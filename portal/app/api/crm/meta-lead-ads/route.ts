import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from "@/lib/crm/context";
import { metaLeadAdsHandlers } from "@/lib/crm/meta-lead-ads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = metaLeadAdsHandlers(crmContext);
export const GET = ownerRoute(handlers.GET, { crm: true });
export const POST = ownerRoute(handlers.POST, { crm: true });
