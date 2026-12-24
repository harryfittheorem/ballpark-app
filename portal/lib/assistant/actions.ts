import { execution } from '@/lib/agent/requestScope';
import { randomUUID } from 'node:crypto';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import type { AssistantContext } from './context';
import { formatAt, todayAt, weeklyStartsAt } from './zonedTime';
import type { CallAssistantContext } from './callTools';
import { checkPauseRequest, pauseToday, PauseRuleError } from '@/lib/owner/membershipPause';

/**
 * Actions the assistant may suggest. Each maps to an existing portal endpoint,
 * which runs its own sign-in and permission checks when the person confirms.
 * The assistant itself never changes or sends anything.
 */
export type ActionRequest =
  | { type: 'cancel_booking'; bookingId: string; reason?: string; cancelledBy?: 'gym' | 'member' }
  | { type: 'member_email'; kidId: string; subject: string; message: string }
  | { type: 'pause_membership'; membershipId: string; startDate: string; resumeDate?: string; reason?: string }
  | { type: 'create_booking'; kidId: string; sessionTypeId: string; date?: string; time?: string; weeks: number; walkIn: boolean; cage?: string; notes?: string };

export interface ActionProposal {
  id: string;
  type: string;
  title: string;
  /** Plain lines shown in the confirmation card. */
  details: { label: string; value: string }[];
  confirmLabel: string;
  endpoint: string;
  /** Defaults to POST. */
  method?: 'POST' | 'PATCH';
  body: Record<string, unknown>;
  /** Optional page to review the record before confirming. */
  reviewHref?: string;
}

export class ActionScopeError extends Error {}

const name = (first?: string | null, last?: string | null) => [first, last].filter(Boolean).join(' ').trim() || 'Unnamed';
const when = (iso: string) => new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

