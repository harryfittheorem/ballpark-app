/**
 * Stable payment_events.id for a subscription invoice's paid row. The mobile
 * enrollment route and stripe-webhook both record the first invoice; sharing
 * the primary key means a concurrent insert cannot create a second receipt.
 */
export async function invoicePaymentEventId(invoiceId: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`invoice-paid:${invoiceId}`));
  const hex = Array.from(new Uint8Array(digest).slice(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`;
}
