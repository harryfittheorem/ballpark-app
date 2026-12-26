'use client';

/**
 * The Add / Update card dialog body. Split from the member page so Stripe only
 * downloads when staff open it. The card number goes from Stripe's own field
 * straight to Stripe; this app only ever sees the resulting SetupIntent id.
 */
import { useEffect, useState } from 'react';
import type { Stripe } from '@stripe/stripe-js';
import { loadStripe } from '@stripe/stripe-js/pure';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { OButton } from '@/components/owner/ui';
import { brand, resolveColor } from '@/lib/ownerBrandTokens';

const KEPT = 'The old card is still in use.';

type Props = { membershipId: string; hasCard: boolean; onSaved: () => void; onClose: () => void; onBusy: (busy: boolean) => void };

const alert = (message: string) => (
  <div role="alert" style={{ padding: '10px 14px', background: brand.dangerBg, color: brand.danger, borderRadius: 8, fontSize: 13, marginBottom: 14 }}>
    {message}
  </div>
);

export default function MemberCardForm(props: Props) {
  const [intent, setIntent] = useState<{ clientSecret: string; stripe: Promise<Stripe | null> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setIntent(null);
    setError(null);
    (async () => {
      try {
        const res = await fetch(`/api/owner/memberships/${props.membershipId}/card`, { method: 'POST' });
        const data = await res.json() as { ok?: boolean; error?: string; client_secret?: string; stripe_account?: string | null; publishable_key?: string };
        if (!current) return;
        if (!res.ok || !data.client_secret || !data.publishable_key) {
          setError(data.error ?? 'Could not open the card form. Please try again.');
          return;
        }
        setIntent({
          clientSecret: data.client_secret,
          stripe: loadStripe(data.publishable_key, data.stripe_account ? { stripeAccount: data.stripe_account } : undefined),
        });
      } catch {
        if (current) setError('Could not open the card form. Check your connection and try again.');
      }
    })();
    return () => { current = false; };
  }, [props.membershipId, attempt]);

  return (
    <div>
      <p style={{ fontSize: 13, color: brand.textMuted, margin: '0 0 16px', lineHeight: 1.5 }}>
        This card applies to the whole family, including siblings&rsquo; memberships. Future renewals and scheduled
        charges will use it. Saving it does not charge anything.
      </p>
      {error && alert(error)}
      {intent ? (
        <Elements
          key={intent.clientSecret}
          stripe={intent.stripe}
          options={{
            clientSecret: intent.clientSecret,
            appearance: {
              theme: 'stripe',
              variables: {
                colorPrimary: resolveColor(brand.gold),
                colorBackground: resolveColor(brand.surface),
                colorText: resolveColor(brand.text),
                colorDanger: resolveColor(brand.danger),
              },
            },
          }}
        >
          <CardFields {...props} onStartOver={() => setAttempt((n) => n + 1)} />
        </Elements>
      ) : (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span role="status" style={{ fontSize: 13, color: brand.textMuted }}>{error ? '' : 'Loading Stripe’s secure form…'}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <OButton variant="secondary" onClick={props.onClose}>Cancel</OButton>
            {error && <OButton variant="gold" onClick={() => setAttempt((n) => n + 1)}>Try again</OButton>}
          </div>
        </div>
      )}
    </div>
  );
}

function CardFields({ membershipId, hasCard, onSaved, onClose, onBusy, onStartOver }: Props & { onStartOver: () => void }) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Set once Stripe accepts the card, so a retry only repeats the save. */
  const [setupIntentId, setSetupIntentId] = useState<string | null>(null);

  const save = async () => {
    if (!stripe || !elements || busy) return;
    setBusy(true);
    onBusy(true);
    setError(null);
    let accepted = setupIntentId;
    try {
      if (!accepted) {
        const result = await stripe.confirmSetup({ elements, confirmParams: { return_url: window.location.href }, redirect: 'if_required' });
        if (result.error || result.setupIntent?.status !== 'succeeded') {
          const reason = result.error?.message ?? 'The card was not confirmed.';
          setError(hasCard ? `${reason} ${KEPT}` : `${reason} No card was saved.`);
          return;
        }
        accepted = result.setupIntent.id;
        setSetupIntentId(accepted);
      }
      const res = await fetch(`/api/owner/memberships/${membershipId}/card`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setup_intent_id: accepted }),
      });
      const data = await res.json() as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error ?? 'The card was not fully saved. Please save it again.');
        // This confirmation can no longer be used; ask for the card again.
        if (res.status === 422) onStartOver();
        return;
      }
      onSaved();
    } catch {
      setError(accepted
        ? 'We lost the connection before the save finished. Please save again.'
        : `We could not reach Stripe. ${hasCard ? KEPT : 'No card was saved.'}`);
    } finally {
      setBusy(false);
      onBusy(false);
    }
  };

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <PaymentElement options={{ layout: 'tabs', wallets: { applePay: 'never', googlePay: 'never', link: 'never' } }} />
      </div>
      {error && alert(error)}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <OButton variant="secondary" onClick={onClose} disabled={busy}>Cancel</OButton>
        <OButton variant="gold" onClick={save} disabled={!stripe || !elements || busy}>
          {busy ? 'Saving…' : setupIntentId ? 'Save again' : 'Save card'}
        </OButton>
      </div>
    </div>
  );
}
