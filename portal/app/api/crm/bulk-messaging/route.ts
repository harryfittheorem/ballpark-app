import { crmContext } from "@/lib/crm/context";
import { bulkMessagingHandlers } from "@/lib/crm/bulk-messaging";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const { GET, POST } = bulkMessagingHandlers(crmContext);
