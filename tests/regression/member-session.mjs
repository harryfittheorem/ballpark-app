/**
 * Parent sessions for booking and waitlist.
 * Parents cannot sign in to the web portal. These helpers sign in with
 * REGRESSION_MEMBER_PASSWORD and call the mobile RPCs. The password is
 * never logged.
 *
 * The member is e2e-parent-plano@ballpark.test, with kid
 * c874bfc9-4d29-4c3d-a8c0-a04a9f4cee7f, family
 * c6e89b61-bab2-41f5-b208-2418f9c28044, and an active e2e-Test Pack
 * membership fb0e2998-14ef-4758-a0e5-0fe69779e58f (50 credits).
 * The home location is Frisco Academy unless REGRESSION_LOCATION_ID is set.
 * That family is being moved there. Frisco's connected account can take
 * sandbox charges. Plano Training Center cannot.
 */
import { randomUUID } from 'node:crypto';
import { signInRole } from './auth.mjs';
import { roleCredentialStatus } from './env-guard.mjs';

export const MEMBER_KID_ID = 'c874bfc9-4d29-4c3d-a8c0-a04a9f4cee7f';
export const MEMBER_FAMILY_ID = 'c6e89b61-bab2-41f5-b208-2418f9c28044';
/** Frisco Academy, from public.locations where name = 'Frisco Academy'. */
export const FRISCO_LOCATION_ID = 'a1180001-0000-0000-0000-000000000002';
export const MEMBER_MEMBERSHIP_ID = 'fb0e2998-14ef-4758-a0e5-0fe69779e58f';
/** qa coach at Frisco Academy. Slot keys are `<this id>_<ISO start, no ms>`. */
export const FRISCO_COACH_ID = '65b911c9-1e04-46f4-99bb-91ccfa722e2e';
const FALLBACK_TENANT_ID = '00000000-0000-0000-0000-000000000001';

export function regressionLocationId(env = process.env) {
  const configured = typeof env.REGRESSION_LOCATION_ID === 'string' ? env.REGRESSION_LOCATION_ID.trim() : '';
  return configured || FRISCO_LOCATION_ID;
}

export function memberCredentialGap(env = process.env) {
  const creds = roleCredentialStatus('member', env);
  const missing = [...creds.missing];
  if (!creds.password) missing.push('REGRESSION_MEMBER_PASSWORD');
  return { ...creds, ok: missing.length === 0, missing };
}

export async function memberClient(env = process.env) {
  const creds = memberCredentialGap(env);
  if (!creds.ok) {
    const error = new Error(`BLOCKED member: missing ${creds.missing.join(', ')}`);
    error.code = 'BLOCKED_MEMBER';
    throw error;
  }
  const { client } = await signInRole('member', env);
  return client;
}

function slotKey(coachId, startIso) {
  const iso = new Date(startIso).toISOString().replace(/\.\d{3}Z$/, 'Z');
  return `${coachId}_${iso}`;
}

function zonedWallTimeToUtcISO(ymd, minutesPastMidnight, timezone) {
  const [y, m, d] = ymd.split('-').map(Number);
  const hh = Math.floor(minutesPastMidnight / 60);
  const mm = minutesPastMidnight % 60;
  const naiveUtcMs = Date.UTC(y, m - 1, d, hh, mm, 0);
  if (!timezone) return new Date(naiveUtcMs).toISOString();
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = fmt.formatToParts(new Date(naiveUtcMs));
  const get = (type) => Number(parts.find((part) => part.type === type)?.value);
  const hour = get('hour') % 24;
  const asUtcMs = Date.UTC(get('year'), get('month') - 1, get('day'), hour, get('minute'), get('second'));
  return new Date(naiveUtcMs - (asUtcMs - naiveUtcMs)).toISOString();
}

function localYmd(date, timezone) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone || 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(date);
}

function minutes(value) {
  const [hh, mm] = String(value).split(':').map(Number);
  return hh * 60 + mm;
}

