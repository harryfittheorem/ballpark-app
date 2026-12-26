import { ownerRoute } from '@/lib/owner/scope';
import { agentTarget } from '@/lib/agent/requestScope';
/**
 * POST /api/owner/memberships/[id]/price
 *
 * Staff action: update an individual member's recurring billing price.
 *
 * Body: {
 *   amount_cents: number   (positive integer, <= 10_000_000)
 *   note?: string          (optional staff reason recorded in audit log)
 * }
 *
 * Verifies owner/admin auth, tenant isolation, and merchant ownership
 * (respecting BILLING_SAFETY_ENABLED). When a Stripe subscription is linked,
 * updates the subscription item's recurring price on the connected account
 * using inline price_data with proration_behavior=none so the new price
 * takes effect cleanly on the next billing cycle without proration.
 * Updates memberships.amount_cents and inserts a membership_admin_events row.
 */

import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import { agreementIfSchemaReady, billingSafetyEnabled } from '@/lib/stripe/billingSafety';
import { AGENT_CEILING_HEADER, ceilingDenial } from '@/lib/agent/ceiling';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STRIPE_API_VERSION = '2024-06-20';
const MAX_AMOUNT_CENTS = 10_000_000; // $100,000.00 safety ceiling

function clientErr(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

function encodeForm(obj: Record<string, string | number>): string {
  return Object.entries(obj)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
}

async function stripeRequest(
  method: 'GET' | 'POST',
  path: string,
  secretKey: string,
  connectedAccountId: string | null,
  params?: Record<string, string | number>,
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secretKey}`,
    'Stripe-Version': STRIPE_API_VERSION,
    ...(connectedAccountId ? { 'Stripe-Account': connectedAccountId } : {}),
  };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers,
    ...(method === 'POST' && params ? { body: encodeForm(params) } : {}),
  });
  const data = await res.json() as Record<string, unknown>;
  if (!res.ok) {
    const err = data.error as { message?: string } | undefined;
    throw new Error(err?.message ?? `Stripe error ${res.status}`);
  }
  return data;
}

type StripeSubItem = {
  id: string;
  price?: {
    currency?: string;
    product?: string | { id?: string };
    recurring?: {
      interval?: string;
      interval_count?: number;
    };
  };
};

async function onPOST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: membershipId } = await params;
  if (!membershipId) return clientErr(400, 'Missing membership id');

  const phone = req.headers.get('authorization') != null
    ? await (await import('@/lib/phoneStaff')).phoneStaff(req)
    : null;
  const userClient = phone?.client ?? await createClient();
  const session = phone ? phone.session : (await userClient.auth.getSession()).data.session;
  if (!session) return clientErr(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && !agentTarget(session?.user?.id)) return clientErr(403, 'Forbidden');

  const tenantId = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session) ?? process.env.PORTAL_TENANT_ID ?? '';
  if (!tenantId) return clientErr(403, 'No tenant in token — re-authenticate');

  const body = await req.json().catch(() => ({})) as {
    amount_cents?: unknown;
    note?: unknown;
  };

  const amountCents = typeof body.amount_cents === 'number' ? body.amount_cents : NaN;
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > MAX_AMOUNT_CENTS) {
    return clientErr(422, 'amount_cents must be a positive integer up to 10000000');
  }

  // An agent connection's owner-chosen payment limit also bounds the recurring amount it may set.
  const ceilingRefusal = ceilingDenial(req.headers.get(AGENT_CEILING_HEADER), amountCents);
  if (ceilingRefusal) return clientErr(403, ceilingRefusal.replace('The amount due', 'The new price').replace('Nothing was charged.', 'The price was not changed.'));

  const cleanNote = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';

  const supabase = createServiceClient();

  const { data: mem, error: memErr } = await supabase
    .from('memberships')
    .select(`
      id, plan_name, plan_type, status, amount_cents,
      stripe_subscription_id, tenant_id, family_id,
      families!inner(id, primary_location_id)
    `)
    .eq('id', membershipId)
    .eq('tenant_id', tenantId)
    .single();

  if (memErr || !mem) {
    return clientErr(404, 'Membership not found or access denied');
  }

  if (mem.plan_type !== 'eft') {
    return clientErr(422, 'Recurring billing price changes only apply to EFT (recurring) memberships');
  }

  if (mem.status === 'cancelled') {
    return clientErr(422, 'Cannot change recurring billing price on a cancelled membership');
  }

  const oldAmountCents = typeof mem.amount_cents === 'number' ? mem.amount_cents : 0;
  if (amountCents === oldAmountCents) {
    return clientErr(422, 'New price must be different from the current price');
  }

  let stripeUpdated = false;

  if (mem.stripe_subscription_id) {
    const stripeKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeKey) return clientErr(500, 'Stripe not configured');

    const fam = mem.families as unknown as { id: string; primary_location_id: string };
    const { data: location } = await supabase
      .from('locations')
      .select('stripe_account_id')
      .eq('id', fam.primary_location_id)
      .single();

    let connectedAccountId = (location?.stripe_account_id as string | null) ?? null;
    let safetyBound = false;

    if (billingSafetyEnabled()) {
      try {
        const bound = await agreementIfSchemaReady(supabase, membershipId, tenantId);
        if (bound) {
          connectedAccountId = bound.stripe_account_id;
          safetyBound = true;
        }
      } catch {
        return clientErr(
          409,
          'Price change needs verified original merchant ownership. No subscription was changed.',
        );
      }
    }

    if (!connectedAccountId) {
      return clientErr(409, 'Originating merchant Stripe account required');
    }

    try {
      let chargeAccount: string | null = safetyBound ? connectedAccountId : null;
      let sub: Record<string, unknown>;
      try {
        sub = await stripeRequest(
          'GET',
          `subscriptions/${encodeURIComponent(mem.stripe_subscription_id as string)}`,
          stripeKey,
          chargeAccount,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (safetyBound || !connectedAccountId || !/no such subscription/i.test(message)) throw error;
        chargeAccount = connectedAccountId;
        sub = await stripeRequest(
          'GET',
          `subscriptions/${encodeURIComponent(mem.stripe_subscription_id as string)}`,
          stripeKey,
          chargeAccount,
        );
      }

      const items = ((sub.items as { data?: StripeSubItem[] } | undefined)?.data ?? []);
      const firstItem = items[0];
      if (!firstItem?.id) {
        return clientErr(422, 'Stripe subscription has no billable items');
      }

      const rawProduct = firstItem.price?.product;
      const productId = typeof rawProduct === 'string' ? rawProduct : rawProduct?.id;
      if (!productId) {
        return clientErr(422, 'Stripe subscription item is missing a product reference');
      }

      const currency = firstItem.price?.currency ?? 'usd';
      const interval = firstItem.price?.recurring?.interval ?? 'month';
      const intervalCount = firstItem.price?.recurring?.interval_count ?? 1;

      await stripeRequest(
        'POST',
        `subscriptions/${encodeURIComponent(mem.stripe_subscription_id as string)}`,
        stripeKey,
        chargeAccount,
        {
          'items[0][id]': firstItem.id,
          'items[0][price_data][currency]': currency,
          'items[0][price_data][product]': productId,
          'items[0][price_data][unit_amount]': amountCents,
          'items[0][price_data][recurring][interval]': interval,
          'items[0][price_data][recurring][interval_count]': intervalCount,
          proration_behavior: 'none',
        },
      );
      stripeUpdated = true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[membership/price] Stripe error:', msg);
      return clientErr(502, msg);
    }
  }

  const { error: updateErr } = await supabase
    .from('memberships')
    .update({
      amount_cents: amountCents,
      updated_at: new Date().toISOString(),
    })
    .eq('id', membershipId)
    .eq('tenant_id', tenantId);

  if (updateErr) {
    console.error('[membership/price] DB update failed:', updateErr.message);
    return clientErr(
      500,
      stripeUpdated
        ? `Stripe price was updated but saving to database failed: ${updateErr.message}`
        : updateErr.message,
    );
  }

  const oldDollars = `$${(oldAmountCents / 100).toFixed(2)}`;
  const newDollars = `$${(amountCents / 100).toFixed(2)}`;
  const auditNote = [
    `Recurring billing price changed from ${oldDollars}/mo to ${newDollars}/mo`,
    stripeUpdated ? '(Stripe updated, no proration)' : '(no Stripe subscription linked)',
    cleanNote ? `— ${cleanNote}` : '',
  ].filter(Boolean).join(' ');

  const { error: auditErr } = await supabase
    .from('membership_admin_events')
    .insert({
      tenant_id: tenantId,
      membership_id: membershipId,
      event_type: 'billing_price_changed',
      note: auditNote,
      created_by: session.user.email ?? session.user.id,
    });

  if (auditErr) {
    console.error('[membership/price] audit insert failed:', auditErr.message);
    return clientErr(500, `Price was updated but audit record failed to save: ${auditErr.message}`);
  }

  console.log(
    `[membership/price] membership=${membershipId} old=${oldAmountCents} new=${amountCents} stripe=${stripeUpdated} by=${session.user.email ?? session.user.id}`,
  );

  return NextResponse.json({
    ok: true,
    old_amount_cents: oldAmountCents,
    amount_cents: amountCents,
    stripe_updated: stripeUpdated,
  });
}

export const POST = ownerRoute(onPOST, { ids: { id: 'membership' } });
