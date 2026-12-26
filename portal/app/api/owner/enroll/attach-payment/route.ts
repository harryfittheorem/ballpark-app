import { ownerRoute } from '@/lib/owner/scope';
/**
 * POST /api/owner/enroll/attach-payment
 *
 * Called after the Stripe intent is confirmed on the client. All payment
 * parameters (plan_type, amount, connected_account_id) are loaded SERVER-SIDE
 * from the DB using membership_id — client values are ignored for security.
 *
 * EFT (SetupIntent confirmed):
 *   1. Load membership + tenant stripe_account_id from DB
 *   2. Retrieve SetupIntent → get payment_method.id
 *   3. Create Stripe customer on the connected account
 *   4. Attach the payment method to the customer + set as default
 *   5. Save card shadow columns + stripe_connected_customer_id to families row
 *   6. Call /api/memberships/activate — returns error if activation fails
 *   7. Send welcome email via Resend
 *
 * OTC (PaymentIntent confirmed):
 *   1. Load membership + tenant stripe_account_id from DB
 *   2. Retrieve PaymentIntent → verify status === 'succeeded'
 *   3. Save card shadow columns to families row
 *   4. Mark membership active via service-role update
 *   5. If split: insert scheduled_charges row for the balance
 *   6. Send welcome email via Resend
 *
 * Body: {
 *   family_id: string,
 *   membership_id: string,
 *   stripe_intent_id: string,   -- SetupIntent or PaymentIntent id
 *   intent_type: 'setup' | 'payment',
 *   split_deposit_cents?: number,   -- OTC split only
 *   split_due_date?: string,        -- OTC split only (YYYY-MM-DD)
 *   deferred_charge_date?: string,  -- OTC deferred only (YYYY-MM-DD)
 * }
 *
 * Returns: { ok: true, activated: true } or { error: string } with 4xx/5xx.
 * Mobile card enrollments also record the charge in payment_events, email an
 * itemized receipt, and return it as `receipt` (see lib/enrollmentReceipt.ts).
 */
import { ANDROID_APP_URL, IOS_APP_URL } from '@/lib/appStores';
import { NextRequest, NextResponse } from 'next/server';
import { enrollmentAuth, isMobileEnrollment } from '@/lib/enrollmentAuth';
import { POST as activateMembership } from '@/app/api/memberships/activate/route';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import {
  buildEmailSender,
  escapeEmailHtml,
  getEmailPalette,
  renderEmailLayout,
  resolveEmailBranding,
  sendResendEmail,
  type EmailTheme,
} from '@/lib/email';
import { agreementIfSchemaReady, billingSafetyEnabled, checked, provider, ready, recordCollection } from '@/lib/stripe/billingSafety';
import { validateFutureChargeDate } from '@/lib/futureChargeDate';
import { getRevenueCategoryForOfferingType } from '@/lib/enrollmentCatalog';
import { parseCrmContactId } from '@/lib/enrollmentContacts';
import { sendEnrollmentReceipt } from '@/lib/enrollmentReceipt';
import { invoicePaymentEventId } from '../../../../../../supabase/functions/_shared/invoice-payment-id';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STRIPE_VERSION = '2024-06-20';

function err(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === 'PGRST204' || error.code === '42703') return true;
  const msg = error.message ?? '';
  return /Could not find the '.*' column|column .* does not exist/i.test(msg);
}

type CardDetail = { brand: string; last4: string; exp_month: number; exp_year: number };

