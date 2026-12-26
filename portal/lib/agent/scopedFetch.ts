import { execution } from './requestScope';
import { activeOwnerScope } from '@/lib/owner/scopeStore';
const located = new Set(
  'announcements booking_instructor_attribution booking_instructor_history booking_series booking_series_occurrences booking_waitlist bookings camp_cancellations camp_checkout_intents camp_enrollments camp_event_days camp_events camp_roster_entries coach_availability coach_locations coaching_measurements crm_actions crm_activity crm_bulk_batches crm_bulk_recipients crm_calendar_connections crm_channel_connection_leases crm_channel_connections crm_channel_diagnostics crm_contact_lists crm_contact_profiles crm_contact_workspace_events crm_custom_catalog crm_custom_history crm_custom_values crm_evaluation_openings crm_evaluation_services crm_google_mailboxes crm_google_oauth_states crm_google_send_attempts crm_ingress_events crm_internal_tasks crm_lead_calendars crm_lead_form_submissions crm_lead_forms crm_locations crm_messaging_actions crm_messaging_attempts crm_messaging_channels crm_messaging_receipts crm_messaging_test_recipients crm_meta_lead_forms crm_meta_page_connections crm_meta_webhook_logs crm_operators crm_outbox crm_pilot_attempts crm_pilot_config crm_provider_events crm_reminder_intents crm_review_connections crm_sales_commands crm_sales_contacts crm_sales_events crm_sales_opportunities crm_sales_pipelines crm_sales_stages crm_suite_records crm_threads crm_voice_calls crm_voice_config crm_workflow_folders crm_workspace_call_activity crm_workspace_normal_activity gm_checklist_items gm_checklist_rule_audit gm_checklist_rules gm_checklist_runs location_royalty_payment_methods marketing_ad_account_links player_videos pos_orders private_lesson_notes re_evaluations retention_segment_history royalty_collection_attempts royalty_statement_adjustments royalty_statements scheduling_capacity_history scheduling_capacity_overrides scheduling_location_rules scheduling_override_history scheduling_resource_history scheduling_resources staff_invites staff_locations'.split(
    ' ',
  ),
);
// Scope PostgREST source rows, not response arrays: Range, count and reports all
// see the same subset. Never accept scope through an HTTP header.
export function scopedUrl(url: URL, ids: string[]) {
  const table = url.pathname.split('/').at(-1)!;
  const q = url.searchParams;
  const filter = (column: string) => q.append(column, `in.(${ids.join(',')})`);
  if (table === 'retention_membership_history') {
    url.pathname = '/rest/v1/agent_retention_history';
    filter('agent_location_id');
  } else if (located.has(table)) filter('location_id');
  else if (['locations', 'retention_reporting_locations'].includes(table)) filter('id');
  else if (['families', 'coaches'].includes(table)) filter('primary_location_id');
  else if (
    ['memberships', 'kids', 'orders', 'assignments', 'payment_events', 'scheduled_charges'].includes(table)
  ) {
    q.set('select', (q.get('select') || '*') + ',agent_home:families!inner()');
    filter('agent_home.primary_location_id');
  } else if (table === 'billing_adjustments') {
    q.set(
      'select',
      (q.get('select') || '*') + ',agent_payment:payment_events!inner(agent_home:families!inner())',
    );
    filter('agent_payment.agent_home.primary_location_id');
  } else if (table === 'billing_agreements' || table === 'membership_admin_events') {
    q.set('select', (q.get('select') || '*') + ',agent_plan:memberships!inner(agent_home:families!inner())');
    filter('agent_plan.agent_home.primary_location_id');
  } else if (['sessions', 'kid_review_tracking', 'kid_referral_tracking', 'points_ledger'].includes(table)) {
    q.set('select', (q.get('select') || '*') + ',agent_kid:kids!inner(agent_home:families!inner())');
    filter('agent_kid.agent_home.primary_location_id');
  }
  return url;
}

const words = (list: string) => new Set(list.split(/\s+/));
// Joins are named by foreign-key column, not by table. PostgREST lets a filter
// such as `memberships.plan_type` attach to any join on that table, so a second
// join called `memberships` could take the page's own filter for itself.
const HOME = 'agent_home:family_id!inner()';
const familyTables = words(
  'memberships kids orders assignments scheduled_charges family_waivers membership_upgrade_requests family_inactivity_alerts kid_homework_checkins',
);
const kidTables = words(
  'sessions kid_review_tracking kid_referral_tracking points_ledger swings personal_bests self_reported_games kid_achievements lesson_ratings kid_capture_links kid_swing_favorites training_video_views notification_log camp_purchase_confirmations',
);
const planTables = words(
  'billing_agreements membership_admin_events membership_billing_date_changes booking_credit_debits crm_workspace_membership_admin_activity crm_workspace_payment_activity',
);
/** Rows that name no location. Only a tenant-wide owner may read them. */
const tenantOnlyTables = words('owner_notifications billing_reconciliation crm_action_items crm_lead_notes device_tokens');
/** Definitions shared by every location, plus rows keyed to the signed-in person or checked by their handler. */
const sharedTables = words(
  `tenants tenant_config tenant_settings super_admins hq_royalty_config hq_invites hq_audit_log platform_init
  products promo_codes membership_plans session_types waivers points_rules achievements videos
  homework_prompt_drills homework_prompt_options homework_session_rules retention_coverage retention_policies
  training_assets training_assignments training_attempts training_audit training_courses training_history training_import_batches
  training_paths training_progress training_revisions training_rules training_videos
  agent_auth_codes agent_confirmations agent_clients agent_grants agent_operations agent_tokens agent_owner_scope assistant_interactions assistant_knowledge
  marketing_report_snapshots marketing_sync_control staff_enrollment_requests`,
);
export type TableRule = 'located' | 'home' | 'shared' | 'tenant-only' | 'unknown';
export function ownerTableRule(table: string): TableRule {
  if (tenantOnlyTables.has(table)) return 'tenant-only';
  if (sharedTables.has(table) || table.startsWith('crm_ai_')) return 'shared';
  if (located.has(table) || ['locations', 'retention_reporting_locations', 'coaches', 'coach_messages', 'pos_order_items', 'pos_order_payments', 'crm_lead_appointments', 'video_annotations'].includes(table)) return 'located';
  if (table === 'families' || table === 'payment_events' || table === 'billing_adjustments' || table === 'retention_membership_history'
    || familyTables.has(table) || kidTables.has(table) || planTables.has(table)) return 'home';
  return 'unknown';
}

