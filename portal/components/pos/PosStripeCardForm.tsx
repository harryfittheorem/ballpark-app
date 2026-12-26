'use client';

import { useState } from 'react';
import type { Stripe, Appearance } from '@stripe/stripe-js';
import { Elements, PaymentElement, useStripe, useElements } from '@stripe/react-stripe-js';
import { CreditCard, ArrowLeft } from 'lucide-react';
import { brand } from '@/lib/ownerBrandTokens';
import { OButton } from '@/components/owner/ui';
import { formatUsd } from '@/lib/pos/calculations';
import type { SaleSummary } from '@/lib/pos/sale';

type CardFormInnerProps = {
  orderId: string;
  totalCents: number;
  onCompleted: (result: {
    orderId: string;
    paymentIntentId: string;
    cardBrand: string | null;
    cardLast4: string | null;
    receiptSent: boolean;
    totalCents: number;
    sale: SaleSummary | null;
  }) => void;
  onCancel: () => void;
};

export function PosStripeCardForm({
  stripe,
  clientSecret,
  appearance,
  ...props
}: CardFormInnerProps & {
  stripe: Promise<Stripe | null>;
  clientSecret: string;
  appearance: Appearance;
}) {
  return (
    <Elements stripe={stripe} options={{ clientSecret, appearance }}>
      <CardFormInner {...props} />
    </Elements>
  );
}

function CardFormInner({ orderId, totalCents, onCompleted, onCancel }: CardFormInnerProps) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements || submitting) return;
    setSubmitting(true);
    setError(null);

    try {
      const { error: submitErr } = await elements.submit();
      if (submitErr) {
        setError(submitErr.message ?? 'Please check the card details.');
        setSubmitting(false);
        return;
      }

      const { error: confirmErr, paymentIntent } = await stripe.confirmPayment({
        elements,
        confirmParams: { return_url: window.location.href },
        redirect: 'if_required',
      });

      if (confirmErr) {
        setError(confirmErr.message ?? 'Card payment failed.');
        setSubmitting(false);
        return;
      }

      if (!paymentIntent?.id || paymentIntent.status !== 'succeeded') {
        setError(`Payment did not complete (${paymentIntent?.status ?? 'unknown'}).`);
        setSubmitting(false);
        return;
      }

      const confirmRes = await fetch('/api/owner/pos/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: orderId,
          payment_intent_id: paymentIntent.id,
        }),
      });
      const confirmJson = (await confirmRes.json()) as {
        ok?: boolean;
        error?: string;
        order_id?: string;
        payment_intent_id?: string;
        card_brand?: string | null;
        card_last4?: string | null;
        receipt_sent?: boolean;
        total_cents?: number;
        sale?: SaleSummary;
      };

      if (!confirmRes.ok || !confirmJson.ok) {
        setError(confirmJson.error ?? 'Charge succeeded on Stripe, but order recording failed.');
        setSubmitting(false);
        return;
      }

      onCompleted({
        orderId: confirmJson.order_id ?? orderId,
        paymentIntentId: confirmJson.payment_intent_id ?? paymentIntent.id,
        cardBrand: confirmJson.card_brand ?? null,
        cardLast4: confirmJson.card_last4 ?? null,
        receiptSent: Boolean(confirmJson.receipt_sent),
        totalCents: confirmJson.total_cents ?? totalCents,
        sale: confirmJson.sale ?? null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unexpected payment error');
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div
        style={{
          padding: 14,
          borderRadius: 8,
          background: brand.surfaceAlt,
          border: `1px solid ${brand.border}`,
        }}
      >
        <PaymentElement options={{ layout: 'tabs' }} />
      </div>

      {error && (
        <div
          role="alert"
          style={{
            padding: '10px 12px',
            borderRadius: 8,
            background: brand.dangerBg,
            border: `1px solid ${brand.danger}`,
            color: brand.danger,
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          {error}
        </div>
      )}

      <div style={{ display: 'flex', gap: 10 }}>
        <OButton
          type="button"
          variant="secondary"
          icon={ArrowLeft}
          onClick={onCancel}
          disabled={submitting}
        >
          Back
        </OButton>
        <OButton
          type="submit"
          variant="gold"
          icon={CreditCard}
          loading={submitting}
          disabled={!stripe || submitting}
          style={{ flex: 1, justifyContent: 'center' }}
        >
          {submitting ? 'Processing…' : `Charge ${formatUsd(totalCents)}`}
        </OButton>
      </div>
    </form>
  );
}
