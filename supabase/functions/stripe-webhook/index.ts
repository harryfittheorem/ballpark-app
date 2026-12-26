// =============================================================================
// supabase/functions/stripe-webhook/index.ts
// =============================================================================
// Task #188 — Stripe Connect Phase 1
// Task #72  — Stripe Connect Phase 2 (payment_intent fulfillment)
// Task #189 — Stripe Connect Phase 3 (subscription lifecycle)
//
// Auth model: NO Supabase JWT on this endpoint. Authentication is the
// Stripe-Signature header verified against STRIPE_WEBHOOK_SECRET using
// Stripe's HMAC-SHA256 scheme with a 300-second replay window.
//
// Deploy with:
//   npx supabase functions deploy stripe-webhook --no-verify-jwt
//
// Required Supabase secrets:
//   STRIPE_SECRET_KEY      (sk_live_... or sk_test_...)
//   STRIPE_WEBHOOK_SECRET  (whsec_... from Stripe Dashboard → Webhooks)
//   RESEND_API_KEY         (for dunning emails on invoice.payment_failed)
//   RESEND_FROM_EMAIL      (from address for dunning emails)
//   SUPABASE_URL           (auto-injected)
//   SUPABASE_SERVICE_ROLE_KEY (auto-injected)
//
// Handled events:
//   account.updated                   → sync stripe_onboarding_status on locations
//   payment_intent.succeeded          → mark order 'ordered' + record amount_paid_cents
//   payment_intent.payment_failed     → mark order payment_failed + log reason
//   payment_intent.canceled           → mark order 'cancelled' (user dismissed sheet)
//   customer.subscription.created     → set membership active + next_billing_at
//   invoice.payment_succeeded         → insert paid payment_events, mark membership active
//   invoice.payment_failed            → insert failed payment_events, set payment_overdue,
//                                       send Resend dunning email with app deep link
//   customer.subscription.deleted     → mark membership cancelled
//
// Idempotency model for invoice events:
//   payment_events.stripe_invoice_id is a non-unique index.
//   Before each insert we check for an existing row with the SAME
//   (stripe_invoice_id, status). This allows:
//     - Multiple failed rows for different retry attempts (different attempt_count)
//     - A paid row for a recovered invoice that previously had a failed row
//   The unique-per-attempt constraint is enforced by checking both invoice_id and
//   the error_code (which encodes the attempt number for failed events).
//
// All unrecognised events → 200 {ignored:true} so Stripe stops retrying.
// =============================================================================

import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  buildEmailSender,
  renderEmailLayout,
  resolveEmailBranding,
  sendResendEmail as sendBrandedEmail,
  type EmailBranding,
} from '../_shared/email.ts';
import { billingWebhook, handleAdjustmentWebhook, isAdjustmentWebhookEvent, missingBillingSafetyTable, recordKnownAdjustments } from '../_shared/billing-reconciliation.ts';
import { provider } from '../_shared/billing-safety.ts';
import { invoicePaymentEventId } from '../_shared/invoice-payment-id.ts';

const REPLAY_TOLERANCE_SECONDS = 300;

// ─── HMAC-SHA256 signature verification ──────────────────────────────────────

async function verifyStripeSignature(
  rawBody: string,
  signatureHeader: string,
  secret: string,
): Promise<boolean> {
  const parts = signatureHeader.split(',');
  let timestamp = '';
  const signatures: string[] = [];

  for (const part of parts) {
    const [k, v] = part.split('=');
    if (k === 't') timestamp = v;
    if (k === 'v1') signatures.push(v);
  }

  if (!timestamp || signatures.length === 0) return false;

  const ts = parseInt(timestamp, 10);
  if (isNaN(ts)) return false;

  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - ts) > REPLAY_TOLERANCE_SECONDS) return false;

  const payload = `${timestamp}.${rawBody}`;
  const enc = new TextEncoder();

  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  const expected = Array.from(new Uint8Array(mac))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');

  return signatures.some(sig => {
    if (sig.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < sig.length; i++) {
      diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
    }
    return diff === 0;
  });
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// Stripe API versions >= 2025-XX-XX ("...dahlia" and later) moved the invoice's
// linked subscription from the top-level `subscription` field to
// `parent.subscription_details.subscription`. Read both so this keeps working
// regardless of which API version the connected account's events are sent in.
function extractInvoiceSubscriptionId(invoice: {
  subscription?: string | null;
  parent?: {
    subscription_details?: { subscription?: string | null } | null;
  } | null;
}): string | null {
  return (
    invoice.subscription ??
    invoice.parent?.subscription_details?.subscription ??
    null
  );
}

type InvoicePaymentIntentSource = {
  payment_intent?: string | { id?: string } | null;
  payments?: {
    data?: Array<{ payment?: { payment_intent?: string | { id?: string } | null } | null } | null> | null;
  } | null;
};

// Same API-version drift as the subscription id. Current connected-account
// events omit top-level invoice.payment_intent. A 2024-06-20 retrieve still
// returns it, which is what the refund and dispute lookup needs.
function extractInvoicePaymentIntentId(invoice: InvoicePaymentIntentSource): string | null {
  const direct = invoice.payment_intent;
  if (typeof direct === 'string' && direct) return direct;
  if (direct && typeof direct === 'object' && direct.id) return direct.id;
  for (const item of invoice.payments?.data ?? []) {
    const intent = item?.payment?.payment_intent;
    if (typeof intent === 'string' && intent) return intent;
    if (intent && typeof intent === 'object' && intent.id) return intent.id;
  }
  return null;
}

async function resolveInvoicePaymentIntent(
  invoice: InvoicePaymentIntentSource & { id: string },
  account: string | null,
): Promise<string | null> {
  const fromPayload = extractInvoicePaymentIntentId(invoice);
  if (fromPayload || !account) return fromPayload;
  const key = Deno.env.get('STRIPE_SECRET_KEY');
  if (!key) return null;
  try {
    const current = await provider(key)(`invoices/${invoice.id}`, account);
    return extractInvoicePaymentIntentId(current);
  } catch (error) {
    console.error('[stripe-webhook] invoice payment intent lookup failed:', error instanceof Error ? error.message : 'unknown');
    return null;
  }
}

// ─── Onboarding status mapping ───────────────────────────────────────────────

function deriveOnboardingStatus(account: {
  charges_enabled?: boolean;
  payouts_enabled?: boolean;
  capabilities?: { card_payments?: string; transfers?: string };
  requirements?: { disabled_reason?: string | null };
}): 'not_connected' | 'pending' | 'connected' | 'restricted' {
  // `charges_enabled`/`payouts_enabled` can be true even when the account only
  // has the `transfers` capability active — card_payments must be checked
  // explicitly, or the UI falsely reports "card payments enabled".
  if (
    account.charges_enabled &&
    account.payouts_enabled &&
    account.capabilities?.card_payments === 'active'
  ) {
    return 'connected';
  }
  if (account.requirements?.disabled_reason) return 'restricted';
  return 'pending';
}

// ─── Dunning email via Resend ─────────────────────────────────────────────────

async function sendDunningEmail(opts: {
  toEmail: string;
  parentName: string;
  planName: string;
  amountCents: number;
  branding: EmailBranding;
}) {
  const amountStr = `$${(opts.amountCents / 100).toFixed(2)}`;
  const appDeepLink = 'ballpark://me/payment-method';

  const plainText = [
    `Hi ${opts.parentName},`,
    '',
    `We were unable to process your ${opts.planName} membership payment of ${amountStr}.`,
    '',
    'Please update your payment method to keep your membership active:',
    `Open the mobile app → Me → Payment Method`,
    '',
    `Or tap this link on your phone: ${appDeepLink}`,
    '',
    'Stripe will automatically retry the charge once your card is updated.',
    'If payment is not resolved within 7 days, your membership may be paused.',
    '',
    `Questions? Reply to this email or contact ${opts.branding.businessName} directly.`,
  ].join('\n');

  const sender = buildEmailSender({
    businessName: opts.branding.businessName,
    replyToEmail: opts.branding.replyToEmail,
  });
  const html = renderEmailLayout({
    theme: opts.branding.theme,
    businessName: opts.branding.businessName,
    logoUrl: opts.branding.logoUrl,
    locationName: opts.branding.locationName,
    eyebrow: 'Payment Failed',
    heading: 'Action needed — update your payment method',
    paragraphs: [
      `Hi ${opts.parentName},`,
      `We were unable to process your ${opts.planName} membership payment of ${amountStr}.`,
      'Fix it in 30 seconds: tap the button below to open the mobile app and update your card in Me → Payment Method.',
    ],
    details: [
      { label: 'Plan', value: opts.planName },
      { label: 'Amount Due', value: amountStr, emphasize: true, tone: 'danger' },
    ],
    cta: { label: 'Update Payment Method →', url: appDeepLink },
    callout: {
      text: 'Stripe will automatically retry the charge once your card is updated. If payment is not resolved within 7 days, your membership may be paused.',
      tone: 'warning',
    },
    footerNote: `Questions? Reply to this email or contact ${opts.branding.businessName} directly.`,
  });

  const result = await sendBrandedEmail({
    to: opts.toEmail,
    subject: 'Action required: update your payment method',
    text: plainText,
    html,
    ...sender,
  });
  if (!result.ok) {
    console.error(`[stripe-webhook] Resend dunning email failed: ${result.error}`);
  } else {
    console.log(`[stripe-webhook] Dunning email sent to ${opts.toEmail}`);
  }
}

async function resolveSender(
  supabase: ReturnType<typeof createClient>,
  tenantId: string | null | undefined,
  locationId: string | null | undefined,
): Promise<EmailBranding> {
  return resolveEmailBranding(supabase, {
    tenantId: tenantId ?? null,
    locationId: locationId ?? null,
  });
}

// ─── Escalation email (failure #2) via Resend ────────────────────────────────

