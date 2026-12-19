import type { CRMContext } from "./http";
import { assertUUID, literal, localSQL, previewReady } from "./local";
import {
  buildPublicFormResponse,
  isHoneypotTripped,
  isValidFormSlug,
  normalizeAndValidateLeadIntake,
  throttlePublicFormSubmit,
} from "./forms-intake";
import type { LeadIntakeResult, PublicLeadForm } from "./forms-types";

const NO_STORE = { "Cache-Control": "no-store" };
const ALLOWED_COMMANDS = new Set(["save_form", "set_status", "duplicate_form", "delete_form"]);

export function formsStaffHandlers(resolve: (request: Request) => Promise<CRMContext>) {
  async function handle(request: Request, write: boolean) {
    try {
      const ctx = await resolve(request);
      if (write && !request.headers.get("content-type")?.includes("application/json")) {
        return Response.json({ error: "JSON required" }, { status: 415, headers: NO_STORE });
      }
      const text = write ? await request.text() : "";
      if (text.length > 120_000) {
        return Response.json({ error: "Payload too large" }, { status: 413, headers: NO_STORE });
      }
      const body = write ? JSON.parse(text) : null;
      const params = new URL(request.url).searchParams;
      const location = body?.location_id ?? params.get("location_id");
      if (!location || !ctx.locations.some((l) => l.id === location)) {
        throw new Error("Location not authorized");
      }
      assertUUID(location);

      const rpc = async (name: string, args: Record<string, unknown>) => {
        if (ctx.preview) {
          const sqlArgs = Object.entries(args)
            .map(([key, value]) =>
              `${key} => ${
                value == null
                  ? "NULL"
                  : key === "p_location"
                    ? `'${assertUUID(String(value))}'::uuid`
                    : literal(value) + (typeof value === "string" ? "#>>'{}'" : "")
              }`
            )
            .join(",");
          return localSQL(`SELECT to_jsonb(${name}(${sqlArgs}));`, ctx);
        }
        if (!ctx.client) throw new Error("Staff sign-in required");
        const result = await ctx.client.rpc(name, args);
        if (result.error) {
          throw new Error(
            ["PGRST202", "42883"].includes(result.error.code || "")
              ? "Lead Capture forms database setup is not available yet."
              : result.error.message
          );
        }
        return result.data;
      };

      if (write) {
        const command = body?.command;
        if (!command || typeof command !== "object" || !ALLOWED_COMMANDS.has(command.kind)) {
          throw new Error("Unsupported lead forms action");
        }
        const data = await rpc("crm_forms_execute", { p_location: location, p_command: command });
        return Response.json({ data }, { headers: NO_STORE });
      }

      const data = await rpc("crm_forms_snapshot", { p_location: location });
      return Response.json({ data }, { headers: NO_STORE });
    } catch (e) {
      const raw = e instanceof Error ? e.message : "Lead Capture forms unavailable";
      const error = (raw.includes("ERROR:") ? raw.split("ERROR:")[1].split("\n")[0].trim() : raw).slice(0, 500);
      const status = /authorized|sign-in|permission/i.test(error) ? 403 : 409;
      return Response.json({ error }, { status, headers: NO_STORE });
    }
  }

  return {
    GET: (request: Request) => handle(request, false),
    POST: (request: Request) => handle(request, true),
  };
}

export interface PublicFormStore {
  getBySlug(slug: string, preview: boolean): Promise<PublicLeadForm | null>;
  commitIntake(locationId: string, payload: Record<string, unknown>, preview: boolean): Promise<LeadIntakeResult>;
}

async function defaultServiceClient() {
  const { createServiceClient } = await import("../supabase/serviceClient");
  return createServiceClient();
}

export const defaultPublicFormStore: PublicFormStore = {
  async getBySlug(slug, preview) {
    if (!isValidFormSlug(slug)) return null;
    if (preview) {
      if (!previewReady()) return null;
      const row = (await localSQL(
        `SELECT set_config('request.jwt.claims','{"role":"service_role"}',false);
         SELECT crm_public_form_by_slug(${literal(slug)}#>>'{}');`
      )) as Partial<PublicLeadForm> | null;
      return row && typeof row.id === "string" && row.id ? (row as PublicLeadForm) : null;
    }
    const client = await defaultServiceClient();
    const { data, error } = await client.rpc("crm_public_form_by_slug", { p_slug: slug });
    if (error) throw new Error("Form temporarily unavailable");
    const row = data as Partial<PublicLeadForm> | null;
    return row && typeof row.id === "string" && row.id ? (row as PublicLeadForm) : null;
  },
  async commitIntake(locationId, payload, preview) {
    assertUUID(locationId);
    if (preview) {
      if (!previewReady()) throw new Error("Isolated staging unavailable");
      return (await localSQL(
        `SELECT set_config('request.jwt.claims','{"role":"service_role"}',false);
         SELECT crm_lead_intake_commit('${locationId}'::uuid, ${literal(payload)});`
      )) as LeadIntakeResult;
    }
    const client = await defaultServiceClient();
    const { data, error } = await client.rpc("crm_lead_intake_commit", {
      p_location: locationId,
      p_input: payload,
    });
    if (error) throw new Error("Submission could not be saved. Please retry.");
    return data as LeadIntakeResult;
  },
};