async function sendPaymentScheduledEmail(opts: {
  parentEmail: string;
  parentFirstName: string;
  kidFirstName: string;
  kidLastName: string | null;
  planName: string;
  amountCents: number;
  chargeDate: string;
  cardBrand: string | null;
  cardLast4: string | null;
  businessName: string;
  replyToEmail: string | null;
  theme?: EmailTheme | null;
  logoUrl?: string | null;
  locationName?: string | null;
}) {
  const resendKey = process.env.RESEND_API_KEY;
  if (!resendKey) return;

  const amountLabel = `$${(opts.amountCents / 100).toFixed(2)}`;
  const athleteName = `${opts.kidFirstName}${opts.kidLastName ? ' ' + opts.kidLastName : ''}`;
  const cardNote = opts.cardBrand && opts.cardLast4
    ? ` (${opts.cardBrand.toUpperCase()} ending ···· ${opts.cardLast4})`
    : '';

  const emailHtml = renderEmailLayout({
    theme: opts.theme,
    businessName: opts.businessName,
    logoUrl: opts.logoUrl,
    locationName: opts.locationName,
    eyebrow: 'Payment Scheduled',
    heading: `Payment Scheduled, ${opts.parentFirstName}!`,
    subtitle: "Your card has been saved. Here's a summary of your upcoming charge:",
    details: [
      { label: 'Athlete', value: athleteName },
      { label: 'Plan', value: opts.planName },
      { label: 'Amount Due', value: amountLabel, emphasize: true, tone: 'accent' },
      { label: 'Charge Date', value: opts.chargeDate },
    ],
    callout: {
      title: 'Card Saved',
      text: `Your card will be charged automatically on ${opts.chargeDate}${cardNote}.`,
      tone: 'success',
    },
    paragraphs: [
      'Download the mobile app to track progress, book sessions, and stay connected with your coaches.',
    ],
    cta: { label: 'Download on iOS', url: IOS_APP_URL },
    secondaryCta: ANDROID_APP_URL ? { label: 'Get on Android', url: ANDROID_APP_URL } : null,
  });

  const sender = buildEmailSender({ businessName: opts.businessName, replyToEmail: opts.replyToEmail });
  const result = await sendResendEmail({
    to: opts.parentEmail,
    subject: `Payment of ${amountLabel} scheduled for ${opts.chargeDate} — ${opts.planName}`,
    text: `Payment of ${amountLabel} scheduled for ${opts.chargeDate} — ${opts.planName}`,
    html: emailHtml,
    ...sender,
  }).catch(e => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  if (!result.ok) console.warn('[attach-payment] payment scheduled email failed:', result.error);
}

async function sendWelcomeEmail(opts: {
  parentEmail: string;
  parentFirstName: string;
  kidFirstName: string;
  kidLastName: string | null;
  ageGroup: string | null;
  planName: string;
  planType: string;
  amountCents: number;
  resetLink: string | null;
  splitBalanceCents?: number | null;
  splitDueDate?: string | null;
  firstChargeDate?: string | null;
  cardBrand?: string | null;
  cardLast4?: string | null;
  businessName: string;
  replyToEmail: string | null;
  theme?: EmailTheme | null;
  logoUrl?: string | null;
  locationName?: string | null;
}) {
  const resendKey = process.env.RESEND_API_KEY;
  if (!resendKey) return;

  const isFutureEft = opts.planType === 'eft' && Boolean(opts.firstChargeDate);
  const monthlyLabel = `$${(opts.amountCents / 100).toFixed(2)}/month`;
  const athleteName = `${opts.kidFirstName}${opts.kidLastName ? ' ' + opts.kidLastName : ''}${opts.ageGroup ? ` (${opts.ageGroup})` : ''}`;

  const depositPaid = isFutureEft
    ? `${monthlyLabel} · first charge ${opts.firstChargeDate}`
    : opts.splitBalanceCents != null
    ? `$${(opts.amountCents / 100).toFixed(2)} deposit paid today`
    : opts.amountCents > 0
    ? `$${(opts.amountCents / 100).toFixed(2)}${opts.planType === 'eft' ? '/month' : ' (one-time)'} paid today`
    : 'Complimentary';

  const cardNote = opts.cardBrand && opts.cardLast4
    ? ` (${opts.cardBrand.toUpperCase()} ending ···· ${opts.cardLast4})`
    : '';

  const details: Array<{ label: string; value: string; emphasize?: boolean; tone?: 'default' | 'accent' }> = [
    { label: 'Athlete', value: athleteName },
    { label: 'Plan', value: opts.planName },
    { label: 'Billing', value: depositPaid, emphasize: true, tone: 'accent' },
  ];
  if (opts.splitBalanceCents != null && opts.splitDueDate) {
    details.push({
      label: 'Balance Due',
      value: `$${(opts.splitBalanceCents / 100).toFixed(2)} due ${opts.splitDueDate}`,
    });
  }

  const palette = getEmailPalette(opts.theme);
  const resetHtml = opts.resetLink
    ? `<p style="font-size:14px;color:${palette.textMuted};margin:0 0 8px;text-align:center;">Set your password to sign in to the app:</p><p style="text-align:center;margin:0;"><a href="${escapeEmailHtml(opts.resetLink)}" style="color:${palette.accent};font-weight:700;text-decoration:underline;">Set My Password &rarr;</a></p>`
    : '';

  const emailHtml = renderEmailLayout({
    theme: opts.theme,
    businessName: opts.businessName,
    logoUrl: opts.logoUrl,
    locationName: opts.locationName,
    eyebrow: 'Enrollment Complete',
    heading: `Welcome to ${opts.businessName}, ${opts.parentFirstName}!`,
    subtitle: "Your enrollment is complete. Here's a summary:",
    details,
    callout: isFutureEft
      ? {
          title: 'Membership Active Today · First Charge Scheduled',
          text: `Your athlete can begin booking sessions immediately. Your saved card${cardNote} will be billed ${monthlyLabel} automatically starting on ${opts.firstChargeDate} (no proration).`,
          tone: 'success',
        }
      : null,
    paragraphs: [
      'Your signed agreement is on file. Download the mobile app to track progress, book sessions, and stay connected with your coaches.',
    ],
    cta: { label: 'Download on iOS', url: IOS_APP_URL },
    secondaryCta: ANDROID_APP_URL ? { label: 'Get on Android', url: ANDROID_APP_URL } : null,
    afterCtaHtml: resetHtml,
  });

  const subject = isFutureEft
    ? `Welcome to ${opts.businessName}, ${opts.parentFirstName}! First payment scheduled for ${opts.firstChargeDate}`
    : `Welcome to ${opts.businessName}, ${opts.parentFirstName}! Your membership is active.`;
  const plainText = isFutureEft
    ? `Welcome to ${opts.businessName}, ${opts.parentFirstName}! Your membership is active today. Your saved card will be billed ${monthlyLabel} starting on ${opts.firstChargeDate}.`
    : `Welcome to ${opts.businessName}, ${opts.parentFirstName}! Your membership is active.`;

  const sender = buildEmailSender({ businessName: opts.businessName, replyToEmail: opts.replyToEmail });
  const result = await sendResendEmail({
    to: opts.parentEmail,
    subject,
    text: plainText,
    html: emailHtml,
    ...sender,
  }).catch(e => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  if (!result.ok) console.warn('[attach-payment] welcome email failed:', result.error);
}

async function onPOST(req: NextRequest) {
  const { session } = await enrollmentAuth(req);

  if (!session) return err(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin') return err(403, 'Forbidden');

  const tenantId = readTenantId(session);
  if (!tenantId) return err(401, 'No tenant in session');

  let body: {
    family_id?: string;
    membership_id?: string;
    stripe_intent_id?: string;
    intent_type?: string;
    free_completion?: boolean;
    crm_contact_id?: string;
    split_deposit_cents?: number;
    split_due_date?: string;
    deferred_charge_date?: string;
    first_charge_date?: string;
  };
  try {
    body = await req.json() as typeof body;
  } catch {
    return err(400, 'Invalid JSON body');
  }

  const {
    family_id, membership_id, stripe_intent_id, free_completion, crm_contact_id,
    split_deposit_cents, split_due_date, deferred_charge_date, first_charge_date,
  } = body;
  if (!family_id) return err(422, 'family_id required');
  if (!membership_id) return err(422, 'membership_id required');
  if (!free_completion && !stripe_intent_id) return err(422, 'stripe_intent_id required');

  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!free_completion && !stripeKey) return err(500, 'Stripe not configured');

  const serviceClient = createServiceClient();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

  // ── Load authoritative payment data from DB (never trust client) ──────────

  let membershipRes = await serviceClient
    .from('memberships')
    .select('id, tenant_id, family_id, kid_id, plan_type, plan_name, amount_cents, status, stripe_subscription_id, offering_type, offering_id, billing_type, crm_contact_id')
    .eq('id', membership_id)
    .eq('tenant_id', tenantId)
    .single();

  if (membershipRes.error && isMissingColumnError(membershipRes.error)) {
    membershipRes = await serviceClient
      .from('memberships')
      .select('id, tenant_id, family_id, kid_id, plan_type, plan_name, amount_cents, status, stripe_subscription_id, offering_type, offering_id, billing_type')
      .eq('id', membership_id)
      .eq('tenant_id', tenantId)
      .single() as typeof membershipRes;
    if (membershipRes.error && isMissingColumnError(membershipRes.error)) {
      membershipRes = await serviceClient
        .from('memberships')
        .select('id, tenant_id, family_id, kid_id, plan_type, plan_name, amount_cents, status, stripe_subscription_id')
        .eq('id', membership_id)
        .eq('tenant_id', tenantId)
        .single() as typeof membershipRes;
    }
  }

  const membership = membershipRes.data;
  if (!membership) return err(404, 'Membership not found');

  if ((membership as { family_id: string }).family_id !== family_id) {
    return err(403, 'family_id does not match membership');
  }

  const planType = (membership as { plan_type: string }).plan_type as 'eft' | 'otc';
  const amountCents = (membership as { amount_cents: number }).amount_cents;
  const planName = (membership as { plan_name: string }).plan_name;
  const offeringType = ((membership as { offering_type?: string | null }).offering_type) ?? null;
  const offeringId = ((membership as { offering_id?: string | null }).offering_id) ?? null;
  const billingType = ((membership as { billing_type?: string | null }).billing_type) ?? null;
  const resolvedCrmContactId =
    (crm_contact_id && crm_contact_id.trim()) ||
    ((membership as { crm_contact_id?: string | null }).crm_contact_id ?? null);
  const revenueCategory = getRevenueCategoryForOfferingType(offeringType);

  /**
   * Links a CRM contact (`thread:<uuid>` lead or `family:<uuid>` household) ONLY
   * after enrollment & payment have succeeded. Preserves all original lead data
   * (sales owner, lead source, notes, conversation history) and records an audit
   * event on the contact timeline. Non-fatal if CRM tables are absent in tests.
   */
  const finalizeCrmContactLink = async (opts: {
    locationId: string | null;
    paymentReference: string | null;
    capturedCents: number;
  }) => {
    const parsedContact = parseCrmContactId(resolvedCrmContactId);
    if (!parsedContact) return;

    try {
      const kidId = (membership as { kid_id: string }).kid_id;
      let eventLocationId = opts.locationId;

      if (parsedContact.kind === 'thread') {
        const { data: threadRow } = await serviceClient
          .from('crm_threads')
          .select('id, location_id, family_id, kid_id')
          .eq('id', parsedContact.id)
          .eq('tenant_id', tenantId)
          .maybeSingle();

        if (threadRow) {
          const tr = threadRow as {
            id: string;
            location_id: string | null;
            family_id: string | null;
            kid_id: string | null;
          };
          eventLocationId = tr.location_id ?? eventLocationId;
          // Link family_id (and kid_id if unset) without touching `data` so
          // sales owner, lead source, and conversation history stay intact.
          const linkPatch: Record<string, unknown> = {};
          if (!tr.family_id) linkPatch.family_id = family_id;
          if (!tr.kid_id && kidId) linkPatch.kid_id = kidId;
          if (Object.keys(linkPatch).length > 0) {
            await serviceClient
              .from('crm_threads')
              .update(linkPatch)
              .eq('id', tr.id)
              .eq('tenant_id', tenantId);
          }
        }
      }

      if (eventLocationId) {
        await serviceClient.from('crm_contact_workspace_events').insert({
          tenant_id: tenantId,
          location_id: eventLocationId,
          contact_id: `family:${family_id}`,
          actor: session.user.id,
          kind: 'enrollment_completed',
          evidence: {
            original_contact_id: parsedContact.canonical,
            family_id,
            kid_id: kidId,
            membership_id,
            offering_type: offeringType,
            offering_id: offeringId,
            billing_type: billingType,
            plan_name: planName,
            amount_cents: opts.capturedCents,
            payment_reference: opts.paymentReference,
          },
        });
      }
    } catch (linkErr) {
      console.warn('[enroll/attach-payment] CRM contact link non-fatal:', linkErr);
    }
  };

  // ── $0.00 Free Package Completion (Complimentary / Referral Lesson) ───────
  if (free_completion) {
    if (planType !== 'otc' || amountCents !== 0) {
      return err(422, 'Free completion is only allowed for $0.00 one-time offerings.');
    }

    const currentStatus = (membership as { status?: string }).status;
    if (currentStatus !== 'pending_enrollment' && currentStatus !== 'active') {
      return err(409, `Cannot complete a ${currentStatus ?? 'non-pending'} enrollment.`);
    }

    const { data: freeFamilyRow } = await serviceClient
      .from('families')
      .select('id, parent_user_id, parent_first_name, parent_last_name, parent_email, primary_location_id')
      .eq('id', family_id)
      .eq('tenant_id', tenantId)
      .single();
    if (!freeFamilyRow) return err(404, 'Family not found');

    if (currentStatus === 'pending_enrollment') {
      const { error: freeActivateErr } = await serviceClient
        .from('memberships')
        .update({ status: 'active', updated_at: new Date().toISOString() })
        .eq('id', membership_id)
        .eq('tenant_id', tenantId)
        .eq('status', 'pending_enrollment');
      if (freeActivateErr) {
        return err(500, `Could not activate complimentary offering: ${freeActivateErr.message}`);
      }
    }

    // Record a $0.00 payment_events audit row (idempotent by membership_id)
    const { data: existingFreeEvent } = await serviceClient
      .from('payment_events')
      .select('id')
      .eq('membership_id', membership_id)
      .eq('amount_cents', 0)
      .limit(1)
      .maybeSingle();

    if (!existingFreeEvent) {
      const baseEvent = {
        tenant_id: tenantId,
        family_id,
        membership_id,
        amount_cents: 0,
        status: 'paid',
        payment_method: 'cash',
        stripe_payment_intent_id: null,
      };
      const firstInsert = await serviceClient
        .from('payment_events')
        .insert({ ...baseEvent, revenue_category: revenueCategory });
      if (firstInsert.error && isMissingColumnError(firstInsert.error)) {
        await serviceClient.from('payment_events').insert(baseEvent);
      }
    }

    const [{ data: freeKidRow }, { data: freeTenantRow }] = await Promise.all([
      serviceClient
        .from('kids')
        .select('first_name, last_name, age_group')
        .eq('id', (membership as { kid_id: string }).kid_id)
        .single(),
      serviceClient.from('tenants').select('name').eq('id', tenantId).single(),
    ]);

    let freeReplyTo: string | null = null;
    const freeLocId = (freeFamilyRow as { primary_location_id?: string | null }).primary_location_id ?? null;
    if (freeLocId) {
      const { data: locRow } = await serviceClient
        .from('locations')
        .select('email')
        .eq('id', freeLocId)
        .maybeSingle();
      freeReplyTo = (locRow as { email?: string | null } | null)?.email ?? null;
    }

    await finalizeCrmContactLink({
      locationId: freeLocId,
      paymentReference: null,
      capturedCents: 0,
    });

    const freeBranding = await resolveEmailBranding(serviceClient, {
      tenantId,
      locationId: freeLocId,
      businessNameOverride: (freeTenantRow as { name?: string } | null)?.name ?? 'Your facility',
      replyToEmailOverride: freeReplyTo,
    });

    await sendWelcomeEmail({
      parentEmail: (freeFamilyRow as { parent_email: string }).parent_email ?? '',
      parentFirstName: (freeFamilyRow as { parent_first_name: string }).parent_first_name ?? '',
      kidFirstName: freeKidRow ? (freeKidRow as { first_name: string }).first_name : '',
      kidLastName: freeKidRow ? ((freeKidRow as { last_name: string | null }).last_name ?? null) : null,
      ageGroup: freeKidRow ? ((freeKidRow as { age_group: string | null }).age_group ?? null) : null,
      planName,
      planType,
      amountCents: 0,
      resetLink: null,
      businessName: freeBranding.businessName,
      replyToEmail: freeReplyTo,
      theme: freeBranding.theme,
      logoUrl: freeBranding.logoUrl,
      locationName: freeBranding.locationName,
    });

    return NextResponse.json({ ok: true, activated: true, free_completion: true });
  }

  const resolvedStripeKey = stripeKey!;
  const resolvedStripeIntentId = stripe_intent_id!;

  // Validate split params server-side
  let isSplit = false;
  let splitBalanceCents: number | null = null;
  if (planType === 'otc' && split_deposit_cents != null && split_due_date) {
    if (split_deposit_cents <= 0 || split_deposit_cents >= amountCents) {
      return err(422, 'Invalid split_deposit_cents');
    }
    const dueDate = new Date(split_due_date + 'T00:00:00Z');
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const diffDays = Math.round((dueDate.getTime() - today.getTime()) / 86400000);
    if (diffDays < 1 || diffDays > 90) {
      return err(422, 'Balance due date must be 1–90 days from today');
    }
    isSplit = true;
    splitBalanceCents = amountCents - split_deposit_cents;
  }

  // Validate deferred params server-side (OTC + deferred, mutually exclusive with split)
  let isDeferred = false;
  if (planType === 'otc' && deferred_charge_date && !isSplit) {
    const deferCheck = validateFutureChargeDate(deferred_charge_date, { label: 'Deferred charge date' });
    if (!deferCheck.ok) return err(422, deferCheck.error);
    isDeferred = true;
  }

  // Validate future first charge date server-side (EFT only)
  let validatedFirstChargeDate: string | null = null;
  if (first_charge_date !== undefined && first_charge_date !== null && first_charge_date !== '') {
    if (planType !== 'eft') {
      return err(422, 'first_charge_date is only supported for recurring EFT memberships');
    }
    const firstChargeCheck = validateFutureChargeDate(first_charge_date, { label: 'First charge date' });
    if (!firstChargeCheck.ok) return err(422, firstChargeCheck.error);
    validatedFirstChargeDate = firstChargeCheck.dateStr;
  }

  // ── Load family details + derive location-scoped Stripe account ──────────

  const { data: familyRow } = await serviceClient
    .from('families')
    .select('id, parent_user_id, parent_first_name, parent_last_name, parent_email, primary_location_id, stripe_customer_id, stripe_connected_customer_id, card_last4')
    .eq('id', family_id)
    .eq('tenant_id', tenantId)
    .single();

  if (!familyRow) return err(404, 'Family not found');

  const primaryLocationId = (familyRow as { primary_location_id?: string }).primary_location_id ?? null;

  let connectedAccountId: string | null = null;
  let locationReplyToEmail: string | null = null;
  if (primaryLocationId) {
    const { data: location } = await serviceClient
      .from('locations')
      .select('stripe_account_id, stripe_onboarding_status, email')
      .eq('id', primaryLocationId)
      .single();
    const loc = location as { stripe_account_id?: string; stripe_onboarding_status?: string; email?: string | null } | null;
    if (loc?.stripe_onboarding_status === 'connected') {
      connectedAccountId = loc.stripe_account_id ?? null;
    }
    locationReplyToEmail = loc?.email ?? null;
  }

  const { data: tenantRow } = await serviceClient
    .from('tenants')
    .select('name, contact_email')
    .eq('id', tenantId)
    .single();
  const businessName = (tenantRow as { name?: string } | null)?.name ?? 'Your facility';

  let boundMerchant: Awaited<ReturnType<typeof agreementIfSchemaReady>> = null;
  if (billingSafetyEnabled()) {
    try {
      boundMerchant = await agreementIfSchemaReady(serviceClient, membership_id, tenantId);
      if (boundMerchant) {
        connectedAccountId = boundMerchant.stripe_account_id;
        await ready(provider(resolvedStripeKey), connectedAccountId);
      }
    } catch (e) { return err(409, e instanceof Error ? e.message : 'Merchant ownership could not be verified'); }
  }
  if (!connectedAccountId) {
    return err(422, 'Stripe account not configured for this location. Complete Stripe Connect onboarding before enrolling members.');
  }

  const { data: kidRow } = await serviceClient
    .from('kids')
    .select('first_name, last_name, age_group')
    .eq('id', (membership as { kid_id: string }).kid_id)
    .single();

  // Destination Charges: SetupIntents, PaymentIntents, and Customers live on
  // the PLATFORM Stripe account (NO Stripe-Account header). When
  // BILLING_SAFETY_ENABLED is true (`boundMerchant` is set), keep the
  // connected-account scope matching `durableCreate`.
  const stripeHeaders: Record<string, string> = {
    Authorization: `Bearer ${resolvedStripeKey}`,
    'Stripe-Version': STRIPE_VERSION,
    ...(boundMerchant ? { 'Stripe-Account': boundMerchant.stripe_account_id } : {}),
  };

  // ── Derive expected intent type from DB plan_type (authoritative) ─────────
  // Deferred OTC uses a SetupIntent (card vault only, charge fires via cron later)
  const expectedIntentType: 'setup' | 'payment' = (planType === 'otc' && !isDeferred) ? 'payment' : 'setup';

  const intentIdPrefix = resolvedStripeIntentId.split('_')[0];
  const validPrefix = expectedIntentType === 'payment' ? 'pi' : 'seti';
  if (intentIdPrefix !== validPrefix) {
    return err(422, `Stripe intent ID prefix "${intentIdPrefix}" does not match plan type "${planType}"${isDeferred ? ' (deferred)' : ''}`);
  }

  let cardDetails: CardDetail | null = null;
  // The ledger row for money captured by this request, used for the mobile receipt.
  let charge: {
    paymentEventId: string; paymentIntentId: string | null; amountCents: number; taxCents: number;
    nextBillingAt: string | null; paidAt: string;
  } | null = null;

  if (expectedIntentType === 'setup') {
    // ── EFT: SetupIntent flow ─────────────────────────────────────────────

    const siRes = await fetch(
      `https://api.stripe.com/v1/setup_intents/${encodeURIComponent(resolvedStripeIntentId)}?expand[]=payment_method`,
      { headers: stripeHeaders },
    );
    const siData = await siRes.json() as {
      status?: string;
      metadata?: { membership_id?: string };
      payment_method?: { id: string; card?: CardDetail };
      error?: { message?: string };
    };

    if (!siRes.ok || siData.status !== 'succeeded') {
      const msg = siData.error?.message ?? `SetupIntent not confirmed (status: ${siData.status ?? 'unknown'})`;
      return err(422, msg);
    }
    if (siData.metadata?.membership_id !== membership_id) return err(422, 'Setup does not belong to this membership');

    let pm = siData.payment_method;
    if (!pm) return err(422, 'No payment method on SetupIntent');
    if (membership.stripe_subscription_id) {
      // Recovery payment form can replace a declined card on the existing
      // invoice. Keep that successfully charged card for future renewals, not
      // the original (declined) card from the SetupIntent.
      const invoiceRes = await fetch(
        `https://api.stripe.com/v1/subscriptions/${encodeURIComponent(membership.stripe_subscription_id as string)}?expand[]=latest_invoice.payment_intent.payment_method`,
        { headers: stripeHeaders },
      );
      const invoiceSubscription = await invoiceRes.json() as {
        metadata?: { membership_id?: string };
        latest_invoice?: { payment_intent?: { status?: string; payment_method?: { id: string; card?: CardDetail } } };
      };
      if (!invoiceRes.ok || invoiceSubscription.metadata?.membership_id !== membership_id) {
        return err(502, 'Could not verify recurring payment. Retry confirmation.');
      }
      const paidInvoice = invoiceSubscription.latest_invoice?.payment_intent;
      if (paidInvoice?.status === 'succeeded' && paidInvoice.payment_method?.id) pm = paidInvoice.payment_method;
    }
    cardDetails = pm.card ?? null;

    // Create Stripe customer on connected account
    const { data: userRecord } = await serviceClient.auth.admin.getUserById(
      (familyRow as { parent_user_id: string }).parent_user_id,
    );
    const email = userRecord?.user?.email ?? (familyRow as { parent_email: string }).parent_email ?? '';
    const fullName = [
      (familyRow as { parent_first_name: string }).parent_first_name,
      (familyRow as { parent_last_name: string }).parent_last_name,
    ].filter(Boolean).join(' ');

    const custParams = new URLSearchParams();
    if (email) custParams.append('email', email);
    if (fullName) custParams.append('name', fullName);
    custParams.append('metadata[family_id]', family_id);
    custParams.append('metadata[membership_id]', membership_id);

    const savedCustomer = boundMerchant ? boundMerchant.stripe_customer_id
      : (familyRow.stripe_customer_id as string | null)
        ?? (familyRow.stripe_connected_customer_id as string | null)
        ?? null;
    const custRes = savedCustomer ? null : await fetch('https://api.stripe.com/v1/customers', {
      method: 'POST',
      headers: {
        ...stripeHeaders, 'Content-Type': 'application/x-www-form-urlencoded',
        ...(isMobileEnrollment(req) || billingSafetyEnabled() ? { 'Idempotency-Key': `mobile-enroll-customer-${membership_id}` } : {}),
      },
      body: custParams.toString(),
    });
    const custData = savedCustomer ? { id: savedCustomer } : await custRes!.json() as { id?: string; error?: { message?: string } };

    if ((!savedCustomer && !custRes!.ok) || !custData.id) {
      const msg = custData.error?.message ?? `Could not create Stripe customer (${custRes?.status})`;
      return err(502, msg);
    }
    const customerId = custData.id;

    if (boundMerchant) {
      try {
        await checked(serviceClient.from('billing_agreements').update({ stripe_customer_id: customerId })
          .eq('id', boundMerchant.id).eq('tenant_id', tenantId));
      } catch { return err(503, 'Could not persist merchant customer. Retry the same enrollment.'); }
    }

    // Attach payment method to customer
    const attachParams = new URLSearchParams({ customer: customerId });
    const attachRes = await fetch(
      `https://api.stripe.com/v1/payment_methods/${encodeURIComponent(pm.id)}/attach`,
      {
        method: 'POST',
        headers: { ...stripeHeaders, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: attachParams.toString(),
      },
    );
    const attachData = await attachRes.json() as { id?: string; error?: { message?: string } };
    if (!attachRes.ok) {
      const msg = attachData.error?.message ?? `Could not attach payment method (${attachRes.status})`;
      return err(502, msg);
    }

    // Set as customer's default payment method
    const updateCustParams = new URLSearchParams();
    updateCustParams.append('invoice_settings[default_payment_method]', pm.id);
    const defaultRes = await fetch(`https://api.stripe.com/v1/customers/${encodeURIComponent(customerId)}`, {
      method: 'POST',
      headers: { ...stripeHeaders, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: updateCustParams.toString(),
    });
    if (!defaultRes.ok) return err(502, 'Could not save the default card. Retry confirmation.');

    // Save card details + platform customer id to families row
    const { error: familyUpdateError } = await serviceClient
      .from('families')
      .update({
        stripe_customer_id: customerId,
        card_last4: cardDetails?.last4 ?? null,
        card_brand: cardDetails?.brand ?? null,
        card_exp_month: cardDetails?.exp_month ?? null,
        card_exp_year: cardDetails?.exp_year ?? null,
      })
      .eq('id', family_id);
    if (familyUpdateError) return err(500, 'Could not save the card to this family. Retry confirmation.');

    if (isDeferred && deferred_charge_date) {
      // ── Deferred OTC: vault complete — schedule full charge + activate membership ──
      const { error: rpcErr } = await serviceClient
        .rpc('activate_membership_with_scheduled_charge', {
          p_membership_id: membership_id,
          p_tenant_id:     tenantId,
          p_family_id:     family_id,
          p_amount_cents:  amountCents,
          p_charge_date:   deferred_charge_date,
        });

      if (rpcErr) {
        console.error('[enroll/attach-payment] deferred OTC RPC error:', rpcErr.message);
        return err(500, `Could not activate membership and schedule deferred charge: ${rpcErr.message}`);
      }
      console.log(`[enroll/attach-payment] deferred OTC activation + scheduled_charges — amount=${amountCents} due=${deferred_charge_date}`);

      const deferredBranding = await resolveEmailBranding(serviceClient, {
        tenantId,
        locationId: primaryLocationId,
        businessNameOverride: businessName,
        replyToEmailOverride: locationReplyToEmail,
      });

      // Send "Payment scheduled" email (not welcome email) and return early
      await sendPaymentScheduledEmail({
        parentEmail: (familyRow as { parent_email: string }).parent_email ?? '',
        parentFirstName: (familyRow as { parent_first_name: string }).parent_first_name ?? '',
        kidFirstName: kidRow ? (kidRow as { first_name: string }).first_name : '',
        kidLastName: kidRow ? ((kidRow as { last_name: string | null }).last_name ?? null) : null,
        planName,
        amountCents,
        chargeDate: deferred_charge_date,
        cardBrand: cardDetails?.brand ?? null,
        cardLast4: cardDetails?.last4 ?? null,
        businessName: deferredBranding.businessName,
        replyToEmail: locationReplyToEmail,
        theme: deferredBranding.theme,
        logoUrl: deferredBranding.logoUrl,
        locationName: deferredBranding.locationName,
      });

      return NextResponse.json({ ok: true, activated: true });
    }

    // ── EFT: Activate membership via activate endpoint ─────────────────────
    // A mobile retry after billing already activated (e.g. the receipt write
    // failed) only needs to finish recording; activate would refuse it.
    const alreadyBilled = isMobileEnrollment(req)
      && (membership as { status?: string }).status === 'active'
      && Boolean(membership.stripe_subscription_id);
    // Use x-forwarded-proto (set by Replit's proxy) to determine the correct
    // scheme for this server-to-server call. Fall back to https for any
    // non-localhost host so the call works on both dev (Replit proxy, HTTPS
    // only) and production. NODE_ENV alone is not sufficient — dev on Replit
    // is behind an HTTPS proxy even though NODE_ENV is 'development'.
    const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? 'localhost:5000';
    const forwardedProto = req.headers.get('x-forwarded-proto');
    const proto = forwardedProto ?? (host.includes('localhost') ? 'http' : 'https');
    const activateRequest = new NextRequest(
      isMobileEnrollment(req) ? req.url : `${proto}://${host}/api/memberships/activate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: req.headers.get('cookie') ?? '',
        ...(req.headers.get('authorization') ? { Authorization: req.headers.get('authorization')! } : {}),
      },
      body: JSON.stringify({
        membership_id,
        ...(validatedFirstChargeDate ? { first_charge_date: validatedFirstChargeDate } : {}),
      }),
    });
    const activateRes = alreadyBilled
      ? NextResponse.json({ subscription_status: 'active' })
      : await activateMembership(activateRequest);

    if (!activateRes.ok) {
      const activateData = await activateRes.json().catch(() => ({})) as { error?: string };
      const msg = activateData.error ?? `Activation failed (${activateRes.status})`;
      console.error('[enroll/attach-payment] EFT activation failed:', msg);
      return err(activateRes.status >= 500 ? 502 : 422, `Membership activation failed: ${msg}`);
    }

    const activated = await activateRes.json().catch(() => ({})) as {
      subscription_status?: string;
      recovery_intent?: { client_secret: string; connected_account_id: string; intent_type: 'payment' };
    };
    if (activated.subscription_status !== 'active' && activated.subscription_status !== 'trialing') {
      if (activated.recovery_intent) {
        return NextResponse.json({
          error: 'Your card was saved, but the first monthly payment was declined or needs authentication. Use another card or authenticate the existing invoice payment.',
          recovery_intent: activated.recovery_intent,
        }, { status: 402 });
      }
      return err(422, 'Recurring billing was not activated because the first monthly payment did not succeed. Retry confirmation or use another card; do not create another family.');
    }

    // ── Record the first invoice now; the webhook may arrive later ─────────
    if (isMobileEnrollment(req)) {
      const unsaved = () => err(500, 'Payment succeeded but its receipt could not be saved. Retry confirmation, not payment.');
      const { data: billed, error: billedError } = await serviceClient.from('memberships')
        .select('stripe_subscription_id, next_billing_at').eq('id', membership_id).eq('tenant_id', tenantId).single();
      if (billedError || !billed?.stripe_subscription_id) return unsaved();
      const subRes = await fetch(
        `https://api.stripe.com/v1/subscriptions/${encodeURIComponent(billed.stripe_subscription_id as string)}?expand[]=latest_invoice.payment_intent.payment_method`,
        { headers: stripeHeaders },
      );
      const subscription = await subRes.json() as {
        latest_invoice?: {
          id?: string; status?: string; amount_paid?: number; tax?: number | null;
          payment_intent?: { id?: string; status?: string; amount?: number; payment_method?: { card?: CardDetail } | string } | null;
        } | null;
      };
      if (!subRes.ok) return unsaved();
      const invoice = subscription.latest_invoice;
      const intent = invoice?.payment_intent;
      // A trial has no captured money yet, so there is nothing to receipt.
      if (invoice?.id && (invoice.status === 'paid' || intent?.status === 'succeeded')) {
        const paidCents = invoice.status === 'paid' && typeof invoice.amount_paid === 'number'
          ? invoice.amount_paid
          : intent?.amount ?? amountCents;
        if (typeof intent?.payment_method === 'object') cardDetails = intent.payment_method.card ?? cardDetails;

        const findPaid = () => serviceClient.from('payment_events')
          .select('id, created_at').eq('stripe_invoice_id', invoice.id!).eq('status', 'paid').limit(1).maybeSingle();
        let { data: row, error: rowError } = await findPaid();
        if (!row && !rowError) {
          const inserted = await serviceClient.from('payment_events').insert({
            id: await invoicePaymentEventId(invoice.id),
            tenant_id: tenantId,
            family_id,
            membership_id,
            amount_cents: paidCents,
            status: 'paid',
            payment_method: 'card',
            stripe_invoice_id: invoice.id,
            stripe_payment_intent_id: intent?.id ?? null,
            ...(boundMerchant ? { stripe_account_id: boundMerchant.stripe_account_id } : {}),
          }).select('id, created_at').single();
          // 23505: the webhook inserted the same invoice first.
          ({ data: row, error: rowError } = inserted.error?.code === '23505' ? await findPaid() : inserted);
        }
        if (rowError || !row) {
          console.error('[enroll/attach-payment] first invoice ledger write failed:', rowError?.message);
          return unsaved();
        }
        charge = {
          paymentEventId: row.id as string,
          paymentIntentId: intent?.id ?? null,
          amountCents: paidCents,
          taxCents: invoice.tax ?? 0,
          nextBillingAt: (billed.next_billing_at as string | null) ?? null,
          paidAt: (row.created_at as string | null) ?? new Date().toISOString(),
        };
      }
    }

    // Audit future-dated EFT start so staff can see it in Status History
    if (validatedFirstChargeDate) {
      const { error: auditErr } = await serviceClient
        .from('membership_admin_events')
        .insert({
          tenant_id: tenantId,
          membership_id,
          event_type: 'eft_future_first_charge',
          note: `Future-dated EFT enrollment — membership active today; first charge of $${(amountCents / 100).toFixed(2)}/mo scheduled for ${validatedFirstChargeDate}.`,
          created_by: session.user.email ?? session.user.id,
        });
      if (auditErr) {
        console.warn('[enroll/attach-payment] future EFT audit log failed:', auditErr.message);
      }
    }

  } else {
    // ── OTC: PaymentIntent flow ───────────────────────────────────────────

    const piRes = await fetch(
      `https://api.stripe.com/v1/payment_intents/${encodeURIComponent(resolvedStripeIntentId)}?expand[]=payment_method`,
      { headers: stripeHeaders },
    );
    const piData = await piRes.json() as {
      status?: string;
      metadata?: { membership_id?: string };
      amount?: number;
      payment_method?: { id: string; card?: CardDetail };
      error?: { message?: string };
    };

    if (!piRes.ok) {
      const msg = piData.error?.message ?? `Could not retrieve PaymentIntent (${piRes.status})`;
      return err(502, msg);
    }

    if (piData.status !== 'succeeded') {
      return err(422, `Payment was not completed (status: ${piData.status ?? 'unknown'}). Please try again.`);
    }
    if (piData.metadata?.membership_id !== membership_id) return err(422, 'Payment does not belong to this membership');

    // Amount tamper guard: for split, check against deposit; for full, check against plan amount
    const expectedAmount = isSplit ? split_deposit_cents! : amountCents;
    if (typeof piData.amount === 'number' && piData.amount !== expectedAmount) {
      console.error(`[attach-payment] Amount mismatch: PI=${piData.amount} expected=${expectedAmount}`);
      return err(422, 'Payment amount does not match. Please contact support.');
    }

    cardDetails = piData.payment_method?.card ?? null;

    // Create Stripe customer on the location-scoped connected account for OTC too
    const { data: userRecord } = await serviceClient.auth.admin.getUserById(
      (familyRow as { parent_user_id: string }).parent_user_id,
    );
    const otcEmail = userRecord?.user?.email ?? (familyRow as { parent_email: string }).parent_email ?? '';
    const otcName = [
      (familyRow as { parent_first_name: string }).parent_first_name,
      (familyRow as { parent_last_name: string }).parent_last_name,
    ].filter(Boolean).join(' ');

    const existingFamilyCustomerId = (familyRow.stripe_customer_id as string | null)
      ?? (familyRow.stripe_connected_customer_id as string | null)
      ?? null;
    const existingSavedCardLast4 = ((familyRow as { card_last4?: string | null }).card_last4) ?? null;
    const savedOtcCustomer = boundMerchant?.stripe_customer_id ?? existingFamilyCustomerId;

    let otcCustomerId: string | null = savedOtcCustomer;
    let cardAttachedAsDefault = false;

    const otcCustParams = new URLSearchParams();
    if (otcEmail) otcCustParams.append('email', otcEmail);
    if (otcName) otcCustParams.append('name', otcName);
    otcCustParams.append('metadata[family_id]', family_id);
    otcCustParams.append('metadata[membership_id]', membership_id);

    const otcCustRes = savedOtcCustomer
      ? Response.json({ id: savedOtcCustomer })
      : await fetch('https://api.stripe.com/v1/customers', {
          method: 'POST',
          headers: {
            ...stripeHeaders,
            'Content-Type': 'application/x-www-form-urlencoded',
            ...(isMobileEnrollment(req) ? { 'Idempotency-Key': `mobile-enroll-customer-${membership_id}` } : {}),
          },
          body: otcCustParams.toString(),
        });
    const otcCustData = await otcCustRes.json() as { id?: string; error?: { message?: string } };

    if (otcCustRes.ok && otcCustData.id) {
      otcCustomerId = otcCustData.id;
      if (boundMerchant) {
        try {
          await checked(serviceClient.from('billing_agreements').update({ stripe_customer_id: otcCustomerId })
            .eq('id', boundMerchant.id).eq('tenant_id', tenantId));
          const confirmed = await provider(resolvedStripeKey)(`payment_intents/${resolvedStripeIntentId}`, connectedAccountId);
          await recordCollection(serviceClient, provider(resolvedStripeKey), { ...boundMerchant, stripe_customer_id: otcCustomerId }, confirmed);
        } catch { return err(503, 'Payment exists; ledger confirmation needs recovery. Retry this same enrollment, not another payment.'); }
      }

      // Attach the card as default only when needed:
      //  - Split payments require the card on file for future balance collection.
      //  - Families without a saved card yet can have the card attached best-effort.
      //  - Existing members with an active customer + saved card making a non-split
      //    one-time purchase (Cage Rental, Camp, Package) must keep their existing
      //    default recurring payment method untouched.
      const shouldAttachCard = isSplit || !existingFamilyCustomerId || !existingSavedCardLast4;
      if (shouldAttachCard && piData.payment_method?.id) {
        const pmId = piData.payment_method.id;
        const attachParams = new URLSearchParams({ customer: otcCustData.id });
        const attachRes = await fetch(
          `https://api.stripe.com/v1/payment_methods/${encodeURIComponent(pmId)}/attach`,
          {
            method: 'POST',
            headers: { ...stripeHeaders, 'Content-Type': 'application/x-www-form-urlencoded' },
            body: attachParams.toString(),
          },
        );
        const attachData = await attachRes.json() as { id?: string; error?: { message?: string } };

        if (!attachRes.ok) {
          const msg = attachData.error?.message ?? `Card attach failed (${attachRes.status})`;
          if (isSplit) {
            return err(502, `Could not save card for future balance collection: ${msg}. Please try again.`);
          }
          console.warn('[attach-payment] OTC card attach failed (non-split, continuing):', msg);
        } else {
          const updateCustParams = new URLSearchParams();
          updateCustParams.append('invoice_settings[default_payment_method]', pmId);
          const updateCustRes = await fetch(
            `https://api.stripe.com/v1/customers/${encodeURIComponent(otcCustData.id)}`,
            {
              method: 'POST',
              headers: { ...stripeHeaders, 'Content-Type': 'application/x-www-form-urlencoded' },
              body: updateCustParams.toString(),
            },
          );
          if (!updateCustRes.ok) {
            if (isSplit) {
              const ud = await updateCustRes.json() as { error?: { message?: string } };
              const msg = ud.error?.message ?? `Customer update failed (${updateCustRes.status})`;
              return err(502, `Could not set default payment method for balance collection: ${msg}. Please try again.`);
            }
          } else {
            cardAttachedAsDefault = true;
          }
        }
      } else if (isSplit) {
        return err(422, 'No payment method found on the confirmed payment. Cannot schedule balance charge.');
      }
    } else {
      const msg = otcCustData.error?.message ?? `Customer creation failed (${otcCustRes.status})`;
      if (isSplit) {
        return err(502, `Could not create Stripe customer for balance collection: ${msg}. Please try again.`);
      }
      console.warn('[attach-payment] OTC customer creation failed (non-split, continuing):', msg);
    }

    // Only write card shadow columns when the card was attached as default or the
    // family had no saved card yet; never clobber an existing member's customer or card.
    const otcFamilyUpdate: Record<string, unknown> = {};
    if (cardAttachedAsDefault || !existingSavedCardLast4) {
      otcFamilyUpdate.card_last4 = cardDetails?.last4 ?? null;
      otcFamilyUpdate.card_brand = cardDetails?.brand ?? null;
      otcFamilyUpdate.card_exp_month = cardDetails?.exp_month ?? null;
      otcFamilyUpdate.card_exp_year = cardDetails?.exp_year ?? null;
    }
    if (otcCustomerId && !existingFamilyCustomerId) {
      otcFamilyUpdate.stripe_customer_id = otcCustomerId;
    }

    if (Object.keys(otcFamilyUpdate).length > 0) {
      await serviceClient
        .from('families')
        .update(otcFamilyUpdate)
        .eq('id', family_id);
    }

    if (isSplit && splitBalanceCents != null && split_due_date) {
      // ── OTC split: activate membership + create scheduled charge ATOMICALLY ──
      // Uses a SECURITY DEFINER RPC so both ops happen in one transaction;
      // any failure rolls back both and returns an error to the client.
      if (!otcCustomerId) {
        // Stripe customer creation failed → we have no card on file for future
        // collection → we cannot complete the split enrollment safely.
        return err(502, 'Could not create Stripe customer. The balance cannot be scheduled without a card on file. Please try again.');
      }

      const { error: rpcErr } = await serviceClient
        .rpc('activate_membership_with_scheduled_charge', {
          p_membership_id: membership_id,
          p_tenant_id:     tenantId,
          p_family_id:     family_id,
          p_amount_cents:  splitBalanceCents,
          p_charge_date:   split_due_date,
        });

      if (rpcErr) {
        console.error('[enroll/attach-payment] atomic RPC error:', rpcErr.message);
        return err(500, `Could not activate membership and schedule balance charge: ${rpcErr.message}`);
      }
      console.log(`[enroll/attach-payment] atomic activation + scheduled_charges — balance=${splitBalanceCents} due=${split_due_date}`);
    } else {
      // ── OTC non-split: activate membership only ──────────────────────────
      const { error: activateErr } = await serviceClient
        .from('memberships')
        .update({ status: 'active', updated_at: new Date().toISOString() })
        .eq('id', membership_id)
        .eq('tenant_id', tenantId);

      if (activateErr) {
        console.error('[enroll/attach-payment] OTC activate error:', activateErr.message);
        return err(500, `Could not activate membership: ${activateErr.message}`);
      }
    }

    // ── Record the payment that was just captured ──────────────────────────
    // Without this, the deposit/full-payment charge that just succeeded never
    // shows up in payment_events — which is what revenue reports, MRR, the
    // billing KPI cards, and the family's payment-history timeline all read
    // from. Only collect-scheduled-charges (the cron for later balance/deferred
    // charges) was writing payment_events; the initial in-app payment was not.
    const capturedAmountCents = isSplit ? split_deposit_cents! : amountCents;
    let { data: recordedPayment } = await serviceClient.from('payment_events')
      .select('id, created_at').eq('stripe_payment_intent_id', resolvedStripeIntentId).limit(1).maybeSingle();
    const basePaymentEvent = {
      tenant_id: tenantId,
      family_id,
      membership_id,
      amount_cents: capturedAmountCents,
      status: 'paid',
      payment_method: 'card',
      stripe_payment_intent_id: resolvedStripeIntentId,
    };
    let paymentEventErr: { code?: string; message: string } | null = null;
    if (!recordedPayment) {
      const insertPayload = offeringType
        ? { ...basePaymentEvent, revenue_category: revenueCategory }
        : basePaymentEvent;
      let result = await serviceClient.from('payment_events').insert(insertPayload).select('id, created_at').single();
      if (result.error && offeringType && isMissingColumnError(result.error)) {
        result = await serviceClient.from('payment_events').insert(basePaymentEvent).select('id, created_at').single();
      }
      paymentEventErr = result.error;
      recordedPayment = result.data;
    }

    if (paymentEventErr) {
      // Non-fatal: the membership is already active and the charge already
      // succeeded on Stripe — don't fail the enrollment over a bookkeeping row.
      console.error('[enroll/attach-payment] payment_events insert failed:', paymentEventErr.message);
      if (isMobileEnrollment(req)) return err(500, 'Payment succeeded but its receipt could not be saved. Retry confirmation, not payment.');
    }
    if (recordedPayment) {
      charge = {
        paymentEventId: recordedPayment.id as string,
        paymentIntentId: resolvedStripeIntentId,
        amountCents: capturedAmountCents,
        taxCents: 0,
        nextBillingAt: null,
        paidAt: (recordedPayment.created_at as string | null) ?? new Date().toISOString(),
      };
    }
  }

  // ── Finalize CRM contact link now that payment & activation succeeded ──────
  await finalizeCrmContactLink({
    locationId: primaryLocationId,
    paymentReference: resolvedStripeIntentId ?? null,
    capturedCents: isSplit ? split_deposit_cents! : amountCents,
  });

  // ── Send welcome email now that membership is confirmed active ────────────
  let resetLink: string | null = null;
  try {
    const parentEmail = (familyRow as { parent_email: string }).parent_email ?? '';
    const resetRes = await fetch(`${supabaseUrl}/auth/v1/admin/generate_link`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
      },
      body: JSON.stringify({ type: 'recovery', email: parentEmail }),
    });
    const resetBody = await resetRes.json() as { action_link?: string; hashed_token?: string };
    if (isMobileEnrollment(req) && resetRes.ok && resetBody.hashed_token) {
      // A direct portal form avoids Auth's redirect allow-list/site-URL traps,
      // and does not consume recovery proof until the parent submits a password.
      // Use NEXT_PUBLIC_PORTAL_URL env var if set (avoids localhost in mobile-originated requests).
      const siteUrl = (process.env.NEXT_PUBLIC_PORTAL_URL ?? process.env.NEXT_PUBLIC_SITE_URL)?.replace(/\/$/, '');
      let baseUrl: string;
      if (siteUrl) {
        baseUrl = siteUrl;
      } else {
        const externalHost = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? req.nextUrl.host;
        const externalProto = req.headers.get('x-forwarded-proto') ?? req.nextUrl.protocol.replace(':', '');
        baseUrl = `${externalProto}://${externalHost}`;
      }
      const link = new URL('/auth/enrollment-password', baseUrl);
      link.searchParams.set('token_hash', resetBody.hashed_token);
      resetLink = link.toString();
    } else {
      resetLink = resetBody.action_link ?? null;
    }
  } catch {
    // reset link is best-effort; email still sends
  }

  const welcomeBranding = await resolveEmailBranding(serviceClient, {
    tenantId,
    locationId: primaryLocationId,
    businessNameOverride: businessName,
    replyToEmailOverride: locationReplyToEmail,
  });

  await sendWelcomeEmail({
    parentEmail: (familyRow as { parent_email: string }).parent_email ?? '',
    parentFirstName: (familyRow as { parent_first_name: string }).parent_first_name ?? '',
    kidFirstName: kidRow ? (kidRow as { first_name: string }).first_name : '',
    kidLastName: kidRow ? ((kidRow as { last_name: string | null }).last_name ?? null) : null,
    ageGroup: kidRow ? ((kidRow as { age_group: string | null }).age_group ?? null) : null,
    planName,
    planType,
    amountCents: isSplit ? split_deposit_cents! : amountCents,
    resetLink,
    splitBalanceCents: isSplit ? splitBalanceCents : null,
    splitDueDate: isSplit ? split_due_date : null,
    firstChargeDate: validatedFirstChargeDate,
    cardBrand: cardDetails?.brand ?? null,
    cardLast4: cardDetails?.last4 ?? null,
    businessName: welcomeBranding.businessName,
    replyToEmail: locationReplyToEmail,
    theme: welcomeBranding.theme,
    logoUrl: welcomeBranding.logoUrl,
    locationName: welcomeBranding.locationName,
  });

  if (!charge || !isMobileEnrollment(req)) return NextResponse.json({ ok: true, activated: true });

  const receipt = await sendEnrollmentReceipt({
    charge: {
      payment_event_id: charge.paymentEventId,
      payment_intent_id: charge.paymentIntentId,
      amount_cents: charge.amountCents,
      tax_cents: charge.taxCents,
      card_brand: cardDetails?.brand ?? null,
      card_last4: cardDetails?.last4 ?? null,
      plan_name: planName,
      plan_type: planType,
      next_billing_at: charge.nextBillingAt,
      paid_at: charge.paidAt,
    },
    membershipId: membership_id,
    to: (familyRow as { parent_email: string | null }).parent_email,
    athleteName: [kidRow?.first_name, kidRow?.last_name].filter(Boolean).join(' '),
    // Billing contact: the location's email, else the business-wide one.
    branding: {
      ...welcomeBranding,
      replyToEmail: welcomeBranding.replyToEmail
        || (tenantRow as { contact_email?: string | null } | null)?.contact_email
        || null,
    },
  });
  return NextResponse.json({ ok: true, activated: true, receipt });
}

export const POST = ownerRoute(onPOST);
