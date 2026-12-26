import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { bookingTime, locationDay } from '@/lib/calendar/bookingDay';
import type { AssistantContext } from './context';

/** Who and what a tool call was about, in real names, read fresh from the records and limited to the caller's locations. */
export interface Subject {
  player?: string; family?: string; contact?: string; location?: string; locationId?: string;
  kidId?: string; familyId?: string; membershipId?: string; bookingId?: string;
  date?: string; day?: string; time?: string;
}
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const name = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' ').trim() || undefined;

type Row = Record<string, string | null>;

export async function subjectFor(ctx: AssistantContext, args: Record<string, unknown>): Promise<Subject> {
  const db = createServiceClient() as unknown as SupabaseClient;
  const nested = (args.fields ?? {}) as Record<string, unknown>;
  const get = (...keys: string[]) => keys.map(k => args[k] ?? nested[k]).find((v): v is string => typeof v === 'string' && UUID.test(v));
  const row = async (table: string, id: string | undefined | null, columns: string): Promise<Row | null> => {
    if (!id) return null;
    const { data } = await db.from(table).select(columns).eq('id', id).maybeSingle();
    return data as unknown as Row | null;
  };
  const out: Subject = {};
  const bookingId = get('booking_id', 'bookingId'), membershipId = get('membership_id', 'membershipId', 'pack_id');
  const payment = await row('payment_events', get('transaction_id', 'payment_id', 'payment_event_id'), 'family_id,membership_id');
  const charge = await row('scheduled_charges', get('charge_id'), 'family_id,membership_id');
  const booking = await row('bookings', bookingId, 'id,kid_id,location_id,scheduled_start,scheduled_end');
  const thread = await row('crm_threads', get('thread_id'), 'location_id,family_id,kid_id,data').catch(() => null);
  const lead = (thread?.data ?? null) as unknown as { parent?: unknown; athlete?: unknown } | null;
  const mem = await row('memberships', membershipId ?? payment?.membership_id ?? charge?.membership_id, 'id,kid_id,family_id');
  const kid = await row('kids', get('kid_id', 'kidId') ?? booking?.kid_id ?? mem?.kid_id ?? thread?.kid_id, 'id,family_id,first_name,last_name');
  const fam = await row('families', get('family_id', 'familyId') ?? kid?.family_id ?? mem?.family_id ?? payment?.family_id ?? charge?.family_id ?? thread?.family_id, 'id,parent_first_name,parent_last_name,primary_location_id');
  const home = booking?.location_id ?? thread?.location_id ?? fam?.primary_location_id ?? get('location_id', 'locationId');
  // Never name a person or place outside the caller's own locations.
  if (home && !ctx.effectiveLocationIds.includes(home)) return {};
  if (fam?.primary_location_id && !ctx.effectiveLocationIds.includes(fam.primary_location_id)) return {};
  const site = ctx.allowedLocations.find(l => l.id === home) ?? (ctx.allowedLocations.length === 1 ? ctx.allowedLocations[0] : undefined);
  if (site) { out.location = site.name; out.locationId = site.id; }
  if (kid) { out.kidId = kid.id ?? undefined; out.player = name(kid.first_name, kid.last_name); }
  if (fam) { out.familyId = fam.id ?? undefined; out.family = name(fam.parent_first_name, fam.parent_last_name); out.contact = out.family; }
  if (!out.contact && typeof lead?.parent === 'string') out.contact = lead.parent;
  if (mem) out.membershipId = mem.id ?? undefined;
  if (booking?.scheduled_start) {
    const zone = (await row('locations', booking.location_id, 'timezone'))?.timezone || 'America/Chicago';
    out.bookingId = booking.id ?? undefined;
    out.day = locationDay(booking.scheduled_start, zone);
    if (booking.scheduled_end) out.time = bookingTime(booking.scheduled_start, booking.scheduled_end, zone);
  } else if (typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)) {
    out.day = args.date;
    const clock = typeof args.time === 'string' ? args.time.match(/^(\d{1,2}):(\d{2})/) : null;
    if (clock) out.time = `${Number(clock[1]) % 12 || 12}:${clock[2]} ${Number(clock[1]) >= 12 ? 'PM' : 'AM'}`;
  }
  if (out.day) out.date = shortDay(out.day);
  return out;
}

export const shortDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
