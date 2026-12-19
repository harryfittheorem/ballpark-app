import type { CustomDefinition } from "./custom-data";
import type { LeadAttribution, LeadFormRouting, StandardFieldKey } from "./forms-types";

export type MetaConnectionState =
  | "disconnected"
  | "oauth_pending"
  | "authorized"
  | "page_selected"
  | "subscribed"
  | "error";

export type MetaFieldTargetKind = "standard" | "custom" | "ignore";
export type MetaMappingConfidence = "auto" | "review" | "manual";
export type MetaFormMappingState = "mapped" | "needs_review" | "unmapped";

export interface MetaFormMappingSummary {
  status: MetaFormMappingState;
  total_questions: number;
  mapped_count: number;
  review_count: number;
  has_contact_identifier: boolean;
}

export interface MetaTokenPermissionDiagnostics {
  granted: string[];
  declined: string[];
  missing_required: string[];
  has_all_lead_scopes: boolean;
  guidance: string | null;
}

export interface MetaAvailablePage {
  id: string;
  name: string;
  category?: string;
}

export interface MetaPageConnectionView {
  id: string;
  location_id: string;
  state: MetaConnectionState;
  fb_user_name: string | null;
  page_id: string | null;
  page_name: string | null;
  page_category: string | null;
  webhook_subscribed: boolean;
  webhook_subscribed_at: string | null;
  available_pages: MetaAvailablePage[];
  token_expires_at: string | null;
  last_forms_synced_at: string | null;
  last_webhook_at: string | null;
  last_error: string | null;
  revision: number;
  updated_at: string;
}

export interface MetaFormQuestion {
  key: string;
  label: string;
  type: string;
  options?: { key?: string; value: string }[];
}

export interface MetaFieldMapping {
  fb_key: string;
  fb_label: string;
  target_kind: MetaFieldTargetKind;
  target_key: StandardFieldKey | string;
  custom_definition_id?: string | null;
  confidence: MetaMappingConfidence;
}

export interface MetaLeadSamplePayload {
  leadgen_id: string;
  received_at: string;
  dedupe_action?: string;
  fields: Record<string, string>;
  attribution: LeadAttribution;
}

export interface MetaLeadForm {
  id: string;
  location_id: string;
  page_id: string;
  meta_form_id: string;
  name: string;
  meta_status: string;
  active: boolean;
  locale: string | null;
  questions: MetaFormQuestion[];
  field_mappings: MetaFieldMapping[];
  mapping_summary?: MetaFormMappingSummary;
  routing: LeadFormRouting;
  sample_payload: MetaLeadSamplePayload | null;
  leads_count: number;
  last_lead_at: string | null;
  last_synced_at: string;
  version: number;
  updated_at: string;
}

export type MetaWebhookLogStatus =
  | "received"
  | "committed"
  | "duplicate"
  | "unmapped"
  | "paused"
  | "failed"
  | "replayed"
  | "test";

export interface MetaWebhookLog {
  id: string;
  location_id: string | null;
  page_id: string;
  meta_form_id: string | null;
  leadgen_id: string;
  status: MetaWebhookLogStatus;
  error_message: string | null;
  ad_id: string | null;
  adset_id: string | null;
  campaign_id: string | null;
  ad_name: string | null;
  adset_name: string | null;
  campaign_name: string | null;
  submission_id: string | null;
  contact_id: string | null;
  thread_id: string | null;
  attempts: number;
  replayed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MetaAppReviewChecklistItem {
  key: string;
  label: string;
  required: boolean;
  description: string;
  status: "ready" | "required" | "verify_in_meta";
}

export interface MetaLeadAdsSetupInfo {
  webhook_url: string;
  oauth_callback_url: string;
  app_id_configured: boolean;
  app_secret_configured: boolean;
  verify_token_configured: boolean;
  system_user_token_configured: boolean;
  vault_ready: boolean;
  checklist: MetaAppReviewChecklistItem[];
}

export interface MetaLeadAdsSnapshot {
  manage: boolean;
  preview: boolean;
  location: { id: string; name: string };
  connection: MetaPageConnectionView | null;
  forms: MetaLeadForm[];
  logs: MetaWebhookLog[];
  setup: MetaLeadAdsSetupInfo;
  custom_definitions: CustomDefinition[];
  pipelines: { id: string; name: string; position: number; is_default: boolean }[];
  stages: { id: string; pipeline_id: string; name: string; position: number; semantic: string | null }[];
  tags: { id: string; name: string }[];
  workflows: { id: string; name: string; status: string; trigger: string }[];
  owners: { id: string; name: string }[];
}

export interface MetaGraphLeadDetail {
  id: string;
  created_time?: string;
  form_id?: string;
  ad_id?: string;
  ad_name?: string;
  adset_id?: string;
  adset_name?: string;
  campaign_id?: string;
  campaign_name?: string;
  platform?: string;
  is_organic?: boolean;
  field_data?: { name: string; values: string[] }[];
}

export const META_LEAD_FORM_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "leads_retrieval",
  "pages_manage_metadata",
] as const;

export const META_REQUIRED_SCOPES = [
  ...META_LEAD_FORM_SCOPES,
  "ads_read",
] as const;

export const META_STANDARD_FIELD_OPTIONS: { key: StandardFieldKey; label: string }[] = [
  { key: "adult_name", label: "Contact · Guardian Name" },
  { key: "phone", label: "Contact · Mobile Phone" },
  { key: "email", label: "Contact · Email" },
  { key: "athlete_name", label: "Contact · Athlete Name" },
  { key: "age", label: "Contact · Athlete Age" },
  { key: "program", label: "Contact · Primary Focus / Program" },
  { key: "notes", label: "Contact · Notes / Comments" },
];
