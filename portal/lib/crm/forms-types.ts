import type { CustomDefinition, CustomScalar } from "./custom-data";

export type LeadFormStatus = "draft" | "published" | "paused" | "archived";
export type LeadFormSurface = "gold-glass" | "light-site" | "dark-site";
export type LeadFormPostSubmitMode = "book_calendar" | "thankyou" | "redirect_url";
export type LeadFormSourceKind = "website_form" | "facebook_lead_ad" | "native_inquiry";

export type StandardFieldKey =
  | "adult_name"
  | "phone"
  | "email"
  | "athlete_name"
  | "age"
  | "program"
  | "notes";

export type FormFieldInputType =
  | "text"
  | "textarea"
  | "tel"
  | "email"
  | "number"
  | "date"
  | "boolean"
  | "select"
  | "multi_select"
  | "url";

export interface LeadFormFieldOption {
  id: string;
  label: string;
}

export interface LeadFormField {
  id: string;
  kind: "standard" | "custom";
  target_key: string;
  custom_definition_id?: string | null;
  label: string;
  placeholder: string;
  type: FormFieldInputType;
  required: boolean;
  half_width: boolean;
  enabled: boolean;
  order: number;
  options?: LeadFormFieldOption[];
}

export interface LeadFormStyling {
  surface: LeadFormSurface;
  show_powered_by?: boolean;
}

export interface LeadFormPostSubmit {
  mode: LeadFormPostSubmitMode;
  calendar_slug?: string;
  thank_you_title?: string;
  thank_you_message?: string;
  redirect_url?: string;
}

export interface LeadFormRouting {
  pipeline_id?: string | null;
  stage_id?: string | null;
  stage_name?: string;
  tag_names: string[];
  owner_id?: string | null;
  workflow_id?: string | null;
  source_label?: string;
  program_default?: string;
}

export interface LeadForm {
  id: string;
  location_id: string;
  name: string;
  slug: string;
  status: LeadFormStatus;
  template_key: string;
  headline: string;
  subheadline: string;
  submit_label: string;
  fields: LeadFormField[];
  styling: LeadFormStyling;
  post_submit: LeadFormPostSubmit;
  routing: LeadFormRouting;
  version: number;
  created_at: string;
  updated_at: string;
  leads_30d?: number;
  booked_30d?: number;
  last_submission_at?: string | null;
}

export interface LeadAttribution {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_term?: string;
  utm_content?: string;
  referrer?: string;
  page_url?: string;
  landing_page?: string;
  submitted_at?: string;
  capture_surface?: "hosted" | "embedded" | "meta_instant_form";
  form_id?: string;
  form_slug?: string;
  form_name?: string;
  fb_page_id?: string;
  fb_page_name?: string;
  fb_form_id?: string;
  fb_form_name?: string;
  fb_leadgen_id?: string;
  fb_ad_id?: string;
  fb_adset_id?: string;
  fb_campaign_id?: string;
  fb_webhook_adgroup_id?: string;
  fb_platform?: string;
  fb_placement?: string;
  fb_is_organic?: boolean;
  fb_campaign?: string;
  fb_adset?: string;
  fb_ad?: string;
  is_test?: boolean;
  acquisition_origin?: "paid_meta" | "organic" | "other";
  missing_reason?: string;
}

export interface LeadFormSubmission {
  id: string;
  form_id: string | null;
  form_name: string;
  form_slug: string | null;
  source_kind: LeadFormSourceKind;
  status: "committed" | "deduped" | "held" | "rejected";
  dedupe_action: "created" | "matched_phone" | "matched_email" | "duplicate_event";
  contact_id: string | null;
  thread_id: string | null;
  opportunity_id: string | null;
  normalized_fields: Record<string, string | number | boolean | null>;
  custom_values: Record<string, CustomScalar>;
  attribution: LeadAttribution;
  applied_tags: string[];
  applied_stage: string | null;
  created_at: string;
}

