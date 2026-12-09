import { crmContext } from "@/lib/crm/context";
import { metaOAuthCallbackHandler } from "@/lib/crm/meta-lead-ads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = metaOAuthCallbackHandler(crmContext);
