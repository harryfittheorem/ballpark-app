/**
 * Memberships API helpers.
 *
 * Thin wrappers around the memberships table and session-credit RPCs.
 * RLS restricts parents to their own family's memberships via the
 * `memberships_parent_select` policy added in migration
 * 20260602000010_session_packs_credit_tracking.sql.
 *
 * The session-credit RPCs are called via the untyped client because they are
 * not yet in the generated database.ts types. This is the established project
 * pattern for post-regen RPCs — see replit.md "Generated types caveat".
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import type { BookingEligibility } from '@/utils/bookingEntitlement';

export type ActiveMembership = {
  id: string;
  plan_name: string;
  plan_type: 'eft' | 'otc';
  status: string;
  /** OTC pack: total sessions in the pack. Null for EFT. */
  sessions_total: number | null;
  /** OTC pack: sessions remaining. Null for EFT. */
  sessions_remaining: number | null;
  /**
   * EFT limited: max sessions allowed per week.
   * Null = unlimited EFT (no enforcement).
   */
  sessions_per_week: number | null;
  /** EFT: sessions already used in the current weekly period. */
  weekly_sessions_used: number;
  /** EFT: ISO date string of Monday that starts the current period. */
  weekly_period_start: string | null;
  /** OTC pack expiration timestamp, if any. */
  expires_at: string | null;
  /** Scheduled or active pause window dates (YYYY-MM-DD), if any. */
  pause_start: string | null;
  pause_end: string | null;
  started_at: string;
};

const untypedClient = supabase as unknown as SupabaseClient;

/**
 * Fetch the most-recent active membership for the given kid + tenant.
 * Returns null if the kid has no active membership.
 *
 * Includes EFT weekly-credit fields added in migration
 * 20260610000000_eft_weekly_credits.sql — accessed via untyped client
 * until the next generated-types regen.
 */
export async function getActiveMembership(
  kidId: string,
  tenantId: string,
): Promise<ActiveMembership | null> {
  const { data, error } = await untypedClient
    .from('memberships')
    .select(
      'id, plan_name, plan_type, status, sessions_total, sessions_remaining, sessions_per_week, weekly_sessions_used, weekly_period_start, expires_at, pause_start, pause_end, started_at',
    )
    .eq('kid_id', kidId)
    .eq('tenant_id', tenantId)
    .eq('status', 'active')
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = data as Record<string, unknown>;
  return {
    id:                   row.id as string,
    plan_name:            row.plan_name as string,
    plan_type:            row.plan_type as 'eft' | 'otc',
    status:               row.status as string,
    sessions_total:       (row.sessions_total as number | null) ?? null,
    sessions_remaining:   (row.sessions_remaining as number | null) ?? null,
    sessions_per_week:    (row.sessions_per_week as number | null) ?? null,
    weekly_sessions_used: (row.weekly_sessions_used as number) ?? 0,
    weekly_period_start:  (row.weekly_period_start as string | null) ?? null,
    expires_at:           (row.expires_at as string | null) ?? null,
    pause_start:          (row.pause_start as string | null) ?? null,
    pause_end:            (row.pause_end as string | null) ?? null,
    started_at:           row.started_at as string,
  };
}

/**
 * Read-only booking eligibility check via `check_booking_eligibility` RPC.
 * Returns live pack balance, expiration date, and exact block reason if
 * the athlete cannot book right now or at `scheduledStart`.
 */
export async function checkBookingEligibility(
  kidId: string,
  scheduledStart?: string | null,
): Promise<BookingEligibility> {
  const { data, error } = await untypedClient.rpc('check_booking_eligibility', {
    p_kid_id: kidId,
    p_scheduled_start: scheduledStart ?? null,
  });
  if (!error && data) return data as BookingEligibility;

  // Fallback if check_booking_eligibility RPC is unavailable: inspect the
  // parent's RLS-scoped memberships directly so paused members are still blocked.
  const { data: rows, error: memErr } = await untypedClient
    .from('memberships')
    .select(
      'id, plan_name, plan_type, status, sessions_total, sessions_remaining, sessions_per_week, weekly_sessions_used, weekly_period_start, expires_at, pause_start, pause_end',
    )
    .eq('kid_id', kidId);
  if (memErr) throw error ?? memErr;
  const list = (rows ?? []) as Array<{
    id: string;
    plan_name: string | null;
    plan_type: string | null;
    status: string;
    sessions_total: number | null;
    sessions_remaining: number | null;
    sessions_per_week: number | null;
    expires_at: string | null;
    pause_start: string | null;
    pause_end: string | null;
  }>;
  const targetDay = scheduledStart ? scheduledStart.slice(0, 10) : new Date().toISOString().slice(0, 10);
  const inPause = (r: { pause_start: string | null; pause_end: string | null }) =>
    Boolean(r.pause_start && targetDay >= r.pause_start && (!r.pause_end || targetDay <= r.pause_end));
  const activeUnpaused = list.find((r) => r.status === 'active' && !inPause(r));
  if (activeUnpaused) {
    return {
      eligible: true,
      reason: 'ok',
      membership_id: activeUnpaused.id,
      plan_name: activeUnpaused.plan_name,
      plan_type: activeUnpaused.plan_type === 'otc' ? 'otc' : activeUnpaused.plan_type === 'eft' ? 'eft' : null,
      status: 'active',
      sessions_remaining: activeUnpaused.sessions_remaining,
      sessions_total: activeUnpaused.sessions_total,
      weekly_remaining: null,
      weekly_total: activeUnpaused.sessions_per_week,
      expires_at: activeUnpaused.expires_at,
      pause_start: activeUnpaused.pause_start,
      pause_end: activeUnpaused.pause_end,
      cancel_effective_at: null,
    };
  }
  const paused = list.find((r) => r.status === 'paused' || (r.status === 'active' && inPause(r)));
  if (paused) {
    return {
      eligible: false,
      reason: 'membership_paused',
      membership_id: paused.id,
      plan_name: paused.plan_name,
      plan_type: paused.plan_type === 'otc' ? 'otc' : paused.plan_type === 'eft' ? 'eft' : null,
      status: 'paused',
      sessions_remaining: paused.sessions_remaining,
      sessions_total: paused.sessions_total,
      weekly_remaining: null,
      weekly_total: paused.sessions_per_week,
      expires_at: paused.expires_at,
      pause_start: paused.pause_start,
      pause_end: paused.pause_end,
      cancel_effective_at: null,
    };
  }
  throw error ?? new Error('Could not verify booking eligibility.');
}

