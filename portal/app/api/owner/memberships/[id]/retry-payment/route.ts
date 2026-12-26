import { ownerRoute } from '@/lib/owner/scope';
/**
 * POST /api/owner/memberships/[id]/retry-payment
 *
 * Staff-initiated immediate Stripe retry for a failed membership payment.
 * Only existing open invoices with a verified positive balance are payable.
 * Auth: owner or admin role required.
 */
import { type NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { AGENT_CEILING_HEADER, ceilingDenial } from '@/lib/agent/ceiling';
import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STRIPE_API_VERSION = '2024-06-20';

function err(status: number, message: string) {
  return NextResponse.json({ ok: false, error: message, notPerformed: true }, { status });
}

async function stripeGet(
  path: string,
  secretKey: string,
  stripeAccountId?: string | null,
): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secretKey}`,
    'Stripe-Version': STRIPE_API_VERSION,
  };
  if (stripeAccountId) headers['Stripe-Account'] = stripeAccountId;
  const res = await fetch(`https://api.stripe.com/v1/${path}`, { headers });
  const data = await res.json() as Record<string, unknown>;
  return { ok: res.ok, data };
}

async function stripePost(
  path: string,
  body: Record<string, string>,
  secretKey: string,
  stripeAccountId?: string | null,
): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secretKey}`,
    'Content-Type': 'application/x-www-form-urlencoded',
    'Stripe-Version': STRIPE_API_VERSION,
  };
  if (stripeAccountId) headers['Stripe-Account'] = stripeAccountId;

  const encoded = Object.entries(body)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers,
    body: encoded,
  });
  const data = await res.json() as Record<string, unknown>;
  return { ok: res.ok, data };
}

async function onPOST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
  lookup?: UserLookup,
) {
  const { id: membershipId } = await params;

  const auth = await requireOwnerAdmin(req, lookup);
  if (!auth.ok) return err(auth.status, auth.error);
  const { tenantId } = auth;

  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) return err(500, 'Stripe not configured');

  const serviceClient = createServiceClient();

  const { data: mem, error: memErr } = await serviceClient
    .from('memberships')
    .select(`
      id, status, stripe_subscription_id, plan_name, family_id, payment_paused_reason,
      families!inner(primary_location_id)
    `)
    .eq('id', membershipId)
    .eq('tenant_id', tenantId)
    .maybeSingle();

  if (memErr || !mem) return err(404, 'Membership not found');

  const subId = mem.stripe_subscription_id as string | null;
  const nothingDue = () => err(422, 'This membership has no outstanding invoice. Nothing was charged.');
  if (mem.status === 'cancelled') return err(422, 'This membership is cancelled and has no outstanding invoice. Nothing was charged.');
  if (!subId) return nothingDue();

  const fam = mem.families as unknown as { primary_location_id: string };
  const { data: loc } = await serviceClient
    .from('locations')
    .select('name, stripe_account_id, stripe_onboarding_status').eq('tenant_id', tenantId)
    .eq('id', fam.primary_location_id)
    .maybeSingle();

  const stripeAccountId = (loc?.stripe_account_id as string | null) ?? null;

  const ceiling = req.headers.get(AGENT_CEILING_HEADER);
  if (!stripeAccountId || loc?.stripe_onboarding_status !== 'connected') return err(422, `${loc?.name || 'This location'} is not connected to Stripe. Nothing was charged.`);
  // Destination-charge subscriptions live on the platform account; older direct
  // ones live on the location's. Same order as stripe-cancel-subscription.
  const listPath = `invoices?subscription=${encodeURIComponent(subId)}&status=open&limit=1`;
  let invoiceAccount: string | null = null;
  let list = await stripeGet(listPath, stripeKey, invoiceAccount);
  if (!list.ok && (list.data.error as { code?: string } | undefined)?.code === 'resource_missing') {
    invoiceAccount = stripeAccountId;
    list = await stripeGet(listPath, stripeKey, invoiceAccount);
  }
  if (!list.ok || !Array.isArray(list.data.data)) return err(502, 'Could not verify outstanding invoices. Nothing was charged.');
  if (!list.data.data.length) return nothingDue();
  const invoiceId = list.data.data[0]?.id;
  if (typeof invoiceId !== 'string') return err(502, 'Invalid invoice response. Nothing was charged.');
  const { ok, data } = await stripeGet(`invoices/${encodeURIComponent(invoiceId)}`, stripeKey, invoiceAccount);
  const amount = data.amount_remaining;
  const subscription = data.subscription ?? (data.parent as { subscription_details?: { subscription?: string } } | null)?.subscription_details?.subscription;
  if (!ok || data.id !== invoiceId || subscription !== subId || typeof amount !== 'number' || !Number.isSafeInteger(amount)) {
    return err(502, 'Could not verify the invoice balance. Nothing was charged.');
  }
  if (data.status !== 'open' || data.paid === true || amount <= 0) return nothingDue();
  const refusal = ceilingDenial(ceiling, amount);
  if (refusal) return err(403, refusal);

  const { ok: payOk, data: payData } = await stripePost(
    `invoices/${invoiceId}/pay`,
    {},
    stripeKey,
    invoiceAccount,
  );

  const syncActiveAfterPayment = async (invoicePayload: Record<string, unknown>) => {
    const nowIso = new Date().toISOString();
    const lines = invoicePayload.lines as { data?: Array<{ period?: { end?: number } }> } | undefined;
    const lineEnd = lines?.data?.[0]?.period?.end;
    const periodEnd = typeof lineEnd === 'number'
      ? lineEnd
      : typeof invoicePayload.period_end === 'number'
        ? invoicePayload.period_end
        : null;
    const nextBillingAt = periodEnd ? new Date(periodEnd * 1000).toISOString() : null;
    const wasPaymentPaused =
      mem.status === 'paused' &&
      (mem as unknown as { payment_paused_reason?: string | null }).payment_paused_reason === 'payment_overdue';

    const updateFields: Record<string, unknown> = {
      status: 'active',
      payment_failed_at: null,
      payment_failure_count: 0,
      payment_pause_scheduled_at: null,
      updated_at: nowIso,
      ...(nextBillingAt ? { next_billing_at: nextBillingAt } : {}),
      ...(wasPaymentPaused
        ? {
            payment_paused_reason: null,
            pause_start: null,
            pause_end: null,
            paused_at: null,
          }
        : {}),
    };

    const { error: syncErr } = await serviceClient
      .from('memberships')
      .update(updateFields)
      .eq('id', membershipId)
      .eq('tenant_id', tenantId)
      .in('status', wasPaymentPaused ? ['active', 'payment_overdue', 'paused'] : ['active', 'payment_overdue']);

    if (syncErr) {
      console.error(`[retry-payment] DB status sync failed membership=${membershipId}:`, syncErr.message);
      return syncErr.message;
    }

    // Record paid payment_events row if not already present (idempotent with webhook)
    const { data: existingPaid } = await serviceClient
      .from('payment_events')
      .select('id')
      .eq('stripe_invoice_id', invoiceId)
      .eq('status', 'paid')
      .maybeSingle();

    if (!existingPaid) {
      const amountPaid =
        typeof invoicePayload.amount_paid === 'number' ? invoicePayload.amount_paid : amount;
      await serviceClient
        .from('payment_events')
        .insert({
          tenant_id: tenantId,
          family_id: (mem as unknown as { family_id: string }).family_id,
          membership_id: membershipId,
          amount_cents: amountPaid,
          status: 'paid',
          payment_method: 'card',
          stripe_invoice_id: invoiceId,
          created_at: nowIso,
        })
        .then(null, () => {});
    }

    await serviceClient
      .from('membership_admin_events')
      .insert({
        membership_id: membershipId,
        tenant_id: tenantId,
        event_type: 'retry_payment',
        note: `Payment retry succeeded for invoice ${invoiceId}; membership restored to active.`,
        created_by: auth.session.user?.email ?? auth.session.user?.id ?? 'staff',
      })
      .then(null, () => {});

    return null;
  };

  if (!payOk) {
    if ((payData.error as { code?: string })?.code === 'invoice_already_paid') {
      if (mem.status === 'payment_overdue') {
        const syncError = await syncActiveAfterPayment(data);
        if (syncError) return err(500, `Invoice was already paid, but syncing membership status failed: ${syncError}`);
        return NextResponse.json({
          ok: true,
          invoice_id: invoiceId,
          status: 'paid',
          membership_status: 'active',
          message: `Invoice ${invoiceId} was already paid. Membership status restored to active.`,
        });
      }
      return nothingDue();
    }
    const payErr = (payData.error as { message?: string } | undefined)?.message ?? 'Stripe error';
    return NextResponse.json({
      ok: false,
      message: `Invoice found (${invoiceId}) but payment attempt failed: ${payErr}`,
      invoice_id: invoiceId,
    }, { status: (payData.error as { type?: string })?.type === 'card_error' ? 422 : 502 });
  }

  let membershipStatus: string = mem.status as string;
  if (payData.status === 'paid') {
    const syncError = await syncActiveAfterPayment(payData);
    if (syncError) {
      return err(500, `Payment succeeded in Stripe (${invoiceId}), but updating membership status failed: ${syncError}`);
    }
    membershipStatus = 'active';
  }

  console.log(`[retry-payment] membership=${membershipId} invoice=${invoiceId} status=${payData.status} membership_status=${membershipStatus}`);
  return NextResponse.json({
    ok: true,
    invoice_id: invoiceId,
    status: payData.status,
    membership_status: membershipStatus,
    // Read-only: lets the phone state what was collected.
    ...(typeof payData.amount_paid === 'number' && payData.status === 'paid' ? { amount_cents: payData.amount_paid } : {}),
    message:
      payData.status === 'paid'
        ? `Payment succeeded for invoice ${invoiceId}. Membership is now active.`
        : `Retry initiated. Invoice ${invoiceId} status: ${payData.status}`,
  });
}

export const POST = ownerRoute(onPOST, { ids: { id: 'membership' } });
