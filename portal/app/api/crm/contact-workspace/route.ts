import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from "@/lib/crm/context";
import { contactWorkspaceHandlers } from "@/lib/crm/contact-workspace-http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const handlers = contactWorkspaceHandlers(crmContext);
export const GET = ownerRoute(handlers.GET, { crm: true });
export const POST = ownerRoute(handlers.POST, { crm: true });
