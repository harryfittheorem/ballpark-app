import { ownerRoute } from '@/lib/owner/scope';
import { agentTarget } from '@/lib/agent/requestScope';
/**
 * POST /api/memberships/activate
 *
 * Combined membership activation endpoint. Behaviour depends on plan type and
 * whether the family has a saved payment method:
 *
 * EFT + has payment method (stripe_connected_customer_id):
 *   1. Validate promo code (read-only preview) if provided — get stripe_promotion_code_id.
 *      Passes plan_name so PLAN_MISMATCH fires if applicable_plan_names is set.
 *   2. Try to create the Stripe Subscription FIRST (with promotion code if provided).
 *   3. Only mark membership active AFTER Stripe succeeds.
 *   4. Atomically consume promo code (consume_promo_code RPC, SELECT FOR UPDATE):
 *      - On success: redemptions_used incremented, done.
 *      - On EXHAUSTED: a concurrent activation beat us to the last redemption.
 *        We immediately cancel the just-created Stripe subscription to compensate
 *        (prevents over-redemption at the billing level), then return 422.
 *      - On any other error: non-fatal, log only — subscription is already live.
 *   Returns 502 if Stripe subscription creation fails (membership unchanged).
 *
 * No saved card or already active: refuse with 422 before activation.
 * OTC with a saved card:
 *   - Mark membership active immediately (Stripe skipped).
 *
 * Body: { membership_id: string, promo_code?: string }
 *
 * Returns:
 *   { ok: true, subscription_id, next_billing_at, subscription_status }  — EFT success
 *   { ok: true, stripe_skipped: true, reason: string }                   — non-EFT
 *   { error: string }  with 4xx/5xx                                      — failure
 */

import { type NextRequest, NextResponse } from 'next/server';
import { enrollmentAuth } from '@/lib/enrollmentAuth';
import { readAppRole, readTenantId } from '@/lib/auth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { AGENT_CEILING_HEADER } from '@/lib/agent/ceiling';
import { validateFutureChargeDate } from '@/lib/futureChargeDate';
import {
  claimIdempotencyKey,
  completeIdempotencyKey,
  readIdempotencyKey,
  releaseIdempotencyKey,
  withIdempotencyHold,
  type IdempotencyHold,
} from '@/lib/actionGuard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STRIPE_VERSION = '2024-06-20';
const ACTIVATE_IDEM_TTL_MS = 10 * 60_000;

function err(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

const PROMO_ERROR_MESSAGES: Record<string, string> = {
  INVALID: 'This promo code is invalid.',
  EXPIRED: 'This promo code has expired.',
  EXHAUSTED: 'This promo code has reached its maximum number of uses.',
  PLAN_MISMATCH: 'This promo code does not apply to this membership plan.',
  FORBIDDEN: 'Not authorized to use promo codes.',
};

/**
 * Cancel a Stripe subscription immediately (best-effort compensating action).
 * Used when consume_promo_code returns EXHAUSTED after the subscription was created.
 */
async function cancelStripeSubscription(
  subscriptionId: string,
  stripeKey: string,
  stripeAccountId?: string | null,
): Promise<void> {
  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${stripeKey}`,
      'Stripe-Version': STRIPE_VERSION,
    };
    if (stripeAccountId) headers['Stripe-Account'] = stripeAccountId;

    const res = await fetch(
      `https://api.stripe.com/v1/subscriptions/${encodeURIComponent(subscriptionId)}`,
      {
        method: 'DELETE',
        headers,
      },
    );
    if (!res.ok) {
      const body = await res.text();
      console.error(
        '[memberships/activate] compensating Stripe cancel failed:',
        res.status,
        body,
      );
    }
  } catch (e) {
    console.error(
      '[memberships/activate] compensating Stripe cancel threw:',
      e instanceof Error ? e.message : String(e),
    );
  }
}

