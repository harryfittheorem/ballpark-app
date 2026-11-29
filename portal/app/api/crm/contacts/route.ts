import { crmContext } from "@/lib/crm/context";
import { contactsHandlers } from "@/lib/crm/contacts-http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const { GET, POST } = contactsHandlers(crmContext);
