/**
 * Helpers for Batch 2B. Created rows use an e2e- prefix and are removed
 * by the caller. These helpers do not update a location's Stripe Connect
 * fields and do not submit a card.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import WebSocket from 'ws';
import { deleteEnrollmentByEmail } from './enroll-form.mjs';
import { FRISCO_COACH_ID, FRISCO_LOCATION_ID, MEMBER_FAMILY_ID } from './member-session.mjs';

const FRISCO_STRIPE_FIELDS = 'stripe_account_id, stripe_onboarding_status';

export function weeklyVisitAward(visitNumber) {
  const visit = Number(visitNumber);
  if (visit <= 1) return 2;
  if (visit === 2) return 3;
  return 5;
}

/** membership_paused and membership_payment_overdue are the clean blocks. */
export function cleanBookingBlock(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  if (text.includes('membership_payment_overdue')) return 'membership_payment_overdue';
  if (text.includes('membership_paused')) return 'membership_paused';
  return null;
}

const CHARGE_TOOL = /^(payment_|pos_|refund)/;

/** Portal-session tools may propose. They may not charge, refund, or waive. */
export function chargeToolNames(names) {
  return (names ?? []).filter((name) => typeof name === 'string' && CHARGE_TOOL.test(name));
}

export function sumPaidCents(rows) {
  return (rows ?? []).reduce((sum, row) => {
    if (row?.status !== 'paid') return sum;
    const cents = Number(row.amount_cents);
    if (!Number.isFinite(cents)) {
      throw new Error('ledger amount is not a number');
    }
    return sum + cents;
  }, 0);
}

export function parseCollectedDollars(text) {
  if (/\bNaN\b/.test(String(text))) return null;
  const match = String(text).replace(/,/g, '').match(/\$(\d+\.\d{2})/);
  if (!match) return null;
  const dollars = Number(match[1]);
  return Number.isFinite(dollars) ? dollars : null;
}

export function serviceAdmin(env = process.env) {
  const url = env.REGRESSION_SUPABASE_URL;
  const key = env.REGRESSION_SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
}

async function throwOn(error, label) {
  if (error) throw new Error(`${label}: ${error.message}`);
}

export async function friscoStripeSnapshot(admin) {
  const { data, error } = await admin
    .from('locations')
    .select(FRISCO_STRIPE_FIELDS)
    .eq('id', FRISCO_LOCATION_ID)
    .maybeSingle();
  await throwOn(error, 'Frisco location read');
  if (!data) throw new Error(`Frisco location ${FRISCO_LOCATION_ID} was not found`);
  return {
    stripe_account_id: data.stripe_account_id ?? null,
    stripe_onboarding_status: data.stripe_onboarding_status ?? null,
  };
}

export function assertFriscoStripeUnchanged(before, after) {
  if (!before || !after) throw new Error('Frisco Stripe Connect snapshot is missing');
  const account = before.stripe_account_id !== after.stripe_account_id;
  const status = before.stripe_onboarding_status !== after.stripe_onboarding_status;
  if (account || status) {
    throw new Error('Frisco Stripe Connect fields changed during the regression run');
  }
}

export async function tenantForMemberFamily(admin) {
  const family = await admin.from('families').select('tenant_id, primary_location_id').eq('id', MEMBER_FAMILY_ID).maybeSingle();
  await throwOn(family.error, 'e2e family');
  if (!family.data?.tenant_id) throw new Error('e2e family has no tenant');
  const tenant = await admin.from('tenants').select('id, slug').eq('id', family.data.tenant_id).maybeSingle();
  await throwOn(tenant.error, 'tenant');
  if (!tenant.data?.slug) throw new Error('e2e tenant has no slug');
  return {
    tenantId: tenant.data.id,
    slug: tenant.data.slug,
    primaryLocationId: family.data.primary_location_id ?? null,
  };
}

function e2ePassword() {
  return `e2e-${randomBytes(18).toString('base64url')}`;
}

/**
 * A parent who is not the shared e2e member. The membership is paused.
 * No Stripe customer and no card. primary_location_id is Frisco.
 */
