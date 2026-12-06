// =============================================================================
// supabase/functions/stripe-setup-intent/index.ts
// =============================================================================
// Task #189 — Stripe Connect Phase 3: Payment method capture for subscriptions
//
// Auth model: Standard Supabase JWT required (parent role).
//
// Deploy with:
//   npx supabase functions deploy stripe-setup-intent
//
// Required Supabase secrets:
//   STRIPE_SECRET_KEY              (sk_live_... or sk_test_...)
//   SUPABASE_URL                   (auto-injected)
//   SUPABASE_SERVICE_ROLE_KEY      (auto-injected)
//
// Request body (JSON):
//   {} (empty — family derived from JWT)
//
// Returns:
//   { setup_intent_client_secret, customer_id, ephemeral_key_secret }
//
// Design notes:
//   - Creates or reuses a Stripe Customer on the location's connected account.
//     Customer ID is stored in families.stripe_customer_id for reuse.
//   - Returns a SetupIntent client secret + ephemeral key so the mobile client
//     can present stripe-react-native's initPaymentSheet to save the card.
//   - The saved payment method is then usable by stripe-create-subscription.
// =============================================================================

import { createClient } from 'npm:@supabase/supabase-js@2';
import { familyMerchant, provider, ready } from '../_shared/billing-safety.ts';

const STRIPE_API_VERSION = '2024-06-20';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

function encodeFormBody(obj: Record<string, unknown>, prefix = ''): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      for (const item of v) {
        parts.push(`${encodeURIComponent(key)}[]=${encodeURIComponent(String(item))}`);
      }
    } else if (typeof v === 'object') {
      const nested = encodeFormBody(v as Record<string, unknown>, key);
      if (nested) parts.push(nested);
    } else {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
    }
  }
  return parts.join('&');
}

async function stripePost(
  path: string,
  secretKey: string,
  body: Record<string, unknown>,
  stripeAccountId?: string,
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = {
    'Authorization': `Bearer ${secretKey}`,
    'Content-Type': 'application/x-www-form-urlencoded',
    'Stripe-Version': STRIPE_API_VERSION,
  };
  if (stripeAccountId) headers['Stripe-Account'] = stripeAccountId;

  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers,
    body: encodeFormBody(body),
  });

  const text = await res.text();
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`Stripe returned non-JSON (${res.status}): ${text.slice(0, 200)}`);
  }
  if (!res.ok) {
    const err = data.error as { message?: string } | undefined;
    throw new Error(err?.message ?? `Stripe error ${res.status}`);
  }
  return data;
}

async function stripeGet(
  path: string,
  secretKey: string,
  stripeAccountId?: string,
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = {
    'Authorization': `Bearer ${secretKey}`,
    'Stripe-Version': STRIPE_API_VERSION,
  };
  if (stripeAccountId) headers['Stripe-Account'] = stripeAccountId;

  const res = await fetch(`https://api.stripe.com/v1/${path}`, { method: 'GET', headers });
  const text = await res.text();
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`Stripe returned non-JSON (${res.status}): ${text.slice(0, 200)}`);
  }
  if (!res.ok) {
    const err = data.error as { message?: string } | undefined;
    throw new Error(err?.message ?? `Stripe error ${res.status}`);
  }
  return data;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      },
    });
  }

  try {
    return await handleRequest(req);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[stripe-setup-intent] unhandled error:', msg);
    return json({ error: { code: 'internal_error', message: msg } }, 500);
  }
});

