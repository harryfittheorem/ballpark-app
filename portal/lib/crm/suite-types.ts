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
export type WorkflowSmsAttachment = {
  url: string;
  name?: string;
  content_type?: string;
  size?: number;
};

export type WorkflowEmailInteractionTags = {
  enabled: boolean;
  on_open?: string[];
  on_click?: string[];
};

export type ConditionRuleField = 'tags' | 'time_of_day' | 'current_hour' | 'reply_intent';
export type ConditionRuleOperator = 'includes' | 'does_not_include' | 'on_or_after' | 'on_or_before' | 'between';
export type ConditionRule = {
  id: string;
  field: ConditionRuleField;
  operator: ConditionRuleOperator;
  tags?: string[];
  time?: string;
  end_time?: string;
  /** Reply intent compared when field is reply_intent: positive or negative. */
  equals?: string;
};
export type ConditionSegment = {
  id: string;
  combinator: 'and' | 'or';
  rules: ConditionRule[];
};
export type ConditionBranch = {
  id: string;
  name: string;
  segments: ConditionSegment[];
  target?: string;
};

export type InternalNotificationChannel = 'sms' | 'email' | 'in_app';
export type InternalNotificationUserType =
  | 'all_users'
  | 'assigned_user'
  | 'particular_user'
  | 'custom_number'
  | 'custom_email';
export type InternalNotificationRedirect = 'contact' | 'conversation' | 'opportunity';

export type RemoveWorkflowScope = 'current' | 'another' | 'all_except_current' | 'all';

export type WorkflowStep = {
  id: string;
  type: 'wait' | 'branch' | 'reply_or_timeout' | 'task' | 'tag' | 'remove_tag' | 'draft' | 'sms' | 'email' | 'internal_notification' | 'add_to_workflow' | 'remove_from_workflow' | 'find_opportunity' | 'upsert_opportunity' | 'exit';
  label?: string;
  text?: string;
  subject?: string;
  from_name?: string;
  from_email?: string;
  cc?: string;
  bcc?: string;
  preheader?: string;
  email_mode?: 'quick_compose' | 'template';
  template_id?: string;
  body_html?: string;
  track_clicks?: boolean;
  utm_tracking?: boolean;
  interaction_tags?: WorkflowEmailInteractionTags;
  attachments?: WorkflowSmsAttachment[];
  minutes?: number;
  advance_window?: WorkflowTimeWindow | null;
  wait_mode?: 'duration' | 'appointment';
  appointment_offset?: number;
  appointment_offset_unit?: 'minutes' | 'hours' | 'days';
  appointment_offset_when?: 'before' | 'after';
  appointment_if_passed?: 'proceed' | 'skip';
  /** Persisted free-canvas offset so step cards can be dragged apart. */
  canvas_x?: number;
  canvas_y?: number;
  condition_recipe?: 'build_your_own' | 'morning_afternoon_evening' | 'outside_business_hours';
  field?: 'stage' | 'consent' | 'verified' | 'hold' | 'contact_tag' | 'opportunity_found' | 'opportunity_status';
  operator?: 'includes_any' | 'excludes_all' | 'includes' | 'does_not_include';
  tags?: string[];
  equals?: string;
  yes?: string;
  no?: string;
  unknown?: string;
  branches?: ConditionBranch[];
  none_label?: string;
  none_target?: string;
  next?: string;
  tag_id?: string;
  status?: string;
  pipeline_id?: string;
  stage_id?: string;
  opportunity_name?: string;
  opportunity_source?: string;
  opportunity_value?: number | string | null;
  allow_move_previous_stage?: boolean;
  allow_duplicate_opportunities?: boolean;
  notification_channel?: InternalNotificationChannel;
  notify_user_type?: InternalNotificationUserType;
  notify_user_id?: string;
  notify_custom_number?: string;
  notify_custom_email?: string;
  notify_contact_followers?: boolean;
  notify_opportunity_followers?: boolean;
  notification_title?: string;
  notification_redirect?: InternalNotificationRedirect;
  target_workflow_id?: string;
  pass_trigger_params?: boolean;
  remove_workflow_scope?: RemoveWorkflowScope;
};
export type StageChangedFilterRow =
  | { id: string; kind: 'pipeline'; pipeline_id: string }
  | { id: string; kind: 'stage'; stage_ids: string[] }
  | { id: string; kind: 'status'; operator: 'is' | 'is_not'; value: 'Open' | 'Won' | 'Lost' | 'Abandoned' }
  | { id: string; kind: 'tag'; operator: 'equals' | 'not_equals' | 'contains_any' | 'contains_all'; tags: string[] };

export type AppointmentEnrollTarget = 'contact_only' | 'contact_and_guests' | 'guests_only';
export type AppointmentStatusValue = 'confirmed' | 'completed' | 'no_show' | 'cancelled';
export type AppointmentStatusFilterRow =
  | { id: string; kind: 'event_type'; event_type: string }
  | { id: string; kind: 'status'; operator: 'is' | 'is_not'; statuses: AppointmentStatusValue[] }
  | { id: string; kind: 'calendar'; calendar_ids: string[] };

export type ContactCreatedFilterRow = {
  id: string;
  kind: 'tag';
  operator: 'equals' | 'not_equals' | 'contains_any';
  tags: string[];
};

export type FacebookLeadFormFilterRow =
  | { id: string; kind: 'page'; page_id: string }
  | { id: string; kind: 'form'; form_ids: string[] };

export type FormSubmittedFilterRow =
  | { id: string; kind: 'form'; form_ids: string[] }
  | { id: string; kind: 'tag'; operator: 'equals' | 'not_equals' | 'contains_any'; tags: string[] }
  | { id: string; kind: 'source'; value: string };

export type WorkflowTrigger = {
  id: string;
  name?: string;
  type: 'lead_created' | 'stage_changed' | 'tag_changed' | 'booking' | 'appointment_status' | 'facebook_lead_form_submitted' | 'form_submitted' | 'attendance' | 'enrollment' | 'customer_replied';
  filters?: {
    source?: string;
    program?: string;
    stage?: string;
    tag?: string;
    tag_action?: 'added' | 'removed';
    pipeline_id?: string;
    stage_ids?: string[];
    status_operator?: 'is' | 'is_not';
    status_value?: string;
    tag_operator?: 'equals' | 'not_equals' | 'contains_any' | 'contains_all';
    tag_values?: string[];
    stage_filters?: StageChangedFilterRow[];
    contact_filters?: ContactCreatedFilterRow[];
    who_to_enroll?: AppointmentEnrollTarget;
    appointment_filters?: AppointmentStatusFilterRow[];
    facebook_filters?: FacebookLeadFormFilterRow[];
    form_filters?: FormSubmittedFilterRow[];
    replied_to_workflow_id?: string;
    contains_phrases?: string[];
    positive_keywords?: string[];
    negative_keywords?: string[];
    reply_intent?: 'any' | 'positive' | 'negative';
    contact_has_tags?: string[];
  };
};
export type WorkflowTimeWindow = {
  enabled: boolean;
  start_time: string;
  end_time: string;
  days: number[];
};
export type SuiteWorkflow = {
  id: string; name: string; trigger: string; version: number; status: string;
  triggers?: WorkflowTrigger[];
  steps: WorkflowStep[]; published_steps: WorkflowStep[];
  pause_new: boolean; pause_outbound: boolean; reentry: string;filters?:{source?:string;program?:string;stage?:string;tag?:string};
  authority?: "draft" | "delegated"; approved_sms?: boolean; intent?: string;
  time_window?: WorkflowTimeWindow | null;
  stop_on_response?: boolean;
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
