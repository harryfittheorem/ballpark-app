import { allowedRole } from '@/lib/agent/policy';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import {
  getAtRiskMembers, getExpiringPacks, getFailedPayments, getLowBalancePacks, getMemberDetail, getMissingInAction,
  getMonthlyRevenue, getOwnerKPIs, getOwnerScheduleData, getRevenueTransactions, getStaffFamilyDirectory, getTodayAtAGlanceData,
  type OwnerMember,
} from '@/lib/supabase/ownerQueries';
import { getHQLocationRevenue, getHQLocations, getHQNetworkKPIs } from '@/lib/supabase/hqQueries';
import { getScopedPlayer } from '@/lib/supabase/playerProfile';
import { playerHref } from '@/lib/playerLinks';
import { fuzzyScore } from '@/components/navigation/commandSearch';
import { featuresFor } from './catalogue';
import { hasPendingPause, pauseToday } from '@/lib/owner/membershipPause';
import { parseIsoDate } from '@/lib/owner/membershipLifecycle';
import type { AssistantContext } from './context';
import { ActionScopeError, proposeAction, type ActionProposal } from './actions';

import { day, frontDesk, id, obj, roles, str, ToolInputError, type AssistantTool } from './toolKit';
import { ACTION_TOOLS } from './actionTools';
import { CHECKLIST_TOOLS } from './checklistTools';
import { CALL_TOOLS, callScopedTool, type CallAssistantContext, type CallAssistantTool } from './callTools';

/** Owner pages read with the service client, always filtered to the verified tenant. */
function ownerClient(): SupabaseClient { return createServiceClient(); }
function tenant(ctx: AssistantContext): string {
  if (!ctx.tenantId) throw new ToolInputError('This tool needs a location account.');
  return ctx.tenantId;
}

/** Contact details are never needed to answer questions; keep them out of model context. */
const PRIVATE_KEY = /email|phone|card_?last4|cardLast4|stripe|token/i;
export function compact(value: unknown, depth = 0): unknown {
  if (Array.isArray(value)) {
    const items = value.slice(0, 25).map(item => compact(item, depth + 1));
    return value.length > 25 ? { items, total: value.length, note: `showing first 25 of ${value.length}` } : items;
  }
  if (value && typeof value === 'object') {
    if (depth > 5) return '[nested]';
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([key, v]) => !PRIVATE_KEY.test(key) && v !== undefined)
      .map(([key, v]) => [key, compact(v, depth + 1)]));
  }
  if (typeof value === 'string' && value.length > 400) return `${value.slice(0, 400)}…`;
  return value;
}

function memberSummary(member: OwnerMember) {
  return {
    player: member.name, kidId: member.kidId, membershipId: member.id, parent: member.parent, program: member.program,
    status: member.status, churnRisk: member.churnRisk, engagementScore: member.engagementScore,
    profile: playerHref({ kidId: member.kidId, membershipId: member.id }),
  };
}

/** Plain pause state for the agent: an active membership can carry a pause scheduled for later. */
export function describePause(status: string, pauseStart: string | null, pauseEnd: string | null) {
  if (status === 'paused') return { state: 'paused', startDate: pauseStart, resumeDate: pauseEnd, note: 'Paused now; resume_membership ends the pause.' };
  // The detail view reports risky active members as 'at-risk'; both are active memberships.
  if (hasPendingPause({ status: status === 'at-risk' ? 'active' : status, pause_start: pauseStart })) {
    return { state: 'scheduled', startDate: pauseStart, resumeDate: pauseEnd, note: `Active until ${pauseStart}, then pauses automatically; resume_membership cancels the scheduled pause.` };
  }
  return { state: 'none' };
}

