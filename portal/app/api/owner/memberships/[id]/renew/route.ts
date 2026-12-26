import { ownerRoute } from '@/lib/owner/scope';
/**
 * POST /api/owner/memberships/[id]/renew
 *
 * Internal facility-controlled membership renewal (zero Stripe calls).
 *
 * Body: {
 *   duration_months?: number        // integer 1..60
 *   duration_days?: number          // integer 1..1825
 *   new_end_date?: string           // explicit YYYY-MM-DD end date
 *   add_sessions?: number           // optional integer 1..500 (OTC session packs only)
 *   payment_amount_cents?: number   // optional positive integer <= 10_000_000
 *   payment_method?: 'cash' | 'card' | 'eft' // required when payment_amount_cents is set
 *   note?: string                   // optional staff note (max 300 chars)
 * }
 *
 * Rules:
 * - Auth: owner or admin role required, tenant-scoped.
 * - Allowed statuses: active or paused memberships only.
 * - Early renewal (current expires_at is in the future) extends from the
 *   existing end date so the member keeps all remaining days.
 * - Expired or open-ended (null expires_at) memberships extend from today.
 * - Clears any pending cancellation fields (cancel_at, cancel_requested_at,
 *   cancel_effective_at) so booking entitlement updates immediately.
 * - Optionally adds session credits for OTC session packs.
 * - Optionally records an internal payment_events row (no Stripe charge).
 * - Inserts a membership_admin_events audit row with previous & new end dates,
 *   added credits, internal payment info, and staff note.
 */

import { type NextRequest, NextResponse } from 'next/server';
import { hasAuthorizationHeader, requireOwnerAdmin } from '@/lib/mobileStaffAuth';
import { getRequestAuth } from '@/lib/supabase/requestAuth';
import { readAppRole, readTenantId } from '@/lib/auth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { AGENT_CEILING_HEADER, ceilingDenial } from '@/lib/agent/ceiling';
import {
  calculateRenewalEndDate,
  formatIsoDateLong,
} from '@/lib/owner/membershipLifecycle';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_PAYMENT_CENTS = 10_000_000; // $100,000.00 safety ceiling
const MAX_ADD_SESSIONS = 500;
const ALLOWED_PAYMENT_METHODS = new Set(['cash', 'card', 'eft']);

function clientErr(status: number, message: string) {
  return NextResponse.json({ ok: false, error: message }, { status });
}

