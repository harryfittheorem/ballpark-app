import type { ReactNode } from 'react';

/** Stands in for the native card sheet. A scenario decides how it ends. */
declare global {
  interface Window { __sheet?: 'success' | 'cancel' | 'fail'; __sheetOpened?: number }
}

const present = async () => {
  window.__sheetOpened = (window.__sheetOpened ?? 0) + 1;
  if (window.__sheet === 'cancel') return { error: { code: 'Canceled', message: 'Canceled' } };
  if (window.__sheet === 'fail') return { error: { code: 'Failed', message: 'Your card was declined.' } };
  return {};
};
const api = {
  initPaymentSheet: async () => ({}),
  presentPaymentSheet: present,
  handleURLCallback: async () => false,
  handleNextAction: async () => ({}),
  handleNextActionForSetup: async () => ({}),
};

export const useStripe = () => api;
export function StripeProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
