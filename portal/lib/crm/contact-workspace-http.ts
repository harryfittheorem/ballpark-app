import type { CRMContext } from "./http";
import { loadContactAttributionSummary } from "./contact-attribution";
import { assertUUID, literal, localSQL } from "./local";

export function contactWorkspaceHandlers(resolve: (request: Request) => Promise<CRMContext>) {
  async function handle(request: Request, write: boolean) {
    try {
      const ctx = await resolve(request);
      const params = new URL(request.url).searchParams;
      if (write && !request.headers.get("content-type")?.includes("application/json"))
        return Response.json({ error: "JSON required" }, { status: 415 });
      const text = write ? await request.text() : "";
      if (text.length > 16000) return Response.json({ error: "Payload too large" }, { status: 413 });
      const body = write ? JSON.parse(text) : {};
      const location = assertUUID(body.location_id ?? params.get("location_id") ?? "");
      if (!ctx.locations.some(l => l.id === location)) throw new Error("Location not authorized");
      async function rpc(name: string, args: Record<string, unknown>) {
        if (ctx.preview) {
          const values = Object.values(args).map(v => typeof v === "string" ? `${literal(v)}#>>'{}'` : literal(v));
          // Explicit casts disambiguate SQL function arguments without interpolation.
          const casts = name === "crm_workspace_contact_id" ? ["uuid", "uuid"]
            : name === "crm_workspace_execute" ? ["uuid", "jsonb"]
            : name === "crm_workspace_activity" ? ["uuid", "text", "jsonb"] : ["uuid", "text"];
          return localSQL(`SELECT to_jsonb(${name}(${values.map((v, i) => `(${v})::${casts[i]}`).join(",")}));`, ctx);
        }
        if (!ctx.client) throw new Error("Staff sign-in required");
        const r = await ctx.client.rpc(name, args);
        if (r.error) throw new Error(["PGRST202", "42883"].includes(r.error.code)
          ? "Contact workspace release requires separately approved database setup. No staging data was substituted."
          : r.error.message);
        return r.data;
      }
      let cid = (write ? body.command?.contact_id : params.get("contact_id")) as string | null;
      if (!cid && !write && params.get("thread_id")) {
        cid = await rpc("crm_workspace_contact_id", { p_location: location, p_thread: assertUUID(params.get("thread_id")!) }) as string | null;
      }
      if (!cid || !/^(family|thread):[0-9a-f-]{36}$/i.test(cid)) throw new Error("Exact contact identifier required");
      if (write && !["profile_save", "conversation_start", "recipient_review"].includes(body.command?.kind)) throw new Error("Unsupported contact workspace action");
      const filters = Object.fromEntries(["type", "date_from", "date_to", "actor", "cursor"].map(k => [k, params.get(k) || ""]));
      if (Object.values(filters).some(v => v.length > 250)) throw new Error("Activity filters too long");
      for (const k of ["date_from", "date_to"]) if (filters[k] && !/^\d{4}-\d{2}-\d{2}$/.test(filters[k])) throw new Error("Invalid activity date");
      const workspace = await rpc(write ? "crm_workspace_execute" : "crm_workspace_profile",
        write ? { p_location: location, p_command: body.command } : { p_location: location, p_contact: cid }) as Record<string, unknown>;
      const threadsList = Array.isArray(workspace.threads) ? (workspace.threads as { id?: string }[]) : [];
      const [activity, attribution] = await Promise.all([
        rpc("crm_workspace_activity", { p_location: location, p_contact: cid, p_filters: filters }),
        loadContactAttributionSummary({
          locationId: location,
          contactId: cid,
          threadIds: threadsList.map((t) => String(t.id || "")).filter(Boolean),
          preview: ctx.preview,
        }),
      ]);
      workspace.activity = activity;
      workspace.attribution = attribution;
      return Response.json({ workspace, ...(workspace.thread_id ? { thread_id: workspace.thread_id } : {}) }, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      const raw = e instanceof Error ? e.message : "Contact workspace unavailable";
      const plain = (raw.includes("ERROR:") ? raw.split("ERROR:")[1].split("\n")[0].trim() : raw).slice(0, 350);
      // The raw database sentence does not say what to do next.
      const error = /Review destination change/i.test(plain)
        ? "The phone or email on this contact was changed. Press Save profile to confirm it: messages already waiting will be held for review and consent does not carry over to the new number or address."
        : plain;
      const code = /contact changed/i.test(error)
        ? "version_conflict"
        : /shared or duplicate recipient/i.test(error)
          ? "duplicate_recipient"
          : /valid name|e\.164|timezone|required/i.test(error)
            ? "validation_error"
            : undefined;
      return Response.json(
        { error, ...(code ? { code } : {}) },
        { status: /authorized|sign-in|permission required/i.test(error) ? 403 : 409, headers: { "Cache-Control": "no-store" } }
      );
    }
  }
  return { GET: (r: Request) => handle(r, false), POST: (r: Request) => handle(r, true) };
}
