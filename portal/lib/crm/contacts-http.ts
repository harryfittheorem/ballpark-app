import type { CRMContext } from "./http";
import { assertUUID, literal, localSQL } from "./local";
import { EMPTY_FILTERS, filterContacts, type ContactsSnapshot } from "./contacts-model";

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
      if (write && (!command || !["list_save", "list_delete", "contact_save", "contact_create", "tag_define", "tag_update", "filter_preview"].includes(command.kind))) return Response.json({ error: "Invalid Contacts action" }, { status: 400 });
      const data = await localSQL(write
        ? `SELECT crm_contacts_execute('${location}',${literal(command)});`
        : `SELECT crm_contacts_snapshot('${location}');`, ctx) as ContactsSnapshot;
      const cutoff = Date.parse(data.generated_at);
      // One evaluator is used by the API and the UI. Saved audiences are
      // recalculated from current authorized records, never cached member IDs.
      const list_counts = Object.fromEntries(data.lists.map(list =>
        [list.id, filterContacts(data.contacts, { ...EMPTY_FILTERS, ...list.filters }, cutoff).length]));
      const matching_ids = command?.kind === "filter_preview"
        ? filterContacts(data.contacts, { ...EMPTY_FILTERS, ...command.filters }, cutoff).map(c => c.id) : undefined;
      return Response.json({ data: { ...data, list_counts, matching_ids } }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      const raw = error instanceof Error ? error.message : "Contacts request failed";
      const message = /crm_contact_list_(private|shared)_name/.test(raw)
        ? "A Smart List with this name already exists in the selected visibility."
        : (raw.includes("ERROR:") ? raw.split("ERROR:")[1].split("\n")[0].trim() : raw).slice(0, 250);
      return Response.json({ error: message }, { status: /authorized|sign-in|permission/i.test(message) ? 403 : 409, headers: { "Cache-Control": "no-store" } });
    }
  };
  return { GET: (r: Request) => handle(r, false), POST: (r: Request) => handle(r, true) };
}
