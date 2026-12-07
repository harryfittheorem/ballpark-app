/**
 * Synthetic-session acceptance server, NOT an application auth bypass.
 * Never imported by Next. Fixed private socket, fixture grants, no external actions.
 */
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { contactsHandlers } from "../../lib/crm/contacts-http";
import { contactWorkspaceHandlers } from "../../lib/crm/contact-workspace-http";
import { suiteHandlers } from "../../lib/crm/suite";
import { pipelineHandlers } from "../../lib/crm/pipeline-http";
import { localSQL, literal, root, rehearsalBase } from "../../lib/crm/local";
import type { CRMContext } from "../../lib/crm/http";
const L = "20000000-0000-0000-0000-000000000001", T = "10000000-0000-0000-0000-000000000001";
const actors = ["90000000-0000-0000-0000-000000000010", "90000000-0000-0000-0000-000000000011", "90000000-0000-0000-0000-000000000013"];
const output = path.join(root, "generated-artifacts/contact-workspace-browser");
async function context(req: Request): Promise<CRMContext> {
  const userId = /cw_actor=([0-9a-f-]+)/.exec(req.headers.get("cookie") || "")?.[1];
  if (!userId || !actors.includes(userId)) throw new Error("Staff sign-in required");
  return { preview: true, staging: true, userId, role: "coach", tenantId: T, locations: [{ id: L, name: "Private acceptance" }] };
}
async function handle(req: Request) {
  const url = new URL(req.url), pathname = url.pathname;
  if (pathname === "/test-login") {
    const actor = url.searchParams.get("actor");
    if (actor && actors.includes(actor)) {
      const destination = new URLSearchParams({ view: ["inbox", "pipeline"].includes(url.searchParams.get("view") || "") ? url.searchParams.get("view")! : "contacts",
        theme: url.searchParams.get("theme") === "light" ? "light" : "dark" });
      const thread = url.searchParams.get("thread");
      if (thread && /^[0-9a-f-]{36}$/.test(thread)) destination.set("thread", thread);
      return new Response(null, { status: 303, headers: { Location: `/?${destination}`, "Set-Cookie": `cw_actor=${actor}; HttpOnly; SameSite=Strict; Path=/` } });
    }
    return new Response(`<h1>Isolated CRM acceptance</h1><p>Synthetic sessions only. No provider actions are available.</p>${actors.map((a, i) => `<p><a href="/test-login?actor=${a}">${["Manager", "Front desk", "Corporate reviewer"][i]}</a></p>`).join("")}`, { headers: { "Content-Type": "text/html" } });
  }
  if (pathname.startsWith("/api/")) {
    const ctx = await context(req);
    if (req.method === "POST") {
      const body = await req.clone().json();
      const sales = pathname === "/api/crm/pipelines" && ["pipeline_save", "stage_save", "archive_preview", "archive_apply", "opportunity_save", "opportunity_move"].includes(body.command?.kind);
      if (!sales && !["profile_save", "recipient_review", "conversation_start", "contact_create", "list_save", "list_delete", "filter_preview", "tag_update", "tag_define", "save_sms", "save_note", "note"].includes(body.command?.kind))
        return Response.json({ error: "External actions are blocked in acceptance" }, { status: 403 });
    }
    const key = req.method === "POST" ? "POST" : "GET";
    if (pathname === "/api/crm/pipelines") return pipelineHandlers(context)[key](req);
    if (pathname === "/api/crm/contact-workspace") return contactWorkspaceHandlers(context)[key](req);
    if (pathname === "/api/crm/contacts") return contactsHandlers(context)[key](req);
    if (pathname === "/api/crm/suite") return suiteHandlers(context)[key](req);
    if (pathname === "/api/crm") {
      const body = key === "POST" ? await req.json() : null;
      const command = body?.command;
      const location = body?.location_id ?? url.searchParams.get("location_id");
      if (location !== L) throw new Error("Location not authorized");
      const state = await localSQL(command ? `SELECT crm_execute('${L}',${literal(command)});` : `SELECT crm_snapshot('${L}');`, ctx);
      return Response.json({ state, actor_id: ctx.userId, location_id: L, locations: ctx.locations });
    }
    if (pathname === "/api/crm/messages") return Response.json(await localSQL(`SELECT crm_message_status('${L}');`, ctx));
    if (pathname === "/api/crm/pilot") return Response.json({ pilot: await localSQL(`SELECT crm_pilot_status('${L}');`, ctx) });
    return Response.json({ error: "Not available in isolated acceptance" }, { status: 409 });
  }
  try { await context(req); } catch { return new Response(null, { status: 303, headers: { Location: "/test-login" } }); }
  const file = pathname === "/" ? "index.html" : pathname.slice(1);
  if (!["index.html", "client.js", "client.css"].includes(file)) return new Response("Not found", { status: 404 });
  return new Response(await fs.readFile(path.join(output, file)), { headers: { "Content-Type": file.endsWith(".css") ? "text/css" : file.endsWith(".js") ? "text/javascript" : "text/html" } });
}
async function main() {
  if (process.env.NODE_ENV === "production" || process.env.CRM_REHEARSAL_PROFILE !== "staging") throw new Error("Private staging only");
  const data = await localSQL("SELECT to_jsonb(current_setting('data_directory'));") as string;
  if (path.resolve(data) !== path.join(rehearsalBase, "data")) throw new Error("Private rehearsal target mismatch");
  http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) { chunks.push(chunk); if (chunks.reduce((n, c) => n + c.length, 0) > 16000) throw new Error("Payload too large"); }
      const request = new Request(`http://acceptance.local${req.url}`, { method: req.method, headers: req.headers as HeadersInit, ...(req.method !== "GET" && req.method !== "HEAD" ? { body: Buffer.concat(chunks) } : {}) });
      const response = await handle(request);
      res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      const message = e instanceof Error ? e.message : "Acceptance request failed";
      res.writeHead(/sign-in|authorized/.test(message) ? 403 : 409, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: message.includes("ERROR:") ? message.split("ERROR:")[1].split("\n")[0] : message }));
    }
  }).listen(Number(process.env.CRM_ACCEPTANCE_PORT || 3002), "0.0.0.0", () => console.log("Isolated CRM acceptance ready"));
}
void main();
