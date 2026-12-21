import { randomUUID } from 'node:crypto';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { CANCELLATION_REASONS } from '@/lib/supabase/ownerQueries';
import { validateMemberEmailFormat } from '@/lib/emailFormat';
import type { AssistantContext } from './context';
import { ActionScopeError, type ActionProposal } from './actions';
import { frontDesk, id, obj, roles, str, ToolInputError, type AssistantTool } from './toolKit';
import { formatAt, zonedWallTimeToUtc } from './zonedTime';
import { hasPendingPause } from '@/lib/owner/membershipPause';

/**
 * Non-payment staff actions. Each tool checks the record belongs to the
 * caller's location, then returns a confirmation card for an existing portal
 * endpoint. Nothing changes until the person clicks Confirm, and the endpoint
 * re-checks sign-in and permissions. Payment actions (charges, refunds,
 * waivers, billing dates, enrollment, packs with a price) are deliberately
 * not offered.
 */

const owner = roles('owner');
const ownerOrAdmin = roles('owner', 'admin');
const fullName = (first?: string | null, last?: string | null) => [first, last].filter(Boolean).join(' ').trim() || 'Unnamed';
const one = <T,>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? value[0] : value) ?? null;

function tenantOf(ctx: AssistantContext): string {
  if (!ctx.tenantId) throw new ActionScopeError('This action needs a location account.');
  return ctx.tenantId;
}

function proposal(input: Omit<ActionProposal, 'id'>): ActionProposal {
  return { id: randomUUID(), ...input };
}

function bool(args: Record<string, unknown>, key: string, required = true): boolean | undefined {
  const value = args[key];
  if (value === undefined || value === null) {
    if (required) throw new ToolInputError(`${key} is required (true or false).`);
    return undefined;
  }
  if (typeof value !== 'boolean') throw new ToolInputError(`${key} must be true or false.`);
  return value;
}

function oneOf<T extends string>(args: Record<string, unknown>, key: string, options: readonly T[], required = true): T | undefined {
  const value = str(args, key, { required });
  if (value === undefined) return undefined;
  const match = options.find(option => option.toLowerCase() === value.toLowerCase());
  if (!match) throw new ToolInputError(`${key} must be one of: ${options.join(', ')}.`);
  return match;
}

function whole(args: Record<string, unknown>, key: string, min: number, max: number): number {
  const value = Number(args[key]);
  if (!Number.isInteger(value) || value < min || value > max) throw new ToolInputError(`${key} must be a whole number from ${min} to ${max}.`);
  return value;
}

async function loadKid(tenantId: string, kidId: string) {
  const { data, error } = await createServiceClient().from('kids')
    .select('id, first_name, last_name, competition_level, families!inner(id, tenant_id, parent_first_name, parent_last_name, parent_email)')
    .eq('id', kidId).eq('families.tenant_id', tenantId).maybeSingle();
  if (error) throw new Error(error.message);
  const family = one(data?.families as unknown as { id: string; parent_first_name?: string; parent_last_name?: string; parent_email?: string } | null);
  if (!data || !family) throw new ActionScopeError('That player was not found at your location.');
  return { kid: data, family, kidName: fullName(data.first_name, data.last_name), parentName: fullName(family.parent_first_name, family.parent_last_name) };
}

