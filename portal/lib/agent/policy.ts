import type { AssistantContext } from '@/lib/assistant/context';
import type { AgentTool } from './toolKit';
import type { CapabilityGroup } from './scopes';
export const ranks = { instructor: 0, staff: 1, admin: 2, owner: 3, super_admin: 4 };
export const tiers = [
  'get_my_sessions coach_reply_parent homework_assignment list_features connection_info connection_revoke emergency_stop operation_status operation_list operation_cancel operation_reconcile'.split(
    ' ',
  ),
  'find_members get_schedule get_booking_options create_booking cancel_booking attendance checkin_roster checkin_instructors checkin_update cage_assign reward_fulfill get_checklist checklist set_checklist_item checklist_item_set game_stats game_stats_record'.split(
    ' ',
  ),
  'get_location_overview get_today get_member_detail get_pack_followup get_retention_followup list_families list_membership_plans update_member_details enrollment_create enrollment_send_link pause_membership resume_membership membership_activate membership_cancel membership_set_sessions pack_update cancellation_reason exit_interview competition_level review_referral_tracking reengagement_email renewal_reminder member_email followup_bulk_email followup_email_queue followups_due pos_context pos_checkout_saved_card pos_confirm_sale pos_validate_promo payment_retry payment_reset_failures payment_safety_status transaction_resend_receipt products_list product_create product_update promo_codes_list promo_code_create promo_code_update promo_code_validate camps_list camp_roster camp_change waivers_list waiver_reminder training_video_change training_playbook training_playbook_change homework_rules homework_rules_change get_scheduling_setup capacity_override remove_capacity_override scheduling_resources scheduling_resource_save coach_availability coach_availability_save coach_location coach_set_preset facility_setting announcements_list announcement_save announcement_publish announcement_delete crm_overview crm_area crm_action crm_command crm_create_opportunity crm_move_stage crm_evaluation_service crm_lead_booking crm_send_text crm_bulk_message crm_messaging_setup crm_test_send crm_workflow_save crm_workflow_validate crm_workflow_publish crm_workflow_pause crm_workflow_enroll crm_workflow_remove list_checklist_rules preview_checklist_rule save_checklist_rule toggle_checklist_rule checklist_rule_save checklist_regenerate regenerate_checklist'.split(
    ' ',
  ),
  'membership_change_price payment_change_billing_date payment_refund_partial payment_waive scheduled_charge_update transaction_refund stripe_connect_disconnect stripe_connect_link stripe_connect_sync policy_settings_update revenue_report_send get_revenue get_revenue_between get_failed_payments report_billing report_coach_hours report_mrr report_packs report_retention report_revenue_transactions report_meta_ads report_meta_ads_detail report_crm_cohorts ad_account_link ad_accounts get_settings update_location location_capacity cage invite_staff staff_access coach_add email_alerts waiver_publish_version coach_message_send pack_assign membership_plan_change'.split(
    ' ',
  ),
  'get_network_locations get_network_overview hq_invite hq_invite_revoke hq_location_create hq_location_update hq_settings hq_settings_update hq_team_update'.split(
    ' ',
  ),
];
export const networkTool = (name: string) => tiers[4].includes(name);
function rank(ctx: AssistantContext) {
  const role =
    ctx.effectiveRole ??
    (ctx.role === 'coach'
      ? ctx.isStaff
        ? 'staff'
        : 'instructor'
      : ctx.role === 'hq'
        ? 'super_admin'
        : ctx.role);
  return ranks[role];
}
export const superAdminOnly = (ctx: AssistantContext) => rank(ctx) === 4 && ctx.network !== false;
export const ownerOrSuperAdmin = (ctx: AssistantContext) => rank(ctx) >= 3;
export const adminOrAbove = (ctx: AssistantContext) => rank(ctx) >= 2;
export const frontDeskOrAbove = (ctx: AssistantContext) => rank(ctx) >= 1;
export const coachOrAbove = (ctx: AssistantContext) => rank(ctx) >= 0;
export const coachPersonalOnly = (ctx: AssistantContext) => ctx.role === 'coach' && coachOrAbove(ctx);
const predicates = [coachOrAbove, frontDeskOrAbove, adminOrAbove, ownerOrSuperAdmin, superAdminOnly];
export function allowedRole(ctx: AssistantContext, name: string) {
  if (name === 'get_my_sessions') return coachPersonalOnly(ctx);
  const tier = tiers.findIndex((t) => t.includes(name));
  return tier >= 0 && predicates[tier](ctx);
}
export function actionGroup(name: string): CapabilityGroup {
  if (
    [
      'create_booking',
      'cancel_booking',
      'attendance',
      'location_capacity',
      'cage',
      'capacity_override',
      'remove_capacity_override',
      'set_checklist_item',
    ].includes(name)
  )
    return 'scheduling';
  if (['member_email', 'renewal_reminder', 'reengagement_email'].includes(name)) return 'messaging';
  if (
    [
      'pause_membership',
      'resume_membership',
      'competition_level',
      'update_member_details',
      'cancellation_reason',
      'exit_interview',
      'review_referral_tracking',
    ].includes(name)
  )
    return 'memberships';
  return 'admin';
}
/** Tools that act as one particular coach. A role label is not a coach account. */
const coachAccountTools = ['get_my_sessions', 'coach_reply_parent', 'homework_assignment'];
export function allowedTool(ctx: AssistantContext, t: AgentTool) {
  const g = ctx.grant;
  if (!allowedRole(ctx, t.name) || (t.allowed && !t.allowed(ctx))) return false;
  if (g?.teamRole && ctx.role === 'coach' && coachAccountTools.includes(t.name)) return false;
  if (g && (g.userId !== ctx.userId || (g.tenantId !== ctx.tenantId && ctx.role !== 'hq' && !g.teamRole)))
    return false;
  if (
    g?.locationIds &&
    (!ctx.effectiveLocationIds?.some((id) => g.locationIds?.includes(id)) || networkTool(t.name))
  )
    return false;
  if ((g?.readOnly || g?.stopped) && t.kind === 'write') return false;
  if (
    g?.readOnly &&
    t.kind === 'control' &&
    !['connection_info', 'operation_status', 'operation_list'].includes(t.name)
  )
    return false;
  return !g?.capabilityGroups || !t.group || g.capabilityGroups.includes(t.group);
}
