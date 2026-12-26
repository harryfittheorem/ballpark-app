import { uuidv4 } from '@/utils/uuid';

import type { EnrollBody } from './enrollPayload';
import { readEnrollmentReceipt, type EnrollmentReceipt } from './enrollReceipt';
import { PORTAL_ENROLL_TIMEOUT_MS, portalSend } from './moneyLive';

export interface SignupPaymentIntent {
  client_secret: string;
  intent_type: 'setup' | 'payment';
  connected_account_id: string | null;
  membership_id: string;
  family_id: string;
  kid_id?: string | null;
  payment_confirmed?: boolean;
}

export async function createMobileSignupEnrollment(
  body: EnrollBody,
  requestId: string = uuidv4(),
): Promise<{ ok: true; membershipId: string; familyId: string; kidId: string | null } | { ok: false; error: string }> {
  const result = await portalSend(
    'POST',
    '/api/mobile/enroll',
    {
      ...body,
      request_id: requestId,
      reuse_existing_customer: Boolean(body.reuse_existing_customer),
    },
    PORTAL_ENROLL_TIMEOUT_MS,
  );
  if (!result.ok) return { ok: false, error: result.message };
  const membershipId = typeof result.json?.membership_id === 'string' ? result.json.membership_id : '';
  const familyId = typeof result.json?.family_id === 'string' ? result.json.family_id : '';
  const kidId = typeof result.json?.kid_id === 'string' ? result.json.kid_id : null;
  if (!membershipId || !familyId) {
    return { ok: false, error: 'The membership was not created. Nothing was charged.' };
  }
  return { ok: true, membershipId, familyId, kidId };
}

export async function fetchMobileSetupIntent(
  membershipId: string,
  familyId: string,
  kidId?: string | null,
): Promise<{ ok: true; intent: SignupPaymentIntent } | { ok: false; error: string }> {
  const result = await portalSend(
    'POST',
    '/api/mobile/enroll/setup-intent',
    { membership_id: membershipId },
    PORTAL_ENROLL_TIMEOUT_MS,
  );
  if (!result.ok) return { ok: false, error: result.message };
  const clientSecret = typeof result.json?.client_secret === 'string' ? result.json.client_secret : '';
  const intentType = result.json?.intent_type === 'payment' ? 'payment' : 'setup';
  if (!clientSecret) return { ok: false, error: 'Secure card entry could not start. Nothing was charged.' };
  return {
    ok: true,
    intent: {
      client_secret: clientSecret,
      intent_type: intentType,
      connected_account_id: typeof result.json?.connected_account_id === 'string' ? result.json.connected_account_id : null,
      membership_id: membershipId,
      family_id: familyId,
      kid_id: kidId ?? null,
      payment_confirmed: result.json?.payment_confirmed === true,
    },
  };
}

export async function chargeMobileSignupTestCard(input: {
  membershipId: string;
  familyId: string;
  pan: string;
  exp: string;
  cvc: string;
}): Promise<{ ok: true; receipt: EnrollmentReceipt | null } | { ok: false; error: string }> {
  const result = await portalSend(
    'POST',
    '/api/mobile/enroll/charge-test-card',
    {
      membership_id: input.membershipId,
      family_id: input.familyId,
      pan: input.pan,
      exp: input.exp,
      cvc: input.cvc,
    },
    PORTAL_ENROLL_TIMEOUT_MS,
  );
  if (!result.ok) return { ok: false, error: result.message };
  return { ok: true, receipt: readEnrollmentReceipt(result.json?.receipt) };
}

export async function settleMobileSignupDesk(input: {
  membershipId: string;
  familyId: string;
  method: 'cash' | 'later';
  amountCents: number;
}): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const result = await portalSend(
    'POST',
    '/api/mobile/enroll/desk-settle',
    {
      membership_id: input.membershipId,
      family_id: input.familyId,
      method: input.method,
      amount_cents: input.amountCents,
    },
    PORTAL_ENROLL_TIMEOUT_MS,
  );
  if (!result.ok) return { ok: false, error: result.message };
  const message = typeof result.json?.message === 'string' ? result.json.message : 'Saved.';
  return { ok: true, message };
}

export async function sendMobileSignupCardLink(
  membershipId: string,
): Promise<{ ok: true; message?: string } | { ok: false; error: string }> {
  const result = await portalSend(
    'POST',
    '/api/owner/enroll/resend-link',
    { membership_id: membershipId },
    PORTAL_ENROLL_TIMEOUT_MS,
  );
  if (!result.ok) return { ok: false, error: result.message };
  const message = typeof result.json?.message === 'string' ? result.json.message : undefined;
  return { ok: true, message };
}

export async function attachMobileSignupPayment(
  intent: SignupPaymentIntent,
): Promise<{ ok: true; receipt: EnrollmentReceipt | null } | { ok: false; error: string }> {
  const result = await portalSend(
    'POST',
    '/api/mobile/enroll/attach-payment',
    {
      membership_id: intent.membership_id,
      family_id: intent.family_id,
      stripe_intent_id: intent.client_secret.split('_secret_')[0],
    },
    PORTAL_ENROLL_TIMEOUT_MS,
  );
  if (!result.ok) return { ok: false, error: result.message };
  return { ok: true, receipt: readEnrollmentReceipt(result.json?.receipt) };
}
