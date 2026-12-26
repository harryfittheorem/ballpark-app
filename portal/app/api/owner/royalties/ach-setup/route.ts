import { ownerRoute } from '@/lib/owner/scope';
/**
 * GET / POST / DELETE /api/owner/royalties/ach-setup
 *
 * Allows a franchise location owner to link and authorize a US bank account
 * (ACH Direct Debit via Stripe Financial Connections + SetupIntent) for
 * monthly franchisor royalty billing.
 *
 * Security: owner-only, strictly scoped to locations belonging to the caller's tenant.
 */
import { type NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { assertOwnerApiAuth } from '@/lib/royalties/auth';
import {
  STRIPE_ROYALTY_API_VERSION,
  buildRoyaltyAchSetupIntentParams,
} from '@/lib/royalties/calculations';
import { getFranchisorRoyaltyConfig, getOwnerRoyaltyOverview } from '@/lib/royalties/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function getPublishableKey(): string | null {
  return (
    process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ??
    process.env.STRIPE_PUBLISHABLE_KEY ??
    process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY ??
    null
  );
}

async function onGET() {
  const auth = await assertOwnerApiAuth({ allowAdmin: false });
  if (!auth) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const service = createServiceClient();
  const overview = await getOwnerRoyaltyOverview(service, auth.tenantId);
  return NextResponse.json({ ok: true, ...overview });
}

async function onPOST(req: NextRequest) {
  const auth = await assertOwnerApiAuth({ allowAdmin: false });
  if (!auth) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as {
    action?: 'create_setup_intent' | 'confirm_setup_intent';
    locationId?: string;
    setupIntentId?: string;
  };

  const locationId = body.locationId?.trim() ?? '';
  if (!locationId) {
    return NextResponse.json({ error: 'locationId is required' }, { status: 400 });
  }

  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    return NextResponse.json({ error: 'STRIPE_SECRET_KEY is not configured on this server' }, { status: 500 });
  }

  const service = createServiceClient();
  const { data: location, error: locErr } = await service
    .from('locations')
    .select('id, tenant_id, name, email')
    .eq('id', locationId)
    .eq('tenant_id', auth.tenantId)
    .maybeSingle();

  if (locErr || !location) {
    return NextResponse.json({ error: 'Location not found or access denied' }, { status: 404 });
  }

  const basicAuth = Buffer.from(`${secretKey}:`).toString('base64');
  const nowIso = new Date().toISOString();

  if (body.action === 'create_setup_intent') {
    const publishableKey = getPublishableKey();
    if (!publishableKey) {
      return NextResponse.json(
        { error: 'Stripe publishable key is not configured on this server' },
        { status: 500 },
      );
    }

    const { data: existing } = await service
      .from('location_royalty_payment_methods')
      .select('stripe_customer_id')
      .eq('location_id', locationId)
      .maybeSingle();

    let stripeCustomerId = (existing?.stripe_customer_id as string | null) ?? null;

    if (!stripeCustomerId) {
      const custParams = new URLSearchParams({
        name: location.name,
        email: location.email ?? auth.email,
        description: `Franchise Location Royalty Billing — ${location.name}`,
        'metadata[purpose]': 'franchisor_royalty_ach',
        'metadata[tenant_id]': auth.tenantId,
        'metadata[location_id]': locationId,
      });

      const custRes = await fetch('https://api.stripe.com/v1/customers', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Stripe-Version': STRIPE_ROYALTY_API_VERSION,
          'Idempotency-Key': `royalty-customer:${auth.tenantId}:${locationId}`,
        },
        body: custParams.toString(),
        cache: 'no-store',
      });
      const custData = (await custRes.json().catch(() => ({}))) as {
        id?: string;
        error?: { message?: string };
      };
      if (!custRes.ok || !custData.id) {
        return NextResponse.json(
          { error: custData.error?.message ?? 'Failed to create Stripe customer for ACH billing' },
          { status: 502 },
        );
      }
      stripeCustomerId = custData.id;
    }

    const siParams = buildRoyaltyAchSetupIntentParams({
      stripeCustomerId,
      tenantId: auth.tenantId,
      locationId,
      locationName: location.name,
    });

    const siRes = await fetch('https://api.stripe.com/v1/setup_intents', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Stripe-Version': STRIPE_ROYALTY_API_VERSION,
      },
      body: siParams.toString(),
      cache: 'no-store',
    });
    const siData = (await siRes.json().catch(() => ({}))) as {
      id?: string;
      client_secret?: string;
      error?: { message?: string };
    };

    if (!siRes.ok || !siData.id || !siData.client_secret) {
      return NextResponse.json(
        { error: siData.error?.message ?? 'Failed to create ACH SetupIntent' },
        { status: 502 },
      );
    }

    const { error: upsertErr } = await service.from('location_royalty_payment_methods').upsert(
      {
        tenant_id: auth.tenantId,
        location_id: locationId,
        stripe_customer_id: stripeCustomerId,
        stripe_setup_intent_id: siData.id,
        mandate_status: 'pending',
        updated_at: nowIso,
      },
      { onConflict: 'location_id' },
    );

    if (upsertErr) {
      return NextResponse.json({ error: upsertErr.message }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      setupIntentId: siData.id,
      clientSecret: siData.client_secret,
      publishableKey,
      billingName: location.name,
      billingEmail: location.email ?? auth.email,
    });
  }

  if (body.action === 'confirm_setup_intent') {
    const setupIntentId = body.setupIntentId?.trim() ?? '';
    if (!setupIntentId) {
      return NextResponse.json({ error: 'setupIntentId is required' }, { status: 400 });
    }

    const siRes = await fetch(
      `https://api.stripe.com/v1/setup_intents/${encodeURIComponent(setupIntentId)}?expand[]=payment_method&expand[]=mandate`,
      {
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Stripe-Version': STRIPE_ROYALTY_API_VERSION,
        },
        cache: 'no-store',
      },
    );
    const siData = (await siRes.json().catch(() => ({}))) as {
      id?: string;
      status?: string;
      customer?: string;
      metadata?: Record<string, string>;
      payment_method?:
        | string
        | {
            id?: string;
            us_bank_account?: {
              bank_name?: string | null;
              last4?: string | null;
              account_type?: string | null;
            };
          };
      mandate?: string | { id?: string; status?: string };
      error?: { message?: string };
    };

    if (!siRes.ok || !siData.id) {
      return NextResponse.json(
        { error: siData.error?.message ?? 'Could not verify ACH SetupIntent with Stripe' },
        { status: 502 },
      );
    }

    if (
      siData.metadata?.location_id &&
      siData.metadata.location_id !== locationId
    ) {
      return NextResponse.json({ error: 'SetupIntent does not belong to this location' }, { status: 403 });
    }

    const pmObj = typeof siData.payment_method === 'object' ? siData.payment_method : null;
    const pmId = typeof siData.payment_method === 'string' ? siData.payment_method : (pmObj?.id ?? null);
    const mandateId =
      typeof siData.mandate === 'string' ? siData.mandate : (siData.mandate?.id ?? null);
    const bank = pmObj?.us_bank_account ?? null;

    const isSucceeded = siData.status === 'succeeded' && Boolean(pmId);
    const nextMandateStatus = isSucceeded
      ? 'active'
      : siData.status === 'canceled'
        ? 'failed'
        : 'pending';

    const { error: updErr } = await service.from('location_royalty_payment_methods').upsert(
      {
        tenant_id: auth.tenantId,
        location_id: locationId,
        stripe_customer_id: (siData.customer as string) ?? '',
        stripe_setup_intent_id: siData.id,
        stripe_payment_method_id: pmId,
        stripe_mandate_id: mandateId,
        bank_name: bank?.bank_name ?? null,
        bank_last4: bank?.last4 ?? null,
        account_type: bank?.account_type ?? null,
        mandate_status: nextMandateStatus,
        authorized_at: isSucceeded ? nowIso : null,
        authorized_by: isSucceeded ? auth.userId : null,
        authorized_email: isSucceeded ? auth.email : null,
        updated_at: nowIso,
      },
      { onConflict: 'location_id' },
    );

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 });
    }

    // If ACH is now active and HQ franchisor account is connected, promote draft statements (> $0) to ready
    if (isSucceeded) {
      const { config } = await getFranchisorRoyaltyConfig(service);
      if (config.franchisorStripeAccountId && config.franchisorAccountStatus === 'connected') {
        await service
          .from('royalty_statements')
          .update({ status: 'ready', updated_at: nowIso })
          .eq('location_id', locationId)
          .eq('status', 'draft')
          .gt('total_due_cents', 0);
      }
    }

    return NextResponse.json({
      ok: true,
      mandateStatus: nextMandateStatus,
      bankName: bank?.bank_name ?? null,
      bankLast4: bank?.last4 ?? null,
      accountType: bank?.account_type ?? null,
    });
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}

