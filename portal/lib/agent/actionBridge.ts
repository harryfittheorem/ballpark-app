import { execution } from './requestScope';
import type { CapabilityGroup } from './scopes';
import type { DispatchResult } from './dispatch';

/**
 * Server-action bridge. Some owner operations exist only as Next.js server
 * actions (forms and dialogs), not API routes. The agent never chooses which
 * code runs: only the named actions below can be called, each with an input
 * built by a fixed tool. They run inside the delegated session, so every
 * action applies its own sign-in, role, tenant, location and business checks
 * exactly as it does for the person in the portal.
 */

type Module = Record<string, unknown>;
type Fn = (...args: unknown[]) => Promise<unknown>;

export interface ActionSpec {
  group: CapabilityGroup;
  /** Repeating the same call cannot double its effect. */
  replaySafe: boolean;
  /** Lookups only; they never change records. */
  read?: boolean;
  load: () => Promise<Module>;
  fn: string;
  /** Converts the tool's fixed input into the action's own arguments. */
  args: (input: Record<string, unknown>) => unknown[];
  /** Redirect target (path + query) that means the action completed. Any other redirect is a refusal. */
  success?: RegExp;
  /** Input keys that must be ids; checked before the action runs (some actions silently no-op without them). */
  ids?: string[];
}

function form(fields: Record<string, unknown>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    data.set(key, typeof value === 'string' ? value : String(value));
  }
  return data;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const s = (input: Record<string, unknown>, key: string) => (typeof input[key] === 'string' ? input[key] as string : '');

const checkIn = () => import('@/app/admin/check-in/actions');
const camps = () => import('@/app/owner/schedule/camps/actions');
const coaches = () => import('@/app/owner/coaches/actions');
const announcements = () => import('@/app/owner/announcements/actions');
const plans = () => import('@/app/admin/memberships/plans/actions');
const schedule = () => import('@/app/owner/schedule/actions');
const resources = () => import('@/app/owner/schedule/resourceActions');
const waivers = () => import('@/app/admin/waivers/actions');
const coachLocations = () => import('@/app/admin/coaches/[id]/locations/actions');
const adminSettings = () => import('@/app/admin/settings/actions');
const trainingVideos = () => import('@/app/admin/training-videos/actions');
const redemptions = () => import('@/app/admin/redemptions/actions');
const coachRedemptions = () => import('@/app/coach/redemptions/actions');
const coachInbox = () => import('@/app/coach/inbox/actions');
const newAssignment = () => import('@/app/coach/assignments/new/actions');
const editAssignment = () => import('@/app/coach/assignments/[id]/edit/actions');
const reviewAssignment = () => import('@/app/coach/assignments/[id]/review-actions');
const followUps = () => import('@/app/owner/calendar/actions');

