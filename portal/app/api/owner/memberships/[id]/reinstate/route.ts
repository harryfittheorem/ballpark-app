import { ownerRoute } from '@/lib/owner/scope';
/**
 * POST /api/owner/memberships/[id]/reinstate
 *
 * Staff-initiated reinstatement of a cancelled membership.
 * - Auth: owner or admin role required, tenant-scoped.
 * - OTC packs: validates the pack is not expired and has remaining credits,
 *   then clears cancellation fields and restores status to 'active'.
 * - EFT plans: if the location is connected to Stripe, either re-attaches a
 *   still-active Stripe subscription (clearing cancel_at / cancel_at_period_end)
 *   or creates a fresh replacement subscription directly via Stripe using
 *   `payment_behavior=error_if_incomplete` and a reinstatement-specific
 *   idempotency key (never recovering a `canceled` / `incomplete_expired`
 *   subscription and never mutating DB status to `payment_overdue` on decline).
 *   If the location is not connected to Stripe, reinstates the DB row directly.
 * - Logs an audit row in `membership_admin_events`.
 */
import { type NextRequest, NextResponse } from 'next/server';
import { getRequestAuth } from '@/lib/supabase/requestAuth';
import { readAppRole, readTenantId } from '@/lib/auth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { AGENT_CEILING_HEADER, ceilingDenial } from '@/lib/agent/ceiling';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STRIPE_API_VERSION = '2024-06-20';

function err(status: number, message: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ ok: false, error: message, notPerformed: true, ...extra }, { status });
}

