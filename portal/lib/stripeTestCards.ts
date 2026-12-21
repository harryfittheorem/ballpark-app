/** Public Stripe test payment methods. Live keys never use this map. */
export const STRIPE_TEST_PAYMENT_METHODS: Record<string, string> = {
  '4242424242424242': 'pm_card_visa',
  '4000056655665556': 'pm_card_visa_debit',
  '5555555555554444': 'pm_card_mastercard',
  '5200828282828210': 'pm_card_mastercard_debit',
  '378282246310005': 'pm_card_amex',
  '6011111111111117': 'pm_card_discover',
  '4000000000000002': 'pm_card_chargeDeclined',
  '4000000000009995': 'pm_card_chargeDeclinedInsufficientFunds',
  '4000000000009987': 'pm_card_chargeDeclinedLostCard',
  '4000000000000069': 'pm_card_chargeDeclinedExpiredCard',
  '4000000000000127': 'pm_card_chargeDeclinedIncorrectCvc',
};

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

export function stripeTestPaymentMethod(pan: string): string | null {
  return STRIPE_TEST_PAYMENT_METHODS[digitsOnly(pan)] ?? null;
}

export function stripeKeyIsTest(secret: string | undefined): boolean {
  return Boolean(secret && (secret.startsWith('sk_test_') || secret.startsWith('rk_test_')));
}
