import { ownerRoute } from '@/lib/owner/scope';
import { agentTarget } from '@/lib/agent/requestScope';
/**
 * POST /api/stripe/connect/start
 *
 * Creates (or reuses) a Stripe Connect Option A embedded connected account
 * (platform-paid fees & losses, no external Stripe dashboard) for a location.
 *
 * Embedded onboarding uses POST /api/stripe/connect/account-session directly.
 * If a caller explicitly passes `{ hosted: true }`, an Account Link URL is
 * also returned for backwards compatibility.
 */
import { type NextRequest, NextResponse } from 'next/server';
import { createHmac } from 'crypto';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import {
  createOptionAConnectedAccount,
  isMissingColumnError,
  STRIPE_CONNECT_API_VERSION,
} from '@/lib/stripe/connectAccount';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STATE_TTL_MS = 30 * 60 * 1000;

function getOrigin(req: NextRequest): string {
  if (process.env.NEXT_PUBLIC_PORTAL_URL) return process.env.NEXT_PUBLIC_PORTAL_URL;
  if (process.env.REPLIT_DEV_DOMAIN) return `https://${process.env.REPLIT_DEV_DOMAIN}`;
  const proto = req.headers.get('x-forwarded-proto') ?? 'https';
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? req.nextUrl.host;
  return `${proto}://${host}`;
}

function b64url(s: string): string {
  return Buffer.from(s).toString('base64url');
}

function signToken(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

function clientErr(status: number, message: string) {
  return NextResponse.json({ error: { message } }, { status });
}

async function onPOST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return clientErr(401, 'Unauthorized');
  const { data: { session } } = await supabase.auth.getSession();

  if (!session) return clientErr(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && !agentTarget(session?.user?.id)) return clientErr(403, 'Forbidden');

  const tenantId = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session);
  if (!tenantId) return clientErr(401, 'No tenant in session');

  const body = await req.json().catch(() => ({})) as {
    location_id?: string;
    hosted?: boolean;
  };
  const locationId = body.location_id as string | undefined;
  if (!locationId) return clientErr(400, 'location_id is required');

  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) return clientErr(500, 'STRIPE_SECRET_KEY is not configured');

  const svc = createServiceClient();
  const { data: location } = await svc
    .from('locations')
    .select('id, name, email, stripe_account_id, stripe_onboarding_status')
    .eq('id', locationId)
    .eq('tenant_id', tenantId)
    .single();

  if (!location) return clientErr(404, 'Location not found or access denied');

  let stripeAccountId = location.stripe_account_id as string | null;

  if (!stripeAccountId) {
    const created = await createOptionAConnectedAccount({
      secretKey,
      tenantId,
      locationId,
      locationName: (location.name as string | null) ?? null,
      ownerEmail: (location.email as string | null) ?? user.email ?? null,
    });
    if (!created.ok) {
      return clientErr(502, created.error);
    }

    stripeAccountId = created.accountId;

    const baseUpdate = {
      stripe_account_id: stripeAccountId,
      stripe_onboarding_status: 'pending',
      updated_at: new Date().toISOString(),
    };
    const resWithMode = await svc
      .from('locations')
      .update({ ...baseUpdate, stripe_account_controller_mode: 'platform_embedded' })
      .eq('id', locationId);
    if (resWithMode.error && isMissingColumnError(resWithMode.error)) {
      await svc.from('locations').update(baseUpdate).eq('id', locationId);
    }
  }

  if (!body.hosted) {
    return NextResponse.json({
      ok: true,
      stripe_account_id: stripeAccountId,
      status: (location.stripe_onboarding_status as string | null) ?? 'pending',
    });
  }

  // Optional hosted Account Link fallback
  const origin = getOrigin(req);
  const basicAuth = Buffer.from(`${secretKey}:`).toString('base64');
  const payload = b64url(JSON.stringify({
    location_id: locationId,
    account_id: stripeAccountId,
    tenant_id: tenantId,
    exp: Date.now() + STATE_TTL_MS,
  }));
  const sig = signToken(payload, secretKey);
  const token = `${payload}.${sig}`;

  const returnUrl = `${origin}/api/stripe/connect/callback?token=${encodeURIComponent(token)}`;
  const refreshUrl = `${origin}/api/stripe/connect/refresh?token=${encodeURIComponent(token)}`;

  const linkRes = await fetch('https://api.stripe.com/v1/account_links', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Stripe-Version': STRIPE_CONNECT_API_VERSION,
    },
    body: new URLSearchParams({
      account: stripeAccountId,
      refresh_url: refreshUrl,
      return_url: returnUrl,
      type: 'account_onboarding',
    }).toString(),
    cache: 'no-store',
  });

  const linkData = await linkRes.json() as { url?: string; error?: { message?: string } };
  if (!linkRes.ok || !linkData.url) {
    const msg = linkData.error?.message ?? 'Failed to create onboarding link';
    return clientErr(502, msg);
  }

  return NextResponse.json({
    ok: true,
    stripe_account_id: stripeAccountId,
    url: linkData.url,
  });
}

export const POST = ownerRoute(onPOST);