export async function createBlockedParent(admin) {
  const tenant = await tenantForMemberFamily(admin);
  const stamp = `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
  const email = `e2e-paused-${stamp}@ballpark.test`;
  const password = e2ePassword();
  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      app_role: 'parent',
      tenant_slug: tenant.slug,
      first_name: 'e2e-Paused',
      last_name: stamp.slice(0, 16),
    },
  });
  if (created.error || !created.data?.user?.id) {
    throw new Error(`create blocked parent: ${created.error?.message ?? 'no user'}`);
  }
  const userId = created.data.user.id;
  let familyId = null;
  try {
    for (let attempt = 0; attempt < 10 && !familyId; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      const family = await admin.from('families').select('id').eq('parent_user_id', userId).maybeSingle();
      await throwOn(family.error, 'blocked family');
      familyId = family.data?.id ?? null;
    }
    if (!familyId) throw new Error('handle_new_user did not create the e2e-paused family');
    const located = await admin.from('families').update({
      parent_first_name: 'e2e-Paused',
      parent_last_name: stamp.slice(0, 16),
      parent_email: email,
      primary_location_id: FRISCO_LOCATION_ID,
    }).eq('id', familyId);
    await throwOn(located.error, 'blocked family location');
    const kid = await admin.from('kids').insert({
      family_id: familyId,
      first_name: 'e2e-Paused',
      last_name: stamp.slice(0, 16),
      points_balance: 0,
    }).select('id').single();
    await throwOn(kid.error, 'blocked kid');
    const membership = await admin.from('memberships').insert({
      family_id: familyId,
      kid_id: kid.data.id,
      tenant_id: tenant.tenantId,
      plan_name: 'e2e-Paused Pack',
      plan_type: 'otc',
      status: 'paused',
      amount_cents: 0,
      sessions_total: 4,
      sessions_remaining: 4,
    }).select('id').single();
    await throwOn(membership.error, 'blocked membership');
    return {
      email,
      password,
      userId,
      familyId,
      kidId: kid.data.id,
      membershipId: membership.data.id,
      tenantId: tenant.tenantId,
    };
  } catch (error) {
    await deleteBlockedParent(admin, { email, userId, familyId }).catch(() => {});
    throw error;
  }
}

export async function deleteBlockedParent(admin, record) {
  if (!admin || !record) return;
  const errors = [];
  if (record.kidId) {
    const ledger = await admin.from('points_ledger').delete().eq('kid_id', record.kidId);
    if (ledger.error) errors.push(ledger.error.message);
    const existing = await admin.from('bookings').select('id').eq('kid_id', record.kidId);
    if (existing.error) errors.push(existing.error.message);
    const bookingIds = (existing.data ?? []).map((row) => row.id);
    if (bookingIds.length) {
      const requests = await admin.from('booking_creation_requests').delete().in('booking_id', bookingIds);
      if (requests.error) errors.push(requests.error.message);
    }
    const bookings = await admin.from('bookings').delete().eq('kid_id', record.kidId);
    if (bookings.error) errors.push(bookings.error.message);
  }
  if (record.email) {
    try {
      await deleteEnrollmentByEmail(record.email);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (record.userId) {
    const removed = await admin.auth.admin.deleteUser(record.userId);
    if (removed.error && !/not found/i.test(removed.error.message)) errors.push(removed.error.message);
  }
  if (errors.length) throw new Error(`blocked parent cleanup: ${errors.join('; ')}`);
}

/**
 * An e2e- athlete on the shared Frisco family, with an active pack and no card.
 * Does not change the family's Stripe customer or the location's Connect fields.
 */
export async function createCheckInAthlete(admin) {
  const tenant = await tenantForMemberFamily(admin);
  if (tenant.primaryLocationId !== FRISCO_LOCATION_ID) {
    throw new Error('The shared e2e family is not at Frisco Academy. The spec will not move it and will not change Stripe Connect.');
  }
  const stamp = `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  const kid = await admin.from('kids').insert({
    family_id: MEMBER_FAMILY_ID,
    first_name: 'e2e-Checkin',
    last_name: stamp.slice(0, 16),
    points_balance: 0,
  }).select('id').single();
  await throwOn(kid.error, 'check-in kid');
  try {
    const membership = await admin.from('memberships').insert({
      family_id: MEMBER_FAMILY_ID,
      kid_id: kid.data.id,
      tenant_id: tenant.tenantId,
      plan_name: 'e2e-Checkin Pack',
      plan_type: 'otc',
      status: 'active',
      amount_cents: 0,
      sessions_total: 8,
      sessions_remaining: 8,
    }).select('id').single();
    await throwOn(membership.error, 'check-in membership');
    const type = await admin.from('session_types')
      .select('id, duration_minutes, type_category')
      .eq('tenant_id', tenant.tenantId)
      .eq('is_active', true)
      .eq('type_category', 'private')
      .limit(1)
      .maybeSingle();
    await throwOn(type.error, 'session type');
    if (!type.data) throw new Error('No active private session type for the check-in booking');
    return {
      kidId: kid.data.id,
      membershipId: membership.data.id,
      athleteName: `e2e-Checkin ${stamp.slice(0, 16)}`,
      sessionTypeId: type.data.id,
      durationMinutes: type.data.duration_minutes ?? 30,
      tenantId: tenant.tenantId,
    };
  } catch (error) {
    await deleteCheckInAthlete(admin, { kidId: kid.data.id }).catch(() => {});
    throw error;
  }
}

