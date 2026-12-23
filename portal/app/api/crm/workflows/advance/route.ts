import {record} from '@/lib/monitoring/queue';
import { timingSafeEqual } from "node:crypto";
import { applicationOrigin } from "@/lib/crm/connections";
import { assertUUID, previewReady } from "@/lib/crm/local";
import { localSigner } from "@/lib/crm/provider";
import { advanceWorkflowsAcrossLocations } from "@/lib/crm/workflow-runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorizedToken(expected: string | undefined, supplied: string): boolean {
  if (!expected || !supplied) return false;
  if (Buffer.byteLength(expected) !== Buffer.byteLength(supplied)) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(supplied));
}

export async function POST(req: Request) {
  const url = new URL(req.url);
  const preview = url.searchParams.get("preview") === "1";
  const supplied = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";

  let ok = false;
  if (preview && previewReady()) {
    const signer = await localSigner();
    ok = authorizedToken(signer, supplied);
  } else if (!preview) {
    ok =
      authorizedToken(process.env.CRM_WORKER_SECRET, supplied) ||
      authorizedToken(process.env.CRON_SECRET, supplied);
  }

  if (!ok) {
    return Response.json(
      { error: "Worker authorization required" },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  const started=performance.now();
  let failed=true;
  try {
    const body = (await req.json().catch(() => ({}))) as { location_id?: string; limit?: number };
    const locationId = body.location_id ? assertUUID(body.location_id) : null;
    const limit = typeof body.limit === "number" ? body.limit : 20;
    const result = await advanceWorkflowsAcrossLocations({
      locationId,
      limit,
      preview,
      origin: applicationOrigin(req),
    });
    failed=result.failed>0;
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json(
      { error: "Workflow runner unavailable; due runs retained" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  } finally {
    if(!preview){
      record('jobDuration','workflow',performance.now()-started);
      if(failed)record('jobFailure','workflow',1);
    }
    console.info(JSON.stringify({event:'portal_job',name:'workflow',status:failed?'failed':'ok',duration_ms:Math.round(performance.now()-started)}));
  }
}
