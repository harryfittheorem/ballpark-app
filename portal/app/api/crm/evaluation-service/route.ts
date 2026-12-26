import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from "@/lib/crm/context";
import { setEvaluationService } from "@/lib/crm/evaluation-service";
import { assertUUID } from "@/lib/crm/local";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" };

function fail(error: unknown) {
  const raw = error instanceof Error ? error.message : "Appointment service request failed";
  const message = raw.includes("ERROR:") ? raw.split("ERROR:")[1].split("\n")[0].trim() : raw;
  const status = /authorized|permission|sign-in|manager/i.test(message) ? 403 : 409;
  return Response.json({ error: message.slice(0, 240) }, { status, headers: noStore });
}

async function authorizedLocation(request: Request, locationId: string) {
  const location = assertUUID(locationId);
  const ctx = await crmContext(request);
  if (!ctx.client) throw new Error("Authenticated client missing");
  if (!ctx.locations.some(item => item.id === location)) throw new Error("Location not authorized");
  return { ctx, location };
}

async function onGET(request: Request) {
  try {
    const locationId = new URL(request.url).searchParams.get("location_id") || "";
    const { ctx, location } = await authorizedLocation(request, locationId);
    const { data: types, error: typeError } = await ctx.client!
      .from("session_types")
      .select("id,name,duration_minutes,type_category")
      .eq("tenant_id", ctx.tenantId)
      .eq("is_active", true)
      .neq("type_category", "cage")
      .order("name");
    if (typeError) throw new Error(typeError.message);
    const { data: mapped, error: mappedError } = await ctx.client!
      .from("crm_evaluation_services")
      .select("session_type_id")
      .eq("location_id", location);
    if (mappedError) throw new Error(mappedError.message);
    const mappedIds = new Set((mapped || []).map(row => row.session_type_id as string));
    return Response.json({
      session_types: (types || []).map(row => ({
        id: row.id,
        name: row.name,
        duration_minutes: row.duration_minutes,
        mapped: mappedIds.has(row.id),
      })),
    }, { headers: noStore });
  } catch (error) { return fail(error); }
}

async function onPOST(request: Request) {
  try {
    const body = await request.json() as { location_id?: string; session_type_id?: string };
    const { ctx, location } = await authorizedLocation(request, body.location_id || "");
    const db = ctx.client!;
    const service = await setEvaluationService({
      async rpc(name, args) {
        const result = await db.rpc(name, args);
        return { data: result.data, error: result.error ? { message: result.error.message, code: result.error.code } : null };
      },
    }, location, body.session_type_id || "");
    return Response.json({ service }, { headers: noStore });
  } catch (error) { return fail(error); }
}

export const GET = ownerRoute(onGET, { crm: true });
export const POST = ownerRoute(onPOST, { crm: true });