async function onPOST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: membershipId } = await params;
  if (!membershipId) return clientErr(400, 'Missing membership id');

  let user;
  let tenantId;
  if (hasAuthorizationHeader(req)) {
    const auth = await requireOwnerAdmin(req);
    if (!auth.ok) return clientErr(auth.status, auth.error);
    user = auth.session.user;
    tenantId = auth.tenantId;
  } else {
    const web = await getRequestAuth();
    if (!web.user || !web.session || web.session.user?.id !== web.user.id) return clientErr(401, 'Unauthorized');
    const role = readAppRole(web.session);
    if (role !== 'owner' && role !== 'admin') return clientErr(403, 'Forbidden');
    user = web.user;
    tenantId = readTenantId(web.session);
    if (!tenantId) return clientErr(403, 'No tenant in token — re-authenticate');
  }

  const body = (await req.json().catch(() => ({}))) as {
    duration_months?: unknown;
    duration_days?: unknown;
    new_end_date?: unknown;
    add_sessions?: unknown;
    payment_amount_cents?: unknown;
    payment_method?: unknown;
    note?: unknown;
  };

  const hasCustomEndDate = typeof body.new_end_date === 'string' && body.new_end_date.trim().length > 0;
  const hasDurationMonths = body.duration_months !== undefined && body.duration_months !== null;
  const hasDurationDays = body.duration_days !== undefined && body.duration_days !== null;

  if (!hasCustomEndDate && !hasDurationMonths && !hasDurationDays) {
    return clientErr(422, 'Specify a renewal duration or custom end date.');
  }

  const durationMonths = hasDurationMonths
    ? (typeof body.duration_months === 'number' ? body.duration_months : NaN)
    : undefined;
  const durationDays = hasDurationDays
    ? (typeof body.duration_days === 'number' ? body.duration_days : NaN)
    : undefined;
  const customEndDate = hasCustomEndDate ? (body.new_end_date as string).trim() : undefined;

  // Validate optional session credits
  let addSessions = 0;
  if (body.add_sessions !== undefined && body.add_sessions !== null && body.add_sessions !== 0) {
    if (
      typeof body.add_sessions !== 'number'
      || !Number.isInteger(body.add_sessions)
      || body.add_sessions < 1
      || body.add_sessions > MAX_ADD_SESSIONS
    ) {
      return clientErr(422, `add_sessions must be a whole number between 1 and ${MAX_ADD_SESSIONS}.`);
    }
    addSessions = body.add_sessions;
  }

  // Validate optional internal payment record
  let paymentAmountCents: number | null = null;
  let paymentMethod: 'cash' | 'card' | 'eft' | null = null;
  if (body.payment_amount_cents !== undefined && body.payment_amount_cents !== null) {
    if (
      typeof body.payment_amount_cents !== 'number'
      || !Number.isSafeInteger(body.payment_amount_cents)
      || body.payment_amount_cents <= 0
      || body.payment_amount_cents > MAX_PAYMENT_CENTS
    ) {
      return clientErr(422, `payment_amount_cents must be a positive integer up to ${MAX_PAYMENT_CENTS}.`);
    }
    paymentAmountCents = body.payment_amount_cents;

    const rawMethod = typeof body.payment_method === 'string' ? body.payment_method.trim().toLowerCase() : '';
    if (!ALLOWED_PAYMENT_METHODS.has(rawMethod)) {
      return clientErr(422, 'payment_method must be one of cash, card, or eft when recording a payment.');
    }
    paymentMethod = rawMethod as 'cash' | 'card' | 'eft';

    const ceilingRefusal = ceilingDenial(req.headers.get(AGENT_CEILING_HEADER), paymentAmountCents);
    if (ceilingRefusal) {
      return clientErr(
        403,
        ceilingRefusal.replace('Nothing was charged.', 'The membership was not renewed.'),
      );
    }
  }

  const cleanNote = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';

  const db = createServiceClient();

  const { data: mem, error: memErr } = await db
    .from('memberships')
    .select(`
      id, tenant_id, family_id, kid_id, plan_name, plan_type, status,
      expires_at, sessions_remaining, sessions_total,
      cancel_at, cancel_requested_at, cancel_effective_at
    `)
    .eq('id', membershipId)
    .eq('tenant_id', tenantId)
    .maybeSingle();

  if (memErr) return clientErr(500, memErr.message);
  if (!mem) return clientErr(404, 'Membership not found or access denied');

  if (mem.status !== 'active' && mem.status !== 'paused') {
    const hint = mem.status === 'cancelled'
      ? 'Reactivate the cancelled membership before renewing.'
      : `Only active or paused memberships can be renewed (current status: ${mem.status}).`;
    return clientErr(422, hint);
  }

  if (addSessions > 0 && mem.plan_type !== 'otc') {
    return clientErr(422, 'Renewal session credits can only be added to session-pack (OTC) memberships.');
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const todayIso = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

  const calcResult = calculateRenewalEndDate({
    currentExpiresAt: (mem.expires_at as string | null) ?? null,
    todayIso,
    durationMonths: hasCustomEndDate ? undefined : durationMonths,
    durationDays: hasCustomEndDate || hasDurationMonths ? undefined : durationDays,
    customEndDate,
  });

  if (!calcResult.ok) {
    return clientErr(422, calcResult.error);
  }

  const calc = calcResult.value;
  const hadPendingCancel = Boolean(mem.cancel_at || mem.cancel_requested_at || mem.cancel_effective_at);

  const prevRemaining = (mem.sessions_remaining as number | null) ?? null;
  const prevTotal = (mem.sessions_total as number | null) ?? null;
  const nextSessionsRemaining = addSessions > 0 ? (prevRemaining ?? 0) + addSessions : prevRemaining;
  const nextSessionsTotal = addSessions > 0 ? (prevTotal ?? 0) + addSessions : prevTotal;

  const updatePayload: Record<string, unknown> = {
    expires_at: calc.newExpiresAtIso,
    cancel_at: null,
    cancel_requested_at: null,
    cancel_effective_at: null,
    updated_at: nowIso,
  };
  if (addSessions > 0) {
    updatePayload.sessions_remaining = nextSessionsRemaining;
    updatePayload.sessions_total = nextSessionsTotal;
  }

  const { data: updatedRows, error: updateErr } = await db
    .from('memberships')
    .update(updatePayload)
    .eq('id', membershipId)
    .eq('tenant_id', tenantId)
    .in('status', ['active', 'paused'])
    .select('id, expires_at, sessions_remaining, sessions_total');

  if (updateErr) {
    console.error('[membership/renew] DB update failed:', updateErr.message);
    return clientErr(500, updateErr.message);
  }
  if (!updatedRows?.length) {
    return clientErr(409, 'The membership status changed while renewing; reload and try again.');
  }

  let paymentEventId: string | null = null;
  if (paymentAmountCents !== null && paymentMethod !== null) {
    const basePaymentEvent = {
      tenant_id: tenantId,
      family_id: mem.family_id as string,
      membership_id: membershipId,
      amount_cents: paymentAmountCents,
      status: 'paid',
      payment_method: paymentMethod,
    };
    const extendedPaymentEvent = {
      ...basePaymentEvent,
      revenue_category: mem.plan_type === 'otc' ? 'pack' : 'membership',
      description: cleanNote
        ? `Internal membership renewal (${mem.plan_name}) — ${cleanNote}`
        : `Internal membership renewal (${mem.plan_name})`,
    };

    let payRes = await db
      .from('payment_events')
      .insert(extendedPaymentEvent)
      .select('id')
      .single();

    if (payRes.error) {
      payRes = await db
        .from('payment_events')
        .insert(basePaymentEvent)
        .select('id')
        .single();
    }

    if (payRes.error) {
      console.error('[membership/renew] payment_events insert failed:', payRes.error.message);
      return clientErr(500, `Membership end date was extended, but recording the payment failed: ${payRes.error.message}`);
    }
    paymentEventId = (payRes.data?.id as string | undefined) ?? null;
  }

  const prevLabel = calc.previousEndDate ? formatIsoDateLong(calc.previousEndDate) : 'no end date';
  const newLabel = formatIsoDateLong(calc.newEndDate);
  const auditParts: string[] = [
    `Renewed membership end date from ${prevLabel} to ${newLabel}`,
  ];
  if (hadPendingCancel) {
    auditParts.push('(cleared pending cancellation)');
  }
  if (addSessions > 0) {
    auditParts.push(`+${addSessions} session${addSessions === 1 ? '' : 's'} (now ${nextSessionsRemaining} of ${nextSessionsTotal})`);
  }
  if (paymentAmountCents !== null && paymentMethod !== null) {
    auditParts.push(`internal payment $${(paymentAmountCents / 100).toFixed(2)} via ${paymentMethod.toUpperCase()}`);
  }
  if (cleanNote) {
    auditParts.push(`— ${cleanNote}`);
  }

  const { error: auditErr } = await db
    .from('membership_admin_events')
    .insert({
      tenant_id: tenantId,
      membership_id: membershipId,
      event_type: 'membership_renewed',
      note: auditParts.join(' · '),
      created_by: user.email ?? user.id,
    });

  if (auditErr) {
    console.error('[membership/renew] audit insert failed:', auditErr.message);
    return clientErr(500, `Membership was renewed, but audit record failed to save: ${auditErr.message}`);
  }

  return NextResponse.json({
    ok: true,
    membership_id: membershipId,
    previous_expires_at: (mem.expires_at as string | null) ?? null,
    expires_at: calc.newExpiresAtIso,
    previous_end_date: calc.previousEndDate,
    new_end_date: calc.newEndDate,
    extended_from: calc.extendedFrom,
    pending_cancellation_cleared: hadPendingCancel,
    sessions_added: addSessions,
    sessions_remaining: nextSessionsRemaining,
    sessions_total: nextSessionsTotal,
    payment_recorded: paymentAmountCents !== null,
    payment_event_id: paymentEventId,
    stripe_skipped: true,
  });
}

export const POST = ownerRoute(onPOST, { ids: { id: 'membership' } });