async function handleRequest(req: Request): Promise<Response> {
  if (req.method !== 'POST') {
    return json({ error: { code: 'method_not_allowed', message: 'POST only' } }, 405);
  }

  const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
  if (!stripeKey) {
    return json({ error: { code: 'config_error', message: 'Stripe not configured' } }, 500);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;

  // Verify caller JWT
  const authHeader = req.headers.get('Authorization') ?? '';
  const callerToken = authHeader.replace(/^Bearer\s+/i, '');
  if (!callerToken) {
    return json({ error: { code: 'unauthorized', message: 'Missing Authorization header' } }, 401);
  }

  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${callerToken}` } },
  });
  const { data: { user }, error: authErr } = await callerClient.auth.getUser();
  if (authErr || !user) {
    return json({ error: { code: 'unauthorized', message: 'Invalid token' } }, 401);
  }

  const supabase = createClient(supabaseUrl, serviceKey);

  // Look up the family + location
  const { data: family, error: famErr } = await supabase
    .from('families')
    .select('id, parent_first_name, parent_last_name, parent_email, stripe_connected_customer_id, stripe_customer_id, primary_location_id')
    .eq('parent_user_id', user.id)
    .single();

  if (famErr || !family) {
    console.error('[stripe-setup-intent] family lookup failed:', famErr?.message, 'user_id:', user.id);
    return json({ error: { code: 'family_not_found', message: 'Family record not found' } }, 404);
  }

  if (Deno.env.get('BILLING_SAFETY_ENABLED') === 'true') {
    const a = await familyMerchant(supabase, family.id);
    await ready(provider(stripeKey), a.stripe_account_id);
    const ephemeral = await stripePost('ephemeral_keys', stripeKey, { customer: a.stripe_customer_id }, a.stripe_account_id);
    const setup = await stripePost('setup_intents', stripeKey, {
      customer: a.stripe_customer_id, payment_method_types: ['card'], usage: 'off_session',
      metadata: { family_id: family.id, tenant_id: a.tenant_id },
    }, a.stripe_account_id);
    return json({ setup_intent_client_secret: setup.client_secret, customer_id: a.stripe_customer_id,
      ephemeral_key_secret: ephemeral.secret, stripe_account_id: a.stripe_account_id });
  }

  const { data: location } = await supabase
    .from('locations')
    .select('id, stripe_account_id, stripe_onboarding_status')
    .eq('id', family.primary_location_id)
    .single();

  // No environment may silently store a membership card on the platform.
  const useConnected = !!(
    location?.stripe_account_id &&
    location?.stripe_onboarding_status === 'connected'
  );
  const connectedAccountId: string | undefined = useConnected
    ? (location!.stripe_account_id as string)
    : undefined;
  if (!connectedAccountId) return json({ error: { code: 'merchant_unavailable', message: 'Location merchant is unavailable. No card was saved.' } }, 409);

  // Pick the right stored customer ID column
  const familyAny = family as unknown as Record<string, unknown>;
  let customerId: string | null = useConnected
    ? (familyAny.stripe_connected_customer_id as string | null ?? null)
    : (familyAny.stripe_customer_id as string | null ?? null);

  if (customerId) {
    // Verify the customer still exists on the target account
    try {
      await stripeGet(`customers/${customerId}`, stripeKey, connectedAccountId);
    } catch {
      customerId = null; // Customer doesn't exist, create fresh
    }
  }

  if (!customerId) {
    const parentName = [family.parent_first_name, family.parent_last_name].filter(Boolean).join(' ');
    const customer = await stripePost('customers', stripeKey, {
      name: parentName || undefined,
      email: family.parent_email || undefined,
      metadata: { family_id: family.id },
    }, connectedAccountId);

    customerId = customer.id as string;

    // Persist to the appropriate column
    const col = useConnected ? 'stripe_connected_customer_id' : 'stripe_customer_id';
    await supabase
      .from('families')
      .update({ [col]: customerId, updated_at: new Date().toISOString() })
      .eq('id', family.id);
  }

  // Create ephemeral key for the payment sheet
  const ephemeralKey = await stripePost('ephemeral_keys', stripeKey, {
    customer: customerId,
  }, connectedAccountId);

  // Create SetupIntent
  const setupIntent = await stripePost('setup_intents', stripeKey, {
    customer: customerId,
    payment_method_types: ['card'],
    usage: 'off_session',
    metadata: { family_id: family.id },
  }, connectedAccountId);

  console.log(`[stripe-setup-intent] family=${family.id} customer=${customerId} si=${setupIntent.id} connected=${useConnected}`);

  return json({
    setup_intent_client_secret: setupIntent.client_secret,
    customer_id: customerId,
    ephemeral_key_secret: (ephemeralKey.secret as string),
    stripe_account_id: connectedAccountId ?? null,
  });
}