export interface LeadFormsMetrics {
  active_sources: number;
  total_forms: number;
  leads_30d: number;
  dedupe_rate: number;
  booking_conversion_pct: number;
}

export interface LeadFormsSnapshot {
  manage: boolean;
  location: { id: string; name: string; timezone: string; tenant_slug: string };
  forms: LeadForm[];
  submissions: LeadFormSubmission[];
  metrics: LeadFormsMetrics;
  custom_definitions: CustomDefinition[];
  pipelines: { id: string; name: string; position: number; is_default: boolean }[];
  stages: { id: string; pipeline_id: string; name: string; position: number; semantic: string | null }[];
  calendars: { id: string; slug: string; name: string; enabled: boolean }[];
  tags: { id: string; name: string }[];
  workflows: { id: string; name: string; status: string; trigger: string }[];
  owners: { id: string; name: string }[];
  saved_form_id?: string;
}

export interface PublicLeadForm {
  id: string;
  location_id: string;
  tenant_id: string;
  name: string;
  slug: string;
  status: LeadFormStatus;
  headline: string;
  subheadline: string;
  submit_label: string;
  fields: LeadFormField[];
  styling: LeadFormStyling;
  post_submit: LeadFormPostSubmit;
  routing: LeadFormRouting;
  location_name: string;
  timezone: string;
  tenant_slug: string;
  tenant_name: string;
  custom_definitions: CustomDefinition[];
}

export type PublicLeadFormSafeView = Omit<PublicLeadForm, "location_id" | "tenant_id" | "routing" | "status" | "timezone">;

export interface LeadIntakeInput {
  source_kind: LeadFormSourceKind;
  idempotency_key: string;
  form_id?: string | null;
  values: Record<string, unknown>;
  attribution?: Partial<LeadAttribution>;
  routing?: Partial<LeadFormRouting>;
  fields: LeadFormField[];
  custom_definitions: CustomDefinition[];
  ip_hash?: string;
}

export interface NormalizedLeadIntake {
  source_kind: LeadFormSourceKind;
  idempotency_key: string;
  form_id: string | null;
  raw_payload: Record<string, unknown>;
  normalized_fields: {
    adult_name: string;
    phone: string;
    email: string;
    athlete_name: string;
    age: number | null;
    program: string;
    notes: string;
  };
  custom_values: Record<string, CustomScalar>;
  attribution: LeadAttribution;
  routing: LeadFormRouting;
  ip_hash?: string;
}

export interface LeadIntakeResult {
  committed: boolean;
  duplicate: boolean;
  submission_id: string;
  thread_id: string;
  contact_id: string;
  opportunity_id: string | null;
  dedupe_action: "created" | "matched_phone" | "matched_email" | "duplicate_event";
  applied_tags: string[];
  applied_stage: string | null;
  redirect_url?: string | null;
  thank_you?: { title: string; message: string } | null;
}

export const STANDARD_FIELD_CATALOG: LeadFormField[] = [
  {
    id: "std_adult_name",
    kind: "standard",
    target_key: "adult_name",
    label: "Parent / Guardian Name",
    placeholder: "Sarah Rivera",
    type: "text",
    required: true,
    half_width: true,
    enabled: true,
    order: 0,
  },
  {
    id: "std_phone",
    kind: "standard",
    target_key: "phone",
    label: "Mobile Phone",
    placeholder: "(469) 555-0192",
    type: "tel",
    required: true,
    half_width: true,
    enabled: true,
    order: 1,
  },
  {
    id: "std_email",
    kind: "standard",
    target_key: "email",
    label: "Email Address",
    placeholder: "sarah@example.com",
    type: "email",
    required: true,
    half_width: false,
    enabled: true,
    order: 2,
  },
  {
    id: "std_athlete_name",
    kind: "standard",
    target_key: "athlete_name",
    label: "Athlete Name",
    placeholder: "Marcus Rivera",
    type: "text",
    required: true,
    half_width: true,
    enabled: true,
    order: 3,
  },
  {
    id: "std_age",
    kind: "standard",
    target_key: "age",
    label: "Athlete Age",
    placeholder: "14",
    type: "number",
    required: true,
    half_width: true,
    enabled: true,
    order: 4,
  },
  {
    id: "std_program",
    kind: "standard",
    target_key: "program",
    label: "Primary Focus",
    placeholder: "Hitting Evaluation",
    type: "select",
    required: false,
    half_width: false,
    enabled: true,
    order: 5,
    options: [
      { id: "Hitting Evaluation", label: "Hitting Evaluation" },
      { id: "Pitching Assessment", label: "Pitching Assessment" },
      { id: "Camps & Clinics", label: "Camps & Clinics" },
      { id: "Cage Rental / Team Event", label: "Cage Rental / Team Event" },
    ],
  },
  {
    id: "std_notes",
    kind: "standard",
    target_key: "notes",
    label: "Goals or Questions",
    placeholder: "Tell us what your athlete is working toward...",
    type: "textarea",
    required: false,
    half_width: false,
    enabled: false,
    order: 6,
  },
];