export const ASSISTANT_TOOLS: AssistantTool[] = [
  {
    name: 'list_features',
    title: 'Portal features',
    description: 'List the portal pages and features this person can open, with what each one is for. Use it for "where/how do I…" questions and to find links.',
    kind: 'read',
    inputSchema: obj({ query: { type: 'string', description: 'Optional words to filter by, e.g. "refund" or "coach hours".' } }),
    allowed: () => true,
    run: async (ctx, args) => {
      const query = str(args, 'query', { max: 120 }) ?? '';
      const all = featuresFor(ctx);
      const hits = query ? all.filter(item => fuzzyScore(query, `${item.label} ${item.section} ${item.about ?? ''}`) >= 600 || fuzzyScore(query, item.label) > 0) : all;
      return { features: hits.length ? hits : all };
    },
  },
  {
    name: 'find_members',
    title: 'Find members',
    description: 'Find players and parents by name within the authorized locations. Returns ids needed by other tools.',
    kind: 'read',
    inputSchema: obj({ name: { type: 'string', description: 'Player or parent name (part of it is fine).' } }, ['name']),
    allowed: frontDesk,
    run: async (ctx, args) => {
      const name = str(args, 'name', { required: true, max: 80 })!.toLowerCase();
      const tenantId = tenant(ctx);
      const client = ownerClient();
      const families = await getStaffFamilyDirectory(client, tenantId,ctx.effectiveLocationIds);
      const matches = families.flatMap(family => family.kids.map(kid => ({ family, kid })))
        .filter(({ family, kid }) => `${kid.firstName} ${kid.lastName} ${family.parentFirstName} ${family.parentLastName}`.toLowerCase().includes(name))
        .slice(0, 15)
        .map(({ family, kid }) => ({
          player: `${kid.firstName} ${kid.lastName}`.trim(), kidId: kid.id, ageGroup: kid.ageGroup,
          parent: `${family.parentFirstName ?? ''} ${family.parentLastName ?? ''}`.trim(), lastSession: family.lastSessionDate,
          profile: ctx.role === 'owner' ? playerHref({ kidId: kid.id }) : `/${ctx.role}/agents/member?kid=${kid.id}`,
        }));
      return { matches, count: matches.length };
    },
  },
  {
    name: 'get_member_detail',
    title: 'Member detail',
    description: 'Membership, billing, attendance and package details for one player (owner only). Needs kidId from find_members.',
    kind: 'read',
    inputSchema: obj({ kidId: { type: 'string' } }, ['kidId']),
    allowed: roles('owner'),
    run: async (ctx, args) => {
      const kidId = id(args, 'kidId');
      const tenantId = tenant(ctx);
      const player = await getScopedPlayer(ownerClient(), tenantId, kidId);
      if (!player) return { found: false };
      const memberships = player.memberships;
      const detail = memberships[0] ? await getMemberDetail(ownerClient(), tenantId, memberships[0].id) : null;
      return { found: true, profile: playerHref({ kidId }), memberships, currentMembership: detail, pause: detail ? describePause(detail.status, detail.pauseStart, detail.pauseEnd) : null };
    },
  },
  {
    name: 'get_location_overview',
    title: 'Location overview',
    description: 'Headline numbers for the authorized locations: monthly recurring revenue, active members, failed payments, at-risk members, collected this month, auto-pay rate, retention, sessions and utilization today.',
    kind: 'read',
    inputSchema: obj({}),
    allowed: roles('owner'),
    run: async ctx => {
      const db = ownerClient(), tenantId = tenant(ctx);
      const [kpis, locations] = await Promise.all([getOwnerKPIs(db, tenantId, true),
        db.from('locations').select('id, name').eq('tenant_id', tenantId).order('name')]);
      if (locations.error) throw new Error('Locations unavailable.');
      return { kpis, locations: locations.data, scope: locations.data.map(l=>l.name).join(', '), page: '/owner' };
    },
  },
  {
    name: 'get_today',
    title: 'Today at a glance',
    description: 'Today’s and the next 48 hours of bookings, check-in stats, re-evaluations due and anniversaries.',
    kind: 'read',
    inputSchema: obj({}),
    allowed: roles('owner'),
    run: async ctx => ({ today: await getTodayAtAGlanceData(ownerClient(), tenant(ctx)), page: '/owner/dashboard' }),
  },
  {
    name: 'get_schedule',
    title: 'Schedule for a day',
    description: 'All bookings within the authorized scope for one day, with occupancy and open slots. Booking ids can be used to cancel.',
    kind: 'read',
    inputSchema: obj({ date: { type: 'string', description: 'YYYY-MM-DD; defaults to today.' } }),
    allowed: frontDesk,
    run: async (ctx, args) => {
      const client = ownerClient();
      const page = ctx.role === 'coach' ? '/coach/schedule' : `/${ctx.role}/schedule`;
      return { schedule: await getOwnerScheduleData(client, tenant(ctx), day(args, 'date')), page };
    },
  },
  {
    name: 'get_my_sessions',
    title: 'My sessions',
    description: 'The signed-in coach’s own sessions for a day.',
    kind: 'read',
    inputSchema: obj({ date: { type: 'string', description: 'YYYY-MM-DD; defaults to today.' } }),
    allowed: roles('coach'),
    run: async (ctx, args) => {
      if (!ctx.coachId) return { sessions: [], note: 'No coach profile is linked to this login.' };
      const date = day(args, 'date');
      const start = new Date(date); start.setHours(0, 0, 0, 0);
      const end = new Date(date); end.setHours(23, 59, 59, 999);
      const { data, error } = await ownerClient().from('bookings')
        .select('id, scheduled_start, scheduled_end, cage_number, status, attended_at, kid:kid_id(first_name, last_name, age_group), session_type:session_type_id(name)')
        .eq('tenant_id', tenant(ctx)).eq('coach_id', ctx.coachId)
        .gte('scheduled_start', start.toISOString()).lte('scheduled_start', end.toISOString())
        .not('status', 'in', '("cancelled")').order('scheduled_start');
      if (error) throw new Error('Sessions could not be loaded.');
      return { sessions: data ?? [], page: '/coach/sessions' };
    },
  },
  {
    name: 'get_failed_payments',
    title: 'Failed payments',
    description: 'History of failed payment attempts (membership and store) with amounts, reasons and dates. This is attempt history, not an outstanding balance: retries of the same invoice appear more than once and a later successful payment is not subtracted.',
    kind: 'read',
    inputSchema: obj({}),
    allowed: roles('owner'),
    run: async ctx => {
      const rows = await getFailedPayments(ownerClient(), tenant(ctx));
      return {
        failedAttempts: rows.length,
        failedAttemptsWindow: 'all-time',
        note: 'Failed attempts only. Do not add these up or present them as money owed; retries repeat the same invoice and some were later paid. Point to the Failed Payments page for the current status.',
        payments: rows,
        page: '/owner/failed-payments',
      };
    },
  },
  {
    name: 'get_revenue',
    title: 'Monthly revenue',
    description: 'Collected revenue per month (recurring EFT vs one-time OTC) within the authorized locations.',
    kind: 'read',
    inputSchema: obj({}),
    allowed: roles('owner'),
    run: async ctx => ({ months: await getMonthlyRevenue(ownerClient(), tenant(ctx), true), page: '/owner/revenue-reports' }),
  },
  {
    name: 'get_revenue_between',
    title: 'Revenue between dates',
    description: 'Payment totals between two dates (inclusive) within the authorized locations, grouped by status and payment method.',
    kind: 'read',
    inputSchema: obj({ start: { type: 'string', description: 'YYYY-MM-DD' }, end: { type: 'string', description: 'YYYY-MM-DD' } }, ['start', 'end']),
    allowed: roles('owner'),
    run: async (ctx, args) => {
      // Same YYYY-MM-DD contract as the Revenue Reports page; the helper makes the end date inclusive.
      day(args, 'start'); day(args, 'end');
      const startDate = str(args, 'start', { required: true })!, endDate = str(args, 'end', { required: true })!;
      if (endDate < startDate) throw new ToolInputError('end must be on or after start.');
      const rows = await getRevenueTransactions(ownerClient(), tenant(ctx), startDate, endDate);
      const groups: Record<string, { count: number; amount: number }> = {};
      for (const row of rows) {
        const key = `${row.status} · ${row.paymentMethod || 'unknown'}`;
        groups[key] ??= { count: 0, amount: 0 };
        groups[key].count += 1; groups[key].amount += row.amountDollars ?? 0;
      }
      return { transactions: rows.length, amountsAreIn: 'dollars', groups, page: '/owner/revenue-reports' };
    },
  },
  {
    name: 'get_retention_followup',
    title: 'Retention follow-up',
    description: 'Members at risk of cancelling, and members missing in action for 7, 14 and 30+ days.',
    kind: 'read',
    inputSchema: obj({}),
    allowed: roles('owner'),
    run: async ctx => {
      const [atRisk, mia] = await Promise.all([getAtRiskMembers(ownerClient(), tenant(ctx), true), getMissingInAction(ownerClient(), tenant(ctx), true)]);
      return {
        atRisk: atRisk.map(memberSummary),
        missingInAction: { sevenDays: mia.sevenDay.map(memberSummary), fourteenDays: mia.fourteenDay.map(memberSummary), thirtyDays: mia.thirtyDay.map(memberSummary) },
        pages: ['/owner/at-risk', '/owner/missing-in-action'],
      };
    },
  },
  {
    name: 'get_pack_followup',
    title: 'Session packs needing attention',
    description: 'Session packs that are expiring or running low.',
    kind: 'read',
    inputSchema: obj({}),
    allowed: roles('owner'),
    run: async ctx => {
      const [expiring, low] = await Promise.all([getExpiringPacks(ownerClient(), tenant(ctx), true), getLowBalancePacks(ownerClient(), tenant(ctx), true)]);
      return { expiring, lowBalance: low, pages: ['/owner/expiring-packs', '/owner/low-balance-packs'] };
    },
  },
  {
    name: 'get_network_overview',
    title: 'Network overview',
    description: 'HQ only: network locations, members, MRR, royalties and per-location revenue and Stripe status.',
    kind: 'read',
    inputSchema: obj({}),
    allowed: roles('hq'),
    run: async ctx => {
      const db=ownerClient();
      const [kpis, revenue] = await Promise.all([getHQNetworkKPIs(db), getHQLocationRevenue(db)]);
      return { kpis, locations:ctx.allowedLocations, revenueByLocation: revenue, page: '/hq/revenue' };
    },
  },
  {
    name: 'get_network_locations',
    title: 'Network locations',
    description: 'HQ only: every location with owner, status and setup details.',
    kind: 'read',
    inputSchema: obj({}),
    allowed: roles('hq'),
    run: async ctx => ({ locations: await getHQLocations(ownerClient()), page: '/hq/locations' }),
  },
  {
    name: 'get_booking_options',
    title: 'Booking options',
    description: 'What can be booked here: active hitting-lesson and cage-rental session types (ids, durations), each location with its time zone, whether booking capacity is configured, and the cages usable for lessons or rentals. Call before propose_create_booking.',
    kind: 'read',
    inputSchema: obj({}),
    allowed: roles('owner', 'admin'),
    run: async ctx => {
      const tenantId = tenant(ctx);
      const db = ownerClient();
      const [locations, types, resources, rules] = await Promise.all([
        db.from('locations').select('id, name, timezone').eq('tenant_id', tenantId).order('name'),
        db.from('session_types').select('id, name, type_category, duration_minutes').eq('tenant_id', tenantId).eq('is_active', true).in('type_category', ['private', 'cage']).order('name'),
        db.from('scheduling_resources').select('location_id, cage_number, purpose').eq('tenant_id', tenantId).eq('is_active', true),
        db.from('scheduling_location_rules').select('location_id, lesson_capacity, rental_capacity, capacity_source, approved_at').eq('tenant_id', tenantId),
      ]);
      const failed = locations.error ?? types.error ?? resources.error ?? rules.error;
      if (failed) throw new Error(failed.message);
      const permitted = await Promise.all((locations.data ?? []).map(async location => {
        if(ctx.effectiveLocationIds) return ctx.effectiveLocationIds.includes(location.id);
        const { data, error } = await ctx.userClient.rpc('can_manage_booking_location', { p_tenant_id: tenantId, p_location_id: location.id });
        if (error) throw new Error(error.message);
        return data === true;
      }));
      return {
        sessionTypes: (types.data ?? []).map(t => ({ sessionTypeId: t.id, name: t.name, kind: t.type_category === 'cage' ? 'cage rental' : 'hitting lesson', minutes: t.duration_minutes })),
        locations: (locations.data ?? []).filter((_, index) => permitted[index]).map(location => {
          const rule = (rules.data ?? []).find(r => r.location_id === location.id);
          const manual = rule?.capacity_source === 'manual' && !!rule.approved_at;
          const cages = (resources.data ?? []).filter(r => r.location_id === location.id);
          return {
            name: location.name, timeZone: location.timezone,
            lessonsBookable: manual && rule?.lesson_capacity != null, rentalsBookable: manual && rule?.rental_capacity != null,
            lessonCages: cages.filter(r => r.purpose !== 'rental').map(r => String(r.cage_number)),
            rentalCages: cages.filter(r => r.purpose !== 'instruction').map(r => String(r.cage_number)),
          };
        }),
        note: 'A player is booked at their family’s home location. Times are that location’s local time.',
        page: `/${ctx.role}/schedule`,
      };
    },
  },
  {
    name: 'propose_create_booking',
    title: 'Propose: book a session',
    description: 'Prepare a hitting-lesson or cage-rental booking for an existing player: one session, a weekly recurring series (weeks 2–52), or a walk-in starting now. Nothing is booked until the person confirms. Needs kidId from find_members and sessionTypeId from get_booking_options. Ask for any missing detail (player, type, date, time) instead of guessing. date/time are the location’s local time.',
    kind: 'action',
    inputSchema: obj({
      kidId: { type: 'string' },
      sessionTypeId: { type: 'string' },
      date: { type: 'string', description: 'YYYY-MM-DD (location local). Not needed for a walk-in.' },
      time: { type: 'string', description: 'HH:MM, 24-hour, location local. Not needed for a walk-in.' },
      weeks: { type: 'integer', description: '1 for a single session (default); 2–52 for the same day and time every week.' },
      walkIn: { type: 'boolean', description: 'true to book a walk-in starting now.' },
      cage: { type: 'string', description: 'Cage number. Required for cage rentals; optional for lessons.' },
      notes: { type: 'string' },
    }, ['kidId', 'sessionTypeId']),
    allowed: roles('owner', 'admin'),
    run: async (ctx, args) => {
      const date = str(args, 'date'), time = str(args, 'time');
      if (date) day(args, 'date');
      if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new ToolInputError('time must be HH:MM (24-hour).');
      const weeks = args.weeks === undefined || args.weeks === null ? 1 : Number(args.weeks);
      if (!Number.isInteger(weeks) || weeks < 1 || weeks > 52) throw new ToolInputError('weeks must be a whole number from 1 to 52.');
      if (args.walkIn !== undefined && typeof args.walkIn !== 'boolean') throw new ToolInputError('walkIn must be true or false.');
      const walkIn = args.walkIn === true;
      if (walkIn && weeks > 1) throw new ToolInputError('A walk-in is a single session.');
      const cageValue = args.cage;
      const cage = cageValue === undefined || cageValue === null || cageValue === '' ? undefined : String(cageValue).trim().slice(0, 20);
      return proposeAction(ctx, {
        type: 'create_booking', kidId: id(args, 'kidId'), sessionTypeId: id(args, 'sessionTypeId'),
        date, time, weeks, walkIn, cage, notes: str(args, 'notes', { max: 2000 }),
      });
    },
  },
  {
    name: 'propose_cancel_booking',
    title: 'Propose: cancel a booking',
    description: 'Prepare a booking cancellation (staff override). Nothing is cancelled until the person confirms it. Needs a booking id from get_schedule. Set cancelledBy to "gym" when the business is cancelling (coach sick, weather, facility closed), which returns the session credit; "member" when the family asked, which follows the cancellation cut-off. Ask if it is not clear.',
    kind: 'action',
    inputSchema: obj({ bookingId: { type: 'string' }, cancelledBy: { type: 'string', enum: ['gym', 'member'] }, reason: { type: 'string' } }, ['bookingId']),
    allowed: roles('owner', 'admin'),
    run: async (ctx, args) => {
      const cancelledBy = args.cancelledBy === undefined || args.cancelledBy === null ? 'member' : args.cancelledBy;
      if (cancelledBy !== 'gym' && cancelledBy !== 'member') throw new ToolInputError('cancelledBy must be gym or member.');
      return proposeAction(ctx, { type: 'cancel_booking', bookingId: id(args, 'bookingId'), reason: str(args, 'reason', { max: 300 }), cancelledBy });
    },
  },
  {
    name: 'propose_member_email',
    title: 'Propose: email a parent',
    description: 'Draft an email to a player’s parent. The recipient comes from the member record; nothing is sent until the person confirms it. Needs kidId from find_members.',
    kind: 'action',
    inputSchema: obj({ kidId: { type: 'string' }, subject: { type: 'string' }, message: { type: 'string' } }, ['kidId', 'subject', 'message']),
    allowed: roles('owner', 'admin'),
    run: async (ctx, args) => proposeAction(ctx, {
      type: 'member_email', kidId: id(args, 'kidId'),
      subject: str(args, 'subject', { required: true, max: 150 })!, message: str(args, 'message', { required: true, max: 3000 })!,
    }),
  },
  {
    name: 'propose_pause_membership',
    title: 'Propose: pause a membership',
    description: 'Prepare a membership pause (owner only). With no startDate, or startDate today, the pause starts immediately. A future startDate schedules the pause: the membership stays active until that date, then pauses automatically. Use resume_membership to cancel a scheduled pause or end an active one. Nothing changes until the person confirms it. Needs membershipId from get_member_detail.',
    kind: 'action',
    inputSchema: obj({ membershipId: { type: 'string' }, startDate: { type: 'string', description: 'YYYY-MM-DD; today or later. Omit to pause now. A future date schedules the pause.' }, resumeDate: { type: 'string', description: 'YYYY-MM-DD, optional expected resume date; must be after the start date.' }, reason: { type: 'string' } }, ['membershipId']),
    allowed: roles('owner'),
    run: async (ctx, args) => {
      const today = pauseToday();
      const requested = str(args, 'startDate');
      const resumeDate = str(args, 'resumeDate');
      for (const value of [requested, resumeDate]) if (value && !parseIsoDate(value)) throw new ToolInputError('Dates must be valid YYYY-MM-DD dates.');
      if (requested && requested < today) throw new ToolInputError(`The pause start date cannot be in the past (today is ${today}).`);
      const startDate = requested ?? today;
      if (resumeDate && resumeDate <= startDate) throw new ToolInputError('The resume date must be after the pause start date.');
      return proposeAction(ctx, { type: 'pause_membership', membershipId: id(args, 'membershipId'), startDate, resumeDate, reason: str(args, 'reason', { max: 300 }) });
    },
  },
  ...ACTION_TOOLS,
  ...CHECKLIST_TOOLS,
];

