/** Native CRM expansion. All writes go through the location-scoped RPC. */
export type SuiteView = 'contacts' | 'journeys' | 'audiences' | 'reports' | 'recovery' | 'rollout';
export type SuiteRecord = {
  id: string; kind: string; external_key: string | null; created_at: string; updated_at: string;
  data: Record<string, unknown>;
};
export type SuiteOpportunity = {
  id: string; thread_id: string; adult: string; athlete: string; phone: string;
  program: string; source: string; stage: string; owner: string | null;
  next_action: string; due_at: string | null; booking_id: string | null;
  appointment_outcome: string; enrollment_id: string | null; reconciliation: string;
};
export type WorkflowStep = {
  id: string; type: 'wait' | 'branch' | 'reply_or_timeout' | 'task' | 'tag' | 'draft' | 'sms' | 'exit';
  text?: string; minutes?: number; field?: 'stage' | 'consent' | 'verified' | 'hold';
  equals?: string; yes?: string; no?: string; unknown?: string; tag_id?: string;
};
export type SuiteWorkflow = {
  id: string; name: string; trigger: string; version: number; status: string;
  steps: WorkflowStep[]; published_steps: WorkflowStep[];
  pause_new: boolean; pause_outbound: boolean; reentry: string;filters?:{source?:string;program?:string;stage?:string;tag?:string};
  authority?: "draft" | "delegated"; approved_sms?: boolean; intent?: string;
};
export type SuiteReport = {
  key: string; label: string; value: number | null; denominator: number | null;
  definition: string; exclusions: string; rows: string[]; unit: string;
};
export type AudienceRow = { thread_id: string; adult: string; athlete: string; reason: string };
export type SuiteSnapshot = {
  capabilities: { manage: boolean; corporate: boolean; export: boolean };
  opportunities: SuiteOpportunity[]; workflows: SuiteWorkflow[];
  records: SuiteRecord[]; stages: string[];
  reports: SuiteReport[]; generated_at: string; timezone: string;
  affected_records?:number;mapping?:Record<string,string>;preview?:boolean;preview_reason?:string;
  audience?: { included: AudienceRow[]; excluded: AudienceRow[] };
  simulation?: { steps: { id: string; type: string; result: string; at: string }[]; recipient: string; facility_time: string; recipient_time: string; side_effects: false };
};
export type SuiteCommand = {
  kind: string; key: string; id?: string; thread_id?: string;
  [key: string]: unknown;
};