type CallBookingRequest = {type:'call_booking';calendarId:string;startsAt:string};
export function proposeAction(ctx: AssistantContext, request: ActionRequest): Promise<ActionProposal>;
export function proposeAction(ctx: CallAssistantContext, request: CallBookingRequest): Promise<ActionProposal>;
export async function proposeAction(ctx: AssistantContext | CallAssistantContext, request: ActionRequest | CallBookingRequest): Promise<ActionProposal> {
  if ('kind' in ctx && ctx.kind==='supervised_call') {
    const input=request as CallBookingRequest;
    const value=await ctx.run('propose_call_booking',{calendar_id:input.calendarId,starts_at:input.startsAt}) as Record<string,any>;
    if(!value.proposal_id||!value.payload_hash)throw new ActionScopeError(String(value.needs||value.message||'No current appointment proposal is available.'));
    return {id:String(value.proposal_id),type:'call_booking',title:'Review this exact call appointment',
      details:Object.entries(value.details||{}).map(([label,v])=>({label,value:String(v)})),confirmLabel:'Confirm booking',
      endpoint:'/api/crm/calls/confirm',body:{location_id:ctx.locationId,call_id:ctx.callId,epoch:ctx.epoch,
        proposal_id:value.proposal_id,payload_hash:value.payload_hash,review_version:value.review_version,
        key:value.proposal_id,preview:ctx.isolated}};
  }
  return proposePortalAction(ctx as AssistantContext,request as ActionRequest);
}
async function proposePortalAction(ctx: AssistantContext, request: ActionRequest): Promise<ActionProposal> {
  const tenantId = ctx.tenantId;
  if (!tenantId) throw new ActionScopeError('This action needs a location account.');
  const db = createServiceClient();

  if (request.type === 'cancel_booking') {
    if (!execution.getStore() && ctx.role !== 'owner' && ctx.role !== 'admin') throw new ActionScopeError('Only owners and admins can cancel bookings.');
    const { data } = await db.from('bookings')
      .select('id, scheduled_start, status, kids(first_name, last_name), session_types(name)')
      .eq('id', request.bookingId).eq('tenant_id', tenantId).maybeSingle();
    if (!data) throw new ActionScopeError('That booking was not found at your location.');
    if (data.status === 'cancelled') throw new ActionScopeError('That booking is already cancelled.');
    const kid = data.kids as unknown as { first_name?: string; last_name?: string } | null;
    const type = data.session_types as unknown as { name?: string } | null;
    return {
      id: randomUUID(), type: request.type, title: 'Cancel booking',
      details: [
        { label: 'Player', value: name(kid?.first_name, kid?.last_name) },
        { label: 'Session', value: `${type?.name ?? 'Session'} · ${when(data.scheduled_start)}` },
        { label: 'Session credit', value: request.cancelledBy === 'gym' ? 'Returned: the gym is cancelling.' : 'Member’s request: returned only before the cancellation cut-off.' },
        ...(request.reason ? [{ label: 'Reason', value: request.reason }] : []),
      ],
      confirmLabel: 'Cancel booking', endpoint: '/api/bookings/cancel',
      body: { booking_id: data.id, reason: request.reason ?? 'Cancelled by staff via assistant', cancelled_by: request.cancelledBy ?? 'member' },
      reviewHref: `/${ctx.role}/schedule`,
    };
  }

  if (request.type === 'member_email') {
    if (!execution.getStore() && ctx.role !== 'owner' && ctx.role !== 'admin') throw new ActionScopeError('Only owners and admins can email parents.');
    const { data } = await db.from('kids')
      .select('id, first_name, last_name, families!inner(tenant_id, parent_first_name, parent_last_name, parent_email)')
      .eq('id', request.kidId).eq('families.tenant_id', tenantId).maybeSingle();
    const family = data?.families as unknown as { parent_first_name?: string; parent_last_name?: string; parent_email?: string } | null;
    if (!data || !family) throw new ActionScopeError('That player was not found at your location.');
    if (!family.parent_email) throw new ActionScopeError('This family has no email address on file.');
    const kidName = name(data.first_name, data.last_name);
    const parentName = name(family.parent_first_name, family.parent_last_name);
    return {
      id: randomUUID(), type: request.type, title: `Email ${parentName}`,
      details: [
        { label: 'To', value: `${parentName} <${family.parent_email}>` },
        { label: 'About', value: kidName },
        { label: 'Subject', value: request.subject },
        { label: 'Message', value: request.message },
      ],
      confirmLabel: 'Send email', endpoint: '/api/owner/members/message',
      body: { parentEmail: family.parent_email, parentName, kidName, subject: request.subject, message: request.message },
      reviewHref: ctx.role === 'owner' ? `/owner/players/${data.id}` : undefined,
    };
  }

  if (request.type === 'create_booking') return proposeBooking(ctx, tenantId, request);

  if (!execution.getStore() && ctx.role !== 'owner') throw new ActionScopeError('Only owners can pause memberships.');
  const { data } = await db.from('memberships')
    .select('id, plan_name, status, kid_id, pause_start, pause_end, kids(first_name, last_name)')
    .eq('id', request.membershipId).eq('tenant_id', tenantId).maybeSingle();
  if (!data) throw new ActionScopeError('That membership was not found at your location.');
  let kind: 'immediate' | 'scheduled';
  try {
    kind = checkPauseRequest(data, request.startDate, request.resumeDate ?? null, pauseToday());
  } catch (error) {
    if (error instanceof PauseRuleError) throw new ActionScopeError(error.message);
    throw error;
  }
  const kid = data.kids as unknown as { first_name?: string; last_name?: string } | null;
  return {
    id: randomUUID(), type: request.type, title: kind === 'scheduled' ? 'Schedule membership pause' : 'Pause membership now',
    details: [
      { label: 'Player', value: name(kid?.first_name, kid?.last_name) },
      { label: 'Plan', value: `${data.plan_name ?? 'Membership'} (currently ${data.status})` },
      { label: 'Takes effect', value: kind === 'scheduled' ? `${request.startDate}; the membership stays active until then` : `Immediately (${request.startDate})` },
      { label: 'Expected resume', value: request.resumeDate ?? 'Not set' },
      ...(request.reason ? [{ label: 'Reason', value: request.reason }] : []),
    ],
    confirmLabel: 'Pause membership', endpoint: '/api/owner/memberships/pause',
    body: { membershipId: data.id, pauseStartDate: request.startDate, expectedResumeDate: request.resumeDate, reason: request.reason },
    reviewHref: data.kid_id ? `/owner/players/${data.kid_id}?membership=${data.id}` : undefined,
  };
}