export function toolsFor(ctx: AssistantContext): AssistantTool[];
export function toolsFor(ctx: CallAssistantContext): CallAssistantTool[];
export function toolsFor(ctx: AssistantContext | CallAssistantContext): AssistantTool[] | CallAssistantTool[] {
  if (isCallContext(ctx)) return CALL_TOOLS;
  return ASSISTANT_TOOLS.filter(tool => allowedRole(ctx, tool.name.replace(/^propose_/,'')));
}

export type ToolResult = { ok: true; data: unknown; proposal?: ActionProposal } | { ok: false; error: string };
function isCallContext(ctx:AssistantContext|CallAssistantContext):ctx is CallAssistantContext {
  return 'kind' in ctx && ctx.kind==='supervised_call';
}

/** The single entry point for running a tool, from the portal agent or the MCP endpoint. */
export async function callTool(ctx: AssistantContext, name: string, args: unknown): Promise<ToolResult>;
export async function callTool(ctx: CallAssistantContext, name: string, args: unknown): Promise<Awaited<ReturnType<typeof callScopedTool>>>;
export async function callTool(ctx: AssistantContext | CallAssistantContext, name: string, args: unknown): Promise<ToolResult> {
  if (isCallContext(ctx)) return callScopedTool(ctx,name,args);
  const tool = toolsFor(ctx).find(item => item.name === name);
  if (!tool) return { ok: false, error: `Tool "${name}" is not available to your account.` };
  const input = args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {};
  try {
    const data = await tool.run(ctx, input);
    if (tool.kind === 'action') {
      const proposal = data as ActionProposal;
      // The model sees what will happen, not the request body or contact details.
      const shown = proposal.details.filter(item => item.label !== 'To').map(item => `${item.label}: ${item.value}`);
      return { ok: true, data: { prepared: proposal.title, details: shown, status: 'Shown to the person with a Confirm button. Not done yet.' }, proposal };
    }
    return { ok: true, data: compact(data) };
  } catch (error) {
    if (error instanceof ToolInputError || error instanceof ActionScopeError) return { ok: false, error: error.message };
    console.error(`[assistant] tool ${name} failed:`, error instanceof Error ? error.message : error);
    return { ok: false, error: 'The data could not be loaded right now.' };
  }
}
