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
 */
import { randomUUID } from 'node:crypto';
import { signInRole } from './auth.mjs';
import { roleCredentialStatus } from './env-guard.mjs';

export const MEMBER_KID_ID = 'c874bfc9-4d29-4c3d-a8c0-a04a9f4cee7f';
export const MEMBER_FAMILY_ID = 'c6e89b61-bab2-41f5-b208-2418f9c28044';
export const PLANO_LOCATION_ID = 'a1180001-0000-0000-0000-000000000001';
export const MEMBER_MEMBERSHIP_ID = 'fb0e2998-14ef-4758-a0e5-0fe69779e58f';
const FALLBACK_TENANT_ID = '00000000-0000-0000-0000-000000000001';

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

async function memberContext(client) {
  const family = await client.from('families').select('id, tenant_id').eq('id', MEMBER_FAMILY_ID).maybeSingle();
  await throwOn(family.error, 'families');
  const location = await client
    .from('locations')
    .select('id, name, timezone')
    .eq('id', PLANO_LOCATION_ID)
    .maybeSingle();
  await throwOn(location.error, 'locations');
  if (!location.data) {
    return { blocked: `BLOCKED: Plano location ${PLANO_LOCATION_ID} is not visible to the member.` };
  }
  const types = await client
    .from('session_types')
    .select('id, name, duration_minutes, type_category, capacity')
    .eq('is_active', true);
  await throwOn(types.error, 'session_types');
  const rows = types.data ?? [];
  const sessionType = rows.find((row) => /hitting lesson/i.test(row.name) && ['private', 'cage'].includes(row.type_category))
    ?? rows.find((row) => ['private', 'cage'].includes(row.type_category))
    ?? null;
  if (!sessionType) {
    return { blocked: 'BLOCKED: no active private or cage session type is visible to the member.' };
  }
  const availability = await client
    .from('coach_availability')
    .select('coach_id, day_of_week, start_time, end_time, effective_from, effective_until, location_id')
    .eq('location_id', PLANO_LOCATION_ID);
  await throwOn(availability.error, 'coach_availability');
  return {
    tenantId: family.data?.tenant_id ?? FALLBACK_TENANT_ID,
    timezone: location.data.timezone || 'America/Chicago',
    sessionType,
    availability: availability.data ?? [],
  };
}

async function openSlot(client, context) {
  const duration = context.sessionType.duration_minutes ?? 30;
  const windowStart = new Date();
  const windowEnd = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
  const availability = await client.rpc('get_day_slot_availability', {
    p_tenant_id: context.tenantId,
    p_session_type_id: context.sessionType.id,
    p_start: windowStart.toISOString(),
    p_end: windowEnd.toISOString(),
  });
  await throwOn(availability.error, 'get_day_slot_availability');
  const taken = new Map();
  for (const row of availability.data ?? []) {
    taken.set(row.session_slot_key, row);
  }
  const now = Date.now();
  for (let day = 1; day <= 7; day += 1) {
    const date = new Date(now + day * 24 * 60 * 60 * 1000);
    const ymd = localYmd(date, context.timezone);
    const dow = new Date(`${ymd}T12:00:00Z`).getUTCDay();
    for (const row of context.availability) {
      if (row.day_of_week !== dow) continue;
      if (row.effective_from && ymd < row.effective_from) continue;
      if (row.effective_until && ymd > row.effective_until) continue;
      const startMin = minutes(row.start_time);
      const endMin = minutes(row.end_time);
      for (let cursor = startMin; cursor + duration <= endMin; cursor += duration) {
        const start = zonedWallTimeToUtcISO(ymd, cursor, context.timezone);
        if (new Date(start).getTime() <= now + 60 * 60 * 1000) continue;
        const key = slotKey(row.coach_id, start);
        const counts = taken.get(key);
        if (counts && Number(counts.confirmed_count) >= Number(counts.capacity)) continue;
        if (counts && Number(counts.waitlist_count) >= Number(counts.waitlist_capacity ?? 2)) continue;
        const end = new Date(new Date(start).getTime() + duration * 60 * 1000).toISOString();
        return {
          coachId: row.coach_id,
          start,
          end,
          slotKey: key,
          sessionTypeId: context.sessionType.id,
        };
      }
    }
  }
  return null;
}

export async function bookOneSession(client) {
  const context = await memberContext(client);
  if (context.blocked) return context;
  const slot = await openSlot(client, context);
  if (!slot) {
    return { blocked: 'BLOCKED BOOK-01: no open Plano coach slot in the next 7 days.' };
  }
  let bookingId = null;
  try {
    const created = await client.rpc('create_customer_booking', {
      p_kid_id: MEMBER_KID_ID,
      p_location_id: PLANO_LOCATION_ID,
      p_session_type_id: slot.sessionTypeId,
      p_scheduled_start: slot.start,
      p_request_id: randomUUID(),
      p_coach_id: slot.coachId,
    });
    if (created.error) throw new Error(`create_customer_booking: ${created.error.message}`);
    bookingId = created.data?.booking?.id ?? null;
    if (!bookingId) throw new Error('create_customer_booking did not return a booking id');
    return { bookingId, slotKey: slot.slotKey };
  } finally {
    if (bookingId) {
      const cancelled = await client.rpc('cancel_booking', {
        p_booking_id: bookingId,
        p_reason: 'e2e regression cleanup',
        p_override: false,
      });
      if (cancelled.error) {
        throw new Error(`cancel_booking ${bookingId}: ${cancelled.error.message}`);
      }
    }
  }
}

export async function joinAndLeaveWaitlist(client) {
  const context = await memberContext(client);
  if (context.blocked) return context;
  const slot = await openSlot(client, context);
  if (!slot) {
    return { blocked: 'BLOCKED BOOK-02: no open Plano coach slot in the next 7 days.' };
  }
  let entryId = null;
  try {
    const joined = await client.rpc('join_waitlist', {
      p_session_slot_key: slot.slotKey,
      p_coach_id: slot.coachId,
      p_session_type_id: slot.sessionTypeId,
      p_location_id: PLANO_LOCATION_ID,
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