async function stripeRequest(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  secretKey: string,
  stripeAccountId: string | null,
  body?: Record<string, string>,
  idempotencyKey?: string,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secretKey}`,
    'Stripe-Version': STRIPE_API_VERSION,
  };
  if (stripeAccountId) headers['Stripe-Account'] = stripeAccountId;
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

  let encoded: string | undefined;
  if (method === 'POST') {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    encoded = Object.entries(body ?? {})
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
  }

  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers,
    body: encoded,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, data };
}

async function onPOST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: membershipId } = await params;

  let user;
  let tenantId;
  if (req.headers.get('authorization') != null) {
    const { requireOwnerAdmin } = await import('@/lib/mobileStaffAuth');
    const auth = await requireOwnerAdmin(req);
    if (!auth.ok) return err(auth.status, auth.error);
    user = auth.session.user;
    tenantId = auth.tenantId;
  } else {
    const web = await getRequestAuth();
    if (!web.user || !web.session || web.session.user?.id !== web.user.id) return err(401, 'Unauthorized');
    const role = readAppRole(web.session);
    if (role !== 'owner' && role !== 'admin') return err(403, 'Forbidden');
    user = web.user;
    tenantId = readTenantId(web.session);
    if (!tenantId) return err(401, 'No tenant in session');
  }

  const body = (await req.json().catch(() => ({}))) as { note?: string };
  const noteText = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null;

  const db = createServiceClient();

  const { data: mem, error: memErr } = await db
    .from('memberships')
    .select(`
      id, tenant_id, family_id, kid_id, plan_name, plan_type, status,
      amount_cents, stripe_price_id, sessions_remaining, expires_at,
      stripe_subscription_id, staff_enrollment_request_id,
      families!inner(stripe_connected_customer_id, stripe_customer_id, primary_location_id)
    `)
    .eq('id', membershipId)
    .eq('tenant_id', tenantId)
    .maybeSingle();

  if (memErr) return err(500, memErr.message);
  if (!mem) return err(404, 'Membership not found');

  if (mem.status === 'active') {
    return err(422, 'This membership is already active.');
  }
  if (mem.status !== 'cancelled') {
    return err(422, `Only cancelled memberships can be reinstated (current status: ${mem.status}).`);
  }

  const nowIso = new Date().toISOString();
  const clearCancelFields = {
    status: 'active',
    cancelled_at: null,
    cancel_at: null,
    cancel_effective_at: null,
    cancel_requested_at: null,
    pause_start: null,
    pause_end: null,
    paused_at: null,
    payment_failed_at: null,
    payment_failure_count: 0,
    payment_pause_scheduled_at: null,
    payment_paused_reason: null,
    updated_at: nowIso,
  };

  // ── OTC session pack reinstatement ─────────────────────────────────────────
  if (mem.plan_type === 'otc') {
    if (mem.expires_at && new Date(mem.expires_at as string).getTime() <= Date.now()) {
      return err(422, 'This session pack has expired and cannot be reinstated.');
    }
    if (mem.sessions_remaining !== null && (mem.sessions_remaining as number) <= 0) {
      return err(422, 'This session pack has 0 credits remaining and cannot be reinstated.');
    }

    const { data: updated, error: updateErr } = await db
      .from('memberships')
      .update(clearCancelFields)
      .eq('id', membershipId)
      .eq('tenant_id', tenantId)
      .eq('status', 'cancelled')
      .select('id');

    if (updateErr) return err(500, updateErr.message);
    if (!updated?.length) return err(409, 'The membership changed while reinstating; reload and try again.');

    await db.from('membership_admin_events').insert({
      membership_id: membershipId,
      tenant_id: tenantId,
      event_type: 'reinstate',
      note: noteText ?? 'Cancelled OTC session pack reinstated by staff.',
      created_by: user.email ?? user.id,
    }).then(null, () => {});

    return NextResponse.json({
      ok: true,
      status: 'active',
      stripe_skipped: true,
      reason: 'otc_plan',
    });
  }

  // ── EFT subscription reinstatement ─────────────────────────────────────────
  const fam = mem.families as unknown as {
    stripe_connected_customer_id: string | null;
    stripe_customer_id?: string | null;
    primary_location_id: string | null;
  };

  let stripeAccountId: string | null = null;
  let stripeConnected = false;
  if (fam.primary_location_id) {
    const { data: loc } = await db
      .from('locations')
      .select('stripe_account_id, stripe_onboarding_status')
      .eq('id', fam.primary_location_id)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    stripeAccountId = (loc?.stripe_account_id as string | null) ?? null;
    stripeConnected = Boolean(stripeAccountId && loc?.stripe_onboarding_status === 'connected');
  }

  const stripeKey = process.env.STRIPE_SECRET_KEY;

  if (!stripeConnected || !stripeKey) {
    const { data: updated, error: updateErr } = await db
      .from('memberships')
      .update(clearCancelFields)
      .eq('id', membershipId)
      .eq('tenant_id', tenantId)
      .eq('status', 'cancelled')
      .select('id');

    if (updateErr) return err(500, updateErr.message);
    if (!updated?.length) return err(409, 'The membership changed while reinstating; reload and try again.');

    await db.from('membership_admin_events').insert({
      membership_id: membershipId,
      tenant_id: tenantId,
      event_type: 'reinstate',
      note: noteText ?? 'Cancelled membership reinstated by staff (Stripe not connected).',
      created_by: user.email ?? user.id,
    }).then(null, () => {});

    return NextResponse.json({
      ok: true,
      status: 'active',
      stripe_skipped: true,
      reason: 'stripe_not_connected',
    });
  }

  // Destination-charge subscriptions (how activation creates them) live on the
  // platform account with the platform customer; older direct ones live on the
  // location's account. Decide from where the previous subscription actually is.
  const existingSubId = mem.stripe_subscription_id as string | null;
  const platform = Boolean(fam.stripe_customer_id) && (!existingSubId
    || (await stripeRequest('GET', `subscriptions/${encodeURIComponent(existingSubId)}`, stripeKey, null)).ok);
  const billingAccount = platform ? null : stripeAccountId;
  const customerId = platform ? fam.stripe_customer_id! : fam.stripe_connected_customer_id;

  if (!customerId) {
    return err(
      422,
      'No saved payment method. Ask the family to add a card before reinstating an EFT membership.',
      { status: 'needs_payment_method' },
    );
  }

  let subscriptionId: string | null = null;
  let nextBillingAt: string | null = null;
  let reattached = false;

  // 1. If a Stripe subscription ID exists, check whether it is still active/trialing
  //    (e.g. scheduled cancel_at_period_end) and re-attach it cleanly without double billing.
  //    Never recover `canceled` or `incomplete_expired` subscriptions.
  if (existingSubId) {
    const existingRes = await stripeRequest(
      'GET',
      `subscriptions/${encodeURIComponent(existingSubId)}`,
      stripeKey,
      billingAccount,
    );
    const existingStatus = existingRes.data.status as string | undefined;
    if (existingRes.ok && (existingStatus === 'active' || existingStatus === 'trialing')) {
      const needsClear =
        existingRes.data.cancel_at_period_end === true || existingRes.data.cancel_at != null;
      if (needsClear) {
        const clearRes = await stripeRequest(
          'POST',
          `subscriptions/${encodeURIComponent(existingSubId)}`,
          stripeKey,
          billingAccount,
          { cancel_at_period_end: 'false', cancel_at: '' },
        );
        if (!clearRes.ok) {
          const msg = (clearRes.data.error as { message?: string } | undefined)?.message ?? 'Stripe error';
          return err(502, `Could not re-attach Stripe subscription: ${msg}`);
        }
      }
      subscriptionId = existingSubId;
      const periodEnd = existingRes.data.current_period_end as number | undefined;
      nextBillingAt = periodEnd ? new Date(periodEnd * 1000).toISOString() : null;
      reattached = true;
    }
  }

  // 2. Otherwise create a brand-new replacement Stripe subscription directly.
  //    Uses `payment_behavior=error_if_incomplete` so a declined initial charge
  //    fails cleanly without creating a dangling incomplete subscription or
  //    mutating the membership DB row to `payment_overdue`.
  if (!subscriptionId) {
    const amountCents = typeof mem.amount_cents === 'number' ? mem.amount_cents : 0;
    const ceiling = req.headers.get(AGENT_CEILING_HEADER);
    if (ceiling) {
      if (amountCents <= 0) {
        return err(403, 'Cannot verify reinstatement charge amount against the agent payment limit.');
      }
      const refusal = ceilingDenial(ceiling, amountCents);
      if (refusal) return err(403, refusal);
    }

    // Verify customer has a saved card on the connected account
    const pmRes = await stripeRequest(
      'GET',
      `customers/${encodeURIComponent(customerId)}/payment_methods?type=card&limit=1`,
      stripeKey,
      billingAccount,
    );
    if (!pmRes.ok || !Array.isArray(pmRes.data.data)) {
      const msg = (pmRes.data.error as { message?: string } | undefined)?.message ?? `Stripe error (${pmRes.status})`;
      return err(502, `Could not verify saved payment method: ${msg}. Membership remains cancelled.`);
    }
    const cards = pmRes.data.data as Array<{ id?: string }>;
    const defaultPaymentMethod = cards[0]?.id;
    if (!defaultPaymentMethod) {
      return err(
        422,
        'No saved payment method. Ask the family to add a card before reinstating an EFT membership.',
        { status: 'needs_payment_method' },
      );
    }

    // Resolve or create a recurring monthly Stripe Price
    let priceId = (mem.stripe_price_id as string | null) ?? null;
    // A later price change leaves the stored price behind; never restart at the old amount.
    if (platform && priceId) {
      const stored = await stripeRequest('GET', `prices/${encodeURIComponent(priceId)}`, stripeKey, billingAccount);
      if (!stored.ok || stored.data.active !== true || stored.data.unit_amount !== amountCents) priceId = null;
    }
    if (!priceId) {
      if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
        return err(422, 'Membership has no valid monthly price configured for Stripe billing.');
      }
      const priceRes = await stripeRequest(
        'POST',
        'prices',
        stripeKey,
        billingAccount,
        {
          currency: 'usd',
          unit_amount: String(amountCents),
          'recurring[interval]': 'month',
          'product_data[name]': (mem.plan_name as string) || 'Monthly Membership',
        },
      );
      if (!priceRes.ok || typeof priceRes.data.id !== 'string') {
        const msg = (priceRes.data.error as { message?: string } | undefined)?.message ?? 'Could not create Stripe price';
        return err(502, `Could not restart Stripe billing: ${msg}. Membership remains cancelled.`);
      }
      priceId = priceRes.data.id;
    }

    // Same destination routing and fee that billing activation uses.
    let destination: Record<string, string> = {};
    if (platform) {
      const fees = await import('@/lib/stripe/processingFees');
      destination = {
        on_behalf_of: stripeAccountId!,
        'transfer_data[destination]': stripeAccountId!,
        application_fee_percent: String(fees.getRecurringApplicationFeePercent(await fees.loadTenantProcessingFeeConfig(db, tenantId))),
      };
    }

    const reqIdemKey = req.headers.get('Idempotency-Key')?.trim();
    const idemKey = reqIdemKey || `reinstate-${membershipId}-${Date.now()}`;

    const subRes = await stripeRequest(
      'POST',
      'subscriptions',
      stripeKey,
      billingAccount,
      {
        customer: customerId,
        ...destination,
        'items[0][price]': priceId,
        default_payment_method: defaultPaymentMethod,
        payment_behavior: 'error_if_incomplete',
        'metadata[membership_id]': membershipId,
        'metadata[reinstatement]': 'true',
      },
      idemKey,
    );

    if (!subRes.ok || typeof subRes.data.id !== 'string') {
      const stripeErr = subRes.data.error as { type?: string; message?: string } | undefined;
      const msg = stripeErr?.message ?? `Stripe billing error (${subRes.status})`;
      const status = stripeErr?.type === 'card_error' || subRes.status === 402 ? 422 : 502;
      return err(
        status,
        `Could not charge saved card to reinstate membership: ${msg}. Membership remains cancelled.`,
      );
    }

    const newSubId = subRes.data.id;
    const stripeStatus = (subRes.data.status as string | undefined) ?? null;

    // Defensive guard: if Stripe somehow returned a non-active subscription,
    // cancel it immediately so no dangling subscription is left behind and the
    // membership stays cleanly `cancelled`.
    if (stripeStatus !== 'active' && stripeStatus !== 'trialing') {
      await stripeRequest(
        'DELETE',
        `subscriptions/${encodeURIComponent(newSubId)}`,
        stripeKey,
        billingAccount,
      ).catch(() => {});
      return err(
        422,
        `Stripe subscription could not be activated immediately (status: "${stripeStatus ?? 'unknown'}"). Membership remains cancelled — ask the family to update their card.`,
      );
    }

    subscriptionId = newSubId;
    const periodEnd = subRes.data.current_period_end as number | undefined;
    nextBillingAt = periodEnd ? new Date(periodEnd * 1000).toISOString() : null;
  }

  // 3. Clear cancellation fields and restore active status in DB
  const { data: updated, error: updateErr } = await db
    .from('memberships')
    .update({
      ...clearCancelFields,
      stripe_subscription_id: subscriptionId,
      ...(nextBillingAt ? { next_billing_at: nextBillingAt } : {}),
    })
    .eq('id', membershipId)
    .eq('tenant_id', tenantId)
    .eq('status', 'cancelled')
    .select('id');

  if (updateErr || !updated?.length) {
    return err(
      500,
      updateErr?.message ?? 'Stripe billing was restored, but updating the membership record failed.',
    );
  }

  await db.from('membership_admin_events').insert({
    membership_id: membershipId,
    tenant_id: tenantId,
    event_type: 'reinstate',
    note:
      noteText ??
      (reattached
        ? `Cancelled membership reinstated by staff (re-attached Stripe subscription ${subscriptionId}).`
        : `Cancelled membership reinstated by staff (new Stripe subscription ${subscriptionId}).`),
    created_by: user.email ?? user.id,
  }).then(null, () => {});

  return NextResponse.json({
    ok: true,
    status: 'active',
    subscription_id: subscriptionId,
    next_billing_at: nextBillingAt,
    reattached,
  });
}

export const POST = ownerRoute(onPOST, { ids: { id: 'membership' } });
