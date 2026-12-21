'use client';

/**
 * Stripe payment step for kiosk enrollment, split out so Stripe Elements and
 * this form download only when staff reach the payment step for paid offerings.
 */
import { useState } from 'react';
import type { Stripe, Appearance } from '@stripe/stripe-js';
import { Elements, PaymentElement, useStripe, useElements } from '@stripe/react-stripe-js';
import { ChevronLeft, CreditCard } from 'lucide-react';
import { brand, fonts, withAlpha } from '@/lib/ownerBrandTokens';
import { OButton } from '@/components/owner/ui';
import type {
  CageRentalDuration,
  CageRentalType,
  OfferingBillingType,
  OfferingType,
} from '@/lib/enrollmentCatalog';

export type EnrollFormData = {
  offeringType: OfferingType | '';
  offeringId: string;
  cageRentalType: CageRentalType | '';
  cageDuration: CageRentalDuration | '';
  campSessionId: string;
  parentFirstName: string;
  parentLastName: string;
  parentEmail: string;
  parentPhone: string;
  kidFirstName: string;
  kidLastName: string;
  kidBirthday: string;
  kidSport: string;
  ageGroup: string;
  planId: string;
  locationId: string;
  existingFamilyId: string | null;
  existingKidId: string | null;
  crmContactId?: string | null;
};

export type PaymentSummaryItem = {
  name: string;
  amountCents: number;
  planType: 'eft' | 'otc';
  billingType: OfferingBillingType;
  offeringTypeLabel?: string;
};

type PaymentFormProps = Omit<
  Parameters<typeof PaymentForm>[0],
  'recoveryMode' | 'originalSetupIntentId' | 'initialError' | 'onRecoveryRequired'
>;

export function KioskStripePayment({
  stripe,
  appearance,
  ...props
}: PaymentFormProps & { stripe: Promise<Stripe | null>; appearance: Appearance }) {
  const [recovery, setRecovery] = useState<{
    clientSecret: string;
    originalSetupIntentId: string;
    errorMessage: string;
  } | null>(null);

  const activeClientSecret = recovery?.clientSecret ?? props.clientSecret;
  const activeIntentType: 'setup' | 'payment' = recovery ? 'payment' : props.intentType;

  return (
    <Elements key={activeClientSecret} stripe={stripe} options={{ clientSecret: activeClientSecret, appearance }}>
      <PaymentForm
        {...props}
        clientSecret={activeClientSecret}
        intentType={activeIntentType}
        recoveryMode={Boolean(recovery)}
        originalSetupIntentId={recovery?.originalSetupIntentId ?? null}
        initialError={recovery?.errorMessage ?? null}
        onRecoveryRequired={(next) => setRecovery(next)}
      />
    </Elements>
  );
}

