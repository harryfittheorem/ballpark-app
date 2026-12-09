import { createHash } from "node:crypto";
import { validateCustomValue, type CustomDefinition, type CustomScalar } from "./custom-data";
import type {
  LeadAttribution,
  LeadFormField,
  LeadFormPostSubmit,
  LeadFormRouting,
  LeadFormSubmission,
  LeadIntakeInput,
  NormalizedLeadIntake,
  PublicLeadForm,
} from "./forms-types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const E164_RE = /^\+[1-9][0-9]{7,14}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,79}$/;

/** Normalize US/international phone inputs into strict E.164 format. */
export function normalizePhoneE164(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const stripped = trimmed.replace(/[\s().-]/g, "");
  if (E164_RE.test(stripped)) return stripped;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  if (trimmed.startsWith("+") && digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  return "";
}

export function isValidEmail(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  const v = raw.trim();
  return v.length > 0 && v.length <= 254 && EMAIL_RE.test(v);
}

export function isValidFormSlug(slug: string): boolean {
  return SLUG_RE.test(slug);
}

/** Honeypot spam check: any non-empty value in hidden trap fields signals a bot. */
export function isHoneypotTripped(payload: Record<string, unknown>): boolean {
  const trap = payload.company_website ?? payload._hp ?? payload.website_url_confirm;
  return typeof trap === "string" && trap.trim().length > 0;
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

/** Per-IP in-memory rate limiter for public form submissions. */
export function throttlePublicFormSubmit(ip: string, limit = 30, windowMs = 60_000): { allowed: boolean; ipHash: string } {
  const ipHash = createHash("sha256").update(ip || "unknown").digest("hex").slice(0, 32);
  const now = Date.now();
  for (const [k, v] of rateBuckets) {
    if (v.resetAt <= now) rateBuckets.delete(k);
  }
  const current = rateBuckets.get(ipHash);
  if (current && current.count >= limit) {
    return { allowed: false, ipHash };
  }
  if (rateBuckets.size > 10_000) {
    return { allowed: false, ipHash };
  }
  rateBuckets.set(ipHash, {
    count: (current?.count ?? 0) + 1,
    resetAt: current?.resetAt ?? now + windowMs,
  });
  return { allowed: true, ipHash };
}

export function resetPublicFormRateLimitForTests() {
  rateBuckets.clear();
}

export function extractAttribution(input?: Partial<LeadAttribution> | null): LeadAttribution {
  const clean = (v: unknown, max = 200): string | undefined => {
    if (typeof v !== "string") return undefined;
    const t = v.trim();
    return t ? t.slice(0, max) : undefined;
  };
  if (!input || typeof input !== "object") return {};
  const result: LeadAttribution = {};
  const keys: (keyof LeadAttribution)[] = [
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
    "referrer",
    "page_url",
    "fb_page_id",
    "fb_form_id",
    "fb_leadgen_id",
    "fb_ad_id",
    "fb_adset_id",
    "fb_campaign_id",
    "fb_platform",
    "fb_campaign",
    "fb_adset",
    "fb_ad",
  ];
  for (const key of keys) {
    const val = clean(input[key], key === "page_url" || key === "referrer" ? 500 : 200);
    if (val) result[key] = val;
  }
  return result;
}

function coerceCustomValue(def: CustomDefinition, raw: unknown): CustomScalar | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (def.type === "number") {
    if (typeof raw === "number") return raw;
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (trimmed === "") return undefined;
      const n = Number(trimmed);
      if (!Number.isFinite(n)) throw new Error(`${def.label} must be a valid number`);
      return n;
    }
    throw new Error(`${def.label} must be a valid number`);
  }
  if (def.type === "boolean") {
    if (typeof raw === "boolean") return raw;
    if (raw === "true" || raw === "1" || raw === "yes") return true;
    if (raw === "false" || raw === "0" || raw === "no") return false;
    throw new Error(`${def.label} must be yes or no`);
  }
  if (def.type === "multi_select") {
    const list = Array.isArray(raw)
      ? raw.map((x) => String(x).trim()).filter(Boolean)
      : typeof raw === "string"
        ? raw.split(",").map((x) => x.trim()).filter(Boolean)
        : null;
    if (!list) throw new Error(`${def.label} must be a list of options`);
    if (list.length === 0) return undefined;
    return list;
  }
  if (def.type === "phone") {
    const normalized = normalizePhoneE164(String(raw));
    if (!normalized) throw new Error(`${def.label} must be a valid phone number`);
    return normalized;
  }
  const str = String(raw).trim();
  if (str === "") return undefined;
  return str;
}