export async function deleteCheckInAthlete(admin, record) {
  if (!admin || !record?.kidId) return;
  const errors = [];
  const note = (error) => { if (error) errors.push(error.message); };
  const bookings = await admin.from('bookings').select('id').eq('kid_id', record.kidId);
  note(bookings.error);
  const ids = (bookings.data ?? []).map((row) => row.id);
  if (ids.length) {
    note((await admin.from('booking_instructor_history').delete().in('booking_id', ids)).error);
    note((await admin.from('booking_creation_requests').delete().in('booking_id', ids)).error);
  }
  note((await admin.from('points_ledger').delete().eq('kid_id', record.kidId)).error);
  note((await admin.from('bookings').delete().eq('kid_id', record.kidId)).error);
  const memberships = await admin.from('memberships').select('id').eq('kid_id', record.kidId);
  note(memberships.error);
  const membershipIds = (memberships.data ?? []).map((row) => row.id);
  if (record.membershipId && !membershipIds.includes(record.membershipId)) membershipIds.push(record.membershipId);
  if (membershipIds.length) {
    note((await admin.from('booking_credit_debits').delete().in('membership_id', membershipIds)).error);
  }
  note((await admin.from('memberships').delete().eq('kid_id', record.kidId)).error);
  note((await admin.from('kids').delete().eq('id', record.kidId)).error);
  if (errors.length) throw new Error(`check-in cleanup: ${errors.join('; ')}`);
}

/** Books a private lesson far enough out to miss a leftover e2e slot. */
export async function bookStaffCheckIn(client, athlete) {
  let last = 'slot_not_available';
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const offsetMin = 20 + attempt * (athlete.durationMinutes + 15);
    const start = new Date(Date.now() + offsetMin * 60 * 1000);
    const end = new Date(start.getTime() + athlete.durationMinutes * 60 * 1000);
    const booked = await client.rpc('create_staff_booking', {
      p_kid_id: athlete.kidId,
      p_location_id: FRISCO_LOCATION_ID,
      p_session_type_id: athlete.sessionTypeId,
      p_scheduled_start: start.toISOString(),
      p_scheduled_end: end.toISOString(),
      p_coach_id: FRISCO_COACH_ID,
      p_cage_number: null,
      p_notes: 'e2e regression check-in',
      p_request_id: randomUUID(),
    });
    if (!booked.error) {
      const payload = typeof booked.data === 'string' ? JSON.parse(booked.data) : booked.data;
      const bookingId = payload?.id ?? payload?.booking?.id ?? null;
      if (!bookingId) throw new Error('CHECKIN-01 create_staff_booking did not return a booking id');
      return bookingId;
    }
    last = booked.error.message;
    if (!/slot_not_available/.test(last)) throw new Error(`CHECKIN-01 create_staff_booking: ${last}`);
  }
  throw new Error(`CHECKIN-01 create_staff_booking: ${last}`);
}

export function checkInWindow(durationMinutes, now = new Date()) {
  const start = new Date(now.getTime() + 20 * 60 * 1000);
  const end = new Date(start.getTime() + durationMinutes * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString(), requestId: randomUUID() };
}

export async function createInactivePlan(admin, tenantId) {
  const stamp = `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  const inserted = await admin.from('membership_plans').insert({
    tenant_id: tenantId,
    name: `e2e-inactive-${stamp}`,
    plan_type: 'otc',
    amount_cents: 0,
    description: 'e2e regression inactive plan',
    sort_order: 9999,
    is_active: false,
  }).select('id, name').single();
  await throwOn(inserted.error, 'inactive plan');
  return inserted.data;
}

export async function deletePlan(admin, planId) {
  if (!admin || !planId) return;
  const removed = await admin.from('membership_plans').delete().eq('id', planId);
  await throwOn(removed.error, 'inactive plan cleanup');
}

/** 1x1 PNG. The enroll API requires a PNG data URL and rejects the plan before storing it. */
export const TINY_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
