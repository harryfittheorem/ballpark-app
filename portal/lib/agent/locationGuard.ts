import { createServiceClient } from '@/lib/supabase/serviceClient';
import type { AssistantContext } from '@/lib/assistant/context';
import { AssistantAccessError, outside } from './accessContext';
import { networkTool, ranks } from './policy';
import { visible } from './requestScope';
import { assertReachable } from './unavailable';

const direct: Record<string, string> = {
  booking_id: 'bookings',
  order_id: 'pos_orders',
  camp_id: 'camp_events',
  event_id: 'camp_events',
  camp_event_id: 'camp_events',
  announcement_id: 'announcements',
  item_id: 'gm_checklist_items',
  rule_id: 'gm_checklist_rules',
  resource_id: 'scheduling_resources',
  override_id: 'scheduling_capacity_overrides',
  thread_id: 'crm_threads',
  workflow_id: 'crm_suite_records',
  run_id: 'crm_suite_records',
  opportunity_id: 'crm_sales_opportunities',
  contact_id: 'crm_sales_contacts',
  crm_contact_id: 'crm_sales_contacts',
  pipeline_id: 'crm_sales_pipelines',
  stage_id: 'crm_sales_stages',
  calendar_id: 'crm_lead_calendars',
  invite_id: 'staff_invites',
  tag_id: 'crm_suite_records',
};
const family: Record<string, string> = {
  membership_id: 'memberships',
  pack_id: 'memberships',
  transaction_id: 'payment_events',
  payment_id: 'payment_events',
  payment_event_id: 'payment_events',
  charge_id: 'scheduled_charges',
  assignment_id: 'assignments',
};
const globalRefs: Record<string, string> = {
  product_id: 'products',
  plan_id: 'membership_plans',
  waiver_id: 'waivers',
  promo_code_id: 'promo_codes',
  session_type_id: 'session_types',
  drill_video_id: 'videos',
  training_video_id: 'training_videos',
};
const globalTools = new Set(
  'product_create product_update promo_code_create promo_code_update membership_plan_change policy_settings_update facility_setting waiver_publish_version homework_rules_change training_video_change training_playbook_change staff_access email_alerts pack_assign coach_set_preset'.split(
    ' ',
  ),
);
const idKey = (name: string) =>
  name.startsWith('announcement_')
    ? 'announcement_id'
    : name.startsWith('crm_workflow_')
      ? 'workflow_id'
      : name === 'training_video_change'
        ? 'training_video_id'
        : name === 'membership_plan_change'
          ? 'plan_id'
          : name === 'scheduling_resource_save'
            ? 'resource_id'
            : 'id';