/**
 * Same checks as the New Booking form: the athlete's family location, an
 * active lesson or cage-rental type, manual capacity, and a configured cage.
 * The booking endpoint and database re-check everything when confirmed.
 */
async function proposeBooking(ctx: AssistantContext, tenantId: string, request: Extract<ActionRequest, { type: 'create_booking' }>): Promise<ActionProposal> {
  if (!execution.getStore() && ctx.role !== 'owner' && ctx.role !== 'admin') throw new ActionScopeError('Only owners and admins can create bookings.');
  const db = createServiceClient();
  const { data: kid, error: kidError } = await db.from('kids')
    .select('id, first_name, last_name, families!inner(tenant_id, primary_location_id)')
    .eq('id', request.kidId).eq('families.tenant_id', tenantId).maybeSingle();
  if (kidError) throw new Error(kidError.message);
  const family = (Array.isArray(kid?.families) ? kid.families[0] : kid?.families) as { primary_location_id?: string | null } | undefined;
  if (!kid || !family) throw new ActionScopeError('That player was not found at your location.');
  if (!family.primary_location_id) throw new ActionScopeError('This player’s family has no home location yet, so they cannot be booked. Assign one on the player’s profile first.');
  const locationId = family.primary_location_id;

  const [location, type, rule, resources, permitted] = await Promise.all([
    db.from('locations').select('id, name, timezone').eq('id', locationId).eq('tenant_id', tenantId).maybeSingle(),
    db.from('session_types').select('id, name, type_category, duration_minutes').eq('id', request.sessionTypeId).eq('tenant_id', tenantId).eq('is_active', true).maybeSingle(),
    db.from('scheduling_location_rules').select('lesson_capacity, rental_capacity, capacity_source, approved_at').eq('tenant_id', tenantId).eq('location_id', locationId).maybeSingle(),
    db.from('scheduling_resources').select('cage_number, purpose').eq('tenant_id', tenantId).eq('location_id', locationId).eq('is_active', true),
    execution.getStore()?Promise.resolve({data:ctx.effectiveLocationIds.includes(locationId),error:null}):ctx.userClient.rpc('can_manage_booking_location', { p_tenant_id: tenantId, p_location_id: locationId }),
  ]);
  const failed = location.error ?? type.error ?? rule.error ?? resources.error;
  if (failed) throw new Error(failed.message);
  if (permitted.error || permitted.data !== true) throw new ActionScopeError('You are not allowed to book at this player’s location.');
  if (!location.data) throw new ActionScopeError('This player’s location was not found.');
  if (!type.data || !['private', 'cage'].includes(type.data.type_category)) {
    throw new ActionScopeError('Pick an active hitting-lesson or cage-rental session type (use get_booking_options). Camps and events are booked from their own pages.');
  }
  const isCage = type.data.type_category === 'cage';
  const capacity = rule.data;
  if (!capacity || capacity.capacity_source !== 'manual' || !capacity.approved_at || (isCage ? capacity.rental_capacity : capacity.lesson_capacity) == null) {
    throw new ActionScopeError(`Capacity is not configured for ${location.data.name} yet, so nothing can be booked there. Fix (owner): propose_location_capacity with locationId ${locationId} (ask how many lessons and cage rentals can run at once), then retry this booking.`);
  }
  const purpose = isCage ? 'rental' : 'instruction';
  const cages = (resources.data ?? []).filter(r => r.purpose === 'both' || r.purpose === purpose).map(r => String(r.cage_number));
  const cageFix = `Fix (owner): propose_cage with locationId ${locationId}, purpose "${isCage ? 'rental' : 'instruction'}" or "both" (ask which cage number to set up), then retry this booking.`;
  if (isCage && !cages.length) throw new ActionScopeError(`${location.data.name} has no cages set up for rentals. ${cageFix}`);
  if (isCage && !request.cage) throw new ActionScopeError(`Cage rentals need a cage. Available: ${cages.join(', ')}. Ask which one.`);
  if (request.cage && !cages.includes(request.cage)) throw new ActionScopeError(`Cage ${request.cage} is not available for this session type. Available: ${cages.length ? cages.join(', ') : 'none'}. ${cages.length ? 'Ask which one, or ' : ''}${cageFix}`);

  const timeZone = location.data.timezone || 'America/Chicago';
  const kidName = name(kid.first_name, kid.last_name);
  const typeLabel = `${isCage ? 'Cage rental' : 'Hitting lesson'} · ${type.data.name} (${type.data.duration_minutes} min)`;
  const common = {
    kid_id: kid.id, location_id: locationId, session_type_id: type.data.id,
    cage_number: request.cage ?? null, notes: request.notes ?? null, request_id: randomUUID(),
  };
  const baseDetails = [
    { label: 'Player', value: kidName },
    { label: 'Session', value: typeLabel },
    { label: 'Location', value: location.data.name },
    { label: 'Cage', value: request.cage ? `Cage ${request.cage}` : 'Unassigned' },
  ];
  const tail = request.notes ? [{ label: 'Notes', value: request.notes }] : [];

  if (request.walkIn) {
    return {
      id: randomUUID(), type: request.type, title: `Walk-in for ${kidName}`,
      details: [...baseDetails, { label: 'When', value: 'Starting now (walk-in)' }, ...tail],
      confirmLabel: 'Book walk-in', endpoint: '/api/owner/bookings/create',
      body: { ...common, walk_in: true }, reviewHref: `/${ctx.role}/schedule`,
    };
  }

  if (!request.date || !request.time) throw new ActionScopeError('Which date and time? Ask the person before preparing the booking.');
  if (request.date < todayAt(timeZone)) throw new ActionScopeError('That date is in the past.');
  const starts = weeklyStartsAt(request.date, request.time, timeZone, request.weeks);
  if (starts[0].getTime() <= Date.now()) throw new ActionScopeError('That time has already passed. Choose a future time.');
  const minutes = type.data.duration_minutes * 60_000;
  const recurring = request.weeks > 1;
  const whenLabel = recurring
    ? `${request.weeks} weekly sessions, ${formatAt(starts[0], timeZone)} to ${formatAt(starts[starts.length - 1], timeZone)}`
    : formatAt(starts[0], timeZone);
  return {
    id: randomUUID(), type: request.type, title: recurring ? `Book ${request.weeks} weekly sessions for ${kidName}` : `Book ${kidName}`,
    details: [...baseDetails, { label: 'When', value: whenLabel }, ...tail],
    confirmLabel: recurring ? `Book ${request.weeks} sessions` : 'Book session',
    endpoint: recurring ? '/api/owner/bookings/series' : '/api/owner/bookings/create',
    body: recurring
      ? { ...common, scheduled_starts: starts.map(start => start.toISOString()) }
      : { ...common, walk_in: false, scheduled_start: starts[0].toISOString(), scheduled_end: new Date(starts[0].getTime() + minutes).toISOString() },
    reviewHref: `/${ctx.role}/schedule`,
  };
}

export interface ChecklistProposalInput {
  kind: 'save_rule' | 'toggle_rule' | 'regenerate' | 'set_item';
  title: string;
  details: { label: string; value: string }[];
  confirmLabel: string;
  endpoint: string;
  body: Record<string, unknown>;
  reviewHref?: string;
}

/** Confirmation card for a checklist change. The endpoint re-checks the signed-in role. */
export function checklistProposal(input: ChecklistProposalInput): ActionProposal {
  return {
    id: randomUUID(),
    type: input.kind,
    title: input.title,
    details: input.details,
    confirmLabel: input.confirmLabel,
    endpoint: input.endpoint,
    body: input.body,
    reviewHref: input.reviewHref,
  };
}