async function throwOn(error, label) {
  if (error) throw new Error(`${label}: ${error.message}`);
}

/** A parent cancel inside the 24-hour window returns LATE_CANCEL and keeps the credit. */
export const CANCEL_LEAD_MS = 25 * 60 * 60 * 1000;

export function pickSessionType(rows, purpose, cageAllowed = false) {
  if (purpose === 'waitlist') {
    // join_waitlist rejects private lessons. Cage rental is a separate spec
    // and is blocked where the location has no cages.
    return rows.find((row) => row.type_category === 'group') ?? null;
  }
  const privateLesson = rows.find((row) => row.type_category === 'private' && /lesson/i.test(row.name))
    ?? rows.find((row) => row.type_category === 'private');
  if (privateLesson) return privateLesson;
  if (cageAllowed) return rows.find((row) => row.type_category === 'cage') ?? null;
  return null;
}

export function slotsFromAvailability({
  availability,
  bookings = [],
  durationMinutes,
  timezone,
  now = new Date(),
  leadMs = CANCEL_LEAD_MS,
}) {
  const earliest = now.getTime() + leadMs;
  const coachIds = new Set(availability.map((row) => row.coach_id));
  const byCoach = new Map();
  for (const booking of bookings) {
    if (!coachIds.has(booking.coach_id)) continue;
    if (booking.status === 'cancelled' || booking.status === 'no_show') continue;
    const list = byCoach.get(booking.coach_id) ?? [];
    list.push(booking);
    byCoach.set(booking.coach_id, list);
  }
  const seen = new Set();
  const out = [];
  for (let day = 0; day <= 8; day += 1) {
    const ymd = localYmd(new Date(now.getTime() + day * 24 * 60 * 60 * 1000), timezone);
    const dow = new Date(`${ymd}T12:00:00Z`).getUTCDay();
    for (const row of availability) {
      if (row.day_of_week !== dow) continue;
      if (row.effective_from && ymd < row.effective_from) continue;
      if (row.effective_until && ymd > row.effective_until) continue;
      const startMin = minutes(row.start_time);
      const endMin = minutes(row.end_time);
      for (let cursor = startMin; cursor + durationMinutes <= endMin; cursor += durationMinutes) {
        const start = zonedWallTimeToUtcISO(ymd, cursor, timezone);
        const startMs = new Date(start).getTime();
        if (startMs < earliest) continue;
        const endMs = startMs + durationMinutes * 60 * 1000;
        const conflict = (byCoach.get(row.coach_id) ?? []).some((booking) => (
          new Date(booking.scheduled_start).getTime() < endMs
          && new Date(booking.scheduled_end).getTime() > startMs
        ));
        if (conflict) continue;
        const key = slotKey(row.coach_id, start);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          coachId: row.coach_id,
          start,
          end: new Date(endMs).toISOString(),
          slotKey: key,
        });
      }
    }
  }
  return out;
}

