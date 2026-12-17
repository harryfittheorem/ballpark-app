'use client';

/**
 * Stripe payment step for kiosk enrollment, split out so Stripe Elements and
 * this form download only when staff reach the payment step.
 */
import { useState } from 'react';
import type { Stripe, Appearance } from '@stripe/stripe-js';
import { Elements, PaymentElement, useStripe, useElements } from '@stripe/react-stripe-js';
import { ChevronLeft, CreditCard } from 'lucide-react';
import { brand, fonts, withAlpha } from '@/lib/ownerBrandTokens';
import { OButton } from '@/components/owner/ui';
import type { MembershipPlan } from '@/app/api/owner/membership-plans/route';

export type EnrollFormData = {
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
};
type FormData = EnrollFormData;

type PaymentFormProps = Omit<
  Parameters<typeof PaymentForm>[0],
  'recoveryMode' | 'originalSetupIntentId' | 'initialError' | 'onRecoveryRequired'
>;

export function KioskStripePayment({ stripe, appearance, ...props }: PaymentFormProps & { stripe: Promise<Stripe | null>; appearance: Appearance }) {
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

// ── Step 4 inner: Stripe PaymentElement ───────────────────────────────────

function PaymentForm({
  form,
  plans,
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
  form: FormData;
  plans: MembershipPlan[];
  clientSecret: string;
  intentType: 'setup' | 'payment';
  connectedAccountId: string | null;
  enrollmentIds: { familyId: string; kidId: string; membershipId: string } | null;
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

  const selectedPlan = plans.find(p => p.id === form.planId);
  const isSplit = splitDepositCents != null && splitDueDate != null;
  const splitBalance = isSplit && selectedPlan ? selectedPlan.amount_cents - splitDepositCents! : null;
  const isDeferred = deferredChargeDate != null && deferredAmountCents != null;
  const isFutureEft = selectedPlan?.plan_type === 'eft' && firstChargeDate != null;

  const handleConfirm = async () => {
    if (!stripe || !elements || !enrollmentIds) return;
    setSubmitting(true);
    setPaymentError(null);

    const { error: submitErr } = await elements.submit();
    if (submitErr) {
      setPaymentError(submitErr.message ?? 'Payment error');
      setSubmitting(false);
      return;
    }

    // Confirm the intent — EFT uses SetupIntent, OTC uses PaymentIntent
    let stripeIntentId: string | undefined;

    if (intentType === 'payment') {
      const { error: confirmErr, paymentIntent } = await stripe.confirmPayment({
        elements,
        confirmParams: { return_url: window.location.href },
        redirect: 'if_required',
      });
      if (confirmErr) {
        setPaymentError(confirmErr.message ?? 'Payment failed');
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
        confirmParams: { return_url: window.location.href },
        redirect: 'if_required',
      });
      if (confirmErr) {
        setPaymentError(confirmErr.message ?? 'Payment authorisation failed');
        setSubmitting(false);
        return;
      }
      if (!setupIntent?.id) {
        setPaymentError('Payment authorisation incomplete. Please try again.');
        setSubmitting(false);
        return;
      }
      stripeIntentId = setupIntent.id;
    }

    // Attach payment method to family + activate membership
    // During EFT first-invoice recovery, confirmPayment settles the existing
    // invoice PaymentIntent; we then re-submit the original SetupIntent ID so
    // attach-payment promotes the paid invoice's card and activates the membership.
    const attachIntentId = recoveryMode && originalSetupIntentId ? originalSetupIntentId : stripeIntentId;
    const attachIntentType: 'setup' | 'payment' = recoveryMode ? 'setup' : intentType;

    const attachRes = await fetch('/api/owner/enroll/attach-payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        family_id: enrollmentIds.familyId,
        membership_id: enrollmentIds.membershipId,
        stripe_intent_id: attachIntentId,
        intent_type: attachIntentType,
        plan_type: selectedPlan?.plan_type ?? 'eft',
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
      const errMsg = attachData.error ?? 'Failed to activate membership. Please contact support.';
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
      setPaymentError('Membership activation did not complete. Please contact support.');
      setSubmitting(false);
      return;
    }

    onSuccess(
      isDeferred && deferredChargeDate && deferredAmountCents
        ? { chargeDate: deferredChargeDate, amountCents: deferredAmountCents, kind: 'otc_deferred' }
        : isFutureEft && firstChargeDate && selectedPlan
        ? { chargeDate: firstChargeDate, amountCents: selectedPlan.amount_cents, kind: 'eft_future' }
        : undefined
    );
  };

  const chargeAmount = isSplit ? splitDepositCents! : (selectedPlan?.amount_cents ?? 0);

  return (
    <div>
      {selectedPlan && (
        <div style={{
          background: `${withAlpha(brand.gold, '14')}`, border: `1px solid ${brand.goldDeep}`,
          borderRadius: 8, padding: '12px 16px', marginBottom: (isSplit || isDeferred || isFutureEft) ? 8 : 20,
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: brand.gold }}>{selectedPlan.name}</div>
            <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
              {isFutureEft
                ? 'Membership starts today — card saved for future first charge'
                : isDeferred
                ? 'Card saved now — charge on future date'
                : isSplit
                ? 'Split payment — deposit due today'
                : selectedPlan.plan_type === 'eft'
                ? 'Monthly EFT autopay'
                : 'One-time payment'}
            </div>
          </div>
          <div style={{ fontFamily: fonts.display, fontSize: 20, fontWeight: 700, color: brand.gold }}>
            {isFutureEft || isDeferred ? '$0.00 today' : `$${(chargeAmount / 100).toFixed(2)}`}
          </div>
        </div>
      )}

      {isFutureEft && firstChargeDate && selectedPlan && (
        <div style={{
          background: brand.surface, border: `1px solid ${brand.goldDeep}`,
          borderRadius: 8, padding: '10px 16px', marginBottom: 20,
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        }}>
          <div style={{ fontSize: 12, color: brand.textMuted }}>
            First monthly charge on <strong style={{ color: brand.gold }}>{firstChargeDate}</strong> (no proration)
          </div>
          <div style={{ fontFamily: fonts.display, fontSize: 16, fontWeight: 700, color: brand.gold }}>
            ${(selectedPlan.amount_cents / 100).toFixed(2)}/mo
          </div>
        </div>
      )}

      {isDeferred && deferredAmountCents != null && deferredChargeDate && (
        <div style={{
          background: brand.surface, border: `1px solid ${brand.goldDeep}`,
          borderRadius: 8, padding: '10px 16px', marginBottom: 20,
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        }}>
          <div style={{ fontSize: 12, color: brand.textMuted }}>
            Full charge on <strong style={{ color: brand.gold }}>{deferredChargeDate}</strong>
          </div>
          <div style={{ fontFamily: fonts.display, fontSize: 16, fontWeight: 700, color: brand.gold }}>
            ${(deferredAmountCents / 100).toFixed(2)}
          </div>
        </div>
      )}

      {isSplit && splitBalance != null && splitDueDate && (
        <div style={{
          background: brand.surface, border: `1px solid ${brand.border}`,
          borderRadius: 8, padding: '10px 16px', marginBottom: 20,
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        }}>
          <div style={{ fontSize: 12, color: brand.textMuted }}>
            Balance due <strong style={{ color: brand.text }}>{splitDueDate}</strong>
          </div>
          <div style={{ fontFamily: fonts.display, fontSize: 16, fontWeight: 700, color: brand.textMuted }}>
            ${(splitBalance / 100).toFixed(2)}
          </div>
        </div>
      )}

      <div style={{ marginBottom: 20 }}>
        <PaymentElement options={{ layout: 'tabs' }} />
      </div>

      {paymentError && (
        <div style={{ padding: '10px 14px', background: brand.dangerBg, borderRadius: 8, color: brand.danger, fontSize: 13, marginBottom: 16 }}>
          {paymentError}
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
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
            : selectedPlan?.plan_type === 'eft'
            ? 'Authorize & Activate'
            : isSplit
            ? `Pay $${(chargeAmount / 100).toFixed(2)} Deposit`
            : 'Pay & Activate'}
        </OButton>
      </div>
    </div>
  );
}

