import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { enrollmentAuth } from '@/lib/enrollmentAuth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import {
  buildStatementDescriptorSuffix,
  calculateOneOffApplicationFeeCents,
  loadTenantProcessingFeeConfig,
} from '@/lib/stripe/processingFees';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STRIPE_VERSION = '2024-06-20';
const STRIPE_MIN_CHARGE_CENTS = 50;

function cors(response: NextResponse) {
  response.headers.set('Access-Control-Allow-Origin', '*');
  response.headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  response.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

function err(status: number, message: string, extra?: Record<string, unknown>) {
  return cors(NextResponse.json({ error: message, ...extra }, { status }));
}

async function stripeRequest(
  path: string,
  stripeKey: string,
  opts: { method?: 'GET' | 'POST'; params?: URLSearchParams; idempotencyKey?: string; stripeAccount?: string } = {},
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${stripeKey}`,
    'Stripe-Version': STRIPE_VERSION,
  };
  if (opts.stripeAccount) {
    headers['Stripe-Account'] = opts.stripeAccount;
  }
  if (opts.method === 'POST') {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }
  if (opts.idempotencyKey) {
    headers['Idempotency-Key'] = opts.idempotencyKey;
  }

  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.method === 'POST' ? opts.params?.toString() : undefined,
  });
  const data = (await res.json()) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, data };
}

export const OPTIONS = () => cors(new NextResponse(null, { status: 204 }));

/**
 * POST /api/mobile/camps/checkout
 * Body: { event_id: string, kid_id: string, idempotency_key?: string }
 *
 * Authenticates the signed-in parent via Bearer JWT, verifies camp eligibility,
 * capacity, future schedule, and location Stripe Connect readiness, and creates
 * an idempotent Stripe PaymentIntent + Ephemeral Key on the location's connected
 * Stripe account.
 */
export async function POST(req: NextRequest) {
  if (!req.headers.has('authorization')) {
    return err(401, 'Sign in to register for a camp.');
  }

  const { session } = await enrollmentAuth(req);
  if (!session?.user) {
    return err(401, 'Session expired. Please sign in again.');
  }

  const stripeKey = process.env.STRIPE_SECRET_KEY;
  const publishableKey =
    process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ??
    process.env.STRIPE_PUBLISHABLE_KEY ??
    process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY ??
    '';

  if (!stripeKey || !publishableKey) {
    return err(503, 'Stripe payments are not configured on this server.');
  }

  let body: { event_id?: string; kid_id?: string; idempotency_key?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return err(400, 'Invalid JSON body.');
  }

  const eventId = (body.event_id ?? '').trim();
  const kidId = (body.kid_id ?? '').trim();
  if (!eventId || !kidId) {
    return err(422, 'event_id and kid_id are required.');
  }

  const idempotencyKey = (body.idempotency_key ?? '').trim() || `camp-${eventId}-${kidId}-${randomUUID()}`;
  const supabase = createServiceClient();

  // 1. Verify parent family and kid ownership
  const { data: family, error: famErr } = await supabase
    .from('families')
    .select(
      'id, tenant_id, primary_location_id, parent_first_name, parent_last_name, parent_email, stripe_customer_id',
    )
    .eq('user_id', session.user.id)
    .maybeSingle();

  if (famErr || !family) {
    return err(404, 'Family profile not found.');
  }

  const { data: kid, error: kidErr } = await supabase
    .from('kids')
    .select('id, first_name, last_name')
    .eq('id', kidId)
    .eq('family_id', family.id)
    .maybeSingle();

  if (kidErr || !kid) {
    return err(403, 'Selected athlete does not belong to your family.');
  }

  // 2. Verify camp event eligibility
  const { data: event, error: eventErr } = await supabase
    .from('camp_events')
    .select(
      'id, tenant_id, location_id, name, offering_category, capacity, status, sales_enabled, price_cents, financial_policy_approved_at, financial_policy_approved_by, financial_policy_reference',
    )
    .eq('id', eventId)
    .eq('tenant_id', family.tenant_id)
    .maybeSingle();

  if (eventErr || !event) {
    return err(404, 'Camp event not found.');
  }

  if (event.location_id !== family.primary_location_id) {
    return err(422, 'This camp is only available to families at its facility location.');
  }

  if (
    event.status !== 'ready' ||
    !event.sales_enabled ||
    !event.financial_policy_approved_at ||
    !event.financial_policy_approved_by ||
    !event.financial_policy_reference?.trim()
  ) {
    return err(422, 'Paid sales are not currently open for this camp.');
  }

  if (typeof event.price_cents !== 'number' || event.price_cents < STRIPE_MIN_CHARGE_CENTS) {
    return err(422, 'This camp does not have a valid checkout price configured.');
  }

  // 3. Verify future schedule
  const { data: days, error: daysErr } = await supabase
    .from('camp_event_days')
    .select('id, starts_at')
    .eq('event_id', event.id);

  if (daysErr || !days || days.length === 0) {
    return err(422, 'This camp has no scheduled sessions.');
  }
  const nowMs = Date.now();
  if (days.some((d) => new Date(d.starts_at).getTime() <= nowMs)) {
    return err(422, 'Registration has closed because this camp has already started.');
  }

  // 4. Check existing enrollment & capacity
  const [{ data: existingEnrollment }, { count: enrolledCount }] = await Promise.all([
    supabase
      .from('camp_enrollments')
      .select('id')
      .eq('event_id', event.id)
      .eq('kid_id', kid.id)
      .maybeSingle(),
    supabase
      .from('camp_enrollments')
      .select('id', { count: 'exact', head: true })
      .eq('event_id', event.id),
  ]);

  if (existingEnrollment) {
    return err(409, `${kid.first_name} is already enrolled in ${event.name}.`, {
      already_enrolled: true,
      enrollment_id: existingEnrollment.id,
    });
  }

  if ((enrolledCount ?? 0) >= event.capacity) {
    return err(422, 'This camp is sold out.');
  }

  // 5. Verify location Stripe Connect account
  const { data: location } = await supabase
    .from('locations')
    .select('id, name, stripe_account_id, stripe_onboarding_status')
    .eq('id', event.location_id)
    .eq('tenant_id', family.tenant_id)
    .maybeSingle();

  if (
    !location ||
    location.stripe_onboarding_status !== 'connected' ||
    !location.stripe_account_id
  ) {
    return err(422, 'Online card payments are not yet enabled for this location. Please register at the front desk.');
  }

  const connectedAccountId = location.stripe_account_id;

  // 6. Ensure PLATFORM Stripe customer for the family (Destination Charges)
  let customerId = family.stripe_customer_id as string | null;
  if (!customerId) {
    const custParams = new URLSearchParams();
    const fullName = [family.parent_first_name, family.parent_last_name].filter(Boolean).join(' ').trim();
    if (fullName) custParams.set('name', fullName);
    if (family.parent_email) custParams.set('email', family.parent_email);
    custParams.set('metadata[family_id]', family.id);
    custParams.set('metadata[tenant_id]', family.tenant_id);

    const custRes = await stripeRequest('customers', stripeKey, {
      method: 'POST',
      params: custParams,
      idempotencyKey: `camp-platform-cust-${family.id}`,
    });
    if (!custRes.ok || !custRes.data.id) {
      return err(502, 'Could not initialize Stripe customer for checkout.');
    }
    customerId = custRes.data.id as string;
    await supabase
      .from('families')
      .update({ stripe_customer_id: customerId })
      .eq('id', family.id);
  }

  // Create short-lived ephemeral key on the PLATFORM account for PaymentSheet
  const ekRes = await stripeRequest('ephemeral_keys', stripeKey, {
    method: 'POST',
    params: new URLSearchParams({ customer: customerId }),
  });
  if (!ekRes.ok || !ekRes.data.secret) {
    return err(502, 'Could not create Stripe payment session.');
  }
  const ephemeralKeySecret = ekRes.data.secret as string;

  // 7. Idempotency check: reuse existing pending checkout intent if same key & event/kid
  const { data: existingIntent } = await supabase
    .from('camp_checkout_intents')
    .select('id, event_id, kid_id, amount_cents, stripe_payment_intent_id, stripe_account_id, status, enrollment_id')
    .eq('tenant_id', family.tenant_id)
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();

  if (existingIntent) {
    if (existingIntent.event_id !== event.id || existingIntent.kid_id !== kid.id) {
      return err(409, 'Checkout key belongs to another camp registration. Please close and retry.');
    }
    if (existingIntent.status === 'succeeded' && existingIntent.enrollment_id) {
      return cors(
        NextResponse.json({
          ok: true,
          already_enrolled: true,
          checkout_intent_id: existingIntent.id,
          enrollment_id: existingIntent.enrollment_id,
        }),
      );
    }
    if (existingIntent.status === 'pending') {
      const piLookup = await stripeRequest(
        `payment_intents/${encodeURIComponent(existingIntent.stripe_payment_intent_id)}`,
        stripeKey,
      );
      if (piLookup.ok && piLookup.data.client_secret && piLookup.data.status !== 'canceled') {
        return cors(
          NextResponse.json({
            ok: true,
            checkout_intent_id: existingIntent.id,
            payment_intent_id: existingIntent.stripe_payment_intent_id,
            client_secret: piLookup.data.client_secret,
            customer_id: customerId,
            ephemeral_key_secret: ephemeralKeySecret,
            connected_account_id: null,
            destination_account_id: existingIntent.stripe_account_id,
            publishable_key: publishableKey,
            amount_cents: existingIntent.amount_cents,
            event_name: event.name,
            payment_status: piLookup.data.status,
          }),
        );
      }
    }
  }

  // 8. Create Platform Destination Charge PaymentIntent with Option A blended fees
  const feeConfig = await loadTenantProcessingFeeConfig(supabase, family.tenant_id);
  const applicationFeeCents = calculateOneOffApplicationFeeCents(event.price_cents, feeConfig);
  const statementSuffix = buildStatementDescriptorSuffix(location.name);

  const checkoutIntentId = randomUUID();
  const piParams = new URLSearchParams({
    amount: String(event.price_cents),
    currency: 'usd',
    customer: customerId,
    'payment_method_types[]': 'card',
    description: `${event.name} (${kid.first_name})`,
    application_fee_amount: String(applicationFeeCents),
    on_behalf_of: connectedAccountId,
    'transfer_data[destination]': connectedAccountId,
    'metadata[type]': 'camp_purchase',
    'metadata[checkout_intent_id]': checkoutIntentId,
    'metadata[camp_event_id]': event.id,
    'metadata[kid_id]': kid.id,
    'metadata[family_id]': family.id,
    'metadata[tenant_id]': family.tenant_id,
    'metadata[location_id]': event.location_id,
    'metadata[revenue_category]': 'camp',
  });
  if (statementSuffix) {
    piParams.set('statement_descriptor_suffix', statementSuffix);
  }
  if (family.parent_email) {
    piParams.set('receipt_email', family.parent_email);
  }

  const piRes = await stripeRequest('payment_intents', stripeKey, {
    method: 'POST',
    params: piParams,
    idempotencyKey: `camp-pi-${idempotencyKey}`,
  });

  if (!piRes.ok || !piRes.data.id || !piRes.data.client_secret) {
    const stripeErr = piRes.data.error as { message?: string } | undefined;
    return err(502, stripeErr?.message ?? 'Could not start Stripe checkout.');
  }

  const paymentIntentId = piRes.data.id as string;
  const clientSecret = piRes.data.client_secret as string;

  const { error: insertErr } = await supabase.from('camp_checkout_intents').insert({
    id: checkoutIntentId,
    tenant_id: family.tenant_id,
    location_id: event.location_id,
    event_id: event.id,
    family_id: family.id,
    kid_id: kid.id,
    amount_cents: event.price_cents,
    stripe_account_id: connectedAccountId,
    stripe_payment_intent_id: paymentIntentId,
    idempotency_key: idempotencyKey,
    status: 'pending',
  });

  if (insertErr) {
    return err(500, `Could not save camp checkout session: ${insertErr.message}`);
  }

  return cors(
    NextResponse.json({
      ok: true,
      checkout_intent_id: checkoutIntentId,
      payment_intent_id: paymentIntentId,
      client_secret: clientSecret,
      customer_id: customerId,
      ephemeral_key_secret: ephemeralKeySecret,
      connected_account_id: null,
      destination_account_id: connectedAccountId,
      publishable_key: publishableKey,
      amount_cents: event.price_cents,
      event_name: event.name,
    }),
  );
}