export function publicFormHandlers(store: PublicFormStore = defaultPublicFormStore) {
  return {
    async GET(request: Request, slug: string) {
      try {
        if (!isValidFormSlug(slug)) {
          return Response.json({ error: "Form not found" }, { status: 404, headers: NO_STORE });
        }
        const preview = new URL(request.url).searchParams.get("preview") === "1";
        const form = await store.getBySlug(slug, preview);
        if (!form) {
          return Response.json({ error: "Form is not published or unavailable" }, { status: 404, headers: NO_STORE });
        }
        return Response.json(
          {
            form: {
              id: form.id,
              name: form.name,
              slug: form.slug,
              headline: form.headline,
              subheadline: form.subheadline,
              submit_label: form.submit_label,
              fields: form.fields,
              styling: form.styling,
              post_submit: form.post_submit,
              location_name: form.location_name,
              tenant_name: form.tenant_name,
              tenant_slug: form.tenant_slug,
              custom_definitions: form.custom_definitions,
            },
          },
          { headers: NO_STORE }
        );
      } catch {
        return Response.json({ error: "Form temporarily unavailable" }, { status: 503, headers: NO_STORE });
      }
    },

    async POST(request: Request, slug: string) {
      try {
        if (!isValidFormSlug(slug)) {
          return Response.json({ error: "Form not found" }, { status: 404, headers: NO_STORE });
        }
        const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
        const rate = throttlePublicFormSubmit(ip);
        if (!rate.allowed) {
          return Response.json(
            { error: "Too many submissions. Please wait a minute and try again." },
            { status: 429, headers: NO_STORE }
          );
        }

        const rawText = await request.text();
        if (rawText.length > 32_768) {
          return Response.json({ error: "Submission payload too large" }, { status: 413, headers: NO_STORE });
        }

        let body: Record<string, unknown>;
        try {
          body = JSON.parse(rawText);
        } catch {
          return Response.json({ error: "Invalid JSON payload" }, { status: 400, headers: NO_STORE });
        }

        // Silent-accept honeypot bots without writing to CRM or triggering workflows.
        if (isHoneypotTripped(body)) {
          return Response.json(
            {
              committed: false,
              spam_filtered: true,
              thank_you: {
                title: "Thank You",
                message: "Your submission has been received.",
              },
            },
            { status: 200, headers: NO_STORE }
          );
        }

        const urlParams = new URL(request.url).searchParams;
        const preview = urlParams.get("preview") === "1";
        const isTest = urlParams.get("test") === "1";
        const form = await store.getBySlug(slug, preview);
        if (!form) {
          return Response.json({ error: "This form is no longer accepting submissions." }, { status: 404, headers: NO_STORE });
        }

        const rawAttr =
          body.attribution && typeof body.attribution === "object"
            ? (body.attribution as Record<string, unknown>)
            : {};

        const normalized = normalizeAndValidateLeadIntake({
          source_kind: "website_form",
          idempotency_key: typeof body.idempotency_key === "string" ? body.idempotency_key : "",
          form_id: form.id,
          values: (body.values && typeof body.values === "object" ? body.values : body) as Record<string, unknown>,
          attribution: {
            ...rawAttr,
            form_id: form.id,
            form_slug: form.slug,
            form_name: form.name,
            submitted_at: typeof rawAttr.submitted_at === "string" ? rawAttr.submitted_at : new Date().toISOString(),
            ...(isTest || rawAttr.is_test === true ? { is_test: true } : {}),
          },
          routing: form.routing,
          fields: form.fields,
          custom_definitions: form.custom_definitions || [],
          ip_hash: rate.ipHash,
        });

        const committed = await store.commitIntake(
          form.location_id,
          normalized as unknown as Record<string, unknown>,
          preview
        );

        // Opportunistically advance any workflows triggered by this form submission so immediate actions run right away.
        if (committed && !committed.duplicate) {
          import("./workflow-runner")
            .then(({ advanceWorkflowsAcrossLocations }) =>
              advanceWorkflowsAcrossLocations({ locationId: form.location_id, preview, limit: 20 })
            )
            .catch(() => undefined);
        }

        return Response.json(buildPublicFormResponse(form, committed, normalized.normalized_fields), {
          status: 200,
          headers: NO_STORE,
        });
      } catch (e) {
        const message = e instanceof Error ? e.message : "Could not submit form.";
        return Response.json({ error: message.slice(0, 300) }, { status: 400, headers: NO_STORE });
      }
    },
  };
}