export const ACTIONS: Record<string, ActionSpec> = {
  // Check-in desk (attendance RPC is a set-style transition)
  'checkin.roster': { group: 'read', replaySafe: true, read: true, load: checkIn, fn: 'fetchCheckInRoster', args: i => [s(i, 'start'), s(i, 'end')] },
  'checkin.waitlist_counts': { group: 'read', replaySafe: true, read: true, load: checkIn, fn: 'fetchCheckInWaitlistCounts', args: i => [s(i, 'start'), s(i, 'end')] },
  'checkin.instructors': { group: 'read', replaySafe: true, read: true, load: checkIn, fn: 'fetchCheckInInstructors', args: i => [s(i, 'locationId')] },
  'checkin.check_in': { group: 'scheduling', replaySafe: true, load: checkIn, fn: 'checkInBookingAction', args: i => [s(i, 'bookingId'), s(i, 'actualCoachId') || undefined] },
  'checkin.correct_instructor': { group: 'scheduling', replaySafe: true, load: checkIn, fn: 'correctInstructorAction', args: i => [s(i, 'bookingId'), s(i, 'actualCoachId'), s(i, 'reason')] },
  'checkin.no_show': { group: 'scheduling', replaySafe: true, load: checkIn, fn: 'markNoShowAction', args: i => [s(i, 'bookingId')] },
  'checkin.undo': { group: 'scheduling', replaySafe: true, load: checkIn, fn: 'undoCheckInAction', args: i => [s(i, 'bookingId')] },
  'schedule.assign_cage': { group: 'scheduling', replaySafe: true, load: schedule, fn: 'assignCageAction', args: i => [s(i, 'bookingId'), s(i, 'cageNumber') || null] },
  'schedule.resources': { group: 'read', replaySafe: true, read: true, load: resources, fn: 'fetchSchedulingResources', args: i => [s(i, 'locationId')] },
  'schedule.save_resource': { group: 'scheduling', replaySafe: true, load: resources, fn: 'saveSchedulingResource', args: i => [i] },
  'schedule.followups': { group: 'read', replaySafe: true, read: true, load: followUps, fn: 'fetchFollowUps', args: () => [] },
  // Camps (requestId = operation id; existing policy such as disabled camp sales still applies)
  'camps.list': { group: 'read', replaySafe: true, read: true, load: camps, fn: 'fetchCampEvents', args: i => [s(i, 'locationId')] },
  'camps.roster': { group: 'read', replaySafe: true, read: true, load: camps, fn: 'fetchCampRoster', args: i => [s(i, 'eventId')] },
  'camps.save_draft': { group: 'catalog', replaySafe: true, load: camps, fn: 'saveCampDraft', args: i => [i] },
  'camps.enable_sales': { group: 'catalog', replaySafe: true, load: camps, fn: 'enableCampSales', args: i => [i] },
  'camps.disable_sales': { group: 'catalog', replaySafe: true, load: camps, fn: 'disableCampSales', args: i => [s(i, 'eventId')] },
  'camps.archive': { group: 'catalog', replaySafe: true, load: camps, fn: 'archiveOrCancelCamp', args: i => [s(i, 'eventId'), i.confirmed === true] },
  // Coaches
  'coaches.availability': { group: 'read', replaySafe: true, read: true, load: coaches, fn: 'getCoachAvailability', args: i => [s(i, 'coachId')] },
  'coaches.save_availability': { group: 'scheduling', replaySafe: true, load: coaches, fn: 'saveCoachAvailability', args: i => [i] },
  'coaches.set_preset': { group: 'admin', replaySafe: true, load: coaches, fn: 'updateCoachPreset', args: i => [form({ coachId: i.coachId, preset: i.preset })], ids: ['coachId'] },
  'coaches.assign_location': { group: 'admin', replaySafe: true, load: coachLocations, fn: 'assignCoachToLocation', args: i => [form({ coach_id: i.coachId, location_id: i.locationId })], ids: ['coachId', 'locationId'], success: /\?saved=1/ },
  'coaches.remove_location': { group: 'admin', replaySafe: true, load: coachLocations, fn: 'removeCoachFromLocation', args: i => [form({ coach_id: i.coachId, location_id: i.locationId })], ids: ['coachId', 'locationId'], success: /\?removed=1/ },
  // Announcements
  'announcements.options': { group: 'read', replaySafe: true, read: true, load: announcements, fn: 'getAnnouncementOptions', args: () => [] },
  'announcements.list': { group: 'read', replaySafe: true, read: true, load: announcements, fn: 'fetchAnnouncements', args: i => [s(i, 'locationFilter') || 'all'] },
  'announcements.save': { group: 'messaging', replaySafe: false, load: announcements, fn: 'saveAnnouncement', args: i => [i] },
  'announcements.publish': { group: 'messaging', replaySafe: true, load: announcements, fn: 'toggleAnnouncementPublished', args: i => [s(i, 'id'), i.isPublished === true] },
  'announcements.delete': { group: 'messaging', replaySafe: true, load: announcements, fn: 'deleteAnnouncement', args: i => [s(i, 'id')] },
  // Catalogue: membership plans (form actions that redirect with ?error= / ?ok=)
  'plans.create': { group: 'catalog', replaySafe: false, load: plans, fn: 'createMembershipPlan', args: i => [form(i)], success: /^\/admin\/memberships\/plans\?ok=/ },
  'plans.update': { group: 'catalog', replaySafe: true, load: plans, fn: 'updateMembershipPlan', args: i => [form(i)], ids: ['id'], success: /^\/admin\/memberships\/plans\?ok=/ },
  'plans.set_active': { group: 'catalog', replaySafe: true, load: plans, fn: 'toggleMembershipPlan', args: i => [form(i)], ids: ['id'], success: /^\/admin\/memberships\/plans\?ok=/ },
  // Waivers, facility settings, training videos, rewards
  'waivers.publish_version': { group: 'admin', replaySafe: false, load: waivers, fn: 'publishNewWaiverVersion', args: i => [undefined, form(i)] },
  'waivers.send_reminder': { group: 'messaging', replaySafe: false, load: waivers, fn: 'sendWaiverReminder', args: i => [s(i, 'familyId')], ids: ['familyId'] },
  'settings.hittrax_facility': { group: 'admin', replaySafe: true, load: adminSettings, fn: 'saveFacilityId', args: i => [form(i)], success: /\?saved=1/ },
  'settings.cage_rental': { group: 'admin', replaySafe: true, load: adminSettings, fn: 'toggleCageRental', args: i => [form(i)], ids: ['location_id'], success: /\?saved=1/ },
  'videos.create': { group: 'catalog', replaySafe: false, load: trainingVideos, fn: 'createTrainingVideo', args: i => [form(i)], success: /^\/admin\/training-videos$/ },
  'videos.delete': { group: 'catalog', replaySafe: true, load: trainingVideos, fn: 'deleteTrainingVideo', args: i => [form(i)], ids: ['id'] },
  'videos.update': { group: 'catalog', replaySafe: true, load: trainingVideos, fn: 'updateTrainingVideo', args: i => [form(i)], ids: ['id'], success: /^\/admin\/training-videos$/ },
  'videos.publish': { group: 'catalog', replaySafe: true, load: trainingVideos, fn: 'togglePublishTrainingVideo', args: i => [form(i)], ids: ['id'] },
  'videos.feature': { group: 'catalog', replaySafe: true, load: trainingVideos, fn: 'toggleFeaturedTrainingVideo', args: i => [form(i)], ids: ['id'] },
  'rewards.fulfill': { group: 'memberships', replaySafe: true, load: redemptions, fn: 'fulfillByCode', args: i => [form(i)], success: /\?ok=/ },
  'rewards.fulfill_coach': { group: 'memberships', replaySafe: true, load: coachRedemptions, fn: 'fulfillByCode', args: i => [form(i)], success: /\?ok=/ },
  // Coach work: parent replies and homework assignments
  'coach.reply': { group: 'messaging', replaySafe: false, load: coachInbox, fn: 'replyToThread', args: i => [form(i)] },
  'assignments.create': { group: 'memberships', replaySafe: false, load: newAssignment, fn: 'createAssignment', args: i => [form(i)], success: /^\/coach\/assignments$/ },
  'assignments.update': { group: 'memberships', replaySafe: true, load: editAssignment, fn: 'updateAssignment', args: i => [form(i)], ids: ['assignment_id'], success: /^\/coach\/assignments\/[0-9a-f-]{36}$/i },
  'assignments.cancel': { group: 'memberships', replaySafe: true, load: editAssignment, fn: 'cancelAssignment', args: i => [form(i)], ids: ['assignment_id'], success: /^\/coach\/assignments$/ },
  'assignments.review': { group: 'memberships', replaySafe: false, load: reviewAssignment, fn: 'reviewAssignment', args: i => [{ error: null }, form(i)], ids: ['assignment_id'] },
};

