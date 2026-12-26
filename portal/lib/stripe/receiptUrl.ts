/**
 * Finds the Stripe-hosted receipt for a payment. Destination charges live on the
 * platform account and older direct charges on a connected account, so both are
 * tried. GET requests only.
 */
type StripeObject = {
  status?: string;
  hosted_invoice_url?: string | null;
  latest_charge?: { paid?: boolean; receipt_url?: string | null } | string | null;
};

export async function findReceiptUrl(
  payment: { stripe_invoice_id: string | null; stripe_payment_intent_id: string | null },
  connectedAccounts: (string | null | undefined)[],
  secretKey: string,
  fetcher: typeof fetch = fetch,
): Promise<string | null> {
  const accounts = [null, ...new Set(connectedAccounts.filter((a): a is string => Boolean(a)))];

  const get = async (path: string): Promise<StripeObject | null> => {
    for (const account of accounts) {
      const res = await fetcher(`https://api.stripe.com/v1/${path}`, {
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Stripe-Version': '2024-06-20',
          ...(account ? { 'Stripe-Account': account } : {}),
        },
        cache: 'no-store',
      });
      if (res.ok) return (await res.json()) as StripeObject;
      // Not on this account: try the next one. Anything else is a real failure.
      if (res.status !== 404 && res.status !== 403) throw new Error(`Stripe error ${res.status}`);
    }
    return null;
  };

  if (payment.stripe_payment_intent_id) {
    const intent = await get(`payment_intents/${encodeURIComponent(payment.stripe_payment_intent_id)}?expand[]=latest_charge`);
    const charge = intent?.latest_charge;
    if (charge && typeof charge === 'object' && charge.paid && charge.receipt_url) return charge.receipt_url;
  }
  if (payment.stripe_invoice_id) {
    const invoice = await get(`invoices/${encodeURIComponent(payment.stripe_invoice_id)}`);
    // An unpaid invoice page offers payment, so only paid invoices are opened.
    if (invoice?.status === 'paid' && invoice.hosted_invoice_url) return invoice.hosted_invoice_url;
  }
  return null;
}