/**
 * Pre-booking check: returns the number of sessions remaining for the kid's
 * active OTC pack, or EFT weekly allowance, or -1 if unlimited.
 *
 * Call this BEFORE inserting the booking to give the user a clear
 * error before hitting the DB.  The real race-condition guard lives in
 * `deduct_session_credit` (uses FOR UPDATE).
 */
export async function checkSessionCredits(
  kidId: string,
  tenantId: string,
): Promise<number> {
  const { data, error } = await untypedClient.rpc('check_session_credits', {
    p_kid_id: kidId,
    p_tenant_id: tenantId,
  });
  if (error) throw error;
  return typeof data === 'number' ? data : -1;
}

/**
 * Atomically decrement the kid's session credit by 1.
 * Returns the new (post-decrement) balance, or -1 for unlimited.
 * Throws if sessions are already exhausted.
 */
export async function deductSessionCredit(bookingId: string): Promise<number> {
  const { data, error } = await untypedClient.rpc('deduct_session_credit', {
    p_booking_id: bookingId,
  });
  if (error) throw error;
  return typeof data === 'number' ? data : -1;
}

/**
 * Atomically decrement the kid's session credits by N (for Bring-a-Friend).
 * Returns the new (post-decrement) balance, or -1 for unlimited/untracked.
 * Throws 'no_session_credits' if remaining < n.
 */
export async function deductSessionCredits(kidId: string, n: number): Promise<number> {
  const { data, error } = await untypedClient.rpc('deduct_session_credits', {
    p_kid_id: kidId,
    p_n: n,
  });
  if (error) throw error;
  return typeof data === 'number' ? data : -1;
}

/**
 * Restore one session credit when a future-dated booking is cancelled.
 * Returns the new balance, or -1 for unlimited/untracked memberships,
 * or -2 if the credit was already restored (idempotent no-op).
 */
export async function restoreSessionCredit(bookingId: string): Promise<number> {
  const { data, error } = await untypedClient.rpc('restore_session_credit', {
    p_booking_id: bookingId,
  });
  if (error) throw error;
  return typeof data === 'number' ? data : -1;
}

/**
 * Atomically book a primary session + a guest (Bring-a-Friend) in one
 * database transaction:
 *   1. Deduct 2 credits (OTC or EFT weekly, FOR UPDATE lock)
 *   2. Insert primary booking row (is_guest = false)
 *   3. Insert guest booking row  (is_guest = true)
 *   4. Insert points_ledger +100, reason = 'bring_a_friend'
 *
 * Returns { primary_booking_id, guest_booking_id, sessions_remaining,
 *           weekly_sessions_remaining }.
 * Throws 'no_session_credits' if balance < 2.
 */
export type BookWithFriendResult = {
  primary_booking_id: string;
  guest_booking_id: string;
  sessions_remaining: number;
  weekly_sessions_remaining: number;
};

export async function bookSessionWithFriend(params: {
  tenant_id: string;
  location_id: string;
  kid_id: string;
  coach_id: string;
  session_type_id: string;
  scheduled_start: string;
  scheduled_end: string;
  guest_name: string;
  guest_phone?: string | null;
  guest_email?: string | null;
  request_id?: string;
}): Promise<BookWithFriendResult> {
  const { data, error } = await untypedClient.rpc('book_session_with_friend', {
    p_tenant_id:        params.tenant_id,
    p_location_id:      params.location_id,
    p_kid_id:           params.kid_id,
    p_coach_id:         params.coach_id,
    p_session_type_id:  params.session_type_id,
    p_scheduled_start:  params.scheduled_start,
    p_scheduled_end:    params.scheduled_end,
    p_guest_name:       params.guest_name,
    p_guest_phone:      params.guest_phone ?? null,
    p_guest_email:      params.guest_email ?? null,
    p_request_id:       params.request_id ?? null,
  });
  if (error) throw error;
  const row = data as {
    primary_booking_id: string;
    guest_booking_id: string;
    sessions_remaining: number;
    weekly_sessions_remaining?: number;
  };
  return {
    primary_booking_id:        row.primary_booking_id,
    guest_booking_id:          row.guest_booking_id,
    sessions_remaining:        typeof row.sessions_remaining === 'number' ? row.sessions_remaining : -1,
    weekly_sessions_remaining: typeof row.weekly_sessions_remaining === 'number' ? row.weekly_sessions_remaining : -1,
  };
}

/**
 * Award 100 bonus points to the kid for using Bring-a-Friend.
 * Writes a points_ledger row with reason 'bring_a_friend'.
 */
export async function addBringAFriendPoints(
  kidId: string,
  tenantId: string,
): Promise<void> {
  const { error } = await (supabase as unknown as SupabaseClient)
    .from('points_ledger')
    .insert({
      kid_id: kidId,
      tenant_id: tenantId,
      delta: 100,
      reason: 'bring_a_friend',
    });
  if (error) throw error;
}