async function loadMembership(tenantId: string, membershipId: string) {
  const { data, error } = await createServiceClient().from('memberships')
    .select('id, kid_id, plan_name, plan_type, status, pause_start, pause_end, sessions_remaining, expires_at, cancellation_reason, exit_interview_requested, kids(first_name, last_name), families(parent_first_name, parent_last_name, parent_email)')
    .eq('id', membershipId).eq('tenant_id', tenantId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new ActionScopeError('That membership was not found at your location.');
  const kid = one(data.kids as unknown as { first_name?: string; last_name?: string } | null);
  const family = one(data.families as unknown as { parent_first_name?: string; parent_last_name?: string; parent_email?: string } | null);
  return { membership: data, family, kidName: fullName(kid?.first_name, kid?.last_name), parentName: fullName(family?.parent_first_name, family?.parent_last_name) };
}

async function loadLocation(tenantId: string, locationId: string) {
  const { data, error } = await createServiceClient().from('locations')
    .select('id, name, address, city, state, zip, phone, email, timezone')
    .eq('id', locationId).eq('tenant_id', tenantId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new ActionScopeError('That location was not found in your account.');
  return data;
}

const memberHref = (kidId?: string | null, membershipId?: string) => kidId ? `/owner/players/${kidId}${membershipId ? `?membership=${membershipId}` : ''}` : undefined;
const STAFF_SECTIONS = ['schedule', 'checkin', 'families', 'redemptions', 'playbook'] as const;
const SECTION_LABEL: Record<string, string> = { schedule: 'Schedule', checkin: 'Check-In', families: 'Families', redemptions: 'Redemptions', playbook: 'Training Playbook' };
const DEFAULT_ACCESS = { instructor: ['playbook'], staff: [...STAFF_SECTIONS] as string[] };
const ALERTS = ['preBillingReeval', 'anniversary', 'weeklyDigest', 'failedPayment', 'atRiskWeeklySummary'] as const;
const ALERT_LABEL: Record<string, string> = {
  preBillingReeval: 'Pre-billing re-evaluation reminders', anniversary: 'Membership anniversaries', weeklyDigest: 'Weekly digest',
  failedPayment: 'Failed payment alerts', atRiskWeeklySummary: 'At-risk weekly summary',
};

export const ACTION_TOOLS: AssistantTool[] = [
  // ── Read helpers the actions below need ──────────────────────────────────
  {
    name: 'get_settings',
    title: 'Location settings',
    description: 'Owner only: locations (ids, names, address, time zone), which portal sections staff and instructors can open, and which email alerts are on. Use before changing any of these.',
    kind: 'read',
    inputSchema: obj({}),
    allowed: owner,
    run: async ctx => {
      const tenantId = tenantOf(ctx);
      const db = createServiceClient();
      const [locations, tenant, config] = await Promise.all([
        db.from('locations').select('id, name, address, city, state, zip, timezone').eq('tenant_id', tenantId).order('name'),
        db.from('tenants').select('staff_access_config').eq('id', tenantId).maybeSingle(),
        db.from('tenant_config').select('notification_config').eq('tenant_id', tenantId).maybeSingle(),
      ]);
      const failed = locations.error ?? tenant.error ?? config.error;
      if (failed) throw new Error(failed.message);
      const access = (tenant.data?.staff_access_config ?? {}) as { instructor?: string[]; staff?: string[] };
      const alerts = (config.data?.notification_config ?? {}) as Record<string, boolean>;
      return {
        locations: (locations.data ?? []).map(l => ({ locationId: l.id, name: l.name, address: [l.address, l.city, l.state, l.zip].filter(Boolean).join(', '), timeZone: l.timezone })),
        staffAccess: {
          instructor: (Array.isArray(access.instructor) ? access.instructor : DEFAULT_ACCESS.instructor).map(key => SECTION_LABEL[key] ?? key),
          staff: (Array.isArray(access.staff) ? access.staff : DEFAULT_ACCESS.staff).map(key => SECTION_LABEL[key] ?? key),
          sectionKeys: STAFF_SECTIONS,
        },
        emailAlerts: Object.fromEntries(ALERTS.map(key => [key, alerts[key] !== false])),
        page: '/owner/settings',
      };
    },
  },
  {
    name: 'get_scheduling_setup',
    title: 'Scheduling setup',
    description: 'Per location: normal lesson and rental capacity, cages and what they are used for, and upcoming dated capacity overrides (with ids for removal).',
    kind: 'read',
    inputSchema: obj({}),
    allowed: ownerOrAdmin,
    run: async ctx => {
      const tenantId = tenantOf(ctx);
      const db = createServiceClient();
      const [locations, rules, cages, overrides] = await Promise.all([
        db.from('locations').select('id, name, timezone').eq('tenant_id', tenantId).order('name'),
        db.from('scheduling_location_rules').select('location_id, lesson_capacity, rental_capacity, capacity_source, approved_at').eq('tenant_id', tenantId),
        db.from('scheduling_resources').select('location_id, cage_number, purpose, is_active').eq('tenant_id', tenantId).order('cage_number'),
        db.from('scheduling_capacity_overrides').select('id, location_id, category, starts_at, ends_at, capacity, reason')
          .eq('tenant_id', tenantId).eq('is_active', true).gt('ends_at', new Date().toISOString()).order('starts_at').limit(100),
      ]);
      const failed = locations.error ?? rules.error ?? cages.error ?? overrides.error;
      if (failed) throw new Error(failed.message);
      return {
        locations: (locations.data ?? []).map(location => {
          const rule = (rules.data ?? []).find(r => r.location_id === location.id);
          const tz = location.timezone || 'America/Chicago';
          return {
            locationId: location.id, name: location.name, timeZone: tz,
            capacity: rule?.capacity_source === 'manual' && rule.approved_at ? { lessons: rule.lesson_capacity, rentals: rule.rental_capacity } : 'not configured',
            cages: (cages.data ?? []).filter(c => c.location_id === location.id).map(c => ({ cage: String(c.cage_number), usedFor: c.purpose, active: c.is_active })),
            overrides: (overrides.data ?? []).filter(o => o.location_id === location.id).map(o => ({
              overrideId: o.id, category: o.category, capacity: o.capacity, from: formatAt(o.starts_at, tz), to: formatAt(o.ends_at, tz), reason: o.reason,
            })),
          };
        }),
        page: `/${ctx.role}/schedule`,
      };
    },
  },

  // ── Front desk ───────────────────────────────────────────────────────────
  {
    name: 'propose_attendance',
    title: 'Propose: check in / no-show',
    description: 'Prepare a check-in, a no-show, or undoing a check-in (only within 5 minutes) for one booking (booking id from get_schedule). Lesson check-ins need the instructor who taught it: pass instructor (name); if unknown, call without it to get the list, then ask. Nothing changes until the person confirms.',
    kind: 'action',
    inputSchema: obj({ bookingId: { type: 'string' }, action: { type: 'string', enum: ['checkin', 'noshow', 'undo'] }, instructor: { type: 'string', description: 'Instructor name, for lesson check-ins.' } }, ['bookingId', 'action']),
    allowed: frontDesk,
    run: async (ctx, args) => {
      const tenantId = tenantOf(ctx);
      const action = oneOf(args, 'action', ['checkin', 'noshow', 'undo'] as const)!;
      const { data, error } = await createServiceClient().from('bookings')
        .select('id, location_id, scheduled_start, status, attended_at, kids(first_name, last_name), session_types(name, type_category), locations(timezone)')
        .eq('id', id(args, 'bookingId')).eq('tenant_id', tenantId).maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new ActionScopeError('That booking was not found at your location.');
      if (data.status === 'cancelled') throw new ActionScopeError('That booking is cancelled.');
      if (action === 'checkin' && data.attended_at) throw new ActionScopeError('That player is already checked in.');
      if (action !== 'undo' && !['pending', 'confirmed'].includes(data.status)) throw new ActionScopeError(`That booking is ${data.status}; only upcoming bookings can be checked in or marked as no-show.`);
      if (action === 'undo' && data.status !== 'completed') throw new ActionScopeError('That booking is not checked in, so there is nothing to undo.');
      const kid = one(data.kids as unknown as { first_name?: string; last_name?: string } | null);
      const type = one(data.session_types as unknown as { name?: string; type_category?: string } | null);
      let instructor: { id: string; name: string } | null = null;
      if (action === 'checkin' && type?.type_category !== 'cage') {
        const { data: list, error: listError } = await ctx.userClient.rpc('get_checkin_instructors', { p_location_id: data.location_id });
        if (listError) throw new Error(listError.message);
        const options = ((list ?? []) as { id: string; first_name: string; last_name: string | null }[]).map(c => ({ id: c.id, name: fullName(c.first_name, c.last_name) }));
        const wanted = str(args, 'instructor', { max: 120 })?.toLowerCase();
        const matches = wanted ? options.filter(c => c.name.toLowerCase().includes(wanted)) : [];
        if (matches.length !== 1) {
          throw new ToolInputError(`${wanted ? (matches.length ? 'More than one instructor matches.' : 'No instructor matches that name.') : 'Lesson check-ins need the instructor who taught it.'} Ask which one: ${options.map(c => c.name).join(', ') || 'no instructors are set up for this location'}.`);
        }
        instructor = matches[0];
      }
      const tz = one(data.locations as unknown as { timezone?: string } | null)?.timezone || 'America/Chicago';
      const label = { checkin: 'Check in', noshow: 'Mark no-show', undo: 'Undo check-in' }[action];
      return proposal({
        type: 'attendance', title: `${label}: ${fullName(kid?.first_name, kid?.last_name)}`,
        details: [
          { label: 'Player', value: fullName(kid?.first_name, kid?.last_name) },
          { label: 'Session', value: `${type?.name ?? 'Session'} · ${formatAt(data.scheduled_start, tz)}` },
          ...(instructor ? [{ label: 'Instructor', value: instructor.name }] : []),
          { label: 'Change', value: action === 'checkin' ? 'Mark attended (uses a session credit where the plan has them)' : action === 'noshow' ? 'Mark as no-show' : 'Reverse the check-in (allowed within 5 minutes)' },
        ],
        confirmLabel: label, endpoint: '/api/bookings/attendance', body: { booking_id: data.id, action, ...(instructor ? { actual_coach_id: instructor.id } : {}) },
        reviewHref: ctx.role === 'admin' ? '/admin/check-in' : `/${ctx.role}/schedule`,
      });
    },
  },

  // ── Members ──────────────────────────────────────────────────────────────
  {
    name: 'propose_resume_membership',
    title: 'Propose: resume a paused membership',
    description: 'Prepare resuming a paused membership, or cancelling a pause that is scheduled for a later date (membershipId from get_member_detail). Either way the membership ends up active with no pause dates. Nothing changes until the person confirms.',
    kind: 'action',
    inputSchema: obj({ membershipId: { type: 'string' } }, ['membershipId']),
    allowed: ownerOrAdmin,
    run: async (ctx, args) => {
      const { membership, kidName } = await loadMembership(tenantOf(ctx), id(args, 'membershipId'));
      const scheduled = hasPendingPause(membership);
      if (membership.status !== 'paused' && !scheduled) throw new ActionScopeError(`That membership is ${membership.status} and has no pause to resume or cancel.`);
      return proposal({
        type: 'resume_membership', title: scheduled ? 'Cancel scheduled pause' : 'Resume membership',
        details: [
          { label: 'Player', value: kidName },
          { label: 'Plan', value: membership.plan_name ?? 'Membership' },
          { label: 'Change', value: scheduled
            ? `Cancels the pause scheduled for ${membership.pause_start}${membership.pause_end ? ` to ${membership.pause_end}` : ''}; the membership stays active.`
            : 'Ends the pause now; the plan continues on its normal schedule.' },
        ],
        confirmLabel: 'Resume membership', endpoint: '/api/memberships/resume', body: { membership_id: membership.id },
        reviewHref: ctx.role === 'owner' ? memberHref(membership.kid_id, membership.id) : undefined,
      });
    },
  },
  {
    name: 'propose_update_member_details',
    title: 'Propose: update parent details or plan name',
    description: 'Prepare changes to a member’s parent name, email or phone, or the membership’s display name (membershipId from get_member_detail). Only pass fields the person asked to change.',
    kind: 'action',
    inputSchema: obj({
      membershipId: { type: 'string' }, parentFirstName: { type: 'string' }, parentLastName: { type: 'string' },
      parentEmail: { type: 'string' }, parentPhone: { type: 'string' }, planName: { type: 'string' },
    }, ['membershipId']),
    allowed: ownerOrAdmin,
    run: async (ctx, args) => {
      const { membership, kidName } = await loadMembership(tenantOf(ctx), id(args, 'membershipId'));
      const body: Record<string, string> = {};
      const details: { label: string; value: string }[] = [{ label: 'Player', value: kidName }];
      const fields: [string, string, string, number][] = [
        ['parentFirstName', 'parent_first_name', 'Parent first name', 80], ['parentLastName', 'parent_last_name', 'Parent last name', 80],
        ['parentEmail', 'parent_email', 'Parent email', 200], ['parentPhone', 'parent_phone', 'Parent phone', 40], ['planName', 'plan_name', 'Plan name', 120],
      ];
      for (const [arg, key, label, max] of fields) {
        const value = str(args, arg, { max });
        if (value === undefined) continue;
        if (key === 'parent_email') {
          const parsed = validateMemberEmailFormat(value);
          if (!parsed.ok) throw new ToolInputError(parsed.error);
        }
        body[key] = value; details.push({ label: `New ${label.toLowerCase()}`, value });
      }
      if (Object.keys(body).length === 0) throw new ToolInputError('Say which detail to change.');
      return proposal({
        type: 'update_member', title: `Update details for ${kidName}`, details,
        confirmLabel: 'Save changes', endpoint: `/api/owner/memberships/${membership.id}/update`, method: 'PATCH', body,
        reviewHref: ctx.role === 'owner' ? memberHref(membership.kid_id, membership.id) : undefined,
      });
    },
  },
  {
    name: 'propose_competition_level',
    title: 'Propose: set competition level',
    description: 'Prepare setting a player’s competition level: Rec, Travel, Both, or none to clear it (kidId from find_members).',
    kind: 'action',
    inputSchema: obj({ kidId: { type: 'string' }, level: { type: 'string', enum: ['Rec', 'Travel', 'Both', 'none'] } }, ['kidId', 'level']),
    allowed: owner,
    run: async (ctx, args) => {
      const level = oneOf(args, 'level', ['Rec', 'Travel', 'Both', 'none'] as const)!;
      const { kid, kidName } = await loadKid(tenantOf(ctx), id(args, 'kidId'));
      return proposal({
        type: 'competition_level', title: `Set competition level for ${kidName}`,
        details: [{ label: 'Player', value: kidName }, { label: 'Current', value: kid.competition_level ?? 'Not set' }, { label: 'New', value: level === 'none' ? 'Not set' : level }],
        confirmLabel: 'Save level', endpoint: '/api/owner/members/competition-level', body: { kidId: kid.id, level: level === 'none' ? null : level },
        reviewHref: memberHref(kid.id),
      });
    },
  },
  {
    name: 'propose_cancellation_reason',
    title: 'Propose: record why a member cancelled',
    description: `Prepare recording the cancellation reason on a membership. Reasons: ${CANCELLATION_REASONS.join(', ')}, or none to clear. competitorName only for Competitor.`,
    kind: 'action',
    inputSchema: obj({ membershipId: { type: 'string' }, reason: { type: 'string', enum: [...CANCELLATION_REASONS, 'none'] }, competitorName: { type: 'string' } }, ['membershipId', 'reason']),
    allowed: owner,
    run: async (ctx, args) => {
      const reason = oneOf(args, 'reason', [...CANCELLATION_REASONS, 'none'] as const)!;
      const competitorName = reason === 'Competitor' ? str(args, 'competitorName', { max: 120 }) : undefined;
      const { membership, kidName } = await loadMembership(tenantOf(ctx), id(args, 'membershipId'));
      return proposal({
        type: 'cancellation_reason', title: `Record cancellation reason for ${kidName}`,
        details: [
          { label: 'Player', value: kidName }, { label: 'Plan', value: `${membership.plan_name ?? 'Membership'} (${membership.status})` },
          { label: 'Reason', value: reason === 'none' ? 'Clear the reason' : reason }, ...(competitorName ? [{ label: 'Competitor', value: competitorName }] : []),
        ],
        confirmLabel: 'Save reason', endpoint: '/api/owner/cancellation-reason',
        body: { membershipId: membership.id, reason: reason === 'none' ? null : reason, competitorName: competitorName ?? null },
        reviewHref: '/owner/cancellations',
      });
    },
  },
  {
    name: 'propose_exit_interview',
    title: 'Propose: flag an exit interview',
    description: 'Prepare marking (or clearing) that a member asked for an exit interview before cancelling.',
    kind: 'action',
    inputSchema: obj({ membershipId: { type: 'string' }, requested: { type: 'boolean' } }, ['membershipId', 'requested']),
    allowed: owner,
    run: async (ctx, args) => {
      const requested = bool(args, 'requested')!;
      const { membership, kidName } = await loadMembership(tenantOf(ctx), id(args, 'membershipId'));
      return proposal({
        type: 'exit_interview', title: requested ? `Flag exit interview for ${kidName}` : `Clear exit interview flag for ${kidName}`,
        details: [{ label: 'Player', value: kidName }, { label: 'Plan', value: membership.plan_name ?? 'Membership' }, { label: 'Exit interview requested', value: requested ? 'Yes' : 'No' }],
        confirmLabel: 'Save', endpoint: '/api/owner/members/exit-interview', body: { membershipId: membership.id, field: 'exit_interview_requested', value: requested },
        reviewHref: memberHref(membership.kid_id, membership.id),
      });
    },
  },
  {
    name: 'propose_review_referral_tracking',
    title: 'Propose: track a review or referral ask',
    description: 'Prepare recording review/referral follow-up for a player: type "review" with field "asked" or "left"; type "referral" with field "asked" or "given"; value true or false.',
    kind: 'action',
    inputSchema: obj({ kidId: { type: 'string' }, type: { type: 'string', enum: ['review', 'referral'] }, field: { type: 'string', enum: ['asked', 'left', 'given'] }, value: { type: 'boolean' } }, ['kidId', 'type', 'field', 'value']),
    allowed: owner,
    run: async (ctx, args) => {
      const type = oneOf(args, 'type', ['review', 'referral'] as const)!;
      const field = oneOf(args, 'field', type === 'review' ? ['asked', 'left'] as const : ['asked', 'given'] as const)!;
      const value = bool(args, 'value')!;
      const { kid, kidName } = await loadKid(tenantOf(ctx), id(args, 'kidId'));
      const what = type === 'review' ? (field === 'asked' ? 'Asked for a review' : 'Left a review') : (field === 'asked' ? 'Asked for a referral' : 'Gave a referral');
      return proposal({
        type: 'engagement_tracking', title: `${what}: ${kidName}`,
        details: [{ label: 'Player', value: kidName }, { label: what, value: value ? 'Yes' : 'No' }],
        confirmLabel: 'Save', endpoint: '/api/owner/engagement-tracking', body: { kidId: kid.id, type, field, value },
        reviewHref: memberHref(kid.id),
      });
    },
  },
  {
    name: 'propose_reengagement_email',
    title: 'Propose: send a we-miss-you email',
    description: 'Prepare the standard re-engagement email to a player’s parent: offer "email" (we miss you) or "free_session" (free comeback session offer). Recipient comes from the member record.',
    kind: 'action',
    inputSchema: obj({ kidId: { type: 'string' }, offer: { type: 'string', enum: ['email', 'free_session'] } }, ['kidId', 'offer']),
    allowed: owner,
    run: async (ctx, args) => {
      const offer = oneOf(args, 'offer', ['email', 'free_session'] as const)!;
      const { family, kidName, parentName } = await loadKid(tenantOf(ctx), id(args, 'kidId'));
      if (!family.parent_email) throw new ActionScopeError('This family has no email address on file.');
      return proposal({
        type: 'reengagement_email', title: `Email ${parentName}`,
        details: [
          { label: 'To', value: `${parentName} <${family.parent_email}>` }, { label: 'About', value: kidName },
          { label: 'Email', value: offer === 'free_session' ? 'Free comeback session offer' : 'We miss you — let’s get back on track' },
        ],
        confirmLabel: 'Send email', endpoint: '/api/owner/send-reengagement',
        body: { parentName, parentEmail: family.parent_email, kidName, type: offer },
        reviewHref: '/owner/at-risk',
      });
    },
  },
  {
    name: 'propose_renewal_reminder',
    title: 'Propose: send a renewal reminder',
    description: 'Prepare the standard renewal reminder email for a session pack that is expiring or running low (membershipId from get_pack_followup or get_member_detail).',
    kind: 'action',
    inputSchema: obj({ membershipId: { type: 'string' } }, ['membershipId']),
    allowed: owner,
    run: async (ctx, args) => {
      const { membership, family, kidName, parentName } = await loadMembership(tenantOf(ctx), id(args, 'membershipId'));
      if (membership.sessions_remaining == null && !membership.expires_at) throw new ActionScopeError('Renewal reminders are for session packs that expire or run low; this plan has neither.');
      if (!family?.parent_email) throw new ActionScopeError('This family has no email address on file.');
      const expires = membership.expires_at ? new Date(membership.expires_at) : null;
      const expiresAtLabel = expires ? expires.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null;
      return proposal({
        type: 'renewal_reminder', title: `Renewal reminder to ${parentName}`,
        details: [
          { label: 'To', value: `${parentName} <${family.parent_email}>` }, { label: 'About', value: kidName },
          { label: 'Plan', value: membership.plan_name ?? 'Session pack' },
          { label: 'Mentions', value: [membership.sessions_remaining != null ? `${membership.sessions_remaining} sessions left` : null, expiresAtLabel ? `expires ${expiresAtLabel}` : null].filter(Boolean).join(', ') || 'Running low' },
        ],
        confirmLabel: 'Send reminder', endpoint: '/api/owner/send-renewal-reminder',
        body: { parentName, parentEmail: family.parent_email, kidName, planName: membership.plan_name ?? 'Session pack', sessionsRemaining: membership.sessions_remaining ?? null, expiresAtLabel },
        reviewHref: '/owner/expiring-packs',
      });
    },
  },

  // ── Team and settings ───────────────────────────────────────────────────
  {
    name: 'propose_invite_staff',
    title: 'Propose: invite a staff member',
    description: 'Prepare a portal invitation email for a new team member, as "staff" (front desk) or "instructor" (coach). Use the email address the person gave.',
    kind: 'action',
    inputSchema: obj({ email: { type: 'string' }, role: { type: 'string', enum: ['staff', 'instructor'] } }, ['email', 'role']),
    allowed: owner,
    run: async (ctx, args) => {
      tenantOf(ctx);
      const email = str(args, 'email', { required: true, max: 200 })!.toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new ToolInputError('That email address is not valid.');
      const role = oneOf(args, 'role', ['staff', 'instructor'] as const)!;
      return proposal({
        type: 'invite_staff', title: 'Invite a team member',
        details: [{ label: 'Email', value: email }, { label: 'Role', value: role === 'instructor' ? 'Instructor (coach)' : 'Staff (front desk)' }],
        confirmLabel: 'Send invite', endpoint: '/api/owner/settings/invite-staff', body: { email, role,locationId:ctx.effectiveLocationIds?.[0] }, reviewHref: '/owner/settings',
      });
    },
  },
  {
    name: 'propose_staff_access',
    title: 'Propose: change staff access',
    description: `Prepare changing which portal sections a preset can open. preset: "staff" or "instructor". add/remove: section keys from ${STAFF_SECTIONS.join(', ')}.`,
    kind: 'action',
    inputSchema: obj({
      preset: { type: 'string', enum: ['staff', 'instructor'] },
      add: { type: 'array', items: { type: 'string', enum: [...STAFF_SECTIONS] } },
      remove: { type: 'array', items: { type: 'string', enum: [...STAFF_SECTIONS] } },
    }, ['preset']),
    allowed: owner,
    run: async (ctx, args) => {
      const tenantId = tenantOf(ctx);
      const preset = oneOf(args, 'preset', ['staff', 'instructor'] as const)!;
      const keys = (key: string) => {
        const value = args[key];
        if (value === undefined) return [];
        if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !(STAFF_SECTIONS as readonly string[]).includes(item))) {
          throw new ToolInputError(`${key} must list section keys: ${STAFF_SECTIONS.join(', ')}.`);
        }
        return value as string[];
      };
      const add = keys('add'), remove = keys('remove');
      if (!add.length && !remove.length) throw new ToolInputError('Say which sections to add or remove.');
      const { data, error } = await createServiceClient().from('tenants').select('staff_access_config').eq('id', tenantId).maybeSingle();
      if (error) throw new Error(error.message);
      const raw = (data?.staff_access_config ?? {}) as { instructor?: string[]; staff?: string[] };
      const current = {
        instructor: Array.isArray(raw.instructor) ? raw.instructor : DEFAULT_ACCESS.instructor,
        staff: Array.isArray(raw.staff) ? raw.staff : DEFAULT_ACCESS.staff,
      };
      const next = { ...current, [preset]: STAFF_SECTIONS.filter(key => (current[preset].includes(key) || add.includes(key)) && !remove.includes(key)) };
      const names = (list: string[]) => list.map(key => SECTION_LABEL[key] ?? key).join(', ') || 'Nothing';
      return proposal({
        type: 'staff_access', title: `Change ${preset} access`,
        details: [{ label: 'Preset', value: preset === 'staff' ? 'Staff (front desk)' : 'Instructor (coach)' }, { label: 'Now', value: names(current[preset]) }, { label: 'After', value: names(next[preset]) }],
        confirmLabel: 'Save access', endpoint: '/api/owner/settings/staff-access', body: next, reviewHref: '/owner/settings',
      });
    },
  },
  {
    name: 'propose_email_alerts',
    title: 'Propose: turn email alerts on or off',
    description: `Prepare changing owner email alerts. changes: an object of alert key to true/false. Keys: ${ALERTS.join(', ')}.`,
    kind: 'action',
    inputSchema: obj({ changes: { type: 'object', properties: Object.fromEntries(ALERTS.map(key => [key, { type: 'boolean' }])), additionalProperties: false } }, ['changes']),
    allowed: owner,
    run: async (ctx, args) => {
      const tenantId = tenantOf(ctx);
      const changes = args.changes;
      if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new ToolInputError('changes must map alert keys to true or false.');
      const entries = Object.entries(changes as Record<string, unknown>);
      if (!entries.length || entries.some(([key, value]) => !(ALERTS as readonly string[]).includes(key) || typeof value !== 'boolean')) {
        throw new ToolInputError(`changes must map alert keys (${ALERTS.join(', ')}) to true or false.`);
      }
      const { data, error } = await createServiceClient().from('tenant_config').select('notification_config').eq('tenant_id', tenantId).maybeSingle();
      if (error) throw new Error(error.message);
      const current = (data?.notification_config ?? {}) as Record<string, boolean>;
      const next = Object.fromEntries(ALERTS.map(key => [key, key in (changes as object) ? (changes as Record<string, boolean>)[key] : current[key] !== false]));
      return proposal({
        type: 'email_alerts', title: 'Change email alerts',
        details: entries.map(([key, value]) => ({ label: ALERT_LABEL[key], value: value ? 'On' : 'Off' })),
        confirmLabel: 'Save alerts', endpoint: '/api/owner/settings/notifications', body: next, reviewHref: '/owner/settings',
      });
    },
  },
  {
    name: 'propose_update_location',
    title: 'Propose: update location details',
    description: 'Prepare changing a location’s name, address, city, state, zip, phone, email or time zone (locationId from get_settings). Only pass fields the person asked to change.',
    kind: 'action',
    inputSchema: obj({
      locationId: { type: 'string' }, name: { type: 'string' }, address: { type: 'string' }, city: { type: 'string' }, state: { type: 'string' },
      zip: { type: 'string' }, phone: { type: 'string' }, email: { type: 'string' }, timezone: { type: 'string', description: 'IANA name, e.g. America/Chicago' },
    }, ['locationId']),
    allowed: owner,
    run: async (ctx, args) => {
      const location = await loadLocation(tenantOf(ctx), id(args, 'locationId'));
      const keys = ['name', 'address', 'city', 'state', 'zip', 'phone', 'email', 'timezone'] as const;
      const changed: Record<string, string> = {};
      for (const key of keys) {
        const value = str(args, key, { max: 200 });
        if (value !== undefined) changed[key] = value;
      }
      if (!Object.keys(changed).length) throw new ToolInputError('Say which detail to change.');
      if (changed.email && !/^\S+@\S+\.\S+$/.test(changed.email)) throw new ToolInputError('That email address is not valid.');
      if (changed.timezone) {
        try { new Intl.DateTimeFormat('en-US', { timeZone: changed.timezone }); } catch { throw new ToolInputError('That time zone is not valid; use a name like America/Chicago.'); }
      }
      // The settings endpoint saves every field, so send the current values for the ones not being changed.
      const body = { locationId: location.id, ...Object.fromEntries(keys.map(key => [key, changed[key] ?? location[key] ?? ''])) };
      return proposal({
        type: 'update_location', title: `Update ${location.name}`,
        details: Object.entries(changed).map(([key, value]) => ({ label: `New ${key === 'timezone' ? 'time zone' : key}`, value })),
        confirmLabel: 'Save location', endpoint: '/api/owner/settings/location', body, reviewHref: '/owner/settings',
      });
    },
  },

  // ── Scheduling setup ────────────────────────────────────────────────────
  {
    name: 'propose_location_capacity',
    title: 'Propose: set normal booking capacity',
    description: 'Prepare setting how many lessons and cage rentals a location can run at the same time (locationId from get_scheduling_setup). Owner only.',
    kind: 'action',
    inputSchema: obj({ locationId: { type: 'string' }, lessonCapacity: { type: 'integer' }, rentalCapacity: { type: 'integer' } }, ['locationId', 'lessonCapacity', 'rentalCapacity']),
    allowed: owner,
    run: async (ctx, args) => {
      const location = await loadLocation(tenantOf(ctx), id(args, 'locationId'));
      const lessonCapacity = whole(args, 'lessonCapacity', 1, 500), rentalCapacity = whole(args, 'rentalCapacity', 1, 500);
      return proposal({
        type: 'location_capacity', title: `Set capacity for ${location.name}`,
        details: [{ label: 'Lessons at once', value: String(lessonCapacity) }, { label: 'Cage rentals at once', value: String(rentalCapacity) }],
        confirmLabel: 'Save capacity', endpoint: '/api/owner/scheduling',
        body: { kind: 'capacity', locationId: location.id, lessonCapacity, rentalCapacity }, reviewHref: '/owner/schedule',
      });
    },
  },
  {
    name: 'propose_cage',
    title: 'Propose: add or change a cage',
    description: 'Prepare adding a cage, changing what it is used for (instruction, rental or both), or retiring it (active=false). Needs a reason. Owner only.',
    kind: 'action',
    inputSchema: obj({
      locationId: { type: 'string' }, cage: { type: 'string', description: 'Cage identifier, e.g. "3"' },
      purpose: { type: 'string', enum: ['instruction', 'rental', 'both'] }, active: { type: 'boolean' }, reason: { type: 'string' },
    }, ['locationId', 'cage', 'purpose', 'reason']),
    allowed: owner,
    run: async (ctx, args) => {
      const location = await loadLocation(tenantOf(ctx), id(args, 'locationId'));
      const cage = String(args.cage ?? '').trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9 -]{0,39}$/.test(cage)) throw new ToolInputError('cage must be a short identifier like "3" or "Cage A".');
      const purpose = oneOf(args, 'purpose', ['instruction', 'rental', 'both'] as const)!;
      const active = bool(args, 'active', false) ?? true;
      const reason = str(args, 'reason', { required: true, max: 2000 })!;
      return proposal({
        type: 'cage', title: active ? `Set up cage ${cage} at ${location.name}` : `Retire cage ${cage} at ${location.name}`,
        details: [{ label: 'Cage', value: cage }, { label: 'Used for', value: purpose === 'both' ? 'Lessons and rentals' : purpose === 'rental' ? 'Rentals' : 'Lessons' }, { label: 'Active', value: active ? 'Yes' : 'No (retired)' }, { label: 'Reason', value: reason }],
        confirmLabel: 'Save cage', endpoint: '/api/owner/scheduling',
        body: { kind: 'resource', locationId: location.id, cage, purpose, active, reason }, reviewHref: '/owner/schedule',
      });
    },
  },
  {
    name: 'propose_capacity_override',
    title: 'Propose: change capacity for a time window',
    description: 'Prepare a dated capacity override, e.g. fewer lessons during an event. date/startTime/endTime are the location’s local time (YYYY-MM-DD, HH:MM). category: lesson or rental. Needs a reason.',
    kind: 'action',
    inputSchema: obj({
      locationId: { type: 'string' }, category: { type: 'string', enum: ['lesson', 'rental'] }, date: { type: 'string' },
      startTime: { type: 'string' }, endDate: { type: 'string', description: 'Optional; defaults to date' }, endTime: { type: 'string' },
      capacity: { type: 'integer' }, reason: { type: 'string' },
    }, ['locationId', 'category', 'date', 'startTime', 'endTime', 'capacity', 'reason']),
    allowed: ownerOrAdmin,
    run: async (ctx, args) => {
      const location = await loadLocation(tenantOf(ctx), id(args, 'locationId'));
      const category = oneOf(args, 'category', ['lesson', 'rental'] as const)!;
      const date = str(args, 'date', { required: true })!, endDate = str(args, 'endDate') ?? date;
      const startTime = str(args, 'startTime', { required: true })!, endTime = str(args, 'endTime', { required: true })!;
      if (![date, endDate].every(v => /^\d{4}-\d{2}-\d{2}$/.test(v)) || ![startTime, endTime].every(v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v))) {
        throw new ToolInputError('Use YYYY-MM-DD dates and HH:MM 24-hour times.');
      }
      const tz = location.timezone || 'America/Chicago';
      const start = zonedWallTimeToUtc(date, startTime, tz), end = zonedWallTimeToUtc(endDate, endTime, tz);
      if (end <= start) throw new ToolInputError('The end must be after the start.');
      if (end.getTime() <= Date.now()) throw new ToolInputError('That window has already ended.');
      const capacity = whole(args, 'capacity', 1, 500);
      const reason = str(args, 'reason', { required: true, max: 2000 })!;
      return proposal({
        type: 'capacity_override', title: `Change ${category} capacity at ${location.name}`,
        details: [{ label: 'From', value: formatAt(start, tz) }, { label: 'Until', value: formatAt(end, tz) }, { label: `${category === 'lesson' ? 'Lessons' : 'Rentals'} at once`, value: String(capacity) }, { label: 'Reason', value: reason }],
        confirmLabel: 'Save override', endpoint: '/api/owner/scheduling',
        body: { kind: 'override', locationId: location.id, category, start: start.toISOString(), end: end.toISOString(), capacity, reason },
        reviewHref: `/${ctx.role}/schedule`,
      });
    },
  },
  {
    name: 'propose_remove_capacity_override',
    title: 'Propose: remove a capacity override',
    description: 'Prepare removing an upcoming dated capacity override (overrideId from get_scheduling_setup). Needs a reason.',
    kind: 'action',
    inputSchema: obj({ overrideId: { type: 'string' }, reason: { type: 'string' } }, ['overrideId', 'reason']),
    allowed: ownerOrAdmin,
    run: async (ctx, args) => {
      const tenantId = tenantOf(ctx);
      const { data, error } = await createServiceClient().from('scheduling_capacity_overrides')
        .select('id, category, starts_at, ends_at, capacity, locations(name, timezone)')
        .eq('id', id(args, 'overrideId')).eq('tenant_id', tenantId).eq('is_active', true).maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new ActionScopeError('That override was not found or is no longer active.');
      const location = one(data.locations as unknown as { name?: string; timezone?: string } | null);
      const tz = location?.timezone || 'America/Chicago';
      const reason = str(args, 'reason', { required: true, max: 2000 })!;
      return proposal({
        type: 'remove_capacity_override', title: `Remove ${data.category} capacity override`,
        details: [{ label: 'Location', value: location?.name ?? 'Location' }, { label: 'Window', value: `${formatAt(data.starts_at, tz)} – ${formatAt(data.ends_at, tz)}` }, { label: 'Override', value: `${data.capacity} at once` }, { label: 'Reason', value: reason }],
        confirmLabel: 'Remove override', endpoint: '/api/owner/scheduling', body: { kind: 'remove_override', overrideId: data.id, reason },
        reviewHref: `/${ctx.role}/schedule`,
      });
    },
  },
];