export function actionFor(name: string): ActionSpec | null {
  return Object.prototype.hasOwnProperty.call(ACTIONS, name) ? ACTIONS[name] : null;
}

/** NEXT_REDIRECT;<type>;<url>;<status>; → target URL, or null. */
export function redirectTarget(error: unknown): string | null {
  const digest = (error as { digest?: unknown } | null)?.digest;
  if (typeof digest !== 'string' || !digest.startsWith('NEXT_REDIRECT')) return null;
  return digest.split(';')[2] ?? '';
}

/**
 * Domain meaning of a server action's result. Actions report outcomes in
 * several shapes: {ok}, {error}, nothing (void), or a redirect carrying
 * ?error= / ?ok=. Only an explicit failure is treated as failure; a redirect
 * to sign-in or logout is a permission refusal.
 */
export function actionResult(value: unknown): DispatchResult {
  if (value === undefined || value === null) return { status: 200, body: { ok: true } };
  if (typeof value !== 'object' || Array.isArray(value)) return { status: 200, body: { ok: true, data: value } };
  const v = value as Record<string, unknown>;
  if (v.ok === false) return { status: 422, body: { error: String(v.error ?? v.message ?? 'The action was refused.') } };
  if (typeof v.error === 'string' && v.error) return { status: 422, body: { error: v.error } };
  if (v.ok === true) return { status: 200, body: v };
  return { status: 200, body: { ok: true, data: v } };
}

