import { crmContext } from "@/lib/crm/context";
import { formsStaffHandlers } from "@/lib/crm/forms-http";

export const runtime = "nodejs";
const handlers = formsStaffHandlers(crmContext);
export const GET = handlers.GET;
export const POST = handlers.POST;
