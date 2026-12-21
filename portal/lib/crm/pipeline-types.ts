/** Sales estimates, never collected revenue. Identity and event contract: docs/crm-design/opportunity-events.md. */
export type SalesPipeline = { id: string; name: string; position: number; archived: boolean; version: number; is_default: boolean };
export type SalesStage = { id: string; pipeline_id: string; name: string; position: number; archived: boolean; version: number; semantic: string | null };
export type SalesContact = { id: string; name: string; phone: string; athletes: { id: string; name: string }[]; threads: { id: string; label: string }[] };
export type SalesOpportunity = {
  id: string; name: string; contact_id: string; kid_id: string | null; thread_id: string | null;
  pipeline_id: string; stage_id: string; status: "Open" | "Won" | "Lost" | "Abandoned";
  owner_id: string | null; source: string; value: string | null; currency: string;
  expected_close: string | null; next_action: string; due_at: string | null; loss_reason: string;
  version: number; legacy: boolean;
  created_at?: string | null;
  updated_at?: string | null;
};
export type PipelineSnapshot = {
  manage: boolean; pipelines: SalesPipeline[]; stages: SalesStage[]; opportunities: SalesOpportunity[];
  custom_fields_ready?: boolean;
  contacts: SalesContact[]; owners: { id: string; name: string }[]; generated_at: string;
  impact?: { opportunities: number; rules: number; reports: number; blocked: boolean; records?: {id: string; name: string}[]; dependencies?: {id: string; name: string; kind: string}[] };
};
