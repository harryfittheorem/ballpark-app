import { NextRequest, NextResponse } from 'next/server';
import { enrollmentAuth } from '@/lib/enrollmentAuth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { fulfillCampCheckout, type CampCheckoutIntentRecord } from '@/lib/camps/fulfillCampCheckout';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STRIPE_VERSION = '2024-06-20';

function cors(response: NextResponse) {
  response.headers.set('Access-Control-Allow-Origin', '*');
  response.headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  response.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

function err(status: number, message: string) {
  return cors(NextResponse.json({ error: message }, { status }));
}

export const OPTIONS = () => cors(new NextResponse(null, { status: 204 }));

/**
 * POST /api/mobile/camps/confirm
 * Body: { checkout_intent_id: string, payment_intent_id?: string }
 *
 * Called immediately after Stripe PaymentSheet succeeds on mobile.
 * Verifies the PaymentIntent directly with Stripe on the location's connected
 * account, then fulfills the camp enrollment and daily roster bookings via
 * `fulfill_confirmed_camp_purchase`.
 */
export async function POST(req: NextRequest) {
  if (!req.headers.has('authorization')) {
    return err(401, 'Sign in to confirm camp registration.');
  }

  const { session } = await enrollmentAuth(req);
  if (!session?.user) {
    return err(401, 'Session expired. Please sign in again.');
  }

  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) {
    return err(503, 'Stripe is not configured on this server.');
  }

  let body: { checkout_intent_id?: string; payment_intent_id?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return err(400, 'Invalid JSON body.');
  }

  const checkoutIntentId = (body.checkout_intent_id ?? '').trim();
  if (!checkoutIntentId) {
    return err(422, 'checkout_intent_id is required.');
  }

  const supabase = createServiceClient();

  // 1. Verify caller's family owns this checkout intent
  const { data: family } = await supabase
    .from('families')
    .select('id, tenant_id, parent_first_name, parent_last_name')
    .eq('user_id', session.user.id)
    .maybeSingle();

  if (!family) {
    return err(404, 'Family profile not found.');
  }

  const { data: intentRow, error: intentErr } = await supabase
    .from('camp_checkout_intents')
    .select('*')
    .eq('id', checkoutIntentId)
    .eq('family_id', family.id)
    .eq('tenant_id', family.tenant_id)
    .maybeSingle();

  if (intentErr || !intentRow) {
    return err(404, 'Camp checkout session not found.');
  }

  const intent = intentRow as unknown as CampCheckoutIntentRecord;

  const { data: event } = await supabase
    .from('camp_events')
    .select('id, name')
    .eq('id', intent.event_id)
    .maybeSingle();

  const eventName = event?.name ?? 'Camp';
  const customerName =
    [family.parent_first_name, family.parent_last_name].filter(Boolean).join(' ').trim() || null;

  // 2. Authoritatively verify PaymentIntent status on the PLATFORM account
  // (Destination Charges), with legacy fallback to connected account if 404.
  const fetchPi = (stripeAccount?: string) =>
    fetch(
      `https://api.stripe.com/v1/payment_intents/${encodeURIComponent(intent.stripe_payment_intent_id)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${stripeKey}`,
          'Stripe-Version': STRIPE_VERSION,
          ...(stripeAccount ? { 'Stripe-Account': stripeAccount } : {}),
        },
      },
    );

  let piRes = await fetchPi();
  if (piRes.status === 404 && intent.stripe_account_id) {
    piRes = await fetchPi(intent.stripe_account_id);
  }
  const piData = (await piRes.json()) as {
    id?: string;
    status?: string;
    amount?: number;
    error?: { message?: string };
  };

  if (!piRes.ok || !piData.id) {
    return err(502, piData.error?.message ?? 'Could not verify payment with Stripe.');
  }

  if (piData.status !== 'succeeded') {
    return err(422, `Payment has not completed yet (status: ${piData.status ?? 'unknown'}).`);
  }

  if (typeof piData.amount === 'number' && piData.amount !== intent.amount_cents) {
    return err(422, 'Verified payment amount does not match camp price.');
  }

  // 3. Fulfill camp enrollment + daily roster bookings
  try {
    const result = await fulfillCampCheckout({
      supabase,
      intent,
      eventName,
      customerName,
    });

    return cors(
      NextResponse.json({
        ok: true,
        already_fulfilled: result.alreadyFulfilled,
        confirmation_id: result.confirmationId,
        enrollment_id: result.enrollmentId,
        booking_ids: result.bookingIds,
      }),
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Camp enrollment failed after payment.';
    if (msg.includes('camp_sales_disabled')) {
      return err(
        409,
        'This camp is no longer open. Your payment was received but you are not registered. Please contact the front desk for a refund.',
      );
    }
    if (msg.includes('camp_capacity_reached')) {
      return err(
        409,
        'This camp filled up while your payment was processing. Please contact the front desk for a manual refund.',
      );
    }
    if (msg.includes('athlete_already_enrolled_requires_payment_review')) {
      return err(
        409,
        'This athlete is already enrolled in this camp. Please contact the front desk to review the duplicate payment.',
      );
    }
    return err(500, msg);
  }
}
