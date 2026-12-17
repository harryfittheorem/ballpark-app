/**
 * Parent sessions for booking and waitlist.
 * Parents cannot sign in to the web portal. These helpers use the same
 * Supabase password sign-in and RPCs as the mobile app.
 * The password is read only from REGRESSION_MEMBER_PASSWORD.
 */
import { randomUUID } from 'node:crypto';
import { signInRole } from './auth.mjs';
import { roleCredentialStatus } from './env-guard.mjs';

export function memberCredentialGap(env = process.env) {
  return roleCredentialStatus('member', env);
}

export async function memberClient(env = process.env) {
  const creds = roleCredentialStatus('member', env);
  if (!creds.ok) {
    const error = new Error(`BLOCKED member: missing ${creds.missing.join(', ')}`);
    error.code = 'BLOCKED_MEMBER';
    throw error;
  }
  const { client } = await signInRole('member', env);
  return client;
}

async function firstKid(client) {
  const { data, error } = await client.from('kids').select('id, first_name').limit(1);
  if (error) throw new Error(error.message);
  return data?.[0] ?? null;
}

async function planoLocation(client) {
  const { data, error } = await client.from('locations').select('id, name').ilike('name', '%Plano%').limit(1);
  if (error) throw new Error(error.message);
  return data?.[0] ?? null;
}

async function hittingLesson(client) {
  const { data, error } = await client
    .from('session_types')
    .select('id, name, duration_minutes, type_category')
    .eq('is_active', true)
    .limit(20);
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  return rows.find((row) => /hitting lesson/i.test(row.name)) ?? rows[0] ?? null;
}

async function coachAt(client, locationId) {
  const { data, error } = await client.from('coach_locations').select('coach_id').eq('location_id', locationId).limit(1);
  if (error) throw new Error(error.message);
  return data?.[0]?.coach_id ?? null;
}

function nextSlot(durationMinutes) {
  const start = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
  start.setUTCHours(18, 0, 0, 0);
  const end = new Date(start.getTime() + durationMinutes * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

export async function bookOneSession(client) {
  const kid = await firstKid(client);
  const location = await planoLocation(client);
  const sessionType = await hittingLesson(client);
  if (!kid || !location || !sessionType) {
    return { blocked: 'BLOCKED BOOK-01: the signed-in parent has no kid, Plano location, or session type visible through RLS.' };
  }
  const coachId = await coachAt(client, location.id);
  const slot = nextSlot(sessionType.duration_minutes ?? 30);
  const { data, error } = await client.rpc('create_customer_booking', {
    p_kid_id: kid.id,
    p_location_id: location.id,
    p_session_type_id: sessionType.id,
    p_scheduled_start: slot.start,
    p_coach_id: coachId,
    p_request_id: randomUUID(),
  });
  if (error) throw new Error(error.message);
  const bookingId = data?.booking?.id ?? data?.id ?? null;
  if (bookingId) {
    await client.rpc('cancel_booking', {
      p_booking_id: bookingId,
      p_reason: 'e2e-regression cleanup',
      p_override: false,
    });
  }
  return { bookingId, cancelled: Boolean(bookingId) };
}

export async function joinWaitlistOnce(client) {
  const location = await planoLocation(client);
  const sessionType = await hittingLesson(client);
  if (!location || !sessionType) {
    return { blocked: 'BLOCKED BOOK-02: the signed-in parent cannot see Plano or a session type.' };
  }
  const coachId = await coachAt(client, location.id);
  if (!coachId) return { blocked: 'BLOCKED BOOK-02: no coach is assigned at Plano for this parent.' };
  const slot = nextSlot(sessionType.duration_minutes ?? 30);
  const slotKey = `e2e-${location.id}-${sessionType.id}-${slot.start}`;
  const args = {
    p_session_slot_key: slotKey,
    p_coach_id: coachId,
    p_session_type_id: sessionType.id,
    p_location_id: location.id,
    p_scheduled_start: slot.start,
    p_scheduled_end: slot.end,
  };
  const first = await client.rpc('join_waitlist', args);
  if (first.error) throw new Error(first.error.message);
  const second = await client.rpc('join_waitlist', args);
  if (second.error) throw new Error(second.error.message);
  const third = await client.rpc('join_waitlist', args);
  const entryId = first.data?.id;
  if (entryId) {
    await client.rpc('leave_waitlist', { p_waitlist_id: entryId });
  }
  return {
    position: first.data?.position ?? null,
    sameEntry: first.data?.id && first.data.id === second.data?.id,
    thirdRejected: Boolean(third.error) || (third.data?.position ?? 0) <= 2,
  };
}
