import type { CRMContext } from "./http";
import { assertUUID, literal, localSQL } from "./local";
import { EMPTY_FILTERS, filterContacts, type ContactsSnapshot } from "./contacts-model";

export function contactsHandlers(resolve: (request: Request) => Promise<CRMContext>) {
  const handle = async (request: Request, write: boolean) => {
    try {
      const ctx = await resolve(request);
      if (write && !request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "JSON required" }, { status: 415 });
      if (write && Number(request.headers.get("content-length") || 0) > 64000) return Response.json({ error: "Payload too large" }, { status: 413 });
      const text = write ? await request.text() : "";
      if (text.length > 64000) return Response.json({ error: "Payload too large" }, { status: 413 });
      const body = write ? JSON.parse(text) : null;
      const location = body?.location_id ?? new URL(request.url).searchParams.get("location_id");
      if (!ctx.locations.some(item => item.id === location)) return Response.json({ error: "Location not authorized" }, { status: 403 });
      assertUUID(location);
      const command = body?.command;
      if (write && command?.kind === "contact_save") return Response.json({
        error: "Use the shared contact editor to validate recipients and review queued messages.",
      }, { status: 409 });
      if (write && (!command || !["list_save", "list_delete", "contact_save", "contact_create", "contact_delete", "tag_define", "tag_update", "filter_preview"].includes(command.kind))) return Response.json({ error: "Invalid Contacts action" }, { status: 400 });
      let data: ContactsSnapshot;
      if (ctx.preview) {
        data = await localSQL(write
          ? `SELECT crm_contacts_execute('${location}',${literal(command)});`
          : `SELECT crm_contacts_snapshot('${location}');`, ctx) as ContactsSnapshot;
      } else {
        // Preserve the signed-in caller's grants and RLS. Never use a service
        // client or fall back to isolated data when a live release is missing.
        if (!ctx.client) throw new Error("Staff sign-in required");
        const result = await ctx.client.rpc(write ? "crm_contacts_execute" : "crm_contacts_snapshot",
          write ? { p_location: location, p_command: command } : { p_location: location });
        if (result.error) {
          if (["PGRST202", "42883"].includes(result.error.code)) {
            throw new Error("Contacts release setup is not available in this database. No staging data was substituted.");
          }
          throw new Error(result.error.message || "Contacts request failed.");
        }
        if (!result.data) throw new Error("Contacts service returned no snapshot.");
        data = result.data as ContactsSnapshot;
      }
      const dndThreadIds = new Set<string>();
      try {
        if (ctx.preview) {
          const rows = await localSQL(
            `SELECT COALESCE(jsonb_agg(id::text), '[]'::jsonb) FROM crm_threads WHERE location_id='${location}' AND data->>'hold'='STOP';`,
            ctx,
          );
          if (Array.isArray(rows)) rows.forEach(id => dndThreadIds.add(String(id)));
        } else if (ctx.client) {
          const dndRes = await ctx.client
            .from("crm_threads")
            .select("id,data")
            .eq("location_id", location);
          for (const row of dndRes.data || []) {
            if ((row.data as Record<string, unknown> | null)?.hold === "STOP") {
              dndThreadIds.add(String(row.id));
            }
          }
        }
      } catch {
        // Non-fatal: keep existing contact.dnd / sms_permission if thread lookup is unavailable.
      }
      if (dndThreadIds.size > 0) {
        data = {
          ...data,
          contacts: data.contacts.map(c => ({
            ...c,
            dnd:
              c.dnd === true ||
              (c.id.startsWith("thread:") && dndThreadIds.has(c.id.slice(7))) ||
              c.opportunities.some(o => Boolean(o.thread_id) && dndThreadIds.has(o.thread_id)),
          })),
        };
      }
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