export interface LeadFormTemplate {
  key: "free_evaluation" | "general_contact" | "camp_clinic" | "cage_rental" | "blank";
  label: string;
  description: string;
  badge: string;
  defaults: Omit<LeadForm, "id" | "location_id" | "version" | "created_at" | "updated_at">;
}

export const FORM_TEMPLATES: LeadFormTemplate[] = [
  {
    key: "free_evaluation",
    label: "Free HitTrax Evaluation",
    description: "Capture parent + athlete details and hand off straight into your pre-filled /book calendar.",
    badge: "Most Popular",
    defaults: {
      name: "Free HitTrax Evaluation",
      slug: "free-evaluation",
      status: "draft",
      template_key: "free_evaluation",
      headline: "BOOK YOUR FREE HITTRAX EVALUATION",
      subheadline: "30-minute swing & exit-velocity assessment with a certified hitting coach.",
      submit_label: "Continue to Pick Evaluation Time",
      fields: STANDARD_FIELD_CATALOG.map((f) => ({
        ...f,
        enabled: f.target_key !== "notes",
      })),
      styling: { surface: "gold-glass", show_powered_by: true },
      post_submit: {
        mode: "book_calendar",
        thank_you_title: "Evaluation Request Received",
        thank_you_message: "Our coaching desk received your details and will follow up shortly.",
      },
      routing: {
        stage_name: "New inquiry",
        tag_names: ["web-eval", "hittrax"],
        source_label: "Website Evaluation Form",
        program_default: "Hitting Evaluation",
      },
    },
  },
  {
    key: "general_contact",
    label: "General Contact",
    description: "Clean inquiry form for your website Contact page with automatic CRM dedupe and tagging.",
    badge: "Website Essential",
    defaults: {
      name: "General Facility Inquiry",
      slug: "contact-us",
      status: "draft",
      template_key: "general_contact",
      headline: "GET IN TOUCH WITH OUR FACILITY",
      subheadline: "Ask about memberships, lessons, or team training and our front desk will reply promptly.",
      submit_label: "Send Message",
      fields: STANDARD_FIELD_CATALOG.map((f) => ({
        ...f,
        enabled: ["adult_name", "phone", "email", "notes"].includes(f.target_key),
        required: ["adult_name", "phone", "email"].includes(f.target_key),
      })),
      styling: { surface: "gold-glass", show_powered_by: true },
      post_submit: {
        mode: "thankyou",
        thank_you_title: "Message Received",
        thank_you_message: "Thank you for reaching out. Our facility team has your note and will respond shortly.",
      },
      routing: {
        stage_name: "New inquiry",
        tag_names: ["web-contact"],
        source_label: "Website Contact Form",
        program_default: "General Inquiry",
      },
    },
  },
  {
    key: "camp_clinic",
    label: "Camp & Clinic Interest",
    description: "Build waitlists and seasonal camp interest lists with athlete age and program tags.",
    badge: "Seasonal",
    defaults: {
      name: "Camp & Clinic Interest",
      slug: "camp-interest",
      status: "draft",
      template_key: "camp_clinic",
      headline: "JOIN THE CAMP & CLINIC LIST",
      subheadline: "Get priority access to upcoming holiday clinics, summer camps, and small-group sessions.",
      submit_label: "Reserve Priority Access",
      fields: STANDARD_FIELD_CATALOG.map((f) => ({
        ...f,
        enabled: f.target_key !== "notes",
        required: ["adult_name", "phone", "email", "athlete_name", "age"].includes(f.target_key),
      })),
      styling: { surface: "gold-glass", show_powered_by: true },
      post_submit: {
        mode: "thankyou",
        thank_you_title: "You're on the Priority List",
        thank_you_message: "We've logged your athlete's age group and will notify you as spots open.",
      },
      routing: {
        stage_name: "New inquiry",
        tag_names: ["camp-interest", "waitlist"],
        source_label: "Camp Interest Form",
        program_default: "Camps & Clinics",
      },
    },
  },
  {
    key: "cage_rental",
    label: "Cage Rental & Team Event",
    description: "Capture team practices, cage block bookings, and tournament rentals into your pipeline.",
    badge: "Teams",
    defaults: {
      name: "Cage Rental & Team Event",
      slug: "cage-rental",
      status: "draft",
      template_key: "cage_rental",
      headline: "REQUEST A CAGE OR TEAM RENTAL",
      subheadline: "Tell us your preferred dates and group size and we'll confirm cage availability.",
      submit_label: "Request Availability",
      fields: STANDARD_FIELD_CATALOG.map((f) => ({
        ...f,
        label: f.target_key === "adult_name" ? "Coach / Organizer Name" : f.label,
        enabled: ["adult_name", "phone", "email", "notes"].includes(f.target_key),
        required: ["adult_name", "phone", "email"].includes(f.target_key),
      })),
      styling: { surface: "gold-glass", show_powered_by: true },
      post_submit: {
        mode: "thankyou",
        thank_you_title: "Rental Request Received",
        thank_you_message: "Our operations desk is checking cage availability and will reach out soon.",
      },
      routing: {
        stage_name: "New inquiry",
        tag_names: ["cage-rental", "team-event"],
        source_label: "Cage Rental Form",
        program_default: "Cage Rental / Team Event",
      },
    },
  },
  {
    key: "blank",
    label: "Blank Form",
    description: "Start minimal with core contact details and add any facility or CRM custom fields.",
    badge: "Custom",
    defaults: {
      name: "New Lead Form",
      slug: "new-lead-form",
      status: "draft",
      template_key: "blank",
      headline: "REQUEST MORE INFORMATION",
      subheadline: "Share your contact details and our team will reach out.",
      submit_label: "Submit",
      fields: STANDARD_FIELD_CATALOG.map((f) => ({
        ...f,
        enabled: ["adult_name", "phone", "email"].includes(f.target_key),
        required: ["adult_name", "phone"].includes(f.target_key),
      })),
      styling: { surface: "gold-glass", show_powered_by: true },
      post_submit: {
        mode: "thankyou",
        thank_you_title: "Thank You",
        thank_you_message: "Your submission has been received by our team.",
      },
      routing: {
        stage_name: "New inquiry",
        tag_names: ["web-lead"],
        source_label: "Website Form",
        program_default: "Evaluation",
      },
    },
  },
];

export function mapCustomTypeToInputType(type: CustomDefinition["type"]): FormFieldInputType {
  switch (type) {
    case "long_text":
      return "textarea";
    case "number":
      return "number";
    case "date":
      return "date";
    case "boolean":
      return "boolean";
    case "single_select":
      return "select";
    case "multi_select":
      return "multi_select";
    case "email":
      return "email";
    case "phone":
      return "tel";
    case "url":
      return "url";
    default:
      return "text";
  }
}

export function slugifyFormName(value: string): string {
  const cleaned = value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
  return cleaned.length >= 2 ? cleaned : "lead-form";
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