/**
 * Unified validation & normalization contract shared by Website Forms and Facebook Lead Ads.
 * Validates standard fields + location custom field definitions strictly before persistence.
 */
export function normalizeAndValidateLeadIntake(input: LeadIntakeInput): NormalizedLeadIntake {
  const idem = typeof input.idempotency_key === "string" ? input.idempotency_key.trim() : "";
  if (!idem || idem.length > 180) {
    throw new Error("A stable submission ID is required.");
  }

  const values = input.values && typeof input.values === "object" ? input.values : {};
  const enabledFields = (input.fields || []).filter((f) => f.enabled);
  const customDefsById = new Map<string, CustomDefinition>(
    (input.custom_definitions || []).map((d) => [d.id, d])
  );

  const normalized = {
    adult_name: "",
    phone: "",
    email: "",
    athlete_name: "",
    age: null as number | null,
    program: "",
    notes: "",
  };
  const customValues: Record<string, CustomScalar> = {};

  for (const field of enabledFields) {
    const raw = values[field.id] ?? values[field.target_key];

    if (field.kind === "standard") {
      const str = raw === undefined || raw === null ? "" : String(raw).trim();
      if (field.required && str === "") {
        throw new Error(`${field.label} is required.`);
      }
      if (str === "") continue;

      switch (field.target_key) {
        case "adult_name":
          if (str.length > 120) throw new Error(`${field.label} is too long.`);
          normalized.adult_name = str;
          break;
        case "athlete_name":
          if (str.length > 120) throw new Error(`${field.label} is too long.`);
          normalized.athlete_name = str;
          break;
        case "phone": {
          const e164 = normalizePhoneE164(str);
          if (!e164) throw new Error(`Please enter a valid ${field.label}.`);
          normalized.phone = e164;
          break;
        }
        case "email": {
          if (!isValidEmail(str)) throw new Error(`Please enter a valid ${field.label}.`);
          normalized.email = str.toLowerCase();
          break;
        }
        case "age": {
          const n = Number(str);
          if (!Number.isInteger(n) || n < 1 || n > 120) {
            throw new Error(`${field.label} must be between 1 and 120.`);
          }
          normalized.age = n;
          break;
        }
        case "program":
          normalized.program = str.slice(0, 120);
          break;
        case "notes":
          normalized.notes = str.slice(0, 2000);
          break;
      }
    } else if (field.kind === "custom" && field.custom_definition_id) {
      const def = customDefsById.get(field.custom_definition_id);
      if (!def || def.archived) {
        if (field.required) throw new Error(`${field.label} is no longer available.`);
        continue;
      }
      const coerced = coerceCustomValue(def, raw);
      if (coerced === undefined) {
        if (field.required) throw new Error(`${field.label} is required.`);
        continue;
      }
      validateCustomValue(def, coerced);
      customValues[def.id] = coerced;
    }
  }

  // Must have at least a phone or email so contacts can be deduplicated and reached.
  if (!normalized.phone && !normalized.email) {
    throw new Error("Please provide a phone number or email address.");
  }

  const routing: LeadFormRouting = {
    pipeline_id: input.routing?.pipeline_id ?? null,
    stage_id: input.routing?.stage_id ?? null,
    stage_name: input.routing?.stage_name?.trim() || "New inquiry",
    tag_names: Array.isArray(input.routing?.tag_names)
      ? input.routing!.tag_names.map((t) => String(t).trim()).filter(Boolean).slice(0, 20)
      : [],
    owner_id: input.routing?.owner_id ?? null,
    workflow_id: input.routing?.workflow_id ?? null,
    source_label: input.routing?.source_label?.trim() || "Website Form",
    program_default: input.routing?.program_default?.trim() || "Evaluation",
  };

  return {
    source_kind: input.source_kind,
    idempotency_key: idem,
    form_id: input.form_id ?? null,
    raw_payload: values,
    normalized_fields: normalized,
    custom_values: customValues,
    attribution: extractAttribution(input.attribution),
    routing,
    ip_hash: input.ip_hash,
  };
}

