/**
 * GET / POST / DELETE /api/hq/royalties/franchisor-account
 *
 * Manages the Franchisor (Infinite Hitting HQ) receiving Stripe account for
 * monthly royalty payouts, default royalty rate (6%), and notification email.
 *
 * Security: HQ super-admin only (JWT claim + super_admins DB row).
 */
import { type NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { assertHQSuperAdmin } from '@/lib/royalties/auth';
import {
  DEFAULT_ROYALTY_RATE,
  HQ_PRIMARY_TENANT_ID,
  STRIPE_ROYALTY_API_VERSION,
  deriveFranchisorAccountStatus,
} from '@/lib/royalties/calculations';
import { getFranchisorRoyaltyConfig } from '@/lib/royalties/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type StripeAccountShape = {
  id: string;
  payouts_enabled?: boolean;
  charges_enabled?: boolean;
  capabilities?: { transfers?: string; card_payments?: string };
  business_profile?: { name?: string };
  settings?: { dashboard?: { display_name?: string } };
  email?: string;
  requirements?: { disabled_reason?: string | null };
  error?: { message?: string; code?: string };
};

async function fetchStripeAccount(
  secretKey: string,
  accountId: string,
): Promise<{ ok: true; account: StripeAccountShape } | { ok: false; error: string; status: number }> {
  const basicAuth = Buffer.from(`${secretKey}:`).toString('base64');
  const res = await fetch(`https://api.stripe.com/v1/accounts/${encodeURIComponent(accountId)}`, {
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Stripe-Version': STRIPE_ROYALTY_API_VERSION,
    },
    cache: 'no-store',
  });
  const data = (await res.json().catch(() => ({}))) as StripeAccountShape;
  if (!res.ok || !data.id) {
    return {
      ok: false,
      error: data.error?.message ?? `Unable to retrieve Stripe account ${accountId}`,
      status: res.status === 404 ? 404 : 502,
    };
  }
  return { ok: true, account: data };
}

function resolvePortalOrigin(req: NextRequest): string {
  const envOrigin = process.env.NEXT_PUBLIC_PORTAL_URL?.trim();
  if (envOrigin && /^https?:\/\//i.test(envOrigin)) {
    return envOrigin.replace(/\/+$/, '');
  }
  const proto = req.headers.get('x-forwarded-proto') ?? 'https';
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? 'localhost:5000';
  return `${proto}://${host}`;
}

export async function GET() {
  const admin = await assertHQSuperAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const service = createServiceClient();
  const { config, schemaReady } = await getFranchisorRoyaltyConfig(service);
  return NextResponse.json({ ok: true, schemaReady, config });
}

