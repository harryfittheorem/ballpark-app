import { createServiceClient } from '@/lib/supabase/serviceClient';
import { normalizeEmailTheme, type EmailTheme } from '@/lib/emailTheme';
import { normalizeProcessingFeeConfig, type ProcessingFeeConfig } from '@/lib/stripe/processingFees';
import { resolveRoyaltyRate } from '@/lib/royalties/calculations';
import { HQSettingsContent } from './HQSettingsContent';

const HQ_PRIMARY_TENANT_ID = '00000000-0000-0000-0000-000000000001';

export default async function HQSettingsPage() {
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
    const fallbackTenants = await service
      .from('tenants')
      .select('id, name, slug, royalty_config')
      .order('name');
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
    const processingFeeConfig: ProcessingFeeConfig = normalizeProcessingFeeConfig(t.processing_fee_config);
    return {
      id: t.id,
      name: t.name,
      slug: t.slug,
      royaltyRate: resolveRoyaltyRate({
        overrideRate: cfg?.royalty_rate_override ?? null,
        tenantRoyaltyConfig: t.royalty_config,
      }),
      processingFeeConfig,
    };
  });

  const primaryConfig = configByTenantId.get(HQ_PRIMARY_TENANT_ID) ?? null;
  const settings = {
    network_logo_url: primaryConfig?.network_logo_url ?? null,
    network_favicon_url: primaryConfig?.network_favicon_url ?? null,
    email_theme: primaryConfig?.email_theme ?? 'light',
  };

  return <HQSettingsContent settings={settings} tenants={tenants} />;
}