async function memberContext(client, purpose) {
  const locationId = regressionLocationId();
  const location = await client
    .from('locations')
    .select('id, name, timezone, cage_rental_enabled')
    .eq('id', locationId)
    .maybeSingle();
  await throwOn(location.error, 'locations');
  if (!location.data) {
    return { blocked: `BLOCKED: location ${locationId} is not visible to the member.` };
  }
  const resources = await client
    .from('scheduling_resources')
    .select('id')
    .eq('location_id', locationId)
    .eq('is_active', true)
    .limit(1);
  const cageAllowed = location.data.cage_rental_enabled === true && !resources.error && (resources.data?.length ?? 0) > 0;
  const types = await client
    .from('session_types')
    .select('id, name, duration_minutes, type_category, capacity')
    .eq('is_active', true);
  await throwOn(types.error, 'session_types');
  const sessionType = pickSessionType(types.data ?? [], purpose, cageAllowed);
  if (!sessionType) {
    const need = purpose === 'waitlist' ? 'group' : 'private';
    return { blocked: `BLOCKED: no active ${need} session type is visible to the member.` };
  }
  const family = await client.from('families').select('tenant_id').eq('id', MEMBER_FAMILY_ID).maybeSingle();
  await throwOn(family.error, 'families');
  const coachLocs = await client.from('coach_locations').select('coach_id').eq('location_id', locationId);
  await throwOn(coachLocs.error, 'coach_locations');
  const coachIds = [...new Set((coachLocs.data ?? []).map((row) => row.coach_id))];
  if (coachIds.length === 0) {
    return { blocked: `BLOCKED: no coach is assigned to location ${locationId}.` };
  }
  const availability = await client
    .from('coach_availability')
    .select('coach_id, day_of_week, start_time, end_time, effective_from, effective_until, location_id')
    .eq('location_id', locationId)
    .in('coach_id', coachIds);
  await throwOn(availability.error, 'coach_availability');
  return {
    locationId,
    cageAllowed,
    tenantId: family.data?.tenant_id ?? FALLBACK_TENANT_ID,
    timezone: location.data.timezone || 'America/Chicago',
    sessionType,
    availability: (availability.data ?? []).map((row) => ({ ...row, day_of_week: Number(row.day_of_week) })),
  };
}

function assertBookingCancelled(bookingId, result) {
  if (result.error) throw new Error(`cancel_booking ${bookingId}: ${result.error.message}`);
  const body = result.data ?? {};
  if (body.code) throw new Error(`cancel_booking ${bookingId}: ${body.code}`);
  if (body.ok !== true) throw new Error(`cancel_booking ${bookingId} did not cancel`);
}

function coachForLocation(context) {
  const ids = new Set(context.availability.map((row) => row.coach_id));
  if (ids.has(FRISCO_COACH_ID)) return FRISCO_COACH_ID;
  return context.availability[0]?.coach_id ?? null;
}

async function openSlots(client, context) {
  const coachId = coachForLocation(context);
  if (!coachId) return [];
  const duration = context.sessionType.duration_minutes ?? 30;
  const now = new Date();
  const windowEnd = new Date(now.getTime() + 8 * 24 * 60 * 60 * 1000);
  const reported = await client.rpc('get_day_slot_availability', {
    p_tenant_id: context.tenantId,
    p_session_type_id: context.sessionType.id,
    p_start: now.toISOString(),
    p_end: windowEnd.toISOString(),
  });
  await throwOn(reported.error, 'get_day_slot_availability');
  const full = new Set();
  const reportedOpen = [];
  for (const row of reported.data ?? []) {
    const key = String(row.session_slot_key ?? '');
    if (!key.startsWith(`${coachId}_`)) continue;
    if (Number(row.confirmed_count) >= Number(row.capacity)) full.add(key);
    else reportedOpen.push(key);
  }
  const existing = await client
    .from('bookings')
    .select('coach_id, scheduled_start, scheduled_end, status')
    .eq('coach_id', coachId)
    .gte('scheduled_start', now.toISOString())
    .lt('scheduled_start', windowEnd.toISOString())
    .not('status', 'in', '("cancelled","no_show")');
  await throwOn(existing.error, 'bookings');
  const generated = slotsFromAvailability({
    availability: context.availability.filter((row) => row.coach_id === coachId),
    bookings: existing.data ?? [],
    durationMinutes: duration,
    timezone: context.timezone,
    now,
  }).filter((slot) => !full.has(slot.slotKey));
  const preferred = reportedOpen
    .map((key) => generated.find((slot) => slot.slotKey === key))
    .filter(Boolean);
  const rest = generated.filter((slot) => !preferred.includes(slot));
  return [...preferred, ...rest].map((slot) => ({ ...slot, sessionTypeId: context.sessionType.id }));
}

