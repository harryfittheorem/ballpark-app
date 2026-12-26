/**
 * Where a family's saved card lives in Stripe.
 *
 * Newer cards sit on the platform account (destination charges). Older ones sit
 * on the location's connected account and can only be charged there, so the
 * account has to be looked up before a payment is created.
 */
export type StripeGet = (
  path: string,
  stripeAccount?: string,
) => Promise<{ ok: boolean; status: number; data: Record<string, unknown> }>;

export type SavedCard = { customerId: string; paymentMethodId: string; scope: 'platform' | 'connected' };

type Customer = {
  deleted?: boolean;
  default_source?: string | null;
  invoice_settings?: { default_payment_method?: string | null };
};

/** A customer that does not exist on this account is skipped; other failures must not be. */
async function findCustomer(get: StripeGet, id: string, account?: string): Promise<Customer | null> {
  const res = await get(`customers/${encodeURIComponent(id)}`, account);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Could not check the saved card with Stripe. Nothing was charged.');
  return (res.data as Customer).deleted ? null : (res.data as Customer);
}

/** The first candidate that exists on the platform account, for attaching a new-card payment. */
export async function platformCustomerId(get: StripeGet, candidates: Array<string | null>): Promise<string | null> {
  for (const id of candidates) {
    if (id && await findCustomer(get, id)) return id;
  }
  return null;
}

export async function findSavedCard(
  get: StripeGet,
  candidates: Array<string | null>,
  connectedAccountId: string,
): Promise<SavedCard | null> {
  for (const customerId of new Set(candidates.filter((id): id is string => Boolean(id)))) {
    for (const scope of ['platform', 'connected'] as const) {
      const account = scope === 'connected' ? connectedAccountId : undefined;
      const customer = await findCustomer(get, customerId, account);
      if (!customer) continue;
      let paymentMethodId = customer.invoice_settings?.default_payment_method ?? customer.default_source ?? null;
      if (!paymentMethodId) {
        const list = await get(`payment_methods?customer=${encodeURIComponent(customerId)}&type=card&limit=1`, account);
        paymentMethodId = (list.data.data as Array<{ id?: string }> | undefined)?.[0]?.id ?? null;
      }
      if (paymentMethodId) return { customerId, paymentMethodId, scope };
    }
  }
  return null;
}
