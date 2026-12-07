import { crmContext } from "@/lib/crm/context";
import { contactWorkspaceHandlers } from "@/lib/crm/contact-workspace-http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const { GET, POST } = contactWorkspaceHandlers(crmContext);
