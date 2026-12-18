// =============================================================================
// supabase/functions/collect-scheduled-charges/index.ts
// =============================================================================
// Collects pending scheduled charges whose charge_date is today or earlier.
// Called daily at 07:00 UTC via pg_cron.
//
// Also sends 2-day-ahead reminder emails for charges due in 2 days.
//
// Deploy with:
//   npx supabase functions deploy collect-scheduled-charges
//
// Register pg_cron job (run once after deploy):
//   SELECT cron.schedule(
//     'collect-scheduled-charges',
//     '0 7 * * *',
//     $$
//       SELECT net.http_post(
//         url := current_setting('app.settings.supabase_url') || '/functions/v1/collect-scheduled-charges',
//         headers := jsonb_build_object(
//           'Content-Type', 'application/json',
//           'Authorization', 'Bearer ' || current_setting('app.settings.service_role_key')
//         ),
//         body := '{}'::jsonb
//       );
//     $$
//   );
//
// Required Supabase secrets:
//   STRIPE_SECRET_KEY
//   RESEND_API_KEY
//   RESEND_FROM_EMAIL
//   SUPABASE_URL           (auto-injected)
//   SUPABASE_SERVICE_ROLE_KEY (auto-injected)
// =============================================================================

import { createClient } from 'npm:@supabase/supabase-js@2';
import { buildEmailSender, sendResendEmail as sendBrandedEmail } from '../_shared/email.ts';
import { provider, runCollection } from '../_shared/billing-safety.ts';
import {
  isE2eScheduledChargeFamily,
  liveStripeKeyRefusal,
  selectionFromRequest,
} from '../_shared/scheduled-charge-selection.ts';

const STRIPE_VERSION = '2024-06-20';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function sendEmail(opts: {
  to: string;
  subject: string;
  html: string;
  businessName?: string | null;
  replyToEmail?: string | null;
}) {
  const sender = buildEmailSender({ businessName: opts.businessName, replyToEmail: opts.replyToEmail });
  const result = await sendBrandedEmail({
    to: opts.to,
    subject: opts.subject,
    html: opts.html,
    text: opts.subject,
    ...sender,
  });
  if (!result.ok) {
    console.error(`[collect-scheduled-charges] Email failed: ${result.error}`);
  }
}

