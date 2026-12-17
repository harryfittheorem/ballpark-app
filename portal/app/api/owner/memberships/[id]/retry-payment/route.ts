/**
 * POST /api/owner/memberships/[id]/retry-payment
 *
 * Staff-initiated immediate Stripe retry for a failed membership payment.
 * Only existing open invoices with a verified positive balance are payable.
 * Auth: owner or admin role required.
 */
import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import { AGENT_CEILING_HEADER, ceilingDenial } from '@/lib/agent/ceiling';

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

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: membershipId } = await params;

  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return err(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin') return err(403, 'Forbidden');

  const tenantId = readTenantId(session);
  if (!tenantId) return err(401, 'No tenant in session');

  const stripeKey = process.env.STRIPE_SECRET_KEY;


  const serviceClient = createServiceClient();

  const { data: mem, error: memErr } = await serviceClient
    .from('memberships')
    .select(`
      id, status, stripe_subscription_id, plan_name,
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
  if (!stripeKey) return err(500, 'Stripe not configured');

  const fam = mem.families as unknown as { primary_location_id: string };
  const { data: loc } = await serviceClient
    .from('locations')
    .select('name, stripe_account_id, stripe_onboarding_status').eq('tenant_id', tenantId)
    .eq('id', fam.primary_location_id)
    .maybeSingle();

  const stripeAccountId = (loc?.stripe_account_id as string | null) ?? null;

  const ceiling = req.headers.get(AGENT_CEILING_HEADER);
  if (!stripeAccountId || loc?.stripe_onboarding_status !== 'connected') return err(422, `${loc?.name || 'This location'} is not connected to Stripe. Nothing was charged.`);
  const list = await stripeGet(`invoices?subscription=${encodeURIComponent(subId)}&status=open&limit=1`, stripeKey, stripeAccountId);
  if (!list.ok || !Array.isArray(list.data.data)) return err(502, 'Could not verify outstanding invoices. Nothing was charged.');
  if (!list.data.data.length) return nothingDue();
  const invoiceId = list.data.data[0]?.id;
  if (typeof invoiceId !== 'string') return err(502, 'Invalid invoice response. Nothing was charged.');
  const { ok, data } = await stripeGet(`invoices/${encodeURIComponent(invoiceId)}`, stripeKey, stripeAccountId);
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
    stripeAccountId,
  );

  if (!payOk) {
    if ((payData.error as {code?:string})?.code === 'invoice_already_paid') return nothingDue();
    const payErr = (payData.error as { message?: string } | undefined)?.message ?? 'Stripe error';
    return NextResponse.json({
      ok: false,
      message: `Invoice found (${invoiceId}) but payment attempt failed: ${payErr}`,
      invoice_id: invoiceId,
    }, { status: (payData.error as {type?:string})?.type === 'card_error' ? 422 : 502 });
  }

  console.log(`[retry-payment] membership=${membershipId} invoice=${invoiceId} status=${payData.status}`);
  return NextResponse.json({
    ok: true,
    invoice_id: invoiceId,
    status: payData.status,
    message: `Retry initiated. Invoice ${invoiceId} status: ${payData.status}`,
  });
}
