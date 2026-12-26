import { ownerRoute } from '@/lib/owner/scope';
import { type NextRequest, NextResponse } from 'next/server';

import { POST as setupIntent } from '@/app/api/mobile/enroll/setup-intent/route';
import { POST as attachPayment } from '@/app/api/mobile/enroll/attach-payment/route';
import {
  enrollmentError,
  enrollmentRequest,
  membershipRequest,
  mobileStaff,
} from '@/lib/mobileEnrollment';
import { digitsOnly, stripeKeyIsTest, stripeTestPaymentMethod } from '@/lib/stripeTestCards';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STRIPE_VERSION = '2024-06-20';

function monthYear(exp: string): { month: number; year: number } | null {
  const digits = digitsOnly(exp);
  if (digits.length !== 4) return null;
  const month = Number(digits.slice(0, 2));
  const year = 2000 + Number(digits.slice(2));
  if (month < 1 || month > 12) return null;
  return { month, year };
}

/**
 * Confirms a Stripe test-mode enrollment payment from an allowlisted test card.
 * Live keys are refused. Card numbers that are not official Stripe test cards
 * are refused. The PAN is never sent to Stripe; the matching test PaymentMethod
 * is attached instead.
 */
async function onPOST(req: NextRequest) {
  const staff = await mobileStaff(req);
  if (staff instanceof NextResponse) return staff;

  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKeyIsTest(stripeKey)) {
    return enrollmentError(403, 'Test card charging is only available with a Stripe test key. Nothing was charged.');
  }

  const body = await req.json().catch(() => null) as {
    membership_id?: string;
    family_id?: string;
    pan?: string;
    exp?: string;
    cvc?: string;
  } | null;
  if (!body?.membership_id || !body.family_id) {
    return enrollmentError(422, 'membership_id and family_id are required.');
  }

  const paymentMethod = stripeTestPaymentMethod(body.pan ?? '');
  if (!paymentMethod) {
    return enrollmentError(422, 'Only a Stripe test card can be used here. Nothing was charged.');
  }
  const expiry = monthYear(body.exp ?? '');
  if (!expiry) return enrollmentError(422, 'That expiration date is not valid. Nothing was charged.');
  const now = new Date();
  if (expiry.year < now.getFullYear() || (expiry.year === now.getFullYear() && expiry.month < now.getMonth() + 1)) {
    return enrollmentError(422, 'That expiration date is not valid. Nothing was charged.');
  }
  const cvc = digitsOnly(body.cvc ?? '');
  if (cvc.length < 3 || cvc.length > 4) {
    return enrollmentError(422, 'Enter the card security code. Nothing was charged.');
  }

  const context = await membershipRequest(staff, body.membership_id);
  if (!context) return enrollmentError(404, 'Enrollment not found');
  if (context.membership.family_id !== body.family_id) {
    return enrollmentError(403, 'Family does not match enrollment');
  }

  const setupResponse = await setupIntent(enrollmentRequest(req, { membership_id: body.membership_id }) as NextRequest);
  const setupJson = await setupResponse.json().catch(() => null) as {
    client_secret?: string;
    intent_type?: 'setup' | 'payment';
    connected_account_id?: string | null;
    error?: string;
    payment_confirmed?: boolean;
    billing_recovery_intent?: {
      client_secret?: string;
      intent_type?: 'setup' | 'payment';
      connected_account_id?: string | null;
    } | null;
  } | null;
  if (!setupResponse.ok || !setupJson?.client_secret) {
    return enrollmentError(setupResponse.status || 502, setupJson?.error || 'Secure card entry could not start. Nothing was charged.');
  }

  const intentId = setupJson.client_secret.split('_secret_')[0];
  const recovery = setupJson.billing_recovery_intent;
  const targetClientSecret = recovery?.client_secret || setupJson.client_secret;
  const targetIntentId = targetClientSecret.split('_secret_')[0];
  const targetIntentType = (recovery?.intent_type ?? setupJson.intent_type) === 'payment' ? 'payment_intents' : 'setup_intents';
  const connectedAccountId = (recovery ? recovery.connected_account_id : setupJson.connected_account_id) ?? null;

  if (!setupJson.payment_confirmed) {
    const confirmHeaders: Record<string, string> = {
      Authorization: `Bearer ${stripeKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Stripe-Version': STRIPE_VERSION,
    };
    if (connectedAccountId) {
      confirmHeaders['Stripe-Account'] = connectedAccountId;
    }
    const confirmBody = new URLSearchParams({ payment_method: paymentMethod });
    if (recovery && targetIntentType === 'payment_intents') {
      const origin = (process.env.NEXT_PUBLIC_PORTAL_URL ?? 'https://ih.fittcoaching.ai').replace(/\/$/, '');
      confirmBody.set('return_url', `${origin}/owner/enroll`);
    }
    const confirm = await fetch(`https://api.stripe.com/v1/${targetIntentType}/${encodeURIComponent(targetIntentId)}/confirm`, {
      method: 'POST',
      headers: confirmHeaders,
      body: confirmBody.toString(),
    });
    const confirmed = await confirm.json().catch(() => null) as { status?: string; error?: { message?: string } } | null;
    if (!confirm.ok || (confirmed?.status !== 'succeeded' && confirmed?.status !== 'requires_capture')) {
      const message = confirmed?.error?.message
        || (confirmed?.status === 'requires_action'
          ? 'This test card requires additional authentication. Use 4242 4242 4242 4242 to complete test payment.'
          : 'The test card was declined. Nothing was charged.');
      return enrollmentError(402, message);
    }
  }

  return attachPayment(enrollmentRequest(req, {
    membership_id: body.membership_id,
    family_id: body.family_id,
    stripe_intent_id: intentId,
  }) as NextRequest);
}

export const POST = ownerRoute(onPOST);