export function forbidden(connection?: AssistantAccessError['connection']): never {
  throw new AssistantAccessError(403, 'Your role or connection does not allow that.', undefined, connection);
}
export async function guard(
  ctx: AssistantContext,
  name: string,
  args: Record<string, unknown>,
  write: boolean,
) {
  if (!ctx.effectiveLocationIds?.length) outside();
  const db = createServiceClient();
  let sites = ctx.allowedLocations;
  const narrow = (ids: unknown[], tenant?: string) => {
    sites = sites.filter((s) => ids.includes(s.id) && (!tenant || tenant === s.tenantId));
    if (!sites.length) outside();
  };
  const tenantOnly = (tenant: string) => {
    if (!tenant) outside();
    narrow(ctx.effectiveLocationIds, tenant);
  };
  async function row(table: string, id: string, columns: string, key = 'id') {
    const { data, error } = await db.from(table).select(columns).eq(key, id).maybeSingle();
    assertReachable('location_guard', error);
    if (error || !data) outside();
    return data as unknown as Record<string, string>;
  }
  async function ref(k: string, id: string): Promise<void> {
    if (k === 'location_id') {
      narrow([id]);
      return;
    }
    if (k === 'tenant_id') {
      tenantOnly(id);
      return;
    }
    if (k === 'operation_id') {
      const op = await row(
        'agent_operations',
        id,
        'actor_user_id,grant_id,covered_location_ids,effective_role',
      );
      if (op.actor_user_id !== ctx.userId || !visible(op, { ctx, name, grant: ctx.grant, source: 'mcp' }))
        outside();
      return;
    }
    if (k === 'contact_id' && id.startsWith('thread:')) return ref('thread_id', id.slice(7));
    if (k === 'family_id') {
      const f = await row('families', id, 'tenant_id,primary_location_id');
      narrow([f.primary_location_id], f.tenant_id);
      return;
    }
    if (k === 'kid_id' || k === 'athlete_id') {
      await ref('family_id', (await row('kids', id, 'family_id')).family_id);
      if (ctx.role === 'coach' && ['coach_reply_parent', 'homework_assignment'].includes(name)) {
        const { data, error } = await db
          .from('bookings')
          .select('id')
          .eq('kid_id', id)
          .eq('coach_id', ctx.coachId)
          .eq('tenant_id', ctx.tenantId)
          .in(
            'location_id',
            sites.map((l) => l.id),
          )
          .neq('status', 'cancelled')
          .limit(1);
        assertReachable('location_guard', error);
        if (error || !data?.length) outside();
      }
      return;
    }
    if (k === 'coach_id' || k === 'actual_coach_id' || k === 'coach_user_id') {
      const c = await row(
        'coaches',
        id,
        'id,tenant_id,primary_location_id',
        k === 'coach_user_id' ? 'user_id' : 'id',
      );
      const { data, error } = await db.from('coach_locations').select('location_id').eq('coach_id', c.id);
      assertReachable('location_guard', error);
      if (error) outside();
      narrow([c.primary_location_id, ...data.map((l) => l.location_id)], c.tenant_id);
      return;
    }
    if (k === 'primary_location_id') {
      narrow([id]);
      return;
    }
    if (k === 'video_id') {
      const link = await row('player_videos', id, 'tenant_id,location_id,kid_id', 'video_id');
      narrow([link.location_id], link.tenant_id);
      await ref('kid_id', link.kid_id);
      return;
    }
    if (k === 'ad_account_id' && name === 'ad_account_link') {
      if (!ctx.network) {
        const link = await row('marketing_ad_account_links', id, 'location_id', 'ad_account_id');
        narrow([link.location_id]);
      }
      return;
    }
    if (k === 'staff_id' || k === 'owner_id') {
      const { data, error } = await db
        .from('staff_locations')
        .select('location_id,tenant_id')
        .eq('user_id', id);
      assertReachable('location_guard', error);
      if (error) outside();
      narrow(
        data
          .filter((l) => sites.some((s) => s.tenantId === l.tenant_id && s.id === l.location_id))
          .map((l) => l.location_id),
      );
      return;
    }
    if (Object.hasOwn(family, k)) {
      const payment = family[k] === 'payment_events';
      const r = await row(
        family[k],
        id,
        'tenant_id,family_id' +
          (payment ? ',pos_order_id,membership_id' : k === 'assignment_id' ? ',coach_user_id,kid_id' : ''),
      );
      tenantOnly(r.tenant_id);
      if (r.family_id) await ref('family_id', r.family_id);
      if (r.pos_order_id) await ref('order_id', r.pos_order_id);
      if (r.membership_id) await ref('membership_id', r.membership_id);
      if (!r.family_id && !r.pos_order_id && !r.membership_id) outside();
      if (k === 'assignment_id') {
        if (ctx.role === 'coach' && r.coach_user_id !== ctx.userId) outside();
        await ref('kid_id', r.kid_id);
      }
      return;
    }
    if (Object.hasOwn(globalRefs, k)) {
      tenantOnly((await row(globalRefs[k], id, 'tenant_id')).tenant_id);
      return;
    }
    if (Object.hasOwn(direct, k)) {
      const r = await row(
        direct[k],
        id,
        (direct[k].startsWith('crm_sales_') ? '' : 'tenant_id,') +
          'location_id' +
          (k === 'booking_id' ? ',kid_id' : ''),
      );
      if (!r.location_id && k === 'announcement_id' && ctx.tenantWide && r.tenant_id === ctx.tenantId) return;
      narrow([r.location_id], r.tenant_id);
      if (r.kid_id) await ref('kid_id', r.kid_id);
      return;
    }
    if (k === 'payment_intent_id' && name === 'pos_confirm_sale' && args.order_id) {
      const order = await row('pos_orders', String(args.order_id), 'stripe_payment_intent_id');
      if (id !== order.stripe_payment_intent_id) outside();
      return;
    }
    if (
      (k === 'source_id' && name === 'crm_create_opportunity') ||
      (k === 'user_id' && name === 'hq_team_update' && ctx.network)
    )
      return;
    outside();
  }
  async function walk(value: unknown, depth = 0): Promise<void> {
    if (depth > 15) outside();
    if (!value || typeof value !== 'object') return;
    for (const [raw, v] of Object.entries(value)) {
      if (v == null) continue;
      let key = raw.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
      if (key === 'id' && depth >= 2 && name === 'crm_workflow_save') continue; // step-local identifier
      if (key === 'id') key = idKey(name);
      if (key.endsWith('_ids')) {
        if (!Array.isArray(v) || !v.length) outside();
        for (const id of v) {
          if (typeof id !== 'string') outside();
          await ref(key.slice(0, -1), id);
        }
      } else if (key === 'id' || key.endsWith('_id')) {
        if (typeof v !== 'string' || !v) outside();
        await ref(key, v);
      } else await walk(v, depth + 1);
    }
  }
  for (const id of [args.location_id, args.locationId]) if (id != null) narrow([id]);
  await walk(args);
  if (args.location_filter && args.location_filter !== 'all') narrow([args.location_filter]);
  if (name === 'followup_bulk_email') {
    if (!Array.isArray(args.recipients) || !args.recipients.length) outside();
    for (const recipient of args.recipients) {
      if (typeof recipient?.parentEmail !== 'string') outside();
      const family = await row(
        'families',
        recipient.parentEmail.trim().toLowerCase(),
        'tenant_id,primary_location_id',
        'parent_email',
      );
      narrow([family.primary_location_id], family.tenant_id);
    }
  }
  if (name === 'reward_fulfill') {
    const order = await row(
      'orders',
      String(args.code ?? '')
        .trim()
        .toUpperCase(),
      'tenant_id,family_id',
      'redemption_code',
    );
    tenantOnly(order.tenant_id);
    await ref('family_id', order.family_id);
  }
  if (name === 'crm_lead_booking') {
    const slug = (args.fields as { slug?: string })?.slug;
    if (typeof slug !== 'string') outside();
    const calendar = await row('crm_lead_calendars', slug, 'tenant_id,location_id', 'slug');
    narrow([calendar.location_id], calendar.tenant_id);
  }
  if (name === 'training_playbook' && !ctx.tenantWide && !ctx.network) outside();
  if (name === 'crm_action' || name === 'crm_command') {
    const sub = args.command ?? args.fields;
    if (
      /send|reply|message|email|sms/i.test(JSON.stringify(sub)) &&
      ctx.grant?.capabilityGroups &&
      !ctx.grant.capabilityGroups.includes('messaging')
    )
      forbidden();
  }
  if (name === 'crm_area' && (args.query as Record<string, unknown>)?.preview !== undefined) forbidden();
  if (name === 'coach_add' && !args.primary_location_id && sites.length === 1)
    args.primary_location_id = sites[0].id;
  if (
    name.includes('checklist') &&
    ((args.fields as Record<string, unknown>)?.scope === 'hq' || args.scope === 'hq') &&
    !ctx.network
  )
    forbidden();
  if (name === 'followup_email_queue' && !ctx.tenantWide && !ctx.network) outside();
  if (name === 'pack_update' && args.action === 'refund' && ranks[ctx.effectiveRole] < 3) forbidden();
  if (name === 'checklist' && args.rules && ranks[ctx.effectiveRole] < 2) forbidden();
  if (name === 'emergency_stop' && args.scope === 'all' && ctx.grant?.locationIds !== null) forbidden();
  if (
    (args.scope === 'hq' ||
      args.scope === 'network' ||
      args.locked ||
      (args.fields as { locked?: boolean })?.locked) &&
    !ctx.network
  )
    forbidden();
  if (name === 'ad_account_link' && args.allow_shared && !ctx.network) forbidden();
  if (
    globalTools.has(name) &&
    !ctx.tenantWide &&
    (!ctx.network || new Set(sites.map((l) => l.tenantId)).size !== 1)
  )
    outside();
  if (write && !networkTool(name) && sites.length !== 1)
    throw new AssistantAccessError(403, 'Choose one assigned location.', 'location_scope_denied');
  return sites;
}