function PaymentForm({
  summary,
  clientSecret,
  intentType,
  connectedAccountId,
  enrollmentIds,
  splitDepositCents,
  splitDueDate,
  deferredChargeDate,
  deferredAmountCents,
  firstChargeDate,
  onSuccess,
  onBack,
  recoveryMode,
  originalSetupIntentId,
  initialError,
  onRecoveryRequired,
}: {
  summary: PaymentSummaryItem | null;
  clientSecret: string;
  intentType: 'setup' | 'payment';
  connectedAccountId: string | null;
  enrollmentIds: { familyId: string; kidId: string; membershipId: string; crmContactId?: string | null } | null;
  splitDepositCents: number | null;
  splitDueDate: string | null;
  deferredChargeDate: string | null;
  deferredAmountCents: number | null;
  firstChargeDate: string | null;
  onSuccess: (scheduled?: { chargeDate: string; amountCents: number; kind: 'otc_deferred' | 'eft_future' }) => void;
  onBack: () => void;
  recoveryMode: boolean;
  originalSetupIntentId: string | null;
  initialError: string | null;
  onRecoveryRequired: (next: { clientSecret: string; originalSetupIntentId: string; errorMessage: string }) => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(initialError);

  const isRecurring = summary?.billingType === 'recurring' || summary?.planType === 'eft';
  const isSplit = !isRecurring && splitDepositCents != null && splitDueDate != null;
  const splitBalance = isSplit && summary ? summary.amountCents - splitDepositCents! : null;
  const isDeferred = !isRecurring && deferredChargeDate != null && deferredAmountCents != null;
  const isFutureEft = isRecurring && firstChargeDate != null;

  const handleConfirm = async () => {
    if (!stripe || !elements || !enrollmentIds) {
      setPaymentError('Payment form is still loading. Please try again.');
      return;
    }
    setSubmitting(true);
    setPaymentError(null);

    const { error: submitErr } = await elements.submit();
    if (submitErr) {
      setPaymentError(submitErr.message ?? 'Payment error');
      setSubmitting(false);
      return;
    }

    // Recurring Membership uses SetupIntent; One-time offerings use PaymentIntent
    let stripeIntentId: string | undefined;

    if (intentType === 'payment') {
      const { error: confirmErr, paymentIntent } = await stripe.confirmPayment({
        elements,
        clientSecret,
        confirmParams: { return_url: window.location.href },
        redirect: 'if_required',
      });
      if (confirmErr) {
        setPaymentError(confirmErr.message ?? 'Payment failed. Please check your card details and try again.');
        setSubmitting(false);
        return;
      }
      if (!paymentIntent?.id || paymentIntent.status !== 'succeeded') {
        setPaymentError('Payment did not complete. Please try again.');
        setSubmitting(false);
        return;
      }
      stripeIntentId = paymentIntent.id;
    } else {
      const { error: confirmErr, setupIntent } = await stripe.confirmSetup({
        elements,
        clientSecret,
        confirmParams: { return_url: window.location.href },
        redirect: 'if_required',
      });
      if (confirmErr) {
        setPaymentError(confirmErr.message ?? 'Payment authorization failed. Please try again.');
        setSubmitting(false);
        return;
      }
      if (!setupIntent?.id) {
        setPaymentError('Payment authorization incomplete. Please try again.');
        setSubmitting(false);
        return;
      }
      stripeIntentId = setupIntent.id;
    }

    const attachIntentId = recoveryMode && originalSetupIntentId ? originalSetupIntentId : stripeIntentId;
    const attachIntentType: 'setup' | 'payment' = recoveryMode ? 'setup' : intentType;

    const attachRes = await fetch('/api/owner/enroll/attach-payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        family_id: enrollmentIds.familyId,
        membership_id: enrollmentIds.membershipId,
        ...(enrollmentIds.crmContactId ? { crm_contact_id: enrollmentIds.crmContactId } : {}),
        stripe_intent_id: attachIntentId,
        intent_type: attachIntentType,
        plan_type: summary?.planType ?? 'eft',
        connected_account_id: connectedAccountId,
        ...(isSplit ? { split_deposit_cents: splitDepositCents, split_due_date: splitDueDate } : {}),
        ...(isDeferred ? { deferred_charge_date: deferredChargeDate } : {}),
        ...(isFutureEft && firstChargeDate ? { first_charge_date: firstChargeDate } : {}),
      }),
    });

    const attachData = await attachRes.json().catch(() => ({})) as {
      ok?: boolean;
      activated?: boolean;
      error?: string;
      recovery_intent?: { client_secret?: string; connected_account_id?: string; intent_type?: 'payment' };
    };

    if (!attachRes.ok) {
      const errMsg = attachData.error ?? 'Failed to complete enrollment. Please try again or contact support.';
      if (attachRes.status === 402 && attachData.recovery_intent?.client_secret && attachIntentId) {
        setSubmitting(false);
        onRecoveryRequired({
          clientSecret: attachData.recovery_intent.client_secret,
          originalSetupIntentId: attachIntentId,
          errorMessage: errMsg,
        });
        return;
      }
      setPaymentError(errMsg);
      setSubmitting(false);
      return;
    }

    if (!attachData.activated) {
      setPaymentError('Enrollment activation did not complete. Please contact support.');
      setSubmitting(false);
      return;
    }

    onSuccess(
      isDeferred && deferredChargeDate && deferredAmountCents
        ? { chargeDate: deferredChargeDate, amountCents: deferredAmountCents, kind: 'otc_deferred' }
        : isFutureEft && firstChargeDate && summary
        ? { chargeDate: firstChargeDate, amountCents: summary.amountCents, kind: 'eft_future' }
        : undefined,
    );
  };

  const chargeAmount = isSplit ? splitDepositCents! : (summary?.amountCents ?? 0);

  return (
    <div>
      {summary && (
        <div style={{
          background: `${withAlpha(brand.gold, '14')}`,
          border: `1px solid ${brand.goldDeep}`,
          borderRadius: 8,
          padding: '12px 16px',
          marginBottom: (isSplit || isDeferred || isFutureEft) ? 8 : 20,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
        }}>
          <div>
            {summary.offeringTypeLabel && (
              <div style={{ fontSize: 11, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.6 }}>
                {summary.offeringTypeLabel}
              </div>
            )}
            <div style={{ fontSize: 14, fontWeight: 700, color: brand.gold }}>{summary.name}</div>
            <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
              {isFutureEft
                ? 'Membership starts today — card saved for future first recurring charge'
                : isDeferred
                ? 'Card saved now — one-time charge on future date'
                : isSplit
                ? 'Split one-time payment — deposit due today'
                : isRecurring
                ? 'Recurring monthly billing'
                : 'One-time payment — no recurring charges'}
            </div>
          </div>
          <div style={{ fontFamily: fonts.display, fontSize: 20, fontWeight: 700, color: brand.gold, whiteSpace: 'nowrap' }}>
            {isFutureEft || isDeferred
              ? '$0.00 today'
              : `$${(chargeAmount / 100).toFixed(2)}${isRecurring ? '/mo' : ''}`}
          </div>
        </div>
      )}

      {isFutureEft && firstChargeDate && summary && (
        <div style={{
          background: brand.surface,
          border: `1px solid ${brand.goldDeep}`,
          borderRadius: 8,
          padding: '10px 16px',
          marginBottom: 20,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
        }}>
          <div style={{ fontSize: 12, color: brand.textMuted }}>
            First monthly charge on <strong style={{ color: brand.gold }}>{firstChargeDate}</strong> (no proration)
          </div>
          <div style={{ fontFamily: fonts.display, fontSize: 16, fontWeight: 700, color: brand.gold, whiteSpace: 'nowrap' }}>
            ${(summary.amountCents / 100).toFixed(2)}/mo
          </div>
        </div>
      )}

      {isDeferred && deferredAmountCents != null && deferredChargeDate && (
        <div style={{
          background: brand.surface,
          border: `1px solid ${brand.goldDeep}`,
          borderRadius: 8,
          padding: '10px 16px',
          marginBottom: 20,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
        }}>
          <div style={{ fontSize: 12, color: brand.textMuted }}>
            Full one-time charge on <strong style={{ color: brand.gold }}>{deferredChargeDate}</strong>
          </div>
          <div style={{ fontFamily: fonts.display, fontSize: 16, fontWeight: 700, color: brand.gold, whiteSpace: 'nowrap' }}>
            ${(deferredAmountCents / 100).toFixed(2)}
          </div>
        </div>
      )}

      {isSplit && splitBalance != null && splitDueDate && (
        <div style={{
          background: brand.surface,
          border: `1px solid ${brand.border}`,
          borderRadius: 8,
          padding: '10px 16px',
          marginBottom: 20,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
        }}>
          <div style={{ fontSize: 12, color: brand.textMuted }}>
            Balance due <strong style={{ color: brand.text }}>{splitDueDate}</strong>
          </div>
          <div style={{ fontFamily: fonts.display, fontSize: 16, fontWeight: 700, color: brand.textMuted, whiteSpace: 'nowrap' }}>
            ${(splitBalance / 100).toFixed(2)}
          </div>
        </div>
      )}

      <div style={{ marginBottom: 20 }}>
        <PaymentElement options={{ layout: 'tabs' }} />
      </div>

      {paymentError && (
        <div
          role="alert"
          style={{
            padding: '10px 14px',
            background: brand.dangerBg,
            borderRadius: 8,
            color: brand.danger,
            fontSize: 13,
            marginBottom: 16,
          }}
        >
          {paymentError}
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <OButton variant="secondary" icon={ChevronLeft} onClick={onBack} disabled={submitting}>Back</OButton>
        <OButton
          variant="gold"
          icon={CreditCard}
          onClick={handleConfirm}
          disabled={!stripe || !elements || submitting || !enrollmentIds}
        >
          {submitting
            ? 'Processing…'
            : recoveryMode
            ? 'Retry First Payment'
            : isFutureEft
            ? 'Save Card & Activate Membership'
            : isDeferred
            ? 'Save Card & Schedule Charge'
            : isRecurring
            ? 'Authorize & Activate'
            : isSplit
            ? `Pay $${(chargeAmount / 100).toFixed(2)} Deposit`
            : `Pay $${(chargeAmount / 100).toFixed(2)}`}
        </OButton>
      </div>
    </div>
  );
}
