import { crmContext } from "@/lib/crm/context";
import { metaLeadAdsHandlers } from "@/lib/crm/meta-lead-ads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = metaLeadAdsHandlers(crmContext);
export const GET = handlers.GET;
export const POST = handlers.POST;