async function resolveSender(
  supabase: ReturnType<typeof createClient>,
  tenantId: string | null | undefined,
  locationId: string | null | undefined,
): Promise<{ businessName: string | null; replyToEmail: string | null }> {
  const [tenantRes, locationRes] = await Promise.all([
    tenantId
      ? supabase.from('tenants').select('name').eq('id', tenantId).maybeSingle()
      : Promise.resolve({ data: null }),
    locationId
      ? supabase.from('locations').select('email').eq('id', locationId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  return {
    businessName: (tenantRes.data as { name: string } | null)?.name ?? null,
    replyToEmail: (locationRes.data as { email: string | null } | null)?.email ?? null,
  };
}

function receiptEmailHtml(opts: {
  parentName: string;
  amountCents: number;
  planName: string;
  chargeDate: string;
}) {
  const amount = `$${(opts.amountCents / 100).toFixed(2)}`;
  return `
    <div style="font-family:Inter,sans-serif;max-width:520px;margin:0 auto;background:#1C1B1A;color:#FAF6E8;border-radius:10px;padding:32px;">
      <div style="text-align:center;margin-bottom:24px;">
        <span style="font-size:28px;font-weight:900;letter-spacing:3px;color:#F1E5AD;font-family:Oswald,Impact,sans-serif;">BALLPARK</span>
      </div>
      <h1 style="font-size:20px;font-weight:700;color:#F1E5AD;margin:0 0 8px;">Payment received — ${amount}</h1>
      <p style="color:#B0ABA8;margin:0 0 20px;">Hi ${opts.parentName}, your balance payment for <strong style="color:#FAF6E8;">${opts.planName}</strong> has been collected successfully.</p>
      <div style="background:#2D2B2A;border-radius:8px;padding:16px;margin-bottom:20px;">
        <div style="margin-bottom:8px;">
          <span style="color:#A8A3A0;font-size:12px;">AMOUNT</span><br/>
          <strong style="font-size:18px;">${amount}</strong>
        </div>
        <div>
          <span style="color:#A8A3A0;font-size:12px;">DATE</span><br/>
          <strong style="font-size:15px;">${opts.chargeDate}</strong>
        </div>
      </div>
      <p style="color:#A8A3A0;font-size:11px;margin:24px 0 0;text-align:center;">Infinite Hitting Baseball Academy</p>
    </div>
  `;
}

function reminderEmailHtml(opts: {
  parentName: string;
  amountCents: number;
  planName: string;
  chargeDate: string;
}) {
  const amount = `$${(opts.amountCents / 100).toFixed(2)}`;
  return `
    <div style="font-family:Inter,sans-serif;max-width:520px;margin:0 auto;background:#1C1B1A;color:#FAF6E8;border-radius:10px;padding:32px;">
      <div style="text-align:center;margin-bottom:24px;">
        <span style="font-size:28px;font-weight:900;letter-spacing:3px;color:#F1E5AD;font-family:Oswald,Impact,sans-serif;">BALLPARK</span>
      </div>
      <h1 style="font-size:20px;font-weight:700;color:#F1E5AD;margin:0 0 8px;">Balance payment due in 2 days</h1>
      <p style="color:#B0ABA8;margin:0 0 20px;">Hi ${opts.parentName}, a reminder that your balance payment for <strong style="color:#FAF6E8;">${opts.planName}</strong> will be collected in 2 days.</p>
      <div style="background:#2D2B2A;border-radius:8px;padding:16px;margin-bottom:20px;">
        <div style="margin-bottom:8px;">
          <span style="color:#A8A3A0;font-size:12px;">AMOUNT DUE</span><br/>
          <strong style="font-size:18px;">${amount}</strong>
        </div>
        <div>
          <span style="color:#A8A3A0;font-size:12px;">CHARGE DATE</span><br/>
          <strong style="font-size:15px;">${opts.chargeDate}</strong>
        </div>
      </div>
      <p style="color:#B0ABA8;font-size:13px;">Please ensure your payment card on file is up to date. Open the Ballpark app → Me → Payment Method to update your card.</p>
      <p style="color:#A8A3A0;font-size:11px;margin:24px 0 0;text-align:center;">Infinite Hitting Baseball Academy</p>
    </div>
  `;
}

function failedEmailHtml(opts: {
  parentName: string;
  amountCents: number;
  planName: string;
  failureReason: string;
  retryDays?: number | null;
}) {
  const amount = `$${(opts.amountCents / 100).toFixed(2)}`;
  const retryCopy = opts.retryDays
    ? `Please update your payment method in the Ballpark app (Me → Payment Method). We will automatically retry this payment in ${opts.retryDays} day${opts.retryDays === 1 ? '' : 's'}.`
    : `Please update your payment method in the Ballpark app (Me → Payment Method) and contact us to reschedule your balance payment.`;
  return `
    <div style="font-family:Inter,sans-serif;max-width:520px;margin:0 auto;background:#1C1B1A;color:#FAF6E8;border-radius:10px;padding:32px;">
      <div style="text-align:center;margin-bottom:24px;">
        <span style="font-size:28px;font-weight:900;letter-spacing:3px;color:#F1E5AD;font-family:Oswald,Impact,sans-serif;">BALLPARK</span>
      </div>
      <h1 style="font-size:20px;font-weight:700;color:#e74c3c;margin:0 0 8px;">Balance payment failed</h1>
      <p style="color:#B0ABA8;margin:0 0 20px;">Hi ${opts.parentName}, we were unable to collect your balance payment of <strong style="color:#FAF6E8;">${amount}</strong> for <strong style="color:#FAF6E8;">${opts.planName}</strong>.</p>
      <div style="background:#2D1A1A;border-radius:8px;padding:16px;margin-bottom:20px;border:1px solid #e74c3c44;">
        <span style="color:#A8A3A0;font-size:12px;">REASON</span><br/>
        <strong style="font-size:14px;color:#e74c3c;">${opts.failureReason}</strong>
      </div>
      <p style="color:#B0ABA8;font-size:13px;">${retryCopy}</p>
      <p style="color:#A8A3A0;font-size:11px;margin:24px 0 0;text-align:center;">Infinite Hitting Baseball Academy</p>
    </div>
  `;
}

// Retry backoff in days after attempt 1, 2, 3 fail; attempt 4+ stops retrying.
const RETRY_DELAY_DAYS = [1, 3, 3];

function computeNextRetry(attemptNum: number, maxAttempts: number): { nextRetryAt: string | null; retryDays: number | null } {
  if (attemptNum >= maxAttempts) return { nextRetryAt: null, retryDays: null };
  const days = RETRY_DELAY_DAYS[Math.min(attemptNum - 1, RETRY_DELAY_DAYS.length - 1)] ?? 3;
  return {
    nextRetryAt: new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString(),
    retryDays: days,
  };
}

function bearerToken(header: string): string {
  return /^Bearer\s+(\S+)\s*$/i.exec(header)?.[1] ?? '';
}

function jwtRole(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { role?: unknown };
    return typeof payload.role === 'string' ? payload.role : null;
  } catch {
    return null;
  }
}

// pg_cron posts Bearer + Vault secret `service_role_key` (get_cron_secret).
// That value matches SUPABASE_SERVICE_ROLE_KEY when they are the same key.
// The regression secret is the legacy service_role JWT, which the gateway
// accepts, but which is not equal to the new-format key in this env.
// PostgREST verifies that JWT; role service_role is then trusted.
async function isAuthorizedServiceCaller(token: string, serviceKey: string, supabaseUrl: string): Promise<boolean> {
  if (!token) return false;
  if (token === serviceKey) return true;
  if (jwtRole(token) !== 'service_role') return false;
  const probe = await fetch(`${supabaseUrl}/rest/v1/`, {
    headers: { apikey: token, Authorization: `Bearer ${token}` },
  });
  return probe.ok;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return json({ error: 'POST only' }, 405);
  }

  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const token = bearerToken(req.headers.get('Authorization') ?? '');
  if (!await isAuthorizedServiceCaller(token, serviceKey, supabaseUrl)) {
    return json({ error: 'Unauthorized' }, 401);
  }

  const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
  const resendKey = Deno.env.get('RESEND_API_KEY');

  if (!stripeKey) {
    console.error('[collect-scheduled-charges] STRIPE_SECRET_KEY not set');
    return json({ error: 'Stripe not configured' }, 500);
  }

  const supabase = createClient(supabaseUrl, serviceKey);

  // `{}` and a missing body stay on the daily path below. scheduled_charge_id
  // collects that one pending row, and only when the family is an e2e- record.
  const selection = await selectionFromRequest(req);
  if (selection.mode === 'invalid') {
    return json({ error: 'scheduled_charge_id must be a uuid' }, 400);
  }
  if (selection.mode === 'one') {
    const liveKey = liveStripeKeyRefusal(stripeKey);
    if (liveKey) return json({ error: liveKey }, 403);
  } else if (Deno.env.get('BILLING_SAFETY_ENABLED') === 'true') {
    try { return json({ ok: true, ...await runCollection(supabase, provider(stripeKey)) }); }
    catch { return json({ error: 'Billing claim failed; collection was not started' }, 503); }
  }

  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const twoDaysOut = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  // ── 1. Send 2-day reminders (daily run only) ──────────────────────────────
  if (selection.mode === 'daily' && resendKey) {
    const { data: upcoming } = await supabase
      .from('scheduled_charges')
      .select(`
        id, amount_cents, charge_date, membership_id, tenant_id,
        families!inner(parent_email, parent_first_name, parent_last_name, primary_location_id),
        memberships!inner(plan_name)
      `)
      .eq('status', 'pending')
      .eq('charge_date', twoDaysOut);

    for (const charge of upcoming ?? []) {
      const fam = charge.families as unknown as {
        parent_email: string;
        parent_first_name: string;
        parent_last_name: string | null;
        primary_location_id: string | null;
      };
      const mem = charge.memberships as unknown as { plan_name: string };
      const parentName = [fam.parent_first_name, fam.parent_last_name].filter(Boolean).join(' ');
      const { businessName, replyToEmail } = await resolveSender(supabase, charge.tenant_id, fam.primary_location_id);

      await sendEmail({
        to: fam.parent_email,
        subject: `Reminder: $${(charge.amount_cents / 100).toFixed(2)} balance payment due in 2 days`,
        html: reminderEmailHtml({
          parentName,
          amountCents: charge.amount_cents,
          planName: mem.plan_name,
          chargeDate: charge.charge_date,
        }),
        businessName,
        replyToEmail,
      });
    }
  }

  // ── 2. Select one e2e charge OR atomically claim due charges ───────────────
  type FamilyInfo = {
    parent_email: string;
    parent_first_name: string;
    parent_last_name: string | null;
    stripe_connected_customer_id: string | null;
    primary_location_id: string | null;
  };
  type MembershipInfo = { plan_name: string };
  type ClaimedCharge = {
    id: string;
    tenant_id: string;
    family_id: string;
    membership_id: string;
    amount_cents: number;
    charge_date: string;
    stripe_payment_intent_id?: string | null;
    attempt_count?: number;
    max_attempts?: number;
    claim_token?: string | null;
    families?: FamilyInfo | null;
    memberships?: MembershipInfo | null;
  };

  let claimedCharges: ClaimedCharge[];

  if (selection.mode === 'one') {
    const { data: oneRows, error: fetchErr } = await supabase
      .from('scheduled_charges')
      .select(`
        id, amount_cents, charge_date, membership_id, family_id, tenant_id,
        stripe_payment_intent_id, attempt_count, max_attempts, claim_token,
        families!inner(parent_email, parent_first_name, parent_last_name, stripe_connected_customer_id, primary_location_id),
        memberships!inner(plan_name)
      `)
      .eq('status', 'pending')
      .eq('id', selection.scheduledChargeId);

    if (fetchErr) {
      console.error('[collect-scheduled-charges] fetch error:', fetchErr.message);
      return json({ error: fetchErr.message }, 500);
    }

    const only = (oneRows ?? [])[0] as unknown as ClaimedCharge | undefined;
    if (!only) return json({ error: 'Scheduled charge not found' }, 404);
    const family = only.families as unknown as {
      parent_email: string | null;
      parent_first_name: string | null;
      parent_last_name: string | null;
    };
    if (!isE2eScheduledChargeFamily(family)) {
      return json({ error: 'Refusing to collect a charge that is not an e2e- test record' }, 403);
    }
    claimedCharges = [only];
  } else {
    const { data: claimedRows, error: claimErr } = await supabase.rpc('claim_due_scheduled_charges', {
      p_today: today,
      p_stale_minutes: 30,
    });

    if (claimErr) {
      console.error('[collect-scheduled-charges] claim error:', claimErr.message);
      return json({ error: claimErr.message }, 500);
    }

    claimedCharges = (claimedRows ?? []) as ClaimedCharge[];
  }

  const results = { collected: 0, failed: 0, skipped: 0 };

  for (const charge of claimedCharges) {
    const attemptNum = (charge.attempt_count ?? 0) + 1;
    const maxAttempts = charge.max_attempts ?? 4;

    const updateScheduledCharge = async (patch: Record<string, unknown>) => {
      let query = supabase
        .from('scheduled_charges')
        .update(patch)
        .eq('id', charge.id);
      if (charge.claim_token) {
        query = query.eq('claim_token', charge.claim_token);
      }
      await query;
    };

    let fam = (charge.families ?? null) as FamilyInfo | null;
    let mem = (charge.memberships ?? null) as MembershipInfo | null;
    if (!fam || !mem) {
      const [{ data: famRow }, { data: memRow }] = await Promise.all([
        supabase
          .from('families')
          .select('parent_email, parent_first_name, parent_last_name, stripe_connected_customer_id, primary_location_id')
          .eq('id', charge.family_id)
          .single(),
        supabase
          .from('memberships')
          .select('plan_name')
          .eq('id', charge.membership_id)
          .single(),
      ]);
      fam = famRow as FamilyInfo | null;
      mem = memRow as MembershipInfo | null;
    }

    if (!fam || !mem) {
      await updateScheduledCharge({
        status: 'failed',
        failure_reason: 'Associated family or membership not found',
        attempt_count: attemptNum,
        next_retry_at: null,
        claim_token: null,
        claimed_at: null,
        updated_at: new Date().toISOString(),
      });
      results.failed++;
      continue;
    }

    const parentName = [fam.parent_first_name, fam.parent_last_name].filter(Boolean).join(' ');

    // ── Helper: settle a succeeded PaymentIntent idempotently ────────────────
    async function settlePaid(paymentIntentId: string) {
      const now = new Date().toISOString();

      await updateScheduledCharge({
        status: 'paid',
        stripe_payment_intent_id: paymentIntentId,
        attempt_count: attemptNum,
        failure_reason: null,
        next_retry_at: null,
        claim_token: null,
        claimed_at: null,
        updated_at: now,
      });

      await supabase
        .from('memberships')
        .update({ status: 'active', payment_failed_at: null, updated_at: now })
        .eq('id', charge.membership_id)
        .in('status', ['active', 'payment_overdue']);

      // Deduplicate payment_events by stripe_payment_intent_id so interrupted
      // recovery never writes a second paid ledger row.
      const { data: existingEvent } = await supabase
        .from('payment_events')
        .select('id')
        .eq('stripe_payment_intent_id', paymentIntentId)
        .eq('status', 'paid')
        .limit(1)
        .maybeSingle();

      if (!existingEvent) {
        const peInsert = await supabase.from('payment_events').insert({
          tenant_id: charge.tenant_id,
          family_id: charge.family_id,
          membership_id: charge.membership_id,
          amount_cents: charge.amount_cents,
          status: 'paid',
          payment_method: 'card',
          stripe_payment_intent_id: paymentIntentId,
          created_at: now,
        });
        if (peInsert.error) {
          console.error(`[collect-scheduled-charges] payment_events insert (paid) error:`, peInsert.error.message);
        }
      }

      if (resendKey && !existingEvent) {
        const { businessName, replyToEmail } = await resolveSender(supabase, charge.tenant_id, fam!.primary_location_id);
        await sendEmail({
          to: fam!.parent_email,
          subject: `Payment received — $${(charge.amount_cents / 100).toFixed(2)}`,
          html: receiptEmailHtml({
            parentName,
            amountCents: charge.amount_cents,
            planName: mem!.plan_name,
            chargeDate: charge.charge_date,
          }),
          businessName,
          replyToEmail,
        });
      }

      results.collected++;
      console.log(`[collect-scheduled-charges] charge=${charge.id} collected pi=${paymentIntentId} attempt=${attemptNum}`);
    }

    // ── Helper: mark a charge as failed + schedule automatic retry if attempts remain ──
    async function failCharge(reason: string, stripeIntentId?: string | null) {
      const now2 = new Date().toISOString();
      const { nextRetryAt, retryDays } = computeNextRetry(attemptNum, maxAttempts);

      await updateScheduledCharge({
        status: 'failed',
        failure_reason: reason,
        stripe_payment_intent_id: stripeIntentId ?? charge.stripe_payment_intent_id ?? null,
        attempt_count: attemptNum,
        next_retry_at: nextRetryAt,
        claim_token: null,
        claimed_at: null,
        updated_at: now2,
      });

      await supabase
        .from('memberships')
        .update({ status: 'payment_overdue', payment_failed_at: now2 })
        .eq('id', charge.membership_id)
        .in('status', ['active', 'payment_overdue']);

      const peErr = await supabase.from('payment_events').insert({
        tenant_id: charge.tenant_id,
        family_id: charge.family_id,
        membership_id: charge.membership_id,
        amount_cents: charge.amount_cents,
        status: 'failed',
        payment_method: 'card',
        stripe_payment_intent_id: stripeIntentId ?? null,
        error_code: reason.slice(0, 100),
        created_at: now2,
      });
      if (peErr.error) {
        console.error(`[collect-scheduled-charges] payment_events insert (failed) error:`, peErr.error.message);
      }

      if (resendKey) {
        const { businessName, replyToEmail } = await resolveSender(supabase, charge.tenant_id, fam!.primary_location_id);
        await sendEmail({
          to: fam!.parent_email,
          subject: `Balance payment failed — action required`,
          html: failedEmailHtml({
            parentName,
            amountCents: charge.amount_cents,
            planName: mem!.plan_name,
            failureReason: reason,
            retryDays,
          }),
          businessName,
          replyToEmail,
        });
      }

      results.failed++;
      console.log(`[collect-scheduled-charges] charge=${charge.id} failed attempt=${attemptNum}/${maxAttempts} nextRetry=${nextRetryAt ?? 'none'}: ${reason}`);
    }

    if (!fam.stripe_connected_customer_id) {
      await failCharge('No Stripe customer on file — card was not saved at enrollment');
      continue;
    }

    // Get connected account for location
    let connectedAccountId: string | null = null;
    if (fam.primary_location_id) {
      const { data: loc } = await supabase
        .from('locations')
        .select('stripe_account_id, stripe_onboarding_status')
        .eq('id', fam.primary_location_id)
        .single();
      const locRow = loc as { stripe_account_id?: string; stripe_onboarding_status?: string } | null;
      if (locRow?.stripe_onboarding_status === 'connected') {
        connectedAccountId = locRow.stripe_account_id ?? null;
      }
    }

    if (!connectedAccountId) {
      await failCharge('Location Stripe account not connected — Stripe Connect onboarding incomplete');
      continue;
    }

    const stripeHeaders: Record<string, string> = {
      Authorization: `Bearer ${stripeKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Stripe-Version': STRIPE_VERSION,
      'Stripe-Account': connectedAccountId,
    };

    // Reconcile any previously recorded PaymentIntent before creating a new one
    // so an interrupted run can never double-charge even beyond Stripe's 24h idempotency window.
    if (charge.stripe_payment_intent_id) {
      const prevRes = await fetch(
        `https://api.stripe.com/v1/payment_intents/${encodeURIComponent(charge.stripe_payment_intent_id)}`,
        { headers: stripeHeaders },
      );
      if (prevRes.ok) {
        const prevPi = await prevRes.json() as { id?: string; status?: string };
        if (prevPi.status === 'succeeded' && prevPi.id) {
          await settlePaid(prevPi.id);
          continue;
        }
        if (prevPi.status === 'processing') {
          // Still settling asynchronously at Stripe — do not create a second PaymentIntent.
          results.skipped++;
          continue;
        }
      }
    }

    // Get customer's default payment method
    const custRes = await fetch(
      `https://api.stripe.com/v1/customers/${encodeURIComponent(fam.stripe_connected_customer_id)}`,
      { headers: stripeHeaders },
    );
    const custData = await custRes.json() as {
      invoice_settings?: { default_payment_method?: string };
      default_source?: string;
      error?: { message?: string };
    };

    const paymentMethod =
      custData.invoice_settings?.default_payment_method ??
      custData.default_source ??
      null;

    if (!paymentMethod) {
      await failCharge('No default payment method on file — card was not saved or has been removed');
      continue;
    }

    // Create and immediately confirm a PaymentIntent with a deterministic
    // per-attempt Idempotency-Key so retries/interruptions never double-charge.
    const piParams = new URLSearchParams({
      amount: String(charge.amount_cents),
      currency: 'usd',
      customer: fam.stripe_connected_customer_id,
      payment_method: paymentMethod,
      confirm: 'true',
      off_session: 'true',
      'metadata[scheduled_charge_id]': charge.id,
      'metadata[membership_id]': charge.membership_id,
      'metadata[attempt_number]': String(attemptNum),
    });

    const piRes = await fetch('https://api.stripe.com/v1/payment_intents', {
      method: 'POST',
      headers: {
        ...stripeHeaders,
        'Idempotency-Key': `scheduled-charge-${charge.id}-attempt-${attemptNum}`,
      },
      body: piParams.toString(),
    });
    const piData = await piRes.json() as {
      id?: string;
      status?: string;
      error?: { message?: string; code?: string };
      last_payment_error?: { message?: string; code?: string };
    };

    if (piData.status === 'succeeded' && piData.id) {
      await settlePaid(piData.id);
    } else if (piData.status === 'processing' && piData.id) {
      // Persist the PaymentIntent ID so the next run reconciles it instead of re-charging.
      await updateScheduledCharge({
        stripe_payment_intent_id: piData.id,
        updated_at: new Date().toISOString(),
      });
      results.skipped++;
    } else {
      const failureReason =
        piData.last_payment_error?.message ??
        piData.error?.message ??
        piData.status ??
        'Unknown error';

      await failCharge(failureReason, piData.id ?? null);
    }
  }

  console.log(`[collect-scheduled-charges] done — collected=${results.collected} failed=${results.failed} skipped=${results.skipped}`);
  return json({ ok: true, ...results });
});
