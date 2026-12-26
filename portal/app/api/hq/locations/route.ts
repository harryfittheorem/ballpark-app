import {invalidateScheduleReferences} from '@/lib/scheduleReferences';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole } from '@/lib/auth';
import {
  DEFAULT_PROCESSING_FEE_CONFIG,
  validateProcessingFeeConfigInput,
  type ProcessingFeeConfig,
} from '@/lib/stripe/processingFees';
import {
  createOptionAConnectedAccount,
  isMissingColumnError,
} from '@/lib/stripe/connectAccount';
import { sendTeamInvite } from '@/lib/hq/sendTeamInvite';

export async function POST(req: Request) {
  // Auth guard: only super_admin can invoke this route.
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });
  const { data: { session } } = await supabase.auth.getSession();
  if (readAppRole(session) !== 'super_admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await req.json() as {
    isNewTenant: boolean;
    tenantName?: string;
    tenantSlug?: string;
    existingTenantSlug?: string;
    locationName: string;
    city?: string;
    state?: string;
    processingFeeConfig?: Partial<ProcessingFeeConfig>;
    precreateStripeAccount?: boolean;
    ownerFirstName?: string;
    ownerLastName?: string;
    ownerEmail?: string;
  };

  const {
    isNewTenant,
    tenantName,
    tenantSlug,
    existingTenantSlug,
    locationName,
    city,
    state,
    processingFeeConfig,
    precreateStripeAccount = true,
  } = body;

  const ownerEmail = body.ownerEmail?.trim() || '';
  const ownerFirstName = body.ownerFirstName?.trim() || '';
  const ownerLastName = body.ownerLastName?.trim() || '';

  if (!locationName?.trim()) {
    return NextResponse.json({ error: 'locationName is required' }, { status: 400 });
  }

  if (ownerEmail && (!ownerFirstName || !ownerLastName)) {
    return NextResponse.json(
      { error: 'Owner first name and last name are required when inviting an owner.' },
      { status: 400 },
    );
  }

  let validatedFeeConfig: ProcessingFeeConfig = { ...DEFAULT_PROCESSING_FEE_CONFIG };
  if (processingFeeConfig) {
    const check = validateProcessingFeeConfigInput({
      one_off_percent: processingFeeConfig.one_off_percent ?? DEFAULT_PROCESSING_FEE_CONFIG.one_off_percent,
      one_off_fixed_cents: processingFeeConfig.one_off_fixed_cents ?? DEFAULT_PROCESSING_FEE_CONFIG.one_off_fixed_cents,
      recurring_percent: processingFeeConfig.recurring_percent ?? DEFAULT_PROCESSING_FEE_CONFIG.recurring_percent,
    });
    if (!check.ok) {
      return NextResponse.json({ error: check.error }, { status: 400 });
    }
    validatedFeeConfig = check.config;
  }

  const serviceClient = createServiceClient();
  let tenantId: string;
  let resolvedTenantName: string;
  let resolvedTenantSlug: string;

  if (isNewTenant) {
    if (!tenantName || !tenantSlug) {
      return NextResponse.json({ error: 'tenantName and tenantSlug are required for a new tenant' }, { status: 400 });
    }

    const { data: existing } = await serviceClient
      .from('tenants')
      .select('id')
      .eq('slug', tenantSlug)
      .single();

    if (existing) {
      return NextResponse.json({ error: `Slug "${tenantSlug}" is already taken` }, { status: 409 });
    }

    const baseInsert = {
      name: tenantName,
      slug: tenantSlug,
      brand_colors: {},
      royalty_config: { model: 'per_transaction', rate: 0.025 },
    };

    let tenantRes = await serviceClient
      .from('tenants')
      .insert({ ...baseInsert, processing_fee_config: validatedFeeConfig })
      .select('id, name, slug')
      .single();

    if (tenantRes.error && isMissingColumnError(tenantRes.error)) {
      tenantRes = await serviceClient
        .from('tenants')
        .insert(baseInsert)
        .select('id, name, slug')
        .single();
    }

    if (tenantRes.error || !tenantRes.data) {
      return NextResponse.json({ error: tenantRes.error?.message ?? 'Failed to create tenant' }, { status: 500 });
    }
    tenantId = tenantRes.data.id;
    resolvedTenantName = tenantRes.data.name;
    resolvedTenantSlug = tenantRes.data.slug;
  } else {
    if (!existingTenantSlug) {
      return NextResponse.json({ error: 'existingTenantSlug is required' }, { status: 400 });
    }

    const { data: tenant, error } = await serviceClient
      .from('tenants')
      .select('id, name, slug')
      .eq('slug', existingTenantSlug)
      .single();

    if (error || !tenant) {
      return NextResponse.json({ error: `Tenant slug "${existingTenantSlug}" not found` }, { status: 400 });
    }
    tenantId = tenant.id;
    resolvedTenantName = tenant.name;
    resolvedTenantSlug = tenant.slug;

    if (processingFeeConfig) {
      const feeUpd = await serviceClient
        .from('tenants')
        .update({ processing_fee_config: validatedFeeConfig })
        .eq('id', tenantId);
      if (feeUpd.error && !isMissingColumnError(feeUpd.error)) {
        return NextResponse.json({ error: feeUpd.error.message }, { status: 500 });
      }
    }
  }

  const { data: location, error: locationError } = await serviceClient
    .from('locations')
    .insert({
      tenant_id: tenantId,
      name: locationName.trim(),
      city: city?.trim() || null,
      state: state?.trim() || null,
      email: ownerEmail || null,
      is_active: true,
    })
    .select('id')
    .single();

  if (locationError || !location) {
    return NextResponse.json({ error: locationError?.message ?? 'Failed to create location' }, { status: 500 });
  }

  // Optional: pre-create Option A Stripe connected account
  let stripeAccountId: string | null = null;
  let stripeWarning: string | null = null;
  const secretKey = process.env.STRIPE_SECRET_KEY;

  invalidateScheduleReferences();
  if (precreateStripeAccount && secretKey) {
    const created = await createOptionAConnectedAccount({
      secretKey,
      tenantId,
      locationId: location.id,
      locationName: locationName.trim(),
      ownerEmail: ownerEmail || null,
    });
    if (created.ok) {
      stripeAccountId = created.accountId;
      const baseStripeUpdate = {
        stripe_account_id: stripeAccountId,
        stripe_onboarding_status: 'pending',
        updated_at: new Date().toISOString(),
      };
      const upd = await serviceClient
        .from('locations')
        .update({ ...baseStripeUpdate, stripe_account_controller_mode: 'platform_embedded' })
        .eq('id', location.id);
      if (upd.error && isMissingColumnError(upd.error)) {
        await serviceClient.from('locations').update(baseStripeUpdate).eq('id', location.id);
      }
    } else {
      stripeWarning = `Location created, but Stripe account pre-creation failed: ${created.error}`;
    }
  } else if (precreateStripeAccount && !secretKey) {
    stripeWarning = 'Location created, but STRIPE_SECRET_KEY is not configured.';
  }

  // Optional: send owner invite in the same action
  let ownerInvited = false;
  let inviteWarning: string | null = null;
  if (ownerEmail) {
    const inviteRes = await sendTeamInvite({
      serviceClient,
      email: ownerEmail,
      firstName: ownerFirstName,
      lastName: ownerLastName,
      role: 'owner',
      tenantId,
      tenantName: resolvedTenantName,
      tenantSlug: resolvedTenantSlug,
      locationId: location.id,
    });
    if (inviteRes.ok) {
      ownerInvited = true;
    } else {
      inviteWarning = `Location created, but owner invite failed: ${inviteRes.error}`;
    }
  }

  return NextResponse.json({
    success: true,
    locationId: location.id,
    tenantId,
    stripeAccountId,
    ownerInvited,
    processingFeeConfig: validatedFeeConfig,
    ...(stripeWarning ? { stripeWarning } : {}),
    ...(inviteWarning ? { inviteWarning } : {}),
  });
}