async function cancelStaleKidBookings(client) {
  const existing = await client
    .from('bookings')
    .select('id')
    .eq('kid_id', MEMBER_KID_ID)
    .not('status', 'in', '("cancelled","no_show")');
  await throwOn(existing.error, 'bookings');
  for (const row of existing.data ?? []) {
    const cancelled = await client.rpc('cancel_booking', {
      p_booking_id: row.id,
      p_reason: 'e2e regression cleanup',
      p_override: false,
    });
    if (cancelled.error) throw new Error(`cancel_booking ${row.id}: ${cancelled.error.message}`);
  }
}

/** One private-lesson slot at least 25 hours out, or a blocked reason. Does not book. */
export async function nextOpenPrivateSlot(client) {
  const context = await memberContext(client, 'booking');
  if (context.blocked) return context;
  const slots = await openSlots(client, context);
  if (slots.length === 0) {
    return { blocked: `BLOCKED: no open private slot for coach ${coachForLocation(context) ?? 'none'} at ${context.locationId}.` };
  }
  return { slot: slots[0], locationId: context.locationId, slots };
}

export async function bookOneSession(client) {
  const context = await memberContext(client, 'booking');
  if (context.blocked) return context;
  await cancelStaleKidBookings(client);
  const slots = await openSlots(client, context);
  if (slots.length === 0) {
    return { blocked: `BLOCKED BOOK-01: get_day_slot_availability has no open slot for coach ${coachForLocation(context) ?? 'none'} at ${context.locationId}.` };
  }
  let bookingId = null;
  let slotKeyUsed = null;
  let lastError = null;
  try {
    for (const slot of slots.slice(0, 8)) {
      const created = await client.rpc('create_customer_booking', {
        p_kid_id: MEMBER_KID_ID,
        p_location_id: context.locationId,
        p_session_type_id: slot.sessionTypeId,
        p_scheduled_start: slot.start,
        p_request_id: randomUUID(),
        p_coach_id: slot.coachId,
      });
      if (created.error?.message?.includes('slot_not_available')) {
        lastError = created.error.message;
        continue;
      }
      if (created.error) throw new Error(`create_customer_booking: ${created.error.message}`);
      bookingId = created.data?.booking?.id ?? null;
      slotKeyUsed = slot.slotKey;
      if (!bookingId) throw new Error('create_customer_booking did not return a booking id');
      break;
    }
    if (!bookingId) {
      throw new Error(`create_customer_booking: ${lastError ?? 'slot_not_available'}`);
    }
    return { bookingId, slotKey: slotKeyUsed };
  } finally {
    if (bookingId) {
      assertBookingCancelled(bookingId, await client.rpc('cancel_booking', {
        p_booking_id: bookingId,
        p_reason: 'e2e regression cleanup',
        p_override: false,
      }));
    }
  }
}

export async function joinAndLeaveWaitlist(client) {
  const context = await memberContext(client, 'waitlist');
  if (context.blocked) return context;
  const [slot] = await openSlots(client, context);
  if (!slot) {
    return { blocked: `BLOCKED BOOK-02: no open coach slot at ${context.locationId} in the next 7 days.` };
  }
  let entryId = null;
  try {
    const joined = await client.rpc('join_waitlist', {
      p_session_slot_key: slot.slotKey,
      p_coach_id: slot.coachId,
      p_session_type_id: slot.sessionTypeId,
      p_location_id: context.locationId,
      p_scheduled_start: slot.start,
      p_scheduled_end: slot.end,
    });
    if (joined.error) throw new Error(`join_waitlist: ${joined.error.message}`);
    entryId = joined.data?.id ?? null;
    if (!entryId) throw new Error('join_waitlist did not return an entry id');
    if (joined.data.family_id && joined.data.family_id !== MEMBER_FAMILY_ID) {
      throw new Error('join_waitlist returned an entry for a different family');
    }
    return { entryId, position: joined.data.position ?? null };
  } finally {
    if (entryId) {
      const left = await client.rpc('leave_waitlist', { p_waitlist_id: entryId });
      if (left.error) throw new Error(`leave_waitlist ${entryId}: ${left.error.message}`);
    }
  }
}
