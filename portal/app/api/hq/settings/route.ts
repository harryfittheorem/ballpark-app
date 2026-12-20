import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole } from '@/lib/auth';
import { normalizeEmailTheme, type EmailTheme } from '@/lib/emailTheme';
import {
  normalizeProcessingFeeConfig,
  validateProcessingFeeConfigInput,
} from '@/lib/stripe/processingFees';
import { resolveRoyaltyRate } from '@/lib/royalties/calculations';

const HQ_PRIMARY_TENANT_ID = '00000000-0000-0000-0000-000000000001';

async function assertSuperAdmin() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: { session } } = await supabase.auth.getSession();
  if (readAppRole(session) !== 'super_admin') return null;
  return user;
}

export async function GET() {
  const user = await assertSuperAdmin();
  if (!user) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const service = createServiceClient();

  const [tenantsResWithFees, configsResWithTheme] = await Promise.all([
    service.from('tenants').select('id, name, slug, royalty_config, processing_fee_config').order('name'),
    service.from('tenant_config').select('tenant_id, royalty_rate_override, network_logo_url, network_favicon_url, email_theme'),
  ]);

  let tenantRows: Array<{
    id: string;
    name: string;
    slug: string;
    royalty_config?: unknown;
    processing_fee_config?: unknown;
  }> = [];

  if (tenantsResWithFees.error) {
    const fallbackTenants = await service.from('tenants').select('id, name, slug, royalty_config').order('name');
    tenantRows = (fallbackTenants.data ?? []) as typeof tenantRows;
  } else {
    tenantRows = (tenantsResWithFees.data ?? []) as typeof tenantRows;
  }

  let configRows: Array<{
    tenant_id: string;
    royalty_rate_override?: number | null;
    network_logo_url?: string | null;
    network_favicon_url?: string | null;
    email_theme?: string | null;
  }> = [];

  if (configsResWithTheme.error) {
    const fallbackRes = await service
      .from('tenant_config')
      .select('tenant_id, royalty_rate_override, network_logo_url, network_favicon_url');
    configRows = (fallbackRes.data ?? []) as typeof configRows;
  } else {
    configRows = (configsResWithTheme.data ?? []) as typeof configRows;
  }

  const configByTenantId = new Map<string, {
    royalty_rate_override: number | null;
    network_logo_url: string | null;
    network_favicon_url: string | null;
    email_theme: EmailTheme;
  }>();
  for (const c of configRows) {
    configByTenantId.set(c.tenant_id, {
      royalty_rate_override: c.royalty_rate_override ?? null,
      network_logo_url: c.network_logo_url ?? null,
      network_favicon_url: c.network_favicon_url ?? null,
      email_theme: normalizeEmailTheme(c.email_theme),
    });
  }

  const tenants = tenantRows.map(t => {
    const cfg = configByTenantId.get(t.id);
    return {
      id: t.id,
      name: t.name,
      slug: t.slug,
      royaltyRate: resolveRoyaltyRate({
        overrideRate: cfg?.royalty_rate_override ?? null,
        tenantRoyaltyConfig: t.royalty_config,
      }),
      processingFeeConfig: normalizeProcessingFeeConfig(t.processing_fee_config),
    };
  });

  const primaryConfig = configByTenantId.get(HQ_PRIMARY_TENANT_ID) ?? null;
  const settings = {
    network_logo_url: primaryConfig?.network_logo_url ?? null,
    network_favicon_url: primaryConfig?.network_favicon_url ?? null,
    email_theme: primaryConfig?.email_theme ?? 'light',
  };

  return NextResponse.json({ settings, tenants });
}

export async function PATCH(req: Request) {
  const user = await assertSuperAdmin();
  if (!user) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = await req.json() as {
    type: 'branding' | 'royalty' | 'processing_fees';
    networkLogoUrl?: string | null;
    networkFaviconUrl?: string | null;
    emailTheme?: string | null;
    tenantId?: string;
    rate?: number;
    oneOffPercent?: number;
    oneOffFixedCents?: number;
    recurringPercent?: number;
  };

  const service = createServiceClient();

  if (body.type === 'branding') {
    if (body.emailTheme != null && body.emailTheme !== 'light' && body.emailTheme !== 'dark') {
      return NextResponse.json({ error: 'emailTheme must be "light" or "dark"' }, { status: 400 });
    }
    const emailTheme: EmailTheme | undefined =
      body.emailTheme !== undefined ? normalizeEmailTheme(body.emailTheme) : undefined;
    const payload: Record<string, unknown> = {
      tenant_id: HQ_PRIMARY_TENANT_ID,
      network_logo_url: body.networkLogoUrl ?? null,
      network_favicon_url: body.networkFaviconUrl ?? null,
    };
    if (emailTheme !== undefined) {
      payload.email_theme = emailTheme;
    }
    const { error } = await service
      .from('tenant_config')
      .upsert(payload, { onConflict: 'tenant_id' });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true, ...(emailTheme !== undefined ? { emailTheme } : {}) });
  }

  if (body.type === 'royalty') {
    if (!body.tenantId || body.rate == null) {
      return NextResponse.json({ error: 'tenantId and rate are required' }, { status: 400 });
    }
    if (body.rate < 0 || body.rate > 1) {
      return NextResponse.json({ error: 'rate must be between 0 and 1' }, { status: 400 });
    }
    const { error } = await service
      .from('tenant_config')
      .upsert(
        { tenant_id: body.tenantId, royalty_rate_override: body.rate },
        { onConflict: 'tenant_id' },
      );
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true });
  }

  if (body.type === 'processing_fees') {
    if (!body.tenantId) {
      return NextResponse.json({ error: 'tenantId is required' }, { status: 400 });
    }
    const validated = validateProcessingFeeConfigInput({
      one_off_percent: body.oneOffPercent,
      one_off_fixed_cents: body.oneOffFixedCents,
      recurring_percent: body.recurringPercent,
    });
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }
    const { error } = await service
      .from('tenants')
      .update({ processing_fee_config: validated.config })
      .eq('id', body.tenantId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true, processingFeeConfig: validated.config });
  }

  return NextResponse.json({ error: 'Invalid type' }, { status: 400 });
}
