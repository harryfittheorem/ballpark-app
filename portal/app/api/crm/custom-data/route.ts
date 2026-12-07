import { crmContext } from "@/lib/crm/context";
import { customDataHandlers } from "@/lib/crm/custom-data-http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const { GET, POST } = customDataHandlers(crmContext);