async function sendEscalationEmail(opts: {
  toEmail: string;
  parentName: string;
  planName: string;
  amountCents: number;
  branding: EmailBranding;
}) {
  const amountStr = `$${(opts.amountCents / 100).toFixed(2)}`;
  const appDeepLink = 'ballpark://me/payment-method';

  const plainText = [
    `Hi ${opts.parentName},`,
    '',
    `This is your second failed payment for your ${opts.planName} membership (${amountStr}).`,
    '',
    'Please update your payment method within 7 days or your membership will be paused.',
    `Open the mobile app → Me → Payment Method`,
    '',
    `Or tap this link on your phone: ${appDeepLink}`,
    '',
    `Questions? Reply to this email or contact ${opts.branding.businessName} directly.`,
  ].join('\n');

  const sender = buildEmailSender({
    businessName: opts.branding.businessName,
    replyToEmail: opts.branding.replyToEmail,
  });
  const html = renderEmailLayout({
    theme: opts.branding.theme,
    businessName: opts.branding.businessName,
    logoUrl: opts.branding.logoUrl,
    locationName: opts.branding.locationName,
    eyebrow: 'Second Failed Payment',
    heading: 'Update your card within 7 days',
    paragraphs: [
      `Hi ${opts.parentName},`,
      `This is your second failed payment for your ${opts.planName} membership (${amountStr}).`,
    ],
    details: [
      { label: 'Plan', value: opts.planName },
      { label: 'Amount Due', value: amountStr, emphasize: true, tone: 'danger' },
    ],
    callout: {
      title: 'Pause Warning',
      text: 'Please update your payment method within 7 days or your membership will be paused.',
      tone: 'warning',
    },
    cta: { label: 'Update Payment Method →', url: appDeepLink },
    footerNote: `Questions? Reply to this email or contact ${opts.branding.businessName} directly.`,
  });

  const result = await sendBrandedEmail({
    to: opts.toEmail,
    subject: 'Second failed payment — update your card within 7 days',
    text: plainText,
    html,
    ...sender,
  });
  if (!result.ok) {
    console.error(`[stripe-webhook] Resend escalation email failed: ${result.error}`);
  } else {
    console.log(`[stripe-webhook] Escalation email sent to ${opts.toEmail}`);
  }
}

// ─── Final-notice email (failure #3) via Resend ───────────────────────────────

async function sendFinalNoticeEmail(opts: {
  toEmail: string;
  parentName: string;
  planName: string;
  amountCents: number;
  branding: EmailBranding;
}) {
  const amountStr = `$${(opts.amountCents / 100).toFixed(2)}`;
  const appDeepLink = 'ballpark://me/payment-method';

  const plainText = [
    `Hi ${opts.parentName},`,
    '',
    `This is your third failed payment for your ${opts.planName} membership (${amountStr}).`,
    '',
    'Your membership will be paused in 24 hours if payment is not resolved.',
    `Update now: Open the mobile app → Me → Payment Method`,
    '',
    `Or tap this link on your phone: ${appDeepLink}`,
    '',
    `Questions? Reply to this email or contact ${opts.branding.businessName} directly.`,
  ].join('\n');

  const sender = buildEmailSender({
    businessName: opts.branding.businessName,
    replyToEmail: opts.branding.replyToEmail,
  });
  const html = renderEmailLayout({
    theme: opts.branding.theme,
    businessName: opts.branding.businessName,
    logoUrl: opts.branding.logoUrl,
    locationName: opts.branding.locationName,
    eyebrow: 'Final Notice',
    heading: 'Membership pausing in 24 hours',
    paragraphs: [
      `Hi ${opts.parentName},`,
      `This is your third failed payment for your ${opts.planName} membership (${amountStr}).`,
      'Update your payment method now to keep your access uninterrupted. Once your card is updated, Stripe will retry automatically.',
    ],
    details: [
      { label: 'Plan', value: opts.planName },
      { label: 'Amount Due', value: amountStr, emphasize: true, tone: 'danger' },
    ],
    callout: {
      title: 'Immediate Action Required',
      text: 'Your membership will be paused in 24 hours if payment is not resolved. If paused, it will reactivate as soon as payment succeeds.',
      tone: 'danger',
    },
    cta: { label: 'Update Payment Now →', url: appDeepLink },
    footerNote: `Questions? Reply to this email or contact ${opts.branding.businessName} directly.`,
  });

  const result = await sendBrandedEmail({
    to: opts.toEmail,
    subject: 'Final notice: membership will be paused in 24 hours',
    text: plainText,
    html,
    ...sender,
  });
  if (!result.ok) {
    console.error(`[stripe-webhook] Resend final-notice email failed: ${result.error}`);
  } else {
    console.log(`[stripe-webhook] Final-notice email sent to ${opts.toEmail}`);
  }
}

// ─── Reactivation email (payment recovered) via Resend ───────────────────────

async function sendReactivationEmail(opts: {
  toEmail: string;
  parentName: string;
  planName: string;
  branding: EmailBranding;
}) {
  const sender = buildEmailSender({
    businessName: opts.branding.businessName,
    replyToEmail: opts.branding.replyToEmail,
  });
  const html = renderEmailLayout({
    theme: opts.branding.theme,
    businessName: opts.branding.businessName,
    logoUrl: opts.branding.logoUrl,
    locationName: opts.branding.locationName,
    eyebrow: 'Membership Reactivated',
    heading: `Your ${opts.planName} is active again`,
    paragraphs: [
      `Hi ${opts.parentName},`,
      `Great news — your ${opts.planName} membership has been reactivated. Payment was received successfully and your membership is now active.`,
      'Your regular billing cycle resumes on your next billing date. Welcome back!',
    ],
    details: [
      { label: 'Plan', value: opts.planName },
      { label: 'Status', value: 'Active', emphasize: true, tone: 'success' },
    ],
    footerNote: `Questions? Reply to this email or contact ${opts.branding.businessName} directly.`,
  });

  const result = await sendBrandedEmail({
    to: opts.toEmail,
    subject: `Your ${opts.planName} has been reactivated`,
    html,
    text: `Hi ${opts.parentName}, your ${opts.planName} membership has been reactivated. Payment was received successfully.`,
    ...sender,
  });
  if (!result.ok) {
    console.error(`[stripe-webhook] Resend reactivation email failed: ${result.error}`);
  } else {
    console.log(`[stripe-webhook] Reactivation email sent to ${opts.toEmail}`);
  }
}

// ─── Stripe: remove pause_collection ────────────────────────────────────────

async function stripeRemovePause(
  subscriptionId: string,
  secretKey: string,
  stripeAccountId?: string,
): Promise<void> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secretKey}`,
    'Content-Type': 'application/x-www-form-urlencoded',
    'Stripe-Version': '2024-06-20',
  };
  if (stripeAccountId) headers['Stripe-Account'] = stripeAccountId;

  const res = await fetch(`https://api.stripe.com/v1/subscriptions/${subscriptionId}`, {
    method: 'POST',
    headers,
    body: 'pause_collection=',
  });
  const data = await res.json() as Record<string, unknown>;
  if (!res.ok) {
    const err = data.error as { message?: string } | undefined;
    throw new Error(err?.message ?? `Stripe error ${res.status}`);
  }
}