/** The owner portal's source-row filter. A family's home location decides access to its records. */
export function ownerScopedUrl(url: URL, ids: string[]) {
  const table = url.pathname.split('/').at(-1)!;
  const rule = ownerTableRule(table);
  if (rule === 'unknown') throw new Error(`No owner location rule for ${table}`);
  if (rule === 'shared') return url;
  const q = url.searchParams;
  const only = `in.(${ids.join(',')})`;
  const embed = (extra: string) => q.set('select', (q.get('select') || '*') + ',' + extra);
  const home = (path: string) => q.append(`${path}agent_home.primary_location_id`, only);
  if (rule === 'tenant-only') {
    q.append('tenant_id', 'is.null');
  } else if (table === 'coaches') {
    embed('agent_sites:coach_locations()');
    q.append('agent_sites.location_id', only);
    q.append('or', `(primary_location_id.${only},agent_sites.not.is.null)`);
  } else if (table === 'payment_events') {
    // Family home decides. A walk-in sale has no family, so its own till decides.
    embed(`agent_home:family_id(),agent_plan:membership_id(${HOME}),agent_order:pos_order_id()`);
    home('');
    home('agent_plan.');
    q.append('agent_order.location_id', only);
    q.append('or', '(agent_home.not.is.null,and(family_id.is.null,agent_plan.not.is.null),and(family_id.is.null,membership_id.is.null,agent_order.not.is.null))');
  } else if (table === 'billing_adjustments') {
    embed(`agent_payment:payment_event_id!inner(agent_home:family_id(),agent_order:pos_order_id())`);
    home('agent_payment.');
    q.append('agent_payment.agent_order.location_id', only);
    q.append('agent_payment.or', '(agent_home.not.is.null,and(family_id.is.null,agent_order.not.is.null))');
  } else if (table === 'coach_messages') {
    embed(`agent_home:recipient_family_id(),agent_kid:recipient_kid_id(${HOME})`);
    home('');
    home('agent_kid.');
    q.append('or', '(agent_home.not.is.null,agent_kid.not.is.null)');
  } else if (table === 'pos_order_items' || table === 'pos_order_payments') {
    embed('agent_order:pos_order_id!inner()');
    q.append('agent_order.location_id', only);
  } else if (table === 'crm_lead_appointments') {
    embed('agent_thread:thread_id!inner()');
    q.append('agent_thread.location_id', only);
  } else if (table === 'video_annotations') {
    embed('agent_video:player_video_id!inner()');
    q.append('agent_video.location_id', only);
  } else if (familyTables.has(table)) {
    embed(HOME);
    home('');
  } else if (kidTables.has(table)) {
    embed(`agent_kid:kid_id!inner(${HOME})`);
    home('agent_kid.');
  } else if (planTables.has(table)) {
    embed(`agent_plan:membership_id!inner(${HOME})`);
    home('agent_plan.');
  } else return scopedUrl(url, ids);
  return url;
}

const isRead = (url: URL, method?: string) =>
  /^\/rest\/v1\/\w+$/.test(url.pathname) && ['GET', 'HEAD'].includes(method ?? 'GET');
const inputUrl = (input: RequestInfo | URL) => new URL(input instanceof Request ? input.url : input.toString());

type Transport = { global?: { fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> } };
export function scopedTransport(): Transport {
  const scope = execution.getStore();
  if (!scope)
    return {
      global: {
        // The owner scope is read per request, not when the client is created:
        // identity has to be verified with this same client first.
        fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
          const owner = activeOwnerScope();
          if (!owner) return fetch(input, init);
          const url = inputUrl(input);
          return isRead(url, init?.method) ? fetch(ownerScopedUrl(url, owner.ids), init) : fetch(input, init);
        },
      },
    };
  if (!scope.ctx.tenantId && !['get_network_locations', 'get_network_overview'].includes(scope.name)) return {};
  return {
    global: {
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = inputUrl(input);
        return isRead(url, init?.method) ? fetch(scopedUrl(url, scope.ctx.effectiveLocationIds), init) : fetch(input, init);
      },
    },
  };
}
