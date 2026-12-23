import { useStripe } from '@stripe/stripe-react-native';
import * as Linking from 'expo-linking';
import { useEffect, useRef } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import type { SignupPaymentIntent } from '@/owner/signupPayment';
import { errorMessage } from '@/utils/error';

export function SignupPaymentSheet({
  intent,
  onSuccess,
  onCancel,
  onFailure,
}: {
  intent: SignupPaymentIntent;
  onSuccess: () => void;
  onCancel: () => void;
  onFailure: (message: string) => void;
}) {
  const { initPaymentSheet, presentPaymentSheet, handleURLCallback } = useStripe();

  useEffect(() => {
    const subscription = Linking.addEventListener('url', ({ url }) => { void handleURLCallback(url); });
    void Linking.getInitialURL().then((url) => { if (url) void handleURLCallback(url); });
    return () => subscription.remove();
  }, [handleURLCallback]);

  // The parent re-creates these on every state change. Holding them in a ref
  // keeps the card sheet from being opened a second time mid-payment.
  const handlers = useRef({ onSuccess, onCancel, onFailure });
  handlers.current = { onSuccess, onCancel, onFailure };

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        if (intent.payment_confirmed) {
          handlers.current.onSuccess();
          return;
        }
        const params = intent.intent_type === 'setup'
          ? { setupIntentClientSecret: intent.client_secret }
          : { paymentIntentClientSecret: intent.client_secret };
        const { error: initError } = await initPaymentSheet({
          ...params,
          merchantDisplayName: 'Clubhouse',
          allowsDelayedPaymentMethods: false,
          returnURL: 'ballpark://stripe-redirect',
        });
        if (initError) throw new Error(initError.message);
        if (!active) return;
        const { error } = await presentPaymentSheet();
        if (!active) return;
        if (error?.code === 'Canceled') handlers.current.onCancel();
        else if (error) handlers.current.onFailure(error.message);
        else handlers.current.onSuccess();
      } catch (error) {
        if (active) handlers.current.onFailure(errorMessage(error));
      }
    })();
    return () => { active = false; };
  }, [handleURLCallback, initPaymentSheet, intent, presentPaymentSheet]);

  return (
    <View testID="signup-payment-sheet" style={{ paddingVertical: 16, alignItems: 'center', gap: 8 }}>
      <ActivityIndicator />
      <Text>Opening secure card entry…</Text>
    </View>
  );
}
