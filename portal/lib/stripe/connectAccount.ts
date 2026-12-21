/**
 * Shared Stripe Connect Option A account creation and Account Session helpers
 * for Embedded Clubhouse Payments.
 *
 * Option A configuration:
 *   - controller[fees][payer] = application (platform pays Stripe fees)
 *   - controller[losses][payments] = application (platform handles negative balances)
 *   - controller[stripe_dashboard][type] = none (no external Stripe Dashboard)
 *   - controller[requirement_collection] = stripe (embedded KYC & compliance)
 *   - capabilities: card_payments + transfers requested
 */

export const STRIPE_CONNECT_API_VERSION = '2024-06-20';

export function buildOptionAAccountParams(opts: {
  tenantId: string;
  locationId: string;
  locationName?: string | null;
  ownerEmail?: string | null;
}): URLSearchParams {
  const params = new URLSearchParams({
    country: 'US',
    'capabilities[card_payments][requested]': 'true',
    'capabilities[transfers][requested]': 'true',
    'controller[fees][payer]': 'application',
    'controller[losses][payments]': 'application',
    'controller[stripe_dashboard][type]': 'none',
    'controller[requirement_collection]': 'stripe',
    'metadata[tenant_id]': opts.tenantId,
    'metadata[location_id]': opts.locationId,
    'metadata[controller_mode]': 'platform_embedded',
  });

  const cleanName = opts.locationName?.trim();
  if (cleanName) {
    params.set('business_profile[name]', cleanName);
  }
  const cleanEmail = opts.ownerEmail?.trim();
  if (cleanEmail) {
    params.set('email', cleanEmail);
  }

  return params;
}

export async function createOptionAConnectedAccount(opts: {
  secretKey: string;
  tenantId: string;
  locationId: string;
  locationName?: string | null;
  ownerEmail?: string | null;
  idempotencyKey?: string;
}): Promise<{ ok: true; accountId: string } | { ok: false; error: string }> {
  const basicAuth = Buffer.from(`${opts.secretKey}:`).toString('base64');
  const params = buildOptionAAccountParams(opts);

  const res = await fetch('https://api.stripe.com/v1/accounts', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Stripe-Version': STRIPE_CONNECT_API_VERSION,
      'Idempotency-Key': opts.idempotencyKey ?? `location-connect-embedded:${opts.tenantId}:${opts.locationId}`,
    },
    body: params.toString(),
    cache: 'no-store',
  });

  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string };
  };

  if (!res.ok || !data.id) {
    return {
      ok: false,
      error: data.error?.message ?? `Failed to create Stripe connected account (${res.status})`,
    };
  }

  return { ok: true, accountId: data.id };
}

export type AccountSessionMode = 'onboarding' | 'dashboard';

export function buildAccountSessionParams(
  stripeAccountId: string,
  mode: AccountSessionMode,
  includeAccountManagement = true,
): URLSearchParams {
  const params = new URLSearchParams({
    account: stripeAccountId,
    'components[account_onboarding][enabled]': 'true',
    'components[account_onboarding][features][external_account_collection]': 'true',
    'components[notification_banner][enabled]': 'true',
    'components[notification_banner][features][external_account_collection]': 'true',
  });

  if (mode === 'dashboard') {
    params.set('components[balances][enabled]', 'true');
    params.set('components[balances][features][instant_payouts]', 'false');
    params.set('components[balances][features][standard_payouts]', 'true');
    params.set('components[balances][features][edit_payout_schedule]', 'true');

    params.set('components[payouts][enabled]', 'true');
    params.set('components[payouts][features][instant_payouts]', 'false');
    params.set('components[payouts][features][standard_payouts]', 'true');
    params.set('components[payouts][features][edit_payout_schedule]', 'true');

    params.set('components[documents][enabled]', 'true');

    if (includeAccountManagement) {
      params.set('components[account_management][enabled]', 'true');
      params.set('components[account_management][features][external_account_collection]', 'true');
    }
  }

  return params;
}

export async function createStripeAccountSession(opts: {
  secretKey: string;
  stripeAccountId: string;
  mode: AccountSessionMode;
}): Promise<{ ok: true; clientSecret: string; legacyFallback?: boolean } | { ok: false; error: string; status: number }> {
  const basicAuth = Buffer.from(`${opts.secretKey}:`).toString('base64');
  const headers = {
    Authorization: `Basic ${basicAuth}`,
    'Content-Type': 'application/x-www-form-urlencoded',
    'Stripe-Version': STRIPE_CONNECT_API_VERSION,
  };

  const attempt = async (includeAccountManagement: boolean) => {
    const res = await fetch('https://api.stripe.com/v1/account_sessions', {
      method: 'POST',
      headers,
      body: buildAccountSessionParams(opts.stripeAccountId, opts.mode, includeAccountManagement).toString(),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => ({}))) as {
      client_secret?: string;
      error?: { message?: string; code?: string };
    };
    return { ok: res.ok, status: res.status, data };
  };

  const first = await attempt(true);
  if (first.ok && first.data.client_secret) {
    return { ok: true, clientSecret: first.data.client_secret };
  }

  // Legacy Express accounts do not support `account_management` embedded component.
  if (opts.mode === 'dashboard' && first.status === 400) {
    const fallback = await attempt(false);
    if (fallback.ok && fallback.data.client_secret) {
      return { ok: true, clientSecret: fallback.data.client_secret, legacyFallback: true };
    }
  }

  return {
    ok: false,
    error: first.data.error?.message ?? 'Failed to create Stripe Account Session',
    status: first.status >= 400 && first.status < 500 ? first.status : 502,
  };
}

/**
 * Helper to detect missing-column errors from PostgREST / Postgres so code
 * degrades gracefully if a new column has not yet been applied in a DB.
 */
export function isMissingColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === 'PGRST204' || error.code === '42703') return true;
  const msg = error.message ?? '';
  return /Could not find the '.*' column|column .* does not exist/i.test(msg);
}