// ─── Main handler ─────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return json({ error: { code: 'method_not_allowed', message: 'POST only' } }, 405);
  }

  const webhookSecret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  if (!webhookSecret) {
    console.error('[stripe-webhook] STRIPE_WEBHOOK_SECRET is not set');
    return json({ error: { code: 'config_error', message: 'Webhook secret not configured' } }, 500);
  }

  const rawBody = await req.text();
  const signatureHeader = req.headers.get('stripe-signature') ?? '';

  const valid = await verifyStripeSignature(rawBody, signatureHeader, webhookSecret);
  if (!valid) {
    console.warn('[stripe-webhook] Signature verification failed');
    return json({ error: { code: 'invalid_signature', message: 'Stripe-Signature verification failed' } }, 401);
  }

  let event: { type: string; account?: string; data: { object: Record<string, unknown> } };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return json({ error: { code: 'bad_json', message: 'Could not parse event body' } }, 400);
  }

  // The connected account that generated this event (set by Stripe on Connect webhooks).
  // Used to verify that subscription lifecycle events actually came from the same
  // Stripe account as the membership's location — preventing cross-tenant webhook injection.
  const eventAccount = event.account ?? null;

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const supabase = createClient(supabaseUrl, serviceKey);

  // Front-desk POS payments, including paid card links, are recorded by the
  // same database function the portal uses, so a repeat changes nothing. The
  // portal's reconcile job sends the receipt.
  const posObject = event.data.object as { id: string; amount?: number; amount_received?: number; metadata?: Record<string, string> };
  if (event.type === 'payment_intent.succeeded' && posObject.metadata?.pos_payment_id) {
    const { data: part, error: partError } = await supabase
      .from('pos_order_payments')
      .select('id, tenant_id, pos_order_id, amount_cents')
      .eq('id', posObject.metadata.pos_payment_id)
      .maybeSingle();
    if (partError) return json({ error: { code: 'db_error', message: partError.message } }, 500);
    if (
      !part
      || part.pos_order_id !== posObject.metadata.pos_order_id
      || part.tenant_id !== posObject.metadata.tenant_id
      || part.amount_cents !== (posObject.amount_received ?? posObject.amount)
    ) {
      console.warn(`[stripe-webhook] POS payment does not match an order part, ignoring pi=${posObject.id}`);
      return json({ ok: true, ignored: true });
    }
    const { error: recordError } = await supabase.rpc('pos_record_payment', { p_payment_id: part.id, p_intent: posObject.id });
    if (recordError) return json({ error: { code: 'db_error', message: recordError.message } }, 500);
    return json({ ok: true });
  }

  // Refund and dispute recording is the only path Harry approved (17 Dec 2026).
  // Other events keep today's handlers. With the flag off, these four events
  // fall through and are acknowledged without a ledger write. A refund is
  // never inserted into payment_events.
  //
  // Invoice and payment events still call billingWebhook when the flag is on
  // so an adopted agreement can refresh provider state before today's handler.
  // That call returns false for a renewal, and today's handler writes the paid
  // payment_events row (or keeps the one reconciliation already recorded).
  // A missing billing_agreements / billing_reconciliation table is not a
  // failed reconciliation: those tables live only in billing-safety.sql.
  const adjustmentEvent = event.type === 'charge.refunded'
    || event.type === 'charge.dispute.created'
    || event.type === 'charge.dispute.updated'
    || event.type === 'charge.dispute.closed';
  const safetyOn = Deno.env.get('BILLING_SAFETY_ENABLED') === 'true';

  if (adjustmentEvent && safetyOn) {
    try {
      const key = Deno.env.get('STRIPE_SECRET_KEY');
      if (!key) throw new Error('Billing provider not configured');
      const handled = await billingWebhook(supabase, provider(key), event);
      if (!handled) {
        return json({ error: { code: 'billing_reconciliation_required', message: 'Billing event was not safely reconciled' } }, 503);
      }
      if (event.type.startsWith('charge.dispute.')) {
        await syncLocationDisputeAlert(supabase, event).catch((e) => {
          console.warn('[stripe-webhook] dispute alert sync skipped:', e instanceof Error ? e.message : e);
        });
      }
      return json({ ok: true });
    } catch (error) {
      console.error('[stripe-webhook] adjustment was not recorded:', error instanceof Error ? error.message : 'unknown');
      // billing-safety.sql is not on the shared database. Keep today's refund
      // and dispute recorder instead of failing closed on the missing schema.
      if (!missingBillingSafetyTable(error)) {
        return json({ error: { code: 'billing_reconciliation_required', message: 'Billing event was not safely reconciled' } }, 503);
      }
    }
  }

  if (!adjustmentEvent && safetyOn) {
    try {
      const key = Deno.env.get('STRIPE_SECRET_KEY');
      if (!key) throw new Error('Billing provider not configured');
      if (await billingWebhook(supabase, provider(key), event)) return json({ ok: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      // Kiosk receipts have no billing agreement yet. A database that has not
      // adopted billing_agreements / billing_reconciliation cannot reconcile
      // either. Keep today's cash-receipt handler for both. A real
      // reconciliation failure still retries and does not write a receipt.
      if (!/Unverified merchant ownership/.test(message) && !missingBillingSafetyTable(error)) {
        return json({ error: { code: 'billing_reconciliation_required', message: 'Billing event was not safely reconciled' } }, 503);
      }
    }
  }
  if (isAdjustmentWebhookEvent(event.type)) {
    // Record Stripe refunds and chargebacks when Billing Safety is off, or when
    // the approval-gated billing safety tables are not on this database.
    try {
      const key = Deno.env.get('STRIPE_SECRET_KEY');
      if (!key) throw new Error('Billing provider not configured');
      await handleAdjustmentWebhook(supabase, provider(key), event);
      // Best-effort: update location dispute alert state for Owner Payments & HQ banners.
      if (event.type.startsWith('charge.dispute.')) {
        await syncLocationDisputeAlert(supabase, event).catch((e) => {
          console.warn('[stripe-webhook] dispute alert sync skipped:', e instanceof Error ? e.message : e);
        });
      }
      return json({ ok: true });
    } catch (err) {
      console.error(`[stripe-webhook] adjustment recording failed (${event.type}):`, err instanceof Error ? err.message : err);
      // Retry delivery; never acknowledge an unpersisted adjustment.
      return json({ error: { code: 'billing_reconciliation_required', message: 'Billing adjustment was not safely reconciled' } }, 503);
    }
  }

  console.log(`[stripe-webhook] event=${event.type}`);

  // ── account.updated ───────────────────────────────────────────────────────
  if (event.type === 'account.updated') {
    const account = event.data.object as {
      id: string;
      charges_enabled?: boolean;
      payouts_enabled?: boolean;
      capabilities?: { card_payments?: string; transfers?: string };
      business_profile?: { name?: string };
      settings?: {
        dashboard?: { display_name?: string };
        payouts?: { schedule?: { interval?: string; monthly_anchor?: number; weekly_anchor?: string } };
      };
      email?: string;
      requirements?: {
        disabled_reason?: string | null;
        past_due?: string[];
        currently_due?: string[];
      };
    };

    const status = deriveOnboardingStatus(account);
    const accountName =
      account.business_profile?.name ??
      account.settings?.dashboard?.display_name ??
      account.email ??
      null;

    let payoutInterval: string | null = null;
    const schedule = account.settings?.payouts?.schedule;
    if (schedule?.interval) {
      if (schedule.interval === 'daily') payoutInterval = 'Daily';
      else if (schedule.interval === 'weekly') payoutInterval = `Weekly (${schedule.weekly_anchor ?? 'Friday'})`;
      else if (schedule.interval === 'monthly') payoutInterval = `Monthly (${schedule.monthly_anchor ?? 1}st)`;
      else payoutInterval = schedule.interval;
    }

    const nowIso = new Date().toISOString();
    const updates: Record<string, string | null> = {
      stripe_onboarding_status: status,
      updated_at: nowIso,
    };
    if (accountName) updates.stripe_account_name = accountName;
    if (payoutInterval) updates.stripe_payout_interval = payoutInterval;

    const { error: dbErr } = await supabase
      .from('locations')
      .update(updates)
      .eq('stripe_account_id', account.id);

    if (dbErr) {
      console.error('[stripe-webhook] account.updated DB error:', dbErr.message);
      return json({ error: { code: 'db_error', message: dbErr.message } }, 500);
    }

    // Best-effort sync of action_required alert banner state on locations
    const hasPastDue = (account.requirements?.past_due?.length ?? 0) > 0;
    const disabledReason = account.requirements?.disabled_reason ?? null;
    if (status === 'restricted' || disabledReason || hasPastDue) {
      const msg = disabledReason
        ? `Account verification required (${disabledReason.replace(/_/g, ' ')}). Resolve directly in Clubhouse Payments.`
        : 'Stripe requires updated verification details to keep payouts active.';
      await supabase
        .from('locations')
        .update({
          stripe_payout_alert_status: 'action_required',
          stripe_payout_alert_message: msg,
          stripe_payout_alert_at: nowIso,
        })
        .eq('stripe_account_id', account.id);
    } else if (status === 'connected') {
      await supabase
        .from('locations')
        .update({
          stripe_payout_alert_status: 'none',
          stripe_payout_alert_message: null,
          stripe_payout_alert_at: null,
        })
        .eq('stripe_account_id', account.id)
        .eq('stripe_payout_alert_status', 'action_required');
    }

    // Best-effort sync for HQ franchisor royalty receiving account (Task #924)
    const franchisorStatus =
      account.payouts_enabled &&
      (account.capabilities?.transfers === 'active' || account.capabilities?.card_payments === 'active')
        ? 'connected'
        : account.requirements?.disabled_reason
          ? 'restricted'
          : 'pending';
    await supabase
      .from('hq_royalty_config')
      .update({
        franchisor_account_status: franchisorStatus,
        ...(accountName ? { franchisor_account_name: accountName } : {}),
        updated_at: nowIso,
      })
      .eq('franchisor_stripe_account_id', account.id);

    console.log(`[stripe-webhook] account.updated → ${account.id} status=${status}`);
    return json({ ok: true });
  }

  // ── payout.paid / payout.failed ───────────────────────────────────────────
  if (event.type === 'payout.paid' || event.type === 'payout.failed') {
    const payout = event.data.object as {
      id: string;
      amount?: number;
      currency?: string;
      status?: string;
      arrival_date?: number;
      created?: number;
      failure_code?: string | null;
      failure_message?: string | null;
      metadata?: Record<string, string>;
    };
    const accountId = (event.account as string | undefined) ?? payout.metadata?.stripe_account_id ?? null;
    if (!accountId) {
      console.log(`[stripe-webhook] ${event.type} without connected account id (platform payout), ignoring`);
      return json({ ok: true, ignored: true, reason: 'Platform payout without connected account' });
    }

    const nowIso = new Date().toISOString();
    const amountCents = typeof payout.amount === 'number' ? payout.amount : null;
    const payoutAtIso =
      typeof payout.arrival_date === 'number'
        ? new Date(payout.arrival_date * 1000).toISOString()
        : typeof payout.created === 'number'
          ? new Date(payout.created * 1000).toISOString()
          : nowIso;

    if (event.type === 'payout.paid') {
      await supabase
        .from('locations')
        .update({
          stripe_last_payout_status: 'paid',
          stripe_last_payout_amount_cents: amountCents,
          stripe_last_payout_at: payoutAtIso,
          updated_at: nowIso,
        })
        .eq('stripe_account_id', accountId);

      // Clear any previous payout_failed alert once a payout succeeds
      await supabase
        .from('locations')
        .update({
          stripe_payout_alert_status: 'none',
          stripe_payout_alert_message: null,
          stripe_payout_alert_at: null,
        })
        .eq('stripe_account_id', accountId)
        .eq('stripe_payout_alert_status', 'payout_failed');

      console.log(`[stripe-webhook] payout.paid → ${accountId} amount=${amountCents}`);
      return json({ ok: true });
    }

    const dollars = amountCents !== null ? `$${(amountCents / 100).toFixed(2)}` : 'recent';
    const detail = payout.failure_message || payout.failure_code?.replace(/_/g, ' ') || 'Check bank account details in Clubhouse Payments';
    const alertMsg = `Payout (${dollars}) failed: ${detail}. Update your bank details in Clubhouse Payments.`;

    await supabase
      .from('locations')
      .update({
        stripe_last_payout_status: 'failed',
        stripe_last_payout_amount_cents: amountCents,
        stripe_last_payout_at: nowIso,
        stripe_payout_alert_status: 'payout_failed',
        stripe_payout_alert_message: alertMsg,
        stripe_payout_alert_at: nowIso,
        updated_at: nowIso,
      })
      .eq('stripe_account_id', accountId);

    console.log(`[stripe-webhook] payout.failed → ${accountId} amount=${amountCents} reason=${detail}`);
    return json({ ok: true });
  }

  // ── payment_intent.succeeded ──────────────────────────────────────────────
  if (event.type === 'payment_intent.succeeded') {
    const pi = event.data.object as {
      id: string;
      amount: number;
      currency: string;
      amount_received?: number;
      metadata?: Record<string, string>;
      charges?: { data?: Array<{ receipt_url?: string | null }> };
    };

    const amountCents = pi.amount_received ?? pi.amount;

    // HQ Monthly Franchisor Royalty ACH settlement (Task #924)
    if (pi.metadata?.type === 'franchisor_royalty_ach') {
      const handled = await handleRoyaltyPaymentIntentEvent(supabase, 'succeeded', pi);
      return json({ ok: true, royalty: handled });
    }

    // Camp checkout fulfillment fallback (idempotent with /api/mobile/camps/confirm)
    if (pi.metadata?.type === 'camp_purchase') {
      const { data: campIntent, error: campFindErr } = await supabase
        .from('camp_checkout_intents')
        .select('id, tenant_id, event_id, family_id, kid_id, amount_cents, confirmation_id, enrollment_id, status')
        .eq('stripe_payment_intent_id', pi.id)
        .maybeSingle();

      if (campFindErr) {
        console.error('[stripe-webhook] camp_checkout_intents lookup error:', campFindErr.message);
        return json({ error: { code: 'db_error', message: campFindErr.message } }, 500);
      }
      if (!campIntent) {
        console.log(`[stripe-webhook] camp_purchase pi=${pi.id}: no camp_checkout_intents row, ignoring`);
        return json({ ok: true, ignored: true });
      }
      if (campIntent.status === 'succeeded' && campIntent.enrollment_id) {
        return json({ ok: true, already_fulfilled: true });
      }

      let confirmationId = campIntent.confirmation_id as string | null;
      if (!confirmationId) {
        const { data: existingConf } = await supabase
          .from('camp_purchase_confirmations')
          .select('id')
          .eq('tenant_id', campIntent.tenant_id)
          .eq('external_reference', pi.id)
          .maybeSingle();
        if (existingConf?.id) {
          confirmationId = existingConf.id as string;
        } else {
          const { data: insertedConf, error: confErr } = await supabase
            .from('camp_purchase_confirmations')
            .insert({
              tenant_id: campIntent.tenant_id,
              event_id: campIntent.event_id,
              kid_id: campIntent.kid_id,
              external_reference: pi.id,
              status: 'confirmed',
            })
            .select('id')
            .single();
          if (confErr || !insertedConf) {
            console.error('[stripe-webhook] camp confirmation insert error:', confErr?.message);
            return json({ error: { code: 'db_error', message: confErr?.message ?? 'insert failed' } }, 500);
          }
          confirmationId = insertedConf.id as string;
        }
      }

      const { data: fulfilled, error: fulfillErr } = await supabase.rpc('fulfill_confirmed_camp_purchase', {
        p_confirmation_id: confirmationId,
      });
      if (fulfillErr || !fulfilled) {
        console.error('[stripe-webhook] fulfill_confirmed_camp_purchase error:', fulfillErr?.message);
        await supabase
          .from('camp_checkout_intents')
          .update({ confirmation_id: confirmationId, failure_reason: fulfillErr?.message ?? 'fulfillment_failed', updated_at: new Date().toISOString() })
          .eq('id', campIntent.id);
        return json({ ok: true, warning: fulfillErr?.message ?? 'fulfillment_failed' });
      }

      const enrollmentId = (fulfilled as { enrollment_id?: string }).enrollment_id ?? null;
      await supabase
        .from('camp_checkout_intents')
        .update({
          status: 'succeeded',
          confirmation_id: confirmationId,
          enrollment_id: enrollmentId,
          failure_reason: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', campIntent.id);

      const { data: existingPe } = await supabase
        .from('payment_events')
        .select('id')
        .eq('tenant_id', campIntent.tenant_id)
        .eq('stripe_payment_intent_id', pi.id)
        .maybeSingle();
      if (!existingPe) {
        const { data: ev } = await supabase.from('camp_events').select('name').eq('id', campIntent.event_id).maybeSingle();
        await supabase.from('payment_events').insert({
          tenant_id: campIntent.tenant_id,
          family_id: campIntent.family_id,
          membership_id: null,
          amount_cents: amountCents,
          status: 'paid',
          payment_method: 'card',
          stripe_payment_intent_id: pi.id,
          revenue_category: 'camp',
          description: `Camp enrollment: ${(ev as { name?: string } | null)?.name ?? 'Camp'}`,
        });
      }

      console.log(`[stripe-webhook] camp_purchase fulfilled pi=${pi.id} enrollment=${enrollmentId}`);
      return json({ ok: true, enrollment_id: enrollmentId });
    }

    const { data: order, error: findErr } = await supabase
      .from('orders')
      .select('id, status, payment_method, product_id')
      .eq('stripe_payment_intent_id', pi.id)
      .maybeSingle();

    if (findErr) {
      console.error('[stripe-webhook] payment_intent.succeeded find error:', findErr.message);
      return json({ error: { code: 'db_error', message: findErr.message } }, 500);
    }

    if (!order) {
      // Fallback: check if this PaymentIntent belongs to a monthly royalty statement
      const royaltyHandled = await handleRoyaltyPaymentIntentEvent(supabase, 'succeeded', pi);
      if (royaltyHandled.matched) {
        return json({ ok: true, royalty: royaltyHandled });
      }
      console.log(`[stripe-webhook] payment_intent.succeeded: no order for pi=${pi.id}, ignoring`);
      return json({ ok: true, ignored: true, reason: 'No order found for this PaymentIntent' });
    }

    if (order.status === 'ordered' || order.status === 'fulfilled') {
      console.log(`[stripe-webhook] payment_intent.succeeded: order=${order.id} already ${order.status}`);
      return json({ ok: true });
    }

    const allowedFromStatuses = ['payment_pending', 'payment_failed'];
    if (!allowedFromStatuses.includes(order.status)) {
      console.log(`[stripe-webhook] payment_intent.succeeded: order=${order.id} in terminal status ${order.status}, ignoring`);
      return json({ ok: true });
    }

    const { data: updated, error: updateErr } = await supabase
      .from('orders')
      .update({
        status: 'ordered',
        amount_paid_cents: amountCents,
        failure_reason: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id)
      .in('status', allowedFromStatuses)
      .select('id')
      .maybeSingle();

    if (updateErr) {
      console.error('[stripe-webhook] payment_intent.succeeded update error:', updateErr.message);
      return json({ error: { code: 'db_error', message: updateErr.message } }, 500);
    }

    if (!updated) {
      console.log(`[stripe-webhook] payment_intent.succeeded: order=${order.id} already transitioned by concurrent delivery`);
      return json({ ok: true });
    }

    console.log(`[stripe-webhook] payment_intent.succeeded → order=${order.id} ordered amount=${amountCents}`);
    return json({ ok: true });
  }

  // ── payment_intent.payment_failed ─────────────────────────────────────────
  if (event.type === 'payment_intent.payment_failed') {
    const pi = event.data.object as {
      id: string;
      amount?: number;
      metadata?: Record<string, string>;
      last_payment_error?: {
        code?: string;
        message?: string;
        decline_code?: string;
      };
    };

    if (pi.metadata?.type === 'franchisor_royalty_ach') {
      const handled = await handleRoyaltyPaymentIntentEvent(supabase, 'failed', pi);
      return json({ ok: true, royalty: handled });
    }

    const failureReason =
      pi.last_payment_error?.message ??
      pi.last_payment_error?.code ??
      'Card declined';

    const { data: order, error: findErr } = await supabase
      .from('orders')
      .select('id, status, product_id')
      .eq('stripe_payment_intent_id', pi.id)
      .maybeSingle();

    if (findErr) {
      console.error('[stripe-webhook] payment_intent.payment_failed find error:', findErr.message);
      return json({ error: { code: 'db_error', message: findErr.message } }, 500);
    }

    if (!order) {
      const royaltyHandled = await handleRoyaltyPaymentIntentEvent(supabase, 'failed', pi);
      if (royaltyHandled.matched) {
        return json({ ok: true, royalty: royaltyHandled });
      }
      console.log(`[stripe-webhook] payment_intent.payment_failed: no order for pi=${pi.id}, ignoring`);
      return json({ ok: true, ignored: true, reason: 'No order found for this PaymentIntent' });
    }

    if (order.status === 'payment_failed') {
      return json({ ok: true });
    }

    if (order.status !== 'payment_pending') {
      console.log(`[stripe-webhook] payment_intent.payment_failed: order=${order.id} in non-pending status ${order.status}, ignoring`);
      return json({ ok: true });
    }

    const { data: failedUpdate, error: updateErr } = await supabase
      .from('orders')
      .update({
        status: 'payment_failed',
        failure_reason: failureReason,
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id)
      .eq('status', 'payment_pending')
      .select('id')
      .maybeSingle();

    if (updateErr) {
      console.error('[stripe-webhook] payment_intent.payment_failed update error:', updateErr.message);
      return json({ error: { code: 'db_error', message: updateErr.message } }, 500);
    }

    if (failedUpdate && order.product_id) {
      const { error: restoreErr } = await supabase.rpc('restore_product_inventory', {
        p_product_id: order.product_id,
      });
      if (restoreErr) {
        console.error(`[stripe-webhook] restore_product_inventory (payment_failed) failed for product=${order.product_id}:`, restoreErr.message);
      }
    }

    console.log(`[stripe-webhook] payment_intent.payment_failed → order=${order.id} reason="${failureReason}"`);
    return json({ ok: true });
  }

  // ── payment_intent.canceled ───────────────────────────────────────────────
  if (event.type === 'payment_intent.canceled') {
    const pi = event.data.object as {
      id: string;
      amount?: number;
      metadata?: Record<string, string>;
    };

    if (pi.metadata?.type === 'franchisor_royalty_ach') {
      const handled = await handleRoyaltyPaymentIntentEvent(supabase, 'canceled', pi);
      return json({ ok: true, royalty: handled });
    }

    const { data: order, error: findErr } = await supabase
      .from('orders')
      .select('id, status, product_id')
      .eq('stripe_payment_intent_id', pi.id)
      .maybeSingle();

    if (findErr) {
      console.error('[stripe-webhook] payment_intent.canceled find error:', findErr.message);
      return json({ error: { code: 'db_error', message: findErr.message } }, 500);
    }

    if (!order) {
      const royaltyHandled = await handleRoyaltyPaymentIntentEvent(supabase, 'canceled', pi);
      if (royaltyHandled.matched) {
        return json({ ok: true, royalty: royaltyHandled });
      }
      console.log(`[stripe-webhook] payment_intent.canceled: no order for pi=${pi.id}, ignoring`);
      return json({ ok: true, ignored: true, reason: 'No order found for this PaymentIntent' });
    }

    if (order.status === 'cancelled') {
      return json({ ok: true });
    }

    if (order.status !== 'payment_pending') {
      console.log(`[stripe-webhook] payment_intent.canceled: order=${order.id} in non-pending status ${order.status}, ignoring`);
      return json({ ok: true });
    }

    const { data: cancelledUpdate, error: updateErr } = await supabase
      .from('orders')
      .update({
        status: 'cancelled',
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id)
      .eq('status', 'payment_pending')
      .select('id')
      .maybeSingle();

    if (updateErr) {
      console.error('[stripe-webhook] payment_intent.canceled update error:', updateErr.message);
      return json({ error: { code: 'db_error', message: updateErr.message } }, 500);
    }

    if (cancelledUpdate && order.product_id) {
      const { error: restoreErr } = await supabase.rpc('restore_product_inventory', {
        p_product_id: order.product_id,
      });
      if (restoreErr) {
        console.error(`[stripe-webhook] restore_product_inventory (canceled) failed for product=${order.product_id}:`, restoreErr.message);
      }
    }

    console.log(`[stripe-webhook] payment_intent.canceled → order=${order.id} cancelled`);
    return json({ ok: true });
  }

  // ── customer.subscription.created ────────────────────────────────────────
  // Fires when a subscription is first activated (including when created via
  // our stripe-create-subscription edge function). Marks the membership active
  // and records the first billing cycle end as next_billing_at.
  if (event.type === 'customer.subscription.created') {
    const sub = event.data.object as {
      id: string;
      status: string;
      customer: string;
      current_period_end?: number;
      metadata?: Record<string, string>;
    };

    const membershipId = sub.metadata?.membership_id;
    if (!membershipId) {
      console.log(`[stripe-webhook] subscription.created: no membership_id in metadata, ignoring sub=${sub.id}`);
      return json({ ok: true, ignored: true, reason: 'No membership_id in subscription metadata' });
    }

    // Fetch the membership + location to verify the event account matches.
    // This prevents a malicious/compromised connected account from injecting events
    // with a different tenant's membership_id in the subscription metadata.
    const { data: memForVerify } = await supabase
      .from('memberships')
      .select('id, families!inner(primary_location_id)')
      .eq('id', membershipId)
      .maybeSingle();

    if (memForVerify && eventAccount && Deno.env.get('BILLING_SAFETY_ENABLED') !== 'true') {
      const famVerify = memForVerify.families as unknown as { primary_location_id: string };
      const { data: locVerify } = await supabase
        .from('locations')
        .select('stripe_account_id')
        .eq('id', famVerify.primary_location_id)
        .maybeSingle();
      if (locVerify?.stripe_account_id && locVerify.stripe_account_id !== eventAccount) {
        console.warn(`[stripe-webhook] subscription.created SECURITY: event account ${eventAccount} ≠ location ${locVerify.stripe_account_id} for membership=${membershipId} — rejecting`);
        return json({ ok: true, ignored: true, reason: 'Connected account mismatch' });
      }
    }

    const nextBillingAt = sub.current_period_end
      ? new Date(sub.current_period_end * 1000).toISOString()
      : null;

    // Map Stripe subscription status → DB membership status.
    // Do not force 'active' unconditionally: Stripe may return incomplete/past_due
    // on the created event if the first invoice requires authentication or fails.
    // The invoice.payment_succeeded / invoice.payment_failed events will reconcile
    // further, but we start with an accurate status from Stripe.
    let subDbStatus: string;
    if (sub.status === 'active' || sub.status === 'trialing') {
      subDbStatus = 'active';
    } else if (sub.status === 'incomplete' || sub.status === 'past_due' || sub.status === 'unpaid') {
      subDbStatus = 'payment_overdue';
    } else {
      subDbStatus = 'payment_overdue';
    }

    const { error: updErr } = await supabase
      .from('memberships')
      .update({
        stripe_subscription_id: sub.id,
        status: subDbStatus,
        next_billing_at: nextBillingAt,
        updated_at: new Date().toISOString(),
      })
      .eq('id', membershipId);

    if (updErr) {
      console.error('[stripe-webhook] subscription.created update error:', updErr.message);
      return json({ error: { code: 'db_error', message: updErr.message } }, 500);
    }

    console.log(`[stripe-webhook] subscription.created → membership=${membershipId} sub=${sub.id} stripe_status=${sub.status} db_status=${subDbStatus}`);
    return json({ ok: true });
  }

  // ── invoice.payment_succeeded / invoice.paid ──────────────────────────────
  // Both events fire when a subscription invoice is successfully charged.
  // `invoice.payment_succeeded` is the older event name; `invoice.paid` is
  // the preferred name in current Stripe docs. We handle both so that the
  // payment_failed_at flag is cleared and the membership re-activates
  // regardless of which event is configured in the Stripe dashboard webhook.
  //
  // Insert a paid payment_events row (if not already present for this
  // invoice+status), ensure membership is active, update next_billing_at,
  // and clear payment_failed_at so in-app banners disappear.
  //
  // Idempotency: check (stripe_invoice_id, status='paid') before inserting.
  // This allows a prior failed row for the same invoice to coexist — the family
  // got their card declined (failed row), fixed it, and was then charged
  // successfully (paid row). Both rows are legitimate history.
  if (event.type === 'invoice.payment_succeeded' || event.type === 'invoice.paid') {
    const invoice = event.data.object as {
      id: string;
      subscription?: string;
      parent?: { subscription_details?: { subscription?: string | null } | null } | null;
      customer: string;
      amount_paid: number;
      currency: string;
      payment_intent?: string | { id?: string } | null;
      payments?: InvoicePaymentIntentSource['payments'];
      period_end?: number;
      lines?: { data?: Array<{ period?: { start?: number; end?: number } }> };
    };

    const invoiceSubscriptionId = extractInvoiceSubscriptionId(invoice);

    // Only care about subscription invoices
    if (!invoiceSubscriptionId) {
      console.log(`[stripe-webhook] invoice.payment_succeeded: no subscription, ignoring`);
      return json({ ok: true, ignored: true });
    }

    // Look up the membership by stripe_subscription_id (include all fields needed for
    // recovery so we don't need a second round-trip after the payment_events insert).
    const { data: mem, error: memErr } = await supabase
      .from('memberships')
      .select('id, tenant_id, family_id, plan_name, status, payment_failure_count, payment_paused_reason, stripe_subscription_id, families!inner(primary_location_id)')
      .eq('stripe_subscription_id', invoiceSubscriptionId)
      .maybeSingle();

    if (memErr) {
      console.error('[stripe-webhook] invoice.payment_succeeded mem lookup error:', memErr.message);
      return json({ error: { code: 'db_error', message: memErr.message } }, 500);
    }

    if (!mem) {
      console.log(`[stripe-webhook] invoice.payment_succeeded: no membership for sub=${invoiceSubscriptionId}, ignoring`);
      return json({ ok: true, ignored: true });
    }

    // Verify the event's connected account matches the membership's location's Stripe account.
    if (eventAccount && Deno.env.get('BILLING_SAFETY_ENABLED') !== 'true') {
      const famSucc = mem.families as unknown as { primary_location_id: string };
      const { data: locSucc } = await supabase
        .from('locations')
        .select('stripe_account_id')
        .eq('id', famSucc.primary_location_id)
        .maybeSingle();
      if (locSucc?.stripe_account_id && locSucc.stripe_account_id !== eventAccount) {
        console.warn(`[stripe-webhook] invoice.payment_succeeded SECURITY: event account ${eventAccount} ≠ location ${locSucc.stripe_account_id} membership=${mem.id} — rejecting`);
        return json({ ok: true, ignored: true, reason: 'Connected account mismatch' });
      }
    }

    // Newer invoice payloads omit payment_intent. Refunds and disputes find
    // this receipt by that id, so read the current invoice when the field is absent.
    const paymentIntentId = await resolveInvoicePaymentIntent(invoice, eventAccount);

    // Idempotency: check for an existing PAID row for this invoice.
    // We specifically check status='paid' to allow a prior failed row
    // to coexist (payment retry scenario).
    const { data: existingPaid } = await supabase
      .from('payment_events')
      .select('id, stripe_payment_intent_id, stripe_account_id')
      .eq('stripe_invoice_id', invoice.id)
      .eq('status', 'paid')
      .maybeSingle();

    // If a paid row already exists, skip the INSERT but still run full recovery.
    // This insert is the cash receipt only. Refunds and disputes go to
    // billing_adjustments and must not be written here.
    if (!existingPaid) {
      const { error: insertErr } = await supabase
        .from('payment_events')
        .insert({
          // Mobile enrollment records the same first invoice under this key.
          id: await invoicePaymentEventId(invoice.id),
          tenant_id: mem.tenant_id,
          family_id: mem.family_id,
          membership_id: mem.id,
          amount_cents: invoice.amount_paid,
          status: 'paid',
          payment_method: 'card',
          stripe_invoice_id: invoice.id,
          stripe_payment_intent_id: paymentIntentId,
          stripe_account_id: eventAccount,
          created_at: new Date().toISOString(),
        });

      if (insertErr?.code === '23505') {
        // Already recorded concurrently; add only the event's account identity.
        if (eventAccount) {
          await supabase.from('payment_events').update({ stripe_account_id: eventAccount })
            .eq('id', await invoicePaymentEventId(invoice.id));
        }
      } else if (insertErr) {
        console.error('[stripe-webhook] invoice.payment_succeeded insert error:', insertErr.message);
        return json({ error: { code: 'db_error', message: insertErr.message } }, 500);
      }
    } else {
      const identity: Record<string, string> = {};
      if (paymentIntentId && !existingPaid.stripe_payment_intent_id) identity.stripe_payment_intent_id = paymentIntentId;
      if (eventAccount && !existingPaid.stripe_account_id) identity.stripe_account_id = eventAccount;
      if (Object.keys(identity).length) {
        await supabase.from('payment_events').update(identity).eq('id', existingPaid.id);
      }
      console.log(`[stripe-webhook] invoice.payment_succeeded: paid row already exists invoice=${invoice.id} — running full recovery`);
    }

    // ── Full recovery — runs for both fresh and re-delivered paid events ──────
    // mem now includes all fields needed; no second round-trip required.
    // NOTE: `invoice.period_end` is NOT reliable here. For a renewal invoice,
    // Stripe sets the top-level invoice.period_start/period_end to the billing
    // period that JUST ELAPSED (the one this invoice is settling), not the new
    // period the subscription enters after this payment. The line item's own
    // `period.end` (the subscription line) is the authoritative "when does the
    // NEW period end" value — verified empirically against a live test-clock
    // renewal where invoice.period_end stayed pinned to the old cycle boundary
    // while lines[0].period.end correctly advanced to the new one. Falling back
    // to invoice.period_end only if no line period is present (defensive; should
    // not happen for real subscription invoices).
    const lineItemPeriodEnd = invoice.lines?.data?.[0]?.period?.end;
    const nextBillingAt = lineItemPeriodEnd
      ? new Date(lineItemPeriodEnd * 1000).toISOString()
      : invoice.period_end
      ? new Date(invoice.period_end * 1000).toISOString()
      : null;

    const wasPaymentPaused =
      mem.status === 'paused' &&
      (mem as unknown as { payment_paused_reason: string | null }).payment_paused_reason === 'payment_overdue';

    const previousFailureCount =
      (mem as unknown as { payment_failure_count: number }).payment_failure_count ?? 0;

    // If membership was paused due to payment overdue, remove Stripe pause_collection
    if (wasPaymentPaused && mem.stripe_subscription_id) {
      try {
        const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
        if (stripeKey) {
          // Scope by eventAccount: undefined for platform Destination Charge
          // subscriptions, or the connected account id for legacy subscriptions.
          await stripeRemovePause(
            mem.stripe_subscription_id as string,
            stripeKey,
            eventAccount ?? undefined,
          );
          console.log(`[stripe-webhook] invoice.payment_succeeded: removed Stripe pause for membership=${mem.id}`);
        }
      } catch (stripeErr) {
        console.error(`[stripe-webhook] invoice.payment_succeeded: failed to remove Stripe pause for membership=${mem.id}:`, stripeErr);
      }
    }

    const recoveryUpdate: Record<string, unknown> = {
      status: 'active',
      payment_failed_at: null,
      payment_failure_count: 0,
      payment_pause_scheduled_at: null,
      next_billing_at: nextBillingAt,
      updated_at: new Date().toISOString(),
    };
    if (wasPaymentPaused) {
      recoveryUpdate.payment_paused_reason = null;
      recoveryUpdate.pause_start = null;
      recoveryUpdate.pause_end = null;
      recoveryUpdate.paused_at = null;
    }

    const { error: recoveryUpdateErr } = await supabase
      .from('memberships')
      .update(recoveryUpdate)
      .eq('id', mem.id)
      .in('status', wasPaymentPaused ? ['active','payment_overdue','paused'] : ['active','payment_overdue']);

    if (recoveryUpdateErr) {
      console.error('[stripe-webhook] invoice.payment_succeeded membership update error:', recoveryUpdateErr.message);
      return json({ error: { code: 'db_error', message: recoveryUpdateErr.message } }, 500);
    }

    // ── One-time billing date revert (Task #553) ────────────────────────────
    // If a staff member made a one-time billing date shift (change_type='one_time'),
    // we deferred the next invoice via trial_end to the target day. Now that the
    // invoice has been paid, revert billing_cycle_anchor back to the original
    // anchor day so future charges fall on the original schedule.
    try {
      const { data: pendingChange } = await supabase
        .from('membership_billing_date_changes')
        .select('id, old_anchor_day')
        .eq('membership_id', mem.id)
        .eq('change_type', 'one_time')
        .is('reverted_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (pendingChange) {
        const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
        // stripe_subscription_id is now on mem directly (no second fetch needed)
        const subId = mem.stripe_subscription_id as string | null;

        // Scope by eventAccount: undefined for platform Destination Charge
        // subscriptions, or the connected account id for legacy subscriptions.
        const revertAccount = eventAccount ?? undefined;
        if (stripeKey && subId) {
          const oldDay = pendingChange.old_anchor_day as number;
          const now = new Date();
          const revertDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), oldDay));
          if (revertDate.getTime() <= now.getTime()) {
            revertDate.setUTCMonth(revertDate.getUTCMonth() + 1);
          }
          const revertTs = Math.floor(revertDate.getTime() / 1000);

          const enc = (k: string, v: string | number) =>
            `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`;

          // Stripe's subscription-update endpoint only accepts billing_cycle_anchor
          // values of 'now' or 'unchanged' — an arbitrary future timestamp is
          // rejected. Use trial_end (same mechanism the owner-portal route uses)
          // to defer the next invoice back to the original anchor day.
          const revertRes = await fetch(
            `https://api.stripe.com/v1/subscriptions/${subId}`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${stripeKey}`,
                'Content-Type': 'application/x-www-form-urlencoded',
                'Stripe-Version': '2024-06-20',
                ...(revertAccount ? { 'Stripe-Account': revertAccount } : {}),
              },
              body: enc('trial_end', revertTs),
            },
          );

          if (!revertRes.ok) {
            const errBody = await revertRes.json().catch(() => ({})) as { error?: { message?: string } };
            console.error(
              `[stripe-webhook] one-time revert Stripe call failed (${revertRes.status}): ${errBody.error?.message ?? 'unknown error'} — membership=${mem.id}`,
            );
          } else {
            await supabase
              .from('memberships')
              .update({
                billing_anchor_day: oldDay,
                updated_at: new Date().toISOString(),
              })
              .eq('id', mem.id);

            await supabase
              .from('membership_billing_date_changes')
              .update({ reverted_at: new Date().toISOString() })
              .eq('id', pendingChange.id);

            console.log(`[stripe-webhook] one-time billing date reverted: membership=${mem.id} anchor_day=${oldDay}`);
          }
        }
      }
    } catch (revertErr) {
      console.error('[stripe-webhook] one-time revert error (non-fatal):', revertErr);
    }

    // ── Reactivation notification (Task #554) ────────────────────────────────
    // Send email + push if membership previously had payment failures.
    if (previousFailureCount > 0) {
      const { data: famReact } = await supabase
        .from('families')
        .select('parent_first_name, parent_email, parent_user_id')
        .eq('id', mem.family_id)
        .maybeSingle();

      const reactPromises: Promise<unknown>[] = [];
      if (famReact?.parent_email) {
        const memLocationId = (mem as unknown as { families?: { primary_location_id?: string } }).families?.primary_location_id;
        const branding = await resolveSender(supabase, mem.tenant_id as string | undefined, memLocationId);
        reactPromises.push(
          sendReactivationEmail({
            toEmail: famReact.parent_email,
            parentName: famReact.parent_first_name ?? 'there',
            planName: (mem as unknown as { plan_name: string }).plan_name,
            branding,
          }).catch(err => console.error('[stripe-webhook] sendReactivationEmail error:', err)),
        );
      }
      if (famReact?.parent_user_id) {
        reactPromises.push(
          fetch(`${supabaseUrl}/functions/v1/send-push-notification`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${serviceKey}`,
            },
            body: JSON.stringify({
              user_ids: [famReact.parent_user_id],
              title: '✓ Membership Reactivated',
              body: `Your ${(mem as unknown as { plan_name: string }).plan_name} is now active. Payment received — welcome back!`,
              data: { kind: 'membership_reactivated', membership_id: mem.id },
            }),
          }).catch(err => console.error('[stripe-webhook] reactivation push error:', err)),
        );
      }
      await Promise.allSettled(reactPromises);
    }

    console.log(`[stripe-webhook] invoice.payment_succeeded → membership=${mem.id} invoice=${invoice.id} amount=${invoice.amount_paid} was_paused=${wasPaymentPaused} prev_failures=${previousFailureCount}`);
    if (safetyOn && eventAccount && paymentIntentId) {
      try {
        const key = Deno.env.get('STRIPE_SECRET_KEY');
        if (key) await recordKnownAdjustments(supabase, provider(key), eventAccount, paymentIntentId);
      } catch (error) {
        console.error('[stripe-webhook] adjustment catch-up was not recorded:', error instanceof Error ? error.message : 'unknown');
        return json({ error: { code: 'billing_reconciliation_required', message: 'Billing event was not safely reconciled' } }, 503);
      }
    }
    return json({ ok: true });
  }

  // ── invoice.payment_failed ────────────────────────────────────────────────
  // A subscription renewal charge failed. Insert a failed payment_events row
  // (idempotent per attempt via stripe_invoice_id + error_code), set membership
  // to payment_overdue, and send a Resend dunning email with a deep link.
  //
  // Idempotency per attempt: each Stripe retry has a unique attempt_count.
  // We store attempt_N in error_code and check (stripe_invoice_id + error_code)
  // before inserting, so the same retry attempt is never double-counted but
  // different retry attempts all get their own row.
  if (event.type === 'invoice.payment_failed') {
    const invoice = event.data.object as {
      id: string;
      subscription?: string;
      parent?: { subscription_details?: { subscription?: string | null } | null } | null;
      customer: string;
      amount_due: number;
      currency: string;
      attempt_count?: number;
      next_payment_attempt?: number | null;
    };

    const invoiceSubscriptionId = extractInvoiceSubscriptionId(invoice);

    if (!invoiceSubscriptionId) {
      console.log(`[stripe-webhook] invoice.payment_failed: no subscription, ignoring`);
      return json({ ok: true, ignored: true });
    }

    const attemptCode = `attempt_${invoice.attempt_count ?? 1}`;

    // Look up the membership (include location for account verification)
    const { data: mem, error: memErr } = await supabase
      .from('memberships')
      .select('id, tenant_id, family_id, plan_name, status, payment_failure_count, payment_pause_scheduled_at, families!inner(primary_location_id)')
      .eq('stripe_subscription_id', invoiceSubscriptionId)
      .maybeSingle();

    if (memErr) {
      console.error('[stripe-webhook] invoice.payment_failed mem lookup error:', memErr.message);
      return json({ error: { code: 'db_error', message: memErr.message } }, 500);
    }

    if (!mem) {
      console.log(`[stripe-webhook] invoice.payment_failed: no membership for sub=${invoiceSubscriptionId}, ignoring`);
      return json({ ok: true, ignored: true });
    }

    // Verify the event's connected account matches the membership's location's Stripe account.
    if (eventAccount && Deno.env.get('BILLING_SAFETY_ENABLED') !== 'true') {
      const famFail = mem.families as unknown as { primary_location_id: string };
      const { data: locFail } = await supabase
        .from('locations')
        .select('stripe_account_id')
        .eq('id', famFail.primary_location_id)
        .maybeSingle();
      if (locFail?.stripe_account_id && locFail.stripe_account_id !== eventAccount) {
        console.warn(`[stripe-webhook] invoice.payment_failed SECURITY: event account ${eventAccount} ≠ location ${locFail.stripe_account_id} membership=${mem.id} — rejecting`);
        return json({ ok: true, ignored: true, reason: 'Connected account mismatch' });
      }
    }

    // Idempotency: check for existing row with SAME (stripe_invoice_id, error_code/attempt).
    // Different attempts produce different error_codes, so retries each get their own row.
    const { data: existingAttempt } = await supabase
      .from('payment_events')
      .select('id')
      .eq('stripe_invoice_id', invoice.id)
      .eq('error_code', attemptCode)
      .maybeSingle();

    const now = new Date().toISOString();

    if (!existingAttempt) {
      // ── New attempt: insert payment_events row, increment counter, fan-out ──

      const { error: insertErr } = await supabase
        .from('payment_events')
        .insert({
          tenant_id: mem.tenant_id,
          family_id: mem.family_id,
          membership_id: mem.id,
          amount_cents: invoice.amount_due,
          status: 'failed',
          payment_method: 'card',
          stripe_invoice_id: invoice.id,
          error_code: attemptCode,
          created_at: now,
        });

      if (insertErr) {
        console.error('[stripe-webhook] invoice.payment_failed insert error:', insertErr.message);
        return json({ error: { code: 'db_error', message: insertErr.message } }, 500);
      }

      const currentCount = (mem.payment_failure_count as number) ?? 0;
      const newCount = currentCount + 1;

      // Set payment_pause_scheduled_at ONLY on the first time we reach 3+
      // (i.e. it is currently null). Prevents re-extending the 24h window on
      // subsequent distinct failures (#4, #5) if pause was already scheduled.
      const currentPauseScheduled = (mem as unknown as { payment_pause_scheduled_at: string | null }).payment_pause_scheduled_at;
      const membershipUpdate: Record<string, unknown> = {
        status: 'payment_overdue',
        payment_failed_at: now,
        payment_failure_count: newCount,
        updated_at: now,
      };
      if (newCount >= 3 && !currentPauseScheduled) {
        membershipUpdate.payment_pause_scheduled_at = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      }

      const { error: failUpdateErr } = await supabase
        .from('memberships')
        .update(membershipUpdate)
        .eq('id', mem.id)
        .in('status', ['active', 'payment_overdue']);

      if (failUpdateErr) {
        console.error('[stripe-webhook] invoice.payment_failed membership update error:', failUpdateErr.message);
        return json({ error: { code: 'db_error', message: failUpdateErr.message } }, 500);
      }

      // Fan-out: push + email — best-effort via Promise.allSettled, never fail the webhook
      const failLocationId = (mem.families as unknown as { primary_location_id?: string } | undefined)?.primary_location_id;
      const failBranding = await resolveSender(supabase, mem.tenant_id as string | undefined, failLocationId);

      const { data: family } = await supabase
        .from('families')
        .select('parent_first_name, parent_email, parent_user_id')
        .eq('id', mem.family_id)
        .single();

      const fanOutPromises: Promise<unknown>[] = [];

      if (family?.parent_user_id) {
        fanOutPromises.push(
          fetch(`${supabaseUrl}/functions/v1/send-push-notification`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${serviceKey}`,
            },
            body: JSON.stringify({
              user_ids: [family.parent_user_id],
              title: 'Payment failed',
              body: newCount >= 3
                ? 'Third failed payment — your membership will be paused in 24 hours.'
                : newCount === 2
                  ? 'Second failed payment — update your card within 7 days.'
                  : 'Your autopay failed — tap to update your card.',
              data: { kind: 'payment_failed', screen: 'PaymentMethod' },
            }),
          }).catch(err => console.error('[stripe-webhook] push fan-out error:', err)),
        );
      }

      if (family?.parent_email) {
        const emailOpts = {
          toEmail: family.parent_email,
          parentName: family.parent_first_name ?? 'there',
          planName: mem.plan_name,
          amountCents: invoice.amount_due,
          branding: failBranding,
        };
        if (newCount === 1) {
          fanOutPromises.push(
            sendDunningEmail(emailOpts)
              .catch(err => console.error('[stripe-webhook] sendDunningEmail error:', err)),
          );
        } else if (newCount === 2) {
          fanOutPromises.push(
            sendEscalationEmail(emailOpts)
              .catch(err => console.error('[stripe-webhook] sendEscalationEmail error:', err)),
          );
        } else if (newCount === 3) {
          fanOutPromises.push(
            sendFinalNoticeEmail(emailOpts)
              .catch(err => console.error('[stripe-webhook] sendFinalNoticeEmail error:', err)),
          );
        }
        // newCount > 3: already sent final notice; no additional email
      }

      await Promise.allSettled(fanOutPromises);
      console.log(`[stripe-webhook] invoice.payment_failed → membership=${mem.id} invoice=${invoice.id} attempt=${invoice.attempt_count} failure_count=${newCount}`);
    } else {
      // ── Re-delivery of same attempt: idempotent status update only ────────
      // Do NOT increment failure_count or re-send notifications.
      await supabase
        .from('memberships')
        .update({ status: 'payment_overdue', payment_failed_at: now, updated_at: now })
        .eq('id', mem.id)
        .in('status', ['active', 'payment_overdue']);
      console.log(`[stripe-webhook] invoice.payment_failed: duplicate delivery invoice=${invoice.id} attempt=${attemptCode} — status updated, count not incremented`);
    }

    return json({ ok: true });
  }

  // ── customer.subscription.deleted ─────────────────────────────────────────
  // Stripe has finalised the cancellation (either at period end after our
  // cancel_at_period_end request, or immediately after exhausting dunning
  // retries). Mark the membership as cancelled.
  if (event.type === 'customer.subscription.deleted') {
    const sub = event.data.object as {
      id: string;
      customer: string;
      metadata?: Record<string, string>;
    };

    const { data: mem, error: memErr } = await supabase
      .from('memberships')
      .select('id, status, families!inner(primary_location_id)')
      .eq('stripe_subscription_id', sub.id)
      .maybeSingle();

    if (memErr) {
      console.error('[stripe-webhook] subscription.deleted lookup error:', memErr.message);
      return json({ error: { code: 'db_error', message: memErr.message } }, 500);
    }

    if (!mem) {
      console.log(`[stripe-webhook] subscription.deleted: no membership for sub=${sub.id}, ignoring`);
      return json({ ok: true, ignored: true });
    }

    // Verify the event's connected account matches the membership's location's Stripe account.
    if (eventAccount && Deno.env.get('BILLING_SAFETY_ENABLED') !== 'true') {
      const famDel = mem.families as unknown as { primary_location_id: string };
      const { data: locDel } = await supabase
        .from('locations')
        .select('stripe_account_id')
        .eq('id', famDel.primary_location_id)
        .maybeSingle();
      if (locDel?.stripe_account_id && locDel.stripe_account_id !== eventAccount) {
        console.warn(`[stripe-webhook] subscription.deleted SECURITY: event account ${eventAccount} ≠ location ${locDel.stripe_account_id} membership=${mem.id} — rejecting`);
        return json({ ok: true, ignored: true, reason: 'Connected account mismatch' });
      }
    }

    if (mem.status === 'cancelled') {
      return json({ ok: true });
    }

    await supabase
      .from('memberships')
      .update({
        status: 'cancelled',
        cancelled_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', mem.id);

    console.log(`[stripe-webhook] subscription.deleted → membership=${mem.id} cancelled`);
    return json({ ok: true });
  }

  // ── customer.subscription.updated ─────────────────────────────────────────
  // Fired whenever a subscription is modified (billing anchor change, trial end,
  // plan change, etc.). We sync next_billing_at so the mobile app reflects the
  // correct next charge date immediately after a billing date change.
  if (event.type === 'customer.subscription.updated') {
    const sub = event.data.object as {
      id: string;
      current_period_end?: number;
      status?: string;
    };

    const { data: memUpdated } = await supabase
      .from('memberships')
      .select('id')
      .eq('stripe_subscription_id', sub.id)
      .maybeSingle();

    if (memUpdated && sub.current_period_end) {
      await supabase
        .from('memberships')
        .update({
          next_billing_at: new Date(sub.current_period_end * 1000).toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', memUpdated.id);
      console.log(`[stripe-webhook] subscription.updated → synced next_billing_at membership=${memUpdated.id}`);
    }

    return json({ ok: true });
  }

  // ── setup_intent.succeeded / setup_intent.setup_failed (Royalty ACH) ─────
  if (event.type === 'setup_intent.succeeded' || event.type === 'setup_intent.setup_failed') {
    const si = event.data.object as {
      id: string;
      status?: string;
      customer?: string;
      payment_method?: string | { id?: string };
      mandate?: string | { id?: string };
      metadata?: Record<string, string>;
    };
    if (si.metadata?.purpose === 'franchisor_royalty_ach') {
      const pmId = typeof si.payment_method === 'string' ? si.payment_method : (si.payment_method?.id ?? null);
      const mandateId = typeof si.mandate === 'string' ? si.mandate : (si.mandate?.id ?? null);
      const nowIso = new Date().toISOString();
      const nextStatus = event.type === 'setup_intent.succeeded' ? 'active' : 'failed';
      await supabase
        .from('location_royalty_payment_methods')
        .update({
          ...(pmId ? { stripe_payment_method_id: pmId } : {}),
          ...(mandateId ? { stripe_mandate_id: mandateId } : {}),
          mandate_status: nextStatus,
          ...(nextStatus === 'active' ? { authorized_at: nowIso } : {}),
          updated_at: nowIso,
        })
        .eq('stripe_setup_intent_id', si.id);
      console.log(`[stripe-webhook] ${event.type} → royalty ACH setup_intent=${si.id} status=${nextStatus}`);
      return json({ ok: true });
    }
  }

  // ── All other events — acknowledge so Stripe stops retrying ───────────────
  console.log(`[stripe-webhook] ignored event type=${event.type}`);
  return json({ ok: true, ignored: true, reason: `Unhandled event type: ${event.type}` });
});

async function syncLocationDisputeAlert(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: { from: (table: string) => any },
  event: { type: string; account?: string; data: { object: Record<string, unknown> } },
): Promise<void> {
  const dispute = event.data.object as {
    id?: string;
    amount?: number;
    status?: string;
    reason?: string;
    metadata?: Record<string, string>;
  };

  let accountId: string | null = (event.account as string | undefined) ?? null;
  if (!accountId && dispute.id) {
    const { data: adj } = await supabase
      .from('billing_adjustments')
      .select('stripe_account_id')
      .eq('stripe_object_id', dispute.id)
      .eq('kind', 'dispute')
      .maybeSingle();
    accountId = (adj as { stripe_account_id?: string | null } | null)?.stripe_account_id ?? null;
  }
  if (!accountId) return;

  // Count currently open disputes for this location's Stripe account
  const openStates = ['needs_response', 'warning_needs_response', 'under_review', 'warning_under_review'];
  const { count } = await supabase
    .from('billing_adjustments')
    .select('id', { count: 'exact', head: true })
    .eq('stripe_account_id', accountId)
    .eq('kind', 'dispute')
    .in('state', openStates);

  const openCount = typeof count === 'number'
    ? count
    : (event.type === 'charge.dispute.closed' ? 0 : 1);

  const nowIso = new Date().toISOString();
  if (openCount > 0) {
    const amountDollars = typeof dispute.amount === 'number' ? ` ($${(dispute.amount / 100).toFixed(2)})` : '';
    const reasonText = dispute.reason ? ` — ${dispute.reason.replace(/_/g, ' ')}` : '';
    await supabase
      .from('locations')
      .update({
        stripe_open_dispute_count: openCount,
        stripe_payout_alert_status: 'dispute_open',
        stripe_payout_alert_message: `${openCount} open card dispute${openCount === 1 ? '' : 's'}${amountDollars}${reasonText}. Review in Clubhouse Payments.`,
        stripe_payout_alert_at: nowIso,
        updated_at: nowIso,
      })
      .eq('stripe_account_id', accountId);
  } else {
    await supabase
      .from('locations')
      .update({
        stripe_open_dispute_count: 0,
        updated_at: nowIso,
      })
      .eq('stripe_account_id', accountId);

    await supabase
      .from('locations')
      .update({
        stripe_payout_alert_status: 'none',
        stripe_payout_alert_message: null,
        stripe_payout_alert_at: null,
      })
      .eq('stripe_account_id', accountId)
      .eq('stripe_payout_alert_status', 'dispute_open');
  }
}

// ─── HQ Monthly Franchisor Royalty ACH Reconciliation (Task #924) ────────────

async function handleRoyaltyPaymentIntentEvent(
  supabase: ReturnType<typeof createClient>,
  outcome: 'succeeded' | 'failed' | 'canceled',
  pi: {
    id: string;
    amount?: number;
    amount_received?: number;
    metadata?: Record<string, string>;
    charges?: { data?: Array<{ receipt_url?: string | null }> };
    last_payment_error?: { code?: string; message?: string; decline_code?: string };
  },
): Promise<{ matched: boolean; statementId?: string; status?: string }> {
  const statementIdMeta = pi.metadata?.statement_id ?? null;

  let query = supabase
    .from('royalty_statements')
    .select('id, tenant_id, location_id, billing_month, total_due_cents, status, stripe_payment_intent_id, receipt_url');

  if (statementIdMeta) {
    query = query.eq('id', statementIdMeta);
  } else {
    query = query.eq('stripe_payment_intent_id', pi.id);
  }

  const { data: stmt, error: findErr } = await query.maybeSingle();
  if (findErr || !stmt) {
    return { matched: false };
  }

  const nowIso = new Date().toISOString();
  const receiptUrl = pi.charges?.data?.[0]?.receipt_url ?? stmt.receipt_url ?? null;

  if (outcome === 'succeeded') {
    if (stmt.status === 'paid') {
      return { matched: true, statementId: stmt.id, status: 'paid' };
    }

    await Promise.all([
      supabase
        .from('royalty_statements')
        .update({
          status: 'paid',
          stripe_payment_intent_id: pi.id,
          paid_at: nowIso,
          failure_reason: null,
          receipt_url: receiptUrl,
          updated_at: nowIso,
        })
        .eq('id', stmt.id),
      supabase
        .from('royalty_collection_attempts')
        .update({
          status: 'paid',
          settled_at: nowIso,
          failure_code: null,
          failure_reason: null,
          updated_at: nowIso,
        })
        .eq('statement_id', stmt.id)
        .eq('stripe_payment_intent_id', pi.id),
    ]);

    await sendRoyaltyStatusEmail(supabase, {
      statementId: stmt.id,
      tenantId: stmt.tenant_id,
      locationId: stmt.location_id,
      billingMonth: stmt.billing_month,
      amountCents: Number(stmt.total_due_cents ?? pi.amount_received ?? pi.amount ?? 0),
      outcome: 'paid',
      receiptUrl,
    }).catch((err) => {
      console.error('[stripe-webhook] royalty paid email failed:', err instanceof Error ? err.message : err);
    });

    console.log(`[stripe-webhook] royalty ACH succeeded → statement=${stmt.id} pi=${pi.id}`);
    return { matched: true, statementId: stmt.id, status: 'paid' };
  }

  const failureCode =
    outcome === 'canceled'
      ? 'canceled'
      : (pi.last_payment_error?.decline_code ?? pi.last_payment_error?.code ?? 'ach_failed');
  const failureReason =
    outcome === 'canceled'
      ? 'ACH royalty payment was canceled.'
      : (pi.last_payment_error?.message ?? 'ACH bank debit failed. Please verify the authorized bank account.');

  // Never downgrade an already-paid statement
  if (stmt.status === 'paid') {
    return { matched: true, statementId: stmt.id, status: 'paid' };
  }

  await Promise.all([
    supabase
      .from('royalty_statements')
      .update({
        status: 'failed',
        failed_at: nowIso,
        failure_reason: failureReason,
        updated_at: nowIso,
      })
      .eq('id', stmt.id),
    supabase
      .from('royalty_collection_attempts')
      .update({
        status: outcome === 'canceled' ? 'canceled' : 'failed',
        failure_code: failureCode,
        failure_reason: failureReason,
        updated_at: nowIso,
      })
      .eq('statement_id', stmt.id)
      .eq('stripe_payment_intent_id', pi.id),
  ]);

  await sendRoyaltyStatusEmail(supabase, {
    statementId: stmt.id,
    tenantId: stmt.tenant_id,
    locationId: stmt.location_id,
    billingMonth: stmt.billing_month,
    amountCents: Number(stmt.total_due_cents ?? pi.amount ?? 0),
    outcome: 'failed',
    failureReason,
  }).catch((err) => {
    console.error('[stripe-webhook] royalty failure email failed:', err instanceof Error ? err.message : err);
  });

  console.log(`[stripe-webhook] royalty ACH ${outcome} → statement=${stmt.id} pi=${pi.id} reason="${failureReason}"`);
  return { matched: true, statementId: stmt.id, status: 'failed' };
}

async function sendRoyaltyStatusEmail(
  supabase: ReturnType<typeof createClient>,
  opts: {
    statementId: string;
    tenantId: string;
    locationId: string;
    billingMonth: string;
    amountCents: number;
    outcome: 'paid' | 'failed';
    failureReason?: string | null;
    receiptUrl?: string | null;
  },
): Promise<void> {
  const [locRes, mandateRes, hqCfgRes, superAdminsRes, branding] = await Promise.all([
    supabase.from('locations').select('name, email').eq('id', opts.locationId).maybeSingle(),
    supabase
      .from('location_royalty_payment_methods')
      .select('authorized_email, bank_name, bank_last4')
      .eq('location_id', opts.locationId)
      .maybeSingle(),
    supabase
      .from('hq_royalty_config')
      .select('notification_email')
      .limit(1)
      .maybeSingle(),
    supabase.from('super_admins').select('email').limit(5),
    resolveSender(supabase, opts.tenantId, opts.locationId),
  ]);

  const locationName = (locRes.data as { name?: string } | null)?.name ?? 'Franchise Location';
  const ownerEmail =
    (locRes.data as { email?: string | null } | null)?.email ??
    (mandateRes.data as { authorized_email?: string | null } | null)?.authorized_email ??
    null;
  const hqEmail =
    (hqCfgRes.data as { notification_email?: string | null } | null)?.notification_email ??
    ((superAdminsRes.data ?? [])[0] as { email?: string } | undefined)?.email ??
    null;

  const recipients = [...new Set([ownerEmail, hqEmail].filter((e): e is string => Boolean(e && e.trim())))];
  if (recipients.length === 0) return;

  const amountStr = `$${(opts.amountCents / 100).toFixed(2)}`;
  const bankInfo = mandateRes.data as { bank_name?: string | null; bank_last4?: string | null } | null;
  const bankLabel = bankInfo?.bank_last4
    ? `${bankInfo.bank_name ?? 'Bank'} ••••${bankInfo.bank_last4}`
    : 'ACH Bank Account';

  const isPaid = opts.outcome === 'paid';
  const subject = isPaid
    ? `Royalty Payment Confirmed — ${locationName} (${opts.billingMonth})`
    : `Action Required: Royalty ACH Failed — ${locationName} (${opts.billingMonth})`;

  const sender = buildEmailSender({
    businessName: 'Infinite Hitting HQ',
    replyToEmail: hqEmail ?? branding.replyToEmail,
  });

  const html = renderEmailLayout({
    theme: branding.theme,
    businessName: 'Infinite Hitting HQ',
    logoUrl: branding.logoUrl,
    locationName,
    eyebrow: isPaid ? 'Royalty Receipt' : 'Royalty Collection Failed',
    heading: isPaid
      ? `Monthly royalty payment settled (${opts.billingMonth})`
      : `Monthly royalty ACH debit failed (${opts.billingMonth})`,
    paragraphs: isPaid
      ? [
          `The monthly franchisor royalty ACH payment for ${locationName} (${opts.billingMonth}) has settled successfully.`,
          'You can view the full statement breakdown at any time in the Clubhouse portal.',
        ]
      : [
          `The monthly franchisor royalty ACH debit for ${locationName} (${opts.billingMonth}) could not be completed.`,
          'Please verify the authorized bank account and available funds so HQ can retry collection.',
        ],
    details: [
      { label: 'Location', value: locationName },
      { label: 'Billing Month', value: opts.billingMonth },
      { label: 'Payment Method', value: bankLabel },
      {
        label: isPaid ? 'Amount Paid' : 'Amount Due',
        value: amountStr,
        emphasize: true,
        tone: isPaid ? 'success' : 'danger',
      },
      ...(!isPaid && opts.failureReason
        ? [{ label: 'Failure Reason', value: opts.failureReason, tone: 'danger' as const }]
        : []),
    ],
    ...(opts.receiptUrl ? { cta: { label: 'View Stripe Receipt →', url: opts.receiptUrl } } : {}),
    footerNote: 'Infinite Hitting HQ · Monthly Franchisor Royalty Billing',
  });

  const text = isPaid
    ? `Monthly franchisor royalty payment settled for ${locationName} (${opts.billingMonth}): ${amountStr} via ${bankLabel}.`
    : `Monthly franchisor royalty ACH failed for ${locationName} (${opts.billingMonth}): ${amountStr}. Reason: ${opts.failureReason ?? 'ACH debit failed'}.`;

  for (const to of recipients) {
    await sendBrandedEmail({ to, subject, html, text, ...sender });
  }
}
