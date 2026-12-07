import { crmContext } from "@/lib/crm/context";
import { pipelineHandlers } from "@/lib/crm/pipeline-http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const { GET, POST } = pipelineHandlers(crmContext);