export function redirectResult(target: string, success?: RegExp): DispatchResult {
  let url: URL;
  try { url = new URL(target, 'https://portal.invalid'); } catch { return { status: 422, body: { error: 'The action did not complete.' } }; }
  if (/^\/(logout|login)\b/.test(url.pathname)) return { status: 403, body: { error: 'Your account’s current role does not allow this operation.' } };
  const error = url.searchParams.get('error');
  if (error) return { status: 422, body: { error: error.slice(0, 400) } };
  const destination = url.pathname + url.search;
  // Only a recognised "done" redirect is success; any other bounce (e.g. a coach
  // without front-desk access sent back to /coach) means nothing was changed.
  const done = success ? success.test(destination) : ['ok', 'saved', 'removed'].some(key => url.searchParams.has(key));
  if (!done) return { status: 403, body: { error: `The portal refused this operation and returned to ${url.pathname}. Nothing was changed.` } };
  return { status: 200, body: { ok: true, ...(url.searchParams.get('ok') ? { notice: url.searchParams.get('ok') } : {}), page: url.pathname } };
}

/** Run an allow-listed server action. Must run inside runDelegated(). */
export async function runAction(name: string, input: unknown, _operationId: string): Promise<DispatchResult> {
  const record = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const scope=execution.getStore();
  if(scope&&[record.locationId,record.location_id].some(id=>id!=null&&(typeof id!=='string'||!scope.ctx.effectiveLocationIds.includes(id))))return {status:403,body:{error:'location_scope_denied',notPerformed:true}};

  const spec = actionFor(name);
  if (!spec) return { status: 403, body: { error: 'That operation is not available to agents.' } };
  const mod = await spec.load();
  const fn = mod[spec.fn] as Fn | undefined;
  if (typeof fn !== 'function') return { status: 405, body: { error: 'Operation not supported' } };

  const missing = (spec.ids ?? []).filter(key => typeof record[key] !== 'string' || !UUID_RE.test(record[key] as string));
  if (missing.length) return { status: 422, body: { error: `${missing.join(', ')} must be an id returned by a Clubhouse tool.` } };
  try {
    return actionResult(await fn(...spec.args(record)));
  } catch (error) {
    const target = redirectTarget(error);
    if (target !== null) return redirectResult(target, spec.success);
    const message = error instanceof Error ? error.message : 'The action failed.';
    // Thrown validation errors are reported as such; anything else is uncertain.
    return { status: 500, body: { error: message.slice(0, 400) } };
  }
}
