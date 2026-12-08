import { timingSafeEqual } from "node:crypto";
import { dispatchDueBulkRecipients } from "@/lib/crm/bulk-messaging";
import { applicationOrigin } from "@/lib/crm/connections";
import { assertUUID, previewReady } from "@/lib/crm/local";
import { localSigner } from "@/lib/crm/provider";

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

  try {
    const body = (await req.json().catch(() => ({}))) as { location_id?: string; limit?: number };
    const locationId = body.location_id ? assertUUID(body.location_id) : null;
    const limit = typeof body.limit === "number" ? body.limit : 10;
    const result = await dispatchDueBulkRecipients({
      locationId,
      limit,
      preview,
      origin: applicationOrigin(req),
    });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json(
      { error: "Bulk messaging dispatcher unavailable; queued recipients retained" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
