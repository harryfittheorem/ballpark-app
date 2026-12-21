import { execution } from './requestScope';
const located = new Set(
  'announcements booking_instructor_attribution booking_instructor_history booking_series booking_series_occurrences booking_waitlist bookings camp_checkout_intents camp_enrollments camp_event_days camp_events camp_roster_entries coach_availability coach_locations coaching_measurements crm_actions crm_activity crm_bulk_batches crm_bulk_recipients crm_calendar_connections crm_channel_connection_leases crm_channel_connections crm_channel_diagnostics crm_contact_lists crm_contact_profiles crm_contact_workspace_events crm_custom_catalog crm_custom_history crm_custom_values crm_evaluation_openings crm_evaluation_services crm_google_mailboxes crm_google_oauth_states crm_google_send_attempts crm_ingress_events crm_internal_tasks crm_lead_calendars crm_lead_form_submissions crm_lead_forms crm_locations crm_messaging_actions crm_messaging_attempts crm_messaging_channels crm_messaging_receipts crm_messaging_test_recipients crm_meta_lead_forms crm_meta_page_connections crm_meta_webhook_logs crm_operators crm_outbox crm_pilot_attempts crm_pilot_config crm_provider_events crm_reminder_intents crm_review_connections crm_sales_commands crm_sales_contacts crm_sales_events crm_sales_opportunities crm_sales_pipelines crm_sales_stages crm_suite_records crm_threads crm_voice_calls crm_voice_config crm_workflow_folders crm_workspace_call_activity crm_workspace_normal_activity gm_checklist_items gm_checklist_rule_audit gm_checklist_rules gm_checklist_runs location_royalty_payment_methods marketing_ad_account_links player_videos pos_orders private_lesson_notes re_evaluations retention_segment_history royalty_collection_attempts royalty_statement_adjustments royalty_statements scheduling_capacity_history scheduling_capacity_overrides scheduling_location_rules scheduling_override_history scheduling_resource_history scheduling_resources staff_invites staff_locations'.split(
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
export function scopedTransport() {
  const scope = execution.getStore();
  if (
    !scope ||
    (!scope.ctx.tenantId && !['get_network_locations', 'get_network_overview'].includes(scope.name))
  )
    return {};
  return {
    global: {
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input.toString());
        if (/^\/rest\/v1\/\w+$/.test(url.pathname) && ['GET', 'HEAD'].includes(init?.method ?? 'GET'))
          return fetch(scopedUrl(url, scope.ctx.effectiveLocationIds), init);
        return fetch(input, init);
      },
    },
  };
}
