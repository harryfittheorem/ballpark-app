import { useStripe } from '@stripe/stripe-react-native';
import * as Linking from 'expo-linking';
import { useEffect } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { errorMessage } from '@/utils/error';

export interface PosPaymentIntent {
  client_secret: string;
  order_id: string;
  payment_intent_id: string;
  total_cents: number;
}

export function PosPaymentSheet({
  intent,
  onSuccess,
  onCancel,
  onFailure,
}: {
  intent: PosPaymentIntent;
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

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { error: initError } = await initPaymentSheet({
          paymentIntentClientSecret: intent.client_secret,
          merchantDisplayName: 'Clubhouse',
          allowsDelayedPaymentMethods: false,
          returnURL: 'ballpark://stripe-redirect',
        });
        if (initError) throw new Error(initError.message);
        if (!active) return;
        const { error } = await presentPaymentSheet();
        if (!active) return;
        if (error?.code === 'Canceled') onCancel();
        else if (error) onFailure(error.message);
        else onSuccess();
      } catch (error) {
        if (active) onFailure(errorMessage(error));
      }
    })();
    return () => { active = false; };
  }, [handleURLCallback, initPaymentSheet, intent, onCancel, onFailure, onSuccess, presentPaymentSheet]);

  return (
    <View testID="pos-payment-sheet" style={{ paddingVertical: 16, alignItems: 'center', gap: 8 }}>
      <ActivityIndicator />
      <Text>Opening secure card entry…</Text>
    </View>
  );
}
