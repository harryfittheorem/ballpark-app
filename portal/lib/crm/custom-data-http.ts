import type { CRMContext } from "./http";
import { assertUUID, literal, localSQL } from "./local";
import { normalizeCustomKey, resolveCustom, validateCustomDefinition, type CustomDefinition, type CustomScope, type CustomSnapshot } from "./custom-data";

export function customDataHandlers(resolve: (request: Request) => Promise<CRMContext>) {
  async function handle(request: Request, write: boolean) {
    try {
      const ctx = await resolve(request);
      if (write && !request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "JSON required" }, { status: 415 });
      const text = write ? await request.text() : "";
      if (text.length > 60000) return Response.json({ error: "Payload too large" }, { status: 413 });
      const body = write ? JSON.parse(text) : null, params = new URL(request.url).searchParams;
      const location = body?.location_id ?? params.get("location_id");
      if (!ctx.locations.some(l => l.id === location)) throw new Error("Location not authorized");
      assertUUID(location);
      const rpc = async (name: string, args: Record<string, unknown>) => {
        if (ctx.preview) {
          const sqlArgs = Object.entries(args).map(([key, value]) => `${key} => ${value == null ? "NULL" : ["p_location", "p_thread", "p_id"].includes(key) ? `'${assertUUID(String(value))}'::uuid` : literal(value) + (typeof value === "string" ? "#>>'{}'" : "")}`).join(",");
          return localSQL(`SELECT to_jsonb(${name}(${sqlArgs}));`, ctx);
        }
        if (!ctx.client) throw new Error("Staff sign-in required");
        const result = await ctx.client.rpc(name, args);
        if (result.error) throw new Error(["PGRST202", "42883"].includes(result.error.code)
          ? "Custom data release setup is not available. No staging data was substituted." : result.error.message);
        if (!result.data) throw new Error("Custom data returned no result");
        return result.data;
      };
      const snapshot = (scope: string, subject: string) => rpc("crm_custom_snapshot",
        { p_location: location, p_scope: scope, p_subject: subject }) as Promise<CustomSnapshot>;
      if (write) {
        const command = body?.command;
        if (!command || !["definition_save", "folder_save", "value_save", "preview", "location_value_usage", "location_value_delete"].includes(command.kind)) throw new Error("Unsupported custom data action");
        if (command.kind === "definition_save") {
          if ((command.version ?? 0) === 0 && command.data && typeof command.data === "object") {
            const rawKey = typeof command.data.key === "string" && command.data.key.trim()
              ? command.data.key
              : typeof command.data.label === "string"
                ? command.data.label
                : "";
            command.data = { ...command.data, key: normalizeCustomKey(rawKey) };
          }
          validateCustomDefinition({ ...command.data, id: command.id, version: command.version } as CustomDefinition);
        }
        if (command.kind === "location_value_usage") {
          const usage = await rpc("crm_custom_location_usage", {
            p_location: location,
            p_id: assertUUID(command.definition_id),
          });
          return Response.json({ usage }, { headers: { "Cache-Control": "no-store" } });
        }
        if (command.kind === "preview") {
          if (typeof command.text !== "string" || command.text.length > 10000) throw new Error("Preview text required");
          const data = await snapshot("location", location);
          const subjects: Partial<Record<CustomScope, string>> = { location };
          let contact = command.contact_id;
          if (command.thread_id) {
            const thread = assertUUID(command.thread_id);
            contact = await rpc("crm_workspace_contact_id", { p_location: location, p_thread: thread });
            if (!contact) throw new Error("Conversation not available in this location");
          }
          for (const [scope, id] of [["contact", contact], ["opportunity", command.opportunity_id]] as const) {
            if (id) {
              if (typeof id !== "string" || id.length > 80) throw new Error("Invalid preview subject");
              const scoped = await snapshot(scope, id); data.values.push(...scoped.values); subjects[scope] = id;
            }
          }
          const preview = resolveCustom(command.text, data.definitions, data.values, subjects);
          return Response.json({ preview }, { headers: { "Cache-Control": "no-store" } });
        }
        const data = await rpc("crm_custom_execute", { p_location: location, p_command: command });
        return Response.json({ data }, { headers: { "Cache-Control": "no-store" } });
      }
      const scope = params.get("scope") || "location";
      if (!["contact", "opportunity", "location"].includes(scope)) throw new Error("Invalid custom data scope");
      const subject = params.get("subject_id") || location;
      if (subject.length > 80) throw new Error("Invalid subject");
      return Response.json({ data: await snapshot(scope, subject) }, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      const raw = e instanceof Error ? e.message : "Custom data unavailable";
      let error = (raw.includes("ERROR:") ? raw.split("ERROR:")[1].split("\n")[0].trim() : raw).slice(0, 700);
      if (/crm_custom_stable_key/i.test(error)) {
        error =
          "A custom field with that key already exists in this location (including archived fields). Use a different key or check 'Include archived' to restore it.";
      }
      return Response.json({ error }, { status: /authorized|sign-in|permission/i.test(error) ? 403 : 409, headers: { "Cache-Control": "no-store" } });
    }
  }
  return { GET: (r: Request) => handle(r, false), POST: (r: Request) => handle(r, true) };
}
