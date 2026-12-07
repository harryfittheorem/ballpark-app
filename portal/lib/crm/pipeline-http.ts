import type { CRMContext } from "./http";
import { assertUUID, literal, localSQL } from "./local";

export function pipelineHandlers(resolve: (request: Request) => Promise<CRMContext>) {
  async function handle(request: Request, write: boolean) {
    try {
      if (write && !request.headers.get("content-type")?.includes("application/json"))
        return Response.json({ error: "JSON required" }, { status: 415 });
      const ctx = await resolve(request);
      const text = write ? await request.text() : "";
      if (text.length > 16000) return Response.json({ error: "Payload too large" }, { status: 413 });
      const body = write ? JSON.parse(text) : {};
      const location = assertUUID(body.location_id ?? new URL(request.url).searchParams.get("location_id") ?? "");
      if (!ctx.locations.some(l => l.id === location)) throw new Error("Location not authorized");
      const command = body.command;
      if (write && (!command || typeof command.kind !== "string" || typeof command.key !== "string"))
        throw new Error("Typed command and stable retry key required");
      const name = write ? "crm_sales_execute" : "crm_sales_snapshot";
      let data: unknown;
      if (ctx.preview) data = await localSQL(`SELECT ${name}('${location}'::uuid${write ? `,${literal(command)}` : ""});`, ctx);
      else {
        if (!ctx.client) throw new Error("Staff sign-in required");
        const result = await ctx.client.rpc(name, { p_location: location, ...(write ? { p_command: command } : {}) });
        if (result.error) throw new Error(["PGRST202", "42883"].includes(result.error.code)
          ? "Configurable pipelines require separately approved database setup. No staging data was substituted."
          : result.error.message);
        data = result.data;
      }
      return Response.json({ data }, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      const raw = e instanceof Error ? e.message : "Pipelines unavailable";
      const error = (raw.includes("ERROR:") ? raw.split("ERROR:")[1].split("\n")[0].trim() : raw).slice(0, 350);
      return Response.json({ error }, { status: /authorized|sign-in|permission/i.test(error) ? 403 : 409, headers: { "Cache-Control": "no-store" } });
    }
  }
  return { GET: (r: Request) => handle(r, false), POST: (r: Request) => handle(r, true) };
}
