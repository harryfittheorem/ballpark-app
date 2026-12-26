import { ownerRoute } from '@/lib/owner/scope';
/**
 * POST /api/stripe/connect/account-session
 *
 * Creates a short-lived Stripe Connect Account Session client_secret for
 * rendering Embedded Components (onboarding, balances, payouts, account
 * management, documents, and notification banner) inside Owner Payments.
 *
 * If the location has no Stripe connected account yet and mode is 'onboarding',
 * an Option A connected account (platform-paid fees & losses, no external
 * Stripe dashboard) is automatically provisioned first.
 */
import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import {
  createOptionAConnectedAccount,
  createStripeAccountSession,
  isMissingColumnError,
  type AccountSessionMode,
} from '@/lib/stripe/connectAccount';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function err(status: number, message: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

async function onPOST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return err(401, 'Unauthorized');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return err(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin') return err(403, 'Forbidden');

  const tenantId = readTenantId(session);
  if (!tenantId) return err(401, 'No tenant in session');

  const secretKey = process.env.STRIPE_SECRET_KEY;
  const publishableKey =
    process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ??
    process.env.STRIPE_PUBLISHABLE_KEY ??
    process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY ??
    '';

  if (!secretKey || !publishableKey) {
    return err(500, 'Stripe is not configured on this server.');
  }

  const body = (await req.json().catch(() => ({}))) as {
    location_id?: string;
    mode?: AccountSessionMode;
  };

  const locationId = body.location_id?.trim();
  if (!locationId) return err(400, 'location_id is required');

  const mode: AccountSessionMode = body.mode === 'dashboard' ? 'dashboard' : 'onboarding';

  const svc = createServiceClient();
  const { data: location } = await svc
    .from('locations')
    .select('id, name, email, stripe_account_id, stripe_onboarding_status')
    .eq('id', locationId)
    .eq('tenant_id', tenantId)
    .single();

  if (!location) return err(404, 'Location not found or access denied');

  let stripeAccountId = (location.stripe_account_id as string | null) ?? null;

  if (!stripeAccountId) {
    if (mode !== 'onboarding') {
      return err(400, 'This location does not have a Stripe account yet. Complete onboarding first.');
    }

    const created = await createOptionAConnectedAccount({
      secretKey,
      tenantId,
      locationId,
      locationName: (location.name as string | null) ?? null,
      ownerEmail: (location.email as string | null) ?? user.email ?? null,
    });
    if (!created.ok) {
      return err(502, created.error);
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

  const accountSession = await createStripeAccountSession({
    secretKey,
    stripeAccountId,
    mode,
  });

  if (!accountSession.ok) {
    return err(accountSession.status, accountSession.error);
  }

  return NextResponse.json({
    ok: true,
    client_secret: accountSession.clientSecret,
    stripe_account_id: stripeAccountId,
    publishable_key: publishableKey,
    legacy_fallback: Boolean(accountSession.legacyFallback),
  });
}

export const POST = ownerRoute(onPOST);
