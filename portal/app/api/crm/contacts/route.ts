import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from "@/lib/crm/context";
import { contactsHandlers } from "@/lib/crm/contacts-http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const handlers = contactsHandlers(crmContext);
export const GET = ownerRoute(handlers.GET, { crm: true });
export const POST = ownerRoute(handlers.POST, { crm: true });
