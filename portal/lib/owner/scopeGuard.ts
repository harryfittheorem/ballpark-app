import { createServiceClient } from '@/lib/supabase/serviceClient';
import { outsideOwnerScope, runInOwnerScope, type OwnerScope } from './scopeStore';

/** One message for missing and out-of-scope records, so a refusal never confirms that a record exists. */
export const SCOPE_DENIED = 'That is outside your assigned location(s). Nothing was changed.';
export class OwnerScopeError extends Error {
  code = 'location_scope_denied';
  constructor(message = SCOPE_DENIED) { super(message); }
}
class ScopeLookupError extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const table = (name: string, column = 'id') => ({ table: name, column });
/** What each kind of reference points at. Reads go through the same location filter as the pages. */
const KINDS = {
  location: null,
  family: table('families'),
  family_email: table('families', 'parent_email'),
  kid: table('kids'),
  membership: table('memberships'),
  subscription: table('memberships', 'stripe_subscription_id'),
  payment: table('payment_events'),
  charge: table('scheduled_charges'),
  agreement: table('billing_agreements'),
  assignment: table('assignments'),
  booking: table('bookings'),
  waitlist: table('booking_waitlist'),
  order: table('pos_orders'),
  coach: table('coaches'),
  coach_user: table('coaches', 'user_id'),
  camp: table('camp_events'),
  camp_checkout: table('camp_checkout_intents'),
  announcement: table('announcements'),
  checklist_item: table('gm_checklist_items'),
  checklist_rule: table('gm_checklist_rules'),
  resource: table('scheduling_resources'),
  override: table('scheduling_capacity_overrides'),
  thread: table('crm_threads'),
  invite: table('staff_invites'),
  player_video: table('player_videos'),
  video: table('player_videos', 'video_id'),
  annotation: table('video_annotations'),
} as const;
export type Kind = keyof typeof KINDS;
export type Ref = { kind: Kind; id: string };
export type IdMap = Record<string, Kind | null>;

const KEYS: Record<string, Kind> = {
  location_id: 'location', primary_location_id: 'location', home_location_id: 'location', location_filter: 'location', existing_family_location_id: 'location',
  family_id: 'family', existing_family_id: 'family', reused_family_id: 'family', recipient_family_id: 'family',
  kid_id: 'kid', athlete_id: 'kid', player_id: 'kid', existing_kid_id: 'kid', reused_kid_id: 'kid', recipient_kid_id: 'kid', reused_kid: 'kid', prior_kid: 'kid',
  membership_id: 'membership', pack_id: 'membership', subscription_id: 'subscription', stripe_subscription_id: 'subscription',
  transaction_id: 'payment', payment_id: 'payment', payment_event_id: 'payment',
  charge_id: 'charge', agreement_id: 'agreement', assignment_id: 'assignment',
  booking_id: 'booking', lesson_id: 'booking', waitlist_id: 'waitlist',
  order_id: 'order', pos_order_id: 'order',
  coach_id: 'coach', actual_coach_id: 'coach', coach_user_id: 'coach_user', recipient_coach_user_id: 'coach_user',
  event_id: 'camp', camp_id: 'camp', camp_event_id: 'camp', camp_session_id: 'camp', checkout_intent_id: 'camp_checkout',
  announcement_id: 'announcement', item_id: 'checklist_item', resource_id: 'resource', override_id: 'override',
  thread_id: 'thread', invite_id: 'invite',
  player_video_id: 'player_video', video_id: 'video', comparison_video_id: 'player_video', comparison_source_video_id: 'video', annotation_id: 'annotation',
};
const snake = (key: string) => key.replace(/[A-Z]/g, (letter) => '_' + letter.toLowerCase());

function push(refs: Ref[], kind: Kind, value: unknown) {
  if (value === null || value === undefined || value === '') return;
  if (kind === 'location' && ['all', 'tenant_wide'].includes(String(value))) return; // Combined view of the assigned locations.
  refs.push({ kind, id: typeof value === 'string' ? value.trim() : String(value) });
}

/** Every customer record or location named in a request, whatever its casing or depth. */
export function collectRefs(value: unknown, ids: IdMap = {}, refs: Ref[] = [], depth = 0): Ref[] {
  if (depth > 12 || !value || typeof value !== 'object') return refs;
  if (Array.isArray(value)) {
    for (const item of value) collectRefs(item, ids, refs, depth + 1);
    return refs;
  }
  for (const [raw, entry] of Object.entries(value)) {
    const key = snake(raw);
    if (/^(crm_|original_)?contact_id$/.test(key) && !Object.hasOwn(ids, key)) {
      for (const item of Array.isArray(entry) ? entry : [entry]) {
        const contact = /^(family|thread):(.+)$/.exec(String(item ?? ''));
        if (contact) push(refs, contact[1] as Kind, contact[2]);
      }
      continue;
    }
    const single = key.replace(/_ids$/, '_id');
    // Loose names such as `id` only have a meaning at the top level of the request.
    const kind = Object.hasOwn(ids, single) ? (single === 'id' && depth > 0 ? undefined : ids[single]) : KEYS[single];
    if (kind === null) continue;
    if (kind && Array.isArray(entry)) for (const id of entry) push(refs, kind, id);
    else if (kind && (typeof entry !== 'object' || entry === null)) push(refs, kind, entry);
    else collectRefs(entry, ids, refs, depth + 1);
  }
  return refs;
}

/** Throws unless every reference belongs to an allowed location. */
export async function assertInOwnerScope(scope: OwnerScope, refs: Ref[]): Promise<void> {
  if (scope.tenantWide || !refs.length) return;
  const wanted = new Map<Kind, Set<string>>();
  for (const { kind, id } of refs) {
    const value = kind === 'family_email' ? id.toLowerCase() : id;
    if (kind === 'location') {
      if (!scope.ids.includes(value)) throw new OwnerScopeError();
      continue;
    }
    if (!['subscription', 'family_email'].includes(kind) && !UUID.test(value)) throw new OwnerScopeError();
    wanted.set(kind, (wanted.get(kind) ?? new Set()).add(value.toLowerCase()));
  }
  await Promise.all([...wanted].map(async ([kind, values]) => {
    const source = KINDS[kind]!;
    const all = [...values];
    for (let i = 0; i < all.length; i += 100) {
      const part = all.slice(i, i + 100);
      const read = async (): Promise<Set<string>> => {
        let query = createServiceClient().from(source.table).select(source.column).limit(1000);
        if (kind === 'family_email') query = query.or(part.map((email) => `parent_email.ilike.${JSON.stringify(email.replace(/[\\%_*]/g, '\\$&'))}`).join(','));
        else if (kind === 'subscription') query = query.or(part.map((id) => `stripe_subscription_id.ilike.${JSON.stringify(id.replace(/[\\%_*]/g, '\\$&'))}`).join(','));
        else query = query.in(source.column, part);
        const { data, error } = await query;
        if (error) throw new ScopeLookupError(error.message);
        return new Set((data as unknown as Record<string, string>[]).map((row) => row[source.column]?.trim().toLowerCase()));
      };
      let allowed = await runInOwnerScope(scope, read);
      const missing = part.filter((id) => !allowed.has(id));
      if (!missing.length) continue;
      // A new upload has no player yet, so it has no location to check.
      if (kind === 'video') {
        const linked = await outsideOwnerScope(read);
        allowed = new Set([...allowed, ...missing.filter((id) => !linked.has(id))]);
      }
      if (part.some((id) => !allowed.has(id))) throw new OwnerScopeError();
    }
  }));
}