async function onDELETE(req: NextRequest) {
  const auth = await assertOwnerApiAuth({ allowAdmin: false });
  if (!auth) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const locationId = req.nextUrl.searchParams.get('locationId')?.trim() ?? '';
  if (!locationId) {
    return NextResponse.json({ error: 'locationId is required' }, { status: 400 });
  }

  const service = createServiceClient();
  const { data: existing } = await service
    .from('location_royalty_payment_methods')
    .select('id, stripe_payment_method_id')
    .eq('location_id', locationId)
    .eq('tenant_id', auth.tenantId)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: 'ACH authorization not found' }, { status: 404 });
  }

  // Best-effort detach payment method in Stripe
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (secretKey && existing.stripe_payment_method_id) {
    const basicAuth = Buffer.from(`${secretKey}:`).toString('base64');
    await fetch(
      `https://api.stripe.com/v1/payment_methods/${encodeURIComponent(existing.stripe_payment_method_id)}/detach`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Stripe-Version': STRIPE_ROYALTY_API_VERSION,
        },
        cache: 'no-store',
      },
    ).catch(() => {});
  }

  const nowIso = new Date().toISOString();
  const { error } = await service
    .from('location_royalty_payment_methods')
    .update({
      stripe_payment_method_id: null,
      stripe_mandate_id: null,
      bank_name: null,
      bank_last4: null,
      account_type: null,
      mandate_status: 'revoked',
      updated_at: nowIso,
    })
    .eq('location_id', locationId)
    .eq('tenant_id', auth.tenantId);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Demote any uncharged 'ready' statements back to 'draft'
  await service
    .from('royalty_statements')
    .update({ status: 'draft', updated_at: nowIso })
    .eq('location_id', locationId)
    .eq('status', 'ready');

  return NextResponse.json({ ok: true });
}

export const GET = ownerRoute(onGET);
export const POST = ownerRoute(onPOST);
export const DELETE = ownerRoute(onDELETE);
