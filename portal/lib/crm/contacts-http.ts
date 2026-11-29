import type { CRMContext } from "./http";
import { assertUUID, literal, localSQL } from "./local";

export function contactsHandlers(resolve: (request: Request) => Promise<CRMContext>) {
  const handle = async (request: Request, write: boolean) => {
    try {
      const ctx = await resolve(request);
      // Graduation is staging-only. Production's existing Contacts is unchanged.
      if (!ctx.preview) return Response.json({ error: "The new Contacts experience is staging-only." }, { status: 409 });
      if (write && !request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "JSON required" }, { status: 415 });
      if (write && Number(request.headers.get("content-length") || 0) > 16000) return Response.json({ error: "Payload too large" }, { status: 413 });
      const text = write ? await request.text() : "";
      if (text.length > 16000) return Response.json({ error: "Payload too large" }, { status: 413 });
      const body = write ? JSON.parse(text) : null;
      const location = body?.location_id ?? new URL(request.url).searchParams.get("location_id");
      if (!ctx.locations.some(item => item.id === location)) return Response.json({ error: "Location not authorized" }, { status: 403 });
      assertUUID(location);
      const command = body?.command;
      if (write && (!command || !["list_save", "list_delete", "contact_save", "contact_create"].includes(command.kind))) return Response.json({ error: "Invalid Contacts action" }, { status: 400 });
      const data = await localSQL(write
        ? `SELECT crm_contacts_execute('${location}',${literal(command)});`
        : `SELECT crm_contacts_snapshot('${location}');`, ctx);
      return Response.json({ data }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      const raw = error instanceof Error ? error.message : "Contacts request failed";
      const message = (raw.includes("ERROR:") ? raw.split("ERROR:")[1].split("\n")[0].trim() : raw).slice(0, 250);
      return Response.json({ error: message }, { status: /authorized|sign-in|permission/i.test(message) ? 403 : 409, headers: { "Cache-Control": "no-store" } });
    }
  };
  return { GET: (r: Request) => handle(r, false), POST: (r: Request) => handle(r, true) };
}