export async function POST(req: NextRequest) {
  const admin = await assertHQSuperAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as {
    action?: 'create_and_onboard' | 'link_existing' | 'sync' | 'update_config';
    stripeAccountId?: string;
    accountName?: string;
    notificationEmail?: string | null;
    defaultRoyaltyRate?: number;
  };

  const service = createServiceClient();
  const nowIso = new Date().toISOString();

  if (body.action === 'update_config') {
    const rate =
      body.defaultRoyaltyRate !== undefined ? Number(body.defaultRoyaltyRate) : undefined;
    if (rate !== undefined && (!Number.isFinite(rate) || rate < 0 || rate > 1)) {
      return NextResponse.json(
        { error: 'defaultRoyaltyRate must be a decimal between 0 and 1 (e.g. 0.06 for 6%)' },
        { status: 400 },
      );
    }

    const email =
      body.notificationEmail === undefined
        ? undefined
        : body.notificationEmail?.trim() || null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: 'Enter a valid notification email address' }, { status: 400 });
    }

    const payload: Record<string, unknown> = {
      hq_tenant_id: HQ_PRIMARY_TENANT_ID,
      updated_by: admin.userId,
      updated_at: nowIso,
    };
    if (rate !== undefined) payload.default_royalty_rate = rate;
    if (email !== undefined) payload.notification_email = email;

    const { error } = await service
      .from('hq_royalty_config')
      .upsert(payload, { onConflict: 'hq_tenant_id' });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const { config } = await getFranchisorRoyaltyConfig(service);
    return NextResponse.json({ ok: true, config });
  }

  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    return NextResponse.json({ error: 'STRIPE_SECRET_KEY is not configured on this server' }, { status: 500 });
  }

  if (body.action === 'link_existing') {
    const stripeAccountId = body.stripeAccountId?.trim() ?? '';
    if (!/^acct_[A-Za-z0-9]+$/.test(stripeAccountId)) {
      return NextResponse.json(
        { error: 'Enter a valid Stripe Connected Account ID (starts with acct_)' },
        { status: 400 },
      );
    }

    const acctRes = await fetchStripeAccount(secretKey, stripeAccountId);
    if (!acctRes.ok) {
      return NextResponse.json({ error: acctRes.error }, { status: acctRes.status });
    }

    const acct = acctRes.account;
    const status = deriveFranchisorAccountStatus(acct);
    const name =
      body.accountName?.trim() ||
      acct.business_profile?.name ||
      acct.settings?.dashboard?.display_name ||
      acct.email ||
      'Infinite Hitting HQ';

    const { error } = await service.from('hq_royalty_config').upsert(
      {
        hq_tenant_id: HQ_PRIMARY_TENANT_ID,
        franchisor_stripe_account_id: acct.id,
        franchisor_account_name: name,
        franchisor_account_status: status,
        updated_by: admin.userId,
        updated_at: nowIso,
      },
      { onConflict: 'hq_tenant_id' },
    );
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const { config } = await getFranchisorRoyaltyConfig(service);
    return NextResponse.json({ ok: true, config });
  }

  if (body.action === 'sync') {
    const { config: current } = await getFranchisorRoyaltyConfig(service);
    if (!current.franchisorStripeAccountId) {
      return NextResponse.json(
        { error: 'No franchisor receiving Stripe account is connected yet' },
        { status: 400 },
      );
    }

    const acctRes = await fetchStripeAccount(secretKey, current.franchisorStripeAccountId);
    if (!acctRes.ok) {
      return NextResponse.json({ error: acctRes.error }, { status: acctRes.status });
    }

    const acct = acctRes.account;
    const status = deriveFranchisorAccountStatus(acct);
    const name =
      acct.business_profile?.name ??
      acct.settings?.dashboard?.display_name ??
      current.franchisorAccountName ??
      'Infinite Hitting HQ';

    const { error } = await service
      .from('hq_royalty_config')
      .update({
        franchisor_account_name: name,
        franchisor_account_status: status,
        updated_by: admin.userId,
        updated_at: nowIso,
      })
      .eq('hq_tenant_id', HQ_PRIMARY_TENANT_ID);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const { config } = await getFranchisorRoyaltyConfig(service);
    return NextResponse.json({ ok: true, config });
  }

  if (body.action === 'create_and_onboard') {
    const { config: current } = await getFranchisorRoyaltyConfig(service);
    const basicAuth = Buffer.from(`${secretKey}:`).toString('base64');
    let accountId = current.franchisorStripeAccountId;

    if (!accountId) {
      const createParams = new URLSearchParams({
        type: 'express',
        country: 'US',
        email: body.notificationEmail?.trim() || current.notificationEmail || admin.email,
        'business_profile[name]': body.accountName?.trim() || 'Infinite Hitting HQ',
        'capabilities[transfers][requested]': 'true',
        'capabilities[card_payments][requested]': 'true',
        'metadata[role]': 'franchisor_royalty_receiver',
        'metadata[hq_tenant_id]': HQ_PRIMARY_TENANT_ID,
      });

      const createRes = await fetch('https://api.stripe.com/v1/accounts', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Stripe-Version': STRIPE_ROYALTY_API_VERSION,
          'Idempotency-Key': `franchisor-royalty-account:${HQ_PRIMARY_TENANT_ID}`,
        },
        body: createParams.toString(),
        cache: 'no-store',
      });
      const createData = (await createRes.json().catch(() => ({}))) as StripeAccountShape;
      if (!createRes.ok || !createData.id) {
        return NextResponse.json(
          { error: createData.error?.message ?? 'Failed to create franchisor Stripe account' },
          { status: 502 },
        );
      }
      accountId = createData.id;

      await service.from('hq_royalty_config').upsert(
        {
          hq_tenant_id: HQ_PRIMARY_TENANT_ID,
          default_royalty_rate: current.defaultRoyaltyRate ?? DEFAULT_ROYALTY_RATE,
          franchisor_stripe_account_id: accountId,
          franchisor_account_name: body.accountName?.trim() || 'Infinite Hitting HQ',
          franchisor_account_status: deriveFranchisorAccountStatus(createData),
          notification_email: body.notificationEmail?.trim() || current.notificationEmail || admin.email,
          updated_by: admin.userId,
          updated_at: nowIso,
        },
        { onConflict: 'hq_tenant_id' },
      );
    }

    const origin = resolvePortalOrigin(req);
    const linkParams = new URLSearchParams({
      account: accountId,
      type: 'account_onboarding',
      refresh_url: `${origin}/hq/royalties?franchisor_setup=refresh`,
      return_url: `${origin}/hq/royalties?franchisor_setup=complete`,
    });
    const linkRes = await fetch('https://api.stripe.com/v1/account_links', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Stripe-Version': STRIPE_ROYALTY_API_VERSION,
      },
      body: linkParams.toString(),
      cache: 'no-store',
    });
    const linkData = (await linkRes.json().catch(() => ({}))) as {
      url?: string;
      error?: { message?: string };
    };
    if (!linkRes.ok || !linkData.url) {
      return NextResponse.json(
        { error: linkData.error?.message ?? 'Failed to generate Stripe onboarding link' },
        { status: 502 },
      );
    }

    const { config } = await getFranchisorRoyaltyConfig(service);
    return NextResponse.json({ ok: true, onboardingUrl: linkData.url, config });
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}

export async function DELETE() {
  const admin = await assertHQSuperAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const service = createServiceClient();
  const { error } = await service
    .from('hq_royalty_config')
    .update({
      franchisor_stripe_account_id: null,
      franchisor_account_name: null,
      franchisor_account_status: 'not_connected',
      updated_by: admin.userId,
      updated_at: new Date().toISOString(),
    })
    .eq('hq_tenant_id', HQ_PRIMARY_TENANT_ID);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const { config } = await getFranchisorRoyaltyConfig(service);
  return NextResponse.json({ ok: true, config });
}