/** Build the post-submit redirect URL, pre-filling /book-lead/[slug] or /book/[tenantSlug] when configured. */
export function buildPostSubmitRedirect(
  postSubmit: LeadFormPostSubmit | undefined,
  normalized: NormalizedLeadIntake["normalized_fields"],
  tenantSlug?: string
): string | null {
  if (!postSubmit) return null;
  if (postSubmit.mode === "redirect_url" && postSubmit.redirect_url) {
    try {
      const url = new URL(postSubmit.redirect_url);
      if (url.protocol === "https:" || url.protocol === "http:") {
        return url.toString();
      }
    } catch {
      return null;
    }
    return null;
  }
  if (postSubmit.mode === "book_calendar") {
    const params = new URLSearchParams();
    if (normalized.adult_name) params.set("adult_name", normalized.adult_name);
    if (normalized.email) params.set("email", normalized.email);
    if (normalized.phone) params.set("phone", normalized.phone);
    if (normalized.athlete_name) params.set("athlete_name", normalized.athlete_name);
    if (normalized.age != null) params.set("age", String(normalized.age));

    const qs = params.toString();
    if (postSubmit.calendar_slug && SLUG_RE.test(postSubmit.calendar_slug)) {
      return `/book-lead/${postSubmit.calendar_slug}${qs ? `?${qs}` : ""}`;
    }
    if (tenantSlug && SLUG_RE.test(tenantSlug)) {
      return `/book/${tenantSlug}${qs ? `?${qs}` : ""}`;
    }
  }
  return null;
}

export function buildPublicFormResponse(form: PublicLeadForm, result: {
  committed: boolean;
  duplicate: boolean;
  submission_id: string;
  thread_id: string;
  contact_id: string;
  opportunity_id: string | null;
  dedupe_action: "created" | "matched_phone" | "matched_email" | "duplicate_event";
  applied_tags: string[];
  applied_stage: string | null;
}, normalized: NormalizedLeadIntake["normalized_fields"]) {
  const redirectUrl = buildPostSubmitRedirect(form.post_submit, normalized, form.tenant_slug);
  return {
    ...result,
    redirect_url: redirectUrl,
    thank_you: {
      title: form.post_submit?.thank_you_title || "Thank You",
      message: form.post_submit?.thank_you_message || "Your inquiry has been received. Our team will follow up shortly.",
    },
  };
}

/** Escape CSV cell and neutralize spreadsheet formula injection (=, +, -, @). */
export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function submissionsToCsv(submissions: LeadFormSubmission[]): string {
  const headers = [
    "Submitted At",
    "Form",
    "Source",
    "Status",
    "Dedupe Action",
    "Guardian Name",
    "Athlete Name",
    "Age",
    "Phone",
    "Email",
    "Program",
    "Stage",
    "Tags",
    "UTM Source",
    "UTM Medium",
    "UTM Campaign",
    "Contact ID",
  ];
  const rows = submissions.map((s) => [
    s.created_at,
    s.form_name,
    s.source_kind,
    s.status,
    s.dedupe_action,
    s.normalized_fields?.adult_name ?? "",
    s.normalized_fields?.athlete_name ?? "",
    s.normalized_fields?.age ?? "",
    s.normalized_fields?.phone ?? "",
    s.normalized_fields?.email ?? "",
    s.normalized_fields?.program ?? "",
    s.applied_stage ?? "",
    (s.applied_tags || []).join("; "),
    s.attribution?.utm_source ?? "",
    s.attribution?.utm_medium ?? "",
    s.attribution?.utm_campaign ?? "",
    s.contact_id ?? "",
  ]);
  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\n");
}