async function handlePost(req: NextRequest, hold: IdempotencyHold) {
  const { supabase, session } = await enrollmentAuth(req);
  if (!session) return err(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && !agentTarget(session?.user?.id)) return err(403, 'Forbidden');

  const tenantId = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session);
  if (!tenantId) return err(401, 'No tenant in session');

  let body: {
    membership_id?: string;
    promo_code?: string;
    first_charge_date?: string;
    idempotencyKey?: string;
    link_only?: boolean;
  };
  try {
    body = await req.json();
  } catch {
    return err(400, 'Invalid JSON body');
  }

  const { membership_id, promo_code, first_charge_date } = body;
  if (!membership_id) return err(422, 'membership_id required');

  const trimmedPromoCode = promo_code?.trim() || null;

  let validatedFirstChargeDate: string | null = null;
  if (first_charge_date !== undefined && first_charge_date !== null && first_charge_date !== '') {
    const check = validateFutureChargeDate(first_charge_date, { label: 'First charge date' });
    if (!check.ok) return err(422, check.error);
    validatedFirstChargeDate = check.dateStr;
  }

  // ── 1. Load membership (tenant-scoped, include plan_name for promo plan check) ──
  const { data: mem, error: memErr } = await supabase
    .from('memberships')
    .select('id, plan_name, plan_type, status, stripe_subscription_id, family_id, tenant_id, families!inner(stripe_customer_id, stripe_connected_customer_id, primary_location_id)')
    .eq('id', membership_id)
    .eq('tenant_id', tenantId)
    .single();

  if (memErr || !mem) return err(404, 'Membership not found or access denied');
  if (validatedFirstChargeDate && mem.plan_type !== 'eft') {
    return err(422, 'First charge date is only supported for recurring EFT memberships');
  }
  // Authenticated staff have SELECT-only access to billing tables. Keep that
  // boundary: after verified role/tenant and RLS-scoped membership lookup,
  // perform narrowly tenant-scoped writes exclusively on the server.
  const billingClient = createServiceClient();

  const fam = mem.families as unknown as {
    stripe_customer_id: string | null;
    stripe_connected_customer_id: string | null;
    primary_location_id: string;
  };
  const noCard = () => NextResponse.json({ ok: false, notPerformed: true, status: 'needs_payment_method',
    error: 'No saved payment method. Ask the family to add a card before activation.' }, { status: 422 });
  if (mem.status === 'cancelled') {
    return NextResponse.json({ ok: false, notPerformed: true,
      error: 'This membership is already cancelled. Nothing was charged.' }, { status: 422 });
  }
  const isLinkingActiveEft = mem.status === 'active' && mem.plan_type === 'eft' && !mem.stripe_subscription_id;
  if (mem.status === 'active' && !isLinkingActiveEft) {
    return NextResponse.json({ ok: false, notPerformed: true,
      error: 'This membership is already active. Nothing was charged.' }, { status: 422 });
  }
  if (!fam.stripe_customer_id && !fam.stripe_connected_customer_id) return noCard();
  const planName = (mem.plan_name as string | null) ?? null;

  // Deterministic idempotency guard against double-clicks / concurrent retries
  const rawIdemKey = readIdempotencyKey(req, body);
  const deterministicKey = rawIdemKey
    ? `membership-activate:${tenantId}:${membership_id}:${rawIdemKey}`
    : `membership-activate:${tenantId}:${membership_id}:${isLinkingActiveEft ? 'link' : 'activate'}:${trimmedPromoCode ?? 'none'}`;
  const claim = claimIdempotencyKey(deterministicKey, ACTIVATE_IDEM_TTL_MS);
  if (claim.state === 'in_flight') {
    return err(409, 'Billing setup is already in progress for this membership.');
  }
  if (claim.state === 'replay') {
    return NextResponse.json(claim.responseBody, { status: claim.responseStatus });
  }
  hold.key = deterministicKey;

  // ── 2. Validate promo code (read-only — get stripe_promotion_code_id) ─────────
  // Passes plan_name so PLAN_MISMATCH fires when applicable_plan_names is non-empty
  // and this plan is not in the allowed list.
  // Actual atomic consumption (with row lock) happens AFTER Stripe succeeds.
  let stripePromotionCodeId: string | null = null;

  if (trimmedPromoCode) {
    const { data: promoResult, error: promoErr } = await supabase.rpc(
      'validate_promo_code',
      {
        p_code: trimmedPromoCode,
        p_plan_name: planName,
      },
    );

    if (promoErr) {
      console.error('[memberships/activate] validate_promo_code error:', promoErr.message);
      return err(500, `Promo code validation error: ${promoErr.message}`);
    }

    const result = promoResult as {
      ok: boolean;
      error_code?: string;
      stripe_promotion_code_id?: string;
    };

    if (!result.ok) {
      const errorCode = result.error_code ?? 'INVALID';
      const message = PROMO_ERROR_MESSAGES[errorCode] ?? 'This promo code is invalid.';
      return err(422, message);
    }

    stripePromotionCodeId = result.stripe_promotion_code_id ?? null;
  }

  // ── 3. Determine whether Stripe should be attempted ─────────────────────────
  const shouldCreateSubscription = mem.plan_type === 'eft';

  if (!shouldCreateSubscription) {
    // A connected customer can exist before card setup completes. EFT checks
    // this in the subscription function; OTC has no such downstream check.
    const { data: location } = await billingClient.from('locations').select('stripe_account_id')
      .eq('id', fam.primary_location_id).eq('tenant_id', tenantId).maybeSingle();
    const account = location?.stripe_account_id;
    if (!account || !process.env.STRIPE_SECRET_KEY) return err(422, 'Cannot verify saved cards for this location.');
    const usePlatformCustomer = Boolean(fam.stripe_customer_id);
    const activeCustomerId = fam.stripe_customer_id ?? fam.stripe_connected_customer_id;
    if (!activeCustomerId) return noCard();
    const response = await fetch(
      `https://api.stripe.com/v1/customers/${encodeURIComponent(activeCustomerId)}/payment_methods?type=card&limit=1`,
      {
        cache: 'no-store',
        headers: {
          Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
          ...(!usePlatformCustomer ? { 'Stripe-Account': account } : {}),
        },
      },
    );
    const cards = await response.json();
    if (!response.ok || !Array.isArray(cards.data)) return err(502, 'Unable to verify the saved card.');
    if (!cards.data.length) return noCard();
    if (mem.status !== 'active') {
      const { error: updateErr } = await billingClient
        .from('memberships')
        .update({ status: 'active', updated_at: new Date().toISOString() })
        .eq('id', membership_id)
        .eq('tenant_id', tenantId)
        .select('id')
        .single();

      if (updateErr) return err(500, `DB error: ${updateErr.message}`);
    }

    const otcPayload = {
      ok: true,
      stripe_skipped: true,
      reason: 'not_eft_plan',
    };
    completeIdempotencyKey(deterministicKey, 200, otcPayload, ACTIVATE_IDEM_TTL_MS);
    return NextResponse.json(otcPayload);
  }

  // ── 4. EFT + payment method: create Stripe subscription ─────────────────────
  // A delegated agent with an owner-chosen payment limit: the first invoice
  // is created and charged inside the billing function, so its amount cannot
  // be confirmed beforehand here. Fail closed instead of risking a charge
  // above the limit. (Full delegation has no limit and proceeds.)
  if (req.headers.get(AGENT_CEILING_HEADER)) {
    return err(403, 'This agent connection has an owner-chosen payment limit, and the first charge for this membership cannot be confirmed against it in advance. Nothing was charged. The owner can activate it, or reconnect the agent without a limit.');
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!supabaseUrl) return err(500, 'NEXT_PUBLIC_SUPABASE_URL not configured');

  let subscriptionId: string;
  let nextBillingAt: string | null;
  let stripeStatus: string | null = null;
  let connectedAccountId: string | null = null;
  let recoveryIntent: { client_secret: string; connected_account_id: string | null; intent_type: 'payment'; payment_status?: string } | undefined;

  const stripeIdempotencyKey = isLinkingActiveEft
    ? `link-subscription-${membership_id}`
    : `activate-subscription-${membership_id}`;

  try {
    const fnBody: Record<string, unknown> = {
      membership_id,
      idempotency_key: stripeIdempotencyKey,
    };
    if (stripePromotionCodeId) fnBody.stripe_promotion_code_id = stripePromotionCodeId;
    if (validatedFirstChargeDate) fnBody.first_charge_date = validatedFirstChargeDate;

    const fnRes = await fetch(`${supabaseUrl}/functions/v1/stripe-create-subscription`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify(fnBody),
    });

    const fnData = await fnRes.json() as {
      subscription_id?: string;
      next_billing_at?: string;
      status?: string;
      payment_intent_client_secret?: string | null;
      connected_account_id?: string;
      payment_intent_status?: string;
      error?: { code?: string; message?: string };
    };

    if (!fnRes.ok || !fnData.subscription_id) {
      if (fnData.error?.code === 'no_payment_method') return noCard();
      const msg = typeof fnData.error === 'object'
        ? fnData.error?.message
        : String(fnData.error ?? `Edge function error ${fnRes.status}`);
      console.error('[memberships/activate] stripe-create-subscription failed:', msg);
      return NextResponse.json(
        {
          error: isLinkingActiveEft
            ? `Could not start Stripe billing: ${msg}. Please ensure the family has saved a payment card, then try again.`
            : `Could not start Stripe billing: ${msg}. Membership was not activated. ` +
              `Please ensure the family has saved a payment card, then try again.`,
        },
        { status: 502 },
      );
    }

    subscriptionId = fnData.subscription_id;
    nextBillingAt = fnData.next_billing_at ?? null;
    stripeStatus = fnData.status ?? null;
    connectedAccountId = fnData.connected_account_id ?? null;
    if (fnData.payment_intent_client_secret) {
      recoveryIntent = {
        client_secret: fnData.payment_intent_client_secret,
        connected_account_id: fnData.connected_account_id ?? null,
        intent_type: 'payment',
        payment_status: fnData.payment_intent_status,
      };
    }
  } catch (fetchErr) {
    const msg = fetchErr instanceof Error ? fetchErr.message : 'Unknown error';
    console.error('[memberships/activate] fetch error:', msg);
    return NextResponse.json(
      {
        error: isLinkingActiveEft
          ? `Could not reach Stripe billing service: ${msg}.`
          : `Could not reach Stripe billing service: ${msg}. Membership was not activated.`,
      },
      { status: 502 },
    );
  }

  // ── 5. Mark membership active ────────────────────────────────────────────────
  const stripeConfirmedActive = stripeStatus === 'active' || stripeStatus === 'trialing';
  const { error: updateErr } = await billingClient
    .from('memberships')
    .update({
      stripe_subscription_id: subscriptionId,
      ...(nextBillingAt ? { next_billing_at: nextBillingAt } : {}),
      ...(stripeConfirmedActive ? { status: 'active' } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq('id', membership_id)
    .eq('tenant_id', tenantId)
    .select('id')
    .single();
  if (updateErr) {
    console.error('[memberships/activate] DB activate update failed:', updateErr.message);
    return err(500, 'Stripe billing was created but its membership link could not be saved. Retry confirmation, not a new enrollment.');
  }

  // ── 6. Atomically consume promo code (SELECT FOR UPDATE) ──────────────────────
  // consume_promo_code re-validates the code under a row lock and atomically
  // increments redemptions_used, preventing concurrent over-redemption.
  //
  // Called AFTER Stripe succeeds so redemptions are never counted for failed billings.
  //
  // EXHAUSTED edge case: a concurrent activation consumed the last redemption between
  // our validate (step 2) and here. We cancel the just-created Stripe subscription as
  // a compensating action to prevent the discount being applied when it shouldn't be.
  if (trimmedPromoCode) {
    const { data: consumeResult, error: consumeErr } = await supabase.rpc(
      'consume_promo_code',
      {
        p_code: trimmedPromoCode,
        p_plan_name: planName,
      },
    );

    if (consumeErr) {
      // Non-fatal: subscription is live, log and continue
      console.error('[memberships/activate] consume_promo_code RPC error:', consumeErr.message);
    } else {
      const result = consumeResult as { ok: boolean; error_code?: string };
      if (!result.ok && result.error_code === 'EXHAUSTED') {
        // Compensate: cancel the subscription on the connected account and revert the membership link
        if (stripeKey) {
          let acctId = connectedAccountId;
          if (!acctId && fam.primary_location_id) {
            const { data: locRow } = await billingClient
              .from('locations')
              .select('stripe_account_id')
              .eq('id', fam.primary_location_id)
              .eq('tenant_id', tenantId)
              .maybeSingle();
            acctId = (locRow?.stripe_account_id as string | null) ?? null;
          }
          await cancelStripeSubscription(subscriptionId, stripeKey, acctId);
        }
        await billingClient
          .from('memberships')
          .update({
            status: mem.status,
            stripe_subscription_id: mem.stripe_subscription_id,
            updated_at: new Date().toISOString(),
          })
          .eq('id', membership_id)
          .eq('tenant_id', tenantId);
        return err(
          422,
          'This promo code was just fully redeemed by another activation. ' +
            'The subscription has been cancelled. Please try again without a promo code ' +
            'or contact support.',
        );
      } else if (!result.ok) {
        // Other errors (INVALID, EXPIRED, etc.) after Stripe success — log only
        console.warn(
          '[memberships/activate] consume_promo_code non-exhausted failure:',
          result.error_code,
        );
      }
    }
  }

  const successPayload = {
    ok: true,
    subscription_id: subscriptionId,
    next_billing_at: nextBillingAt,
    subscription_status: stripeStatus,
    ...(isLinkingActiveEft ? { linked_existing_active: true } : {}),
    ...(recoveryIntent ? { recovery_intent: recoveryIntent } : {}),
  };
  // Only cache replay when Stripe confirmed the subscription active/trialing.
  // If the initial invoice is incomplete/requires recovery, release the hold so
  // recovery retries re-query Stripe after the family updates their card.
  if (stripeConfirmedActive) {
    completeIdempotencyKey(deterministicKey, 200, successPayload, ACTIVATE_IDEM_TTL_MS);
  }
  return NextResponse.json(successPayload);
}

async function onPOST(req: NextRequest) {
  return withIdempotencyHold((hold) => handlePost(req, hold));
}

export const POST = ownerRoute(onPOST);
