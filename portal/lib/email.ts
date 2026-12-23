/**
 * Shared helpers for outbound transactional email (Resend).
 *
 * Branded-sender pattern (Option 1): every email is sent from the platform's
 * single verified domain (RESEND_FROM_EMAIL), but the display name is the
 * customer's own business/location, and Reply-To is set to that location's
 * real contact email so replies go straight to the business — not to us.
 *
 * Email styling uses Obsidian & Gold Light (default) or Dark tokens configured
 * globally in HQ Settings (`tenant_config.email_theme` on the primary HQ row).
 */

import {
  DEFAULT_EMAIL_THEME,
  normalizeEmailTheme,
  sanitizeEmailUrl,
  type EmailBranding,
  type EmailTheme,
} from './emailTheme';

export * from './emailTheme';

const PLATFORM_FROM_EMAIL_DEFAULT = 'noreply@infinitehitting.com';
export const HQ_PRIMARY_TENANT_ID = '00000000-0000-0000-0000-000000000001';

// Minimal structural type so any SupabaseClient (user, service, or test mock) works.
interface MinimalQueryBuilder {
  select(columns: string): {
    eq(column: string, value: string): {
      maybeSingle(): Promise<{ data: Record<string, unknown> | null; error?: unknown }>;
    };
  };
}

export interface EmailBrandingClient {
  from(table: string): unknown;
}

/**
 * Resolve the active Obsidian & Gold email theme, display business name, and
 * logo URL (facility logo -> network logo fallback -> null wordmark) for a
 * tenant/location. Never throws on missing columns or mocked test clients.
 */
export async function resolveEmailBranding(
  supabase: EmailBrandingClient | null | undefined,
  opts?: {
    tenantId?: string | null;
    locationId?: string | null;
    fallbackBusinessName?: string;
    businessNameOverride?: string | null;
    replyToEmailOverride?: string | null;
  },
): Promise<EmailBranding> {
  const fallbackName = opts?.businessNameOverride?.trim() || opts?.fallbackBusinessName?.trim() || 'Clubhouse';
  let theme: EmailTheme = DEFAULT_EMAIL_THEME;
  let networkLogoUrl: string | null = null;
  let facilityLogoUrl: string | null = null;
  let tenantName: string | null = null;
  let locationName: string | null = null;
  let replyToEmail: string | null = opts?.replyToEmailOverride ?? null;

  if (!supabase) {
    return {
      theme,
      businessName: fallbackName,
      logoUrl: null,
      locationName: null,
      replyToEmail,
    };
  }

  const readHqConfig = async () => {
    try {
      const table = supabase.from('tenant_config') as MinimalQueryBuilder;
      const res = await table
        .select('email_theme, network_logo_url')
        .eq('tenant_id', HQ_PRIMARY_TENANT_ID)
        .maybeSingle();
      if (res.data) {
        theme = normalizeEmailTheme(res.data.email_theme);
        networkLogoUrl = sanitizeEmailUrl(res.data.network_logo_url as string | null | undefined);
      } else if (res.error) {
        // Column may not exist yet before migration push; try network_logo_url alone.
        const fallbackRes = await table
          .select('network_logo_url')
          .eq('tenant_id', HQ_PRIMARY_TENANT_ID)
          .maybeSingle();
        if (fallbackRes.data) {
          networkLogoUrl = sanitizeEmailUrl(fallbackRes.data.network_logo_url as string | null | undefined);
        }
      }
    } catch {
      // Graceful fallback when tenant_config is unavailable (e.g., unit test mocks)
    }
  };

  const readTenant = async () => {
    if (!opts?.tenantId) return;
    try {
      const table = supabase.from('tenants') as MinimalQueryBuilder;
      const res = await table
        .select('name, brand_logo_url')
        .eq('id', opts.tenantId)
        .maybeSingle();
      if (res.data) {
        const n = typeof res.data.name === 'string' ? res.data.name.trim() : '';
        if (n) tenantName = n;
        facilityLogoUrl = sanitizeEmailUrl(res.data.brand_logo_url as string | null | undefined);
      }
    } catch {
      // Graceful fallback
    }
  };

  const readLocation = async () => {
    if (!opts?.locationId) return;
    try {
      const table = supabase.from('locations') as MinimalQueryBuilder;
      const res = await table
        .select('name, email')
        .eq('id', opts.locationId)
        .maybeSingle();
      if (res.data) {
        const n = typeof res.data.name === 'string' ? res.data.name.trim() : '';
        if (n) locationName = n;
        if (!replyToEmail && typeof res.data.email === 'string' && res.data.email.trim()) {
          replyToEmail = res.data.email.trim();
        }
      }
    } catch {
      // Graceful fallback
    }
  };

  await Promise.all([readHqConfig(), readTenant(), readLocation()]);

  const businessName = opts?.businessNameOverride?.trim() || tenantName || fallbackName;
  const logoUrl = facilityLogoUrl ?? networkLogoUrl ?? null;

  return {
    theme,
    businessName,
    logoUrl,
    locationName,
    replyToEmail,
  };
}

export function buildEmailSender(opts: {
  businessName?: string | null;
  replyToEmail?: string | null;
}): { from: string; reply_to?: string } {
  const platformEmail = process.env.RESEND_FROM_EMAIL ?? PLATFORM_FROM_EMAIL_DEFAULT;
  const name = opts.businessName?.trim();
  const from = name ? `${name} <${platformEmail}>` : platformEmail;
  const replyTo = opts.replyToEmail?.trim();
  return replyTo ? { from, reply_to: replyTo } : { from };
}

export async function sendResendEmail(payload: {
  to: string;
  subject: string;
  text: string;
  html: string;
  from: string;
  reply_to?: string;
}, options?: { idempotencyKey?: string; signal?: AbortSignal; privateLog?: boolean }): Promise<{ ok: boolean; error?: string }> {
  const resendKey = process.env.RESEND_API_KEY;
  if (!resendKey) return { ok: false, error: 'RESEND_API_KEY not configured' };

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    signal: options?.signal,
    headers: {
      ...(options?.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
      Authorization: `Bearer ${resendKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const msg = (body as { message?: string })?.message ?? `Resend API error ${res.status}`;
    if (!options?.privateLog) console.error(`[email] Resend send failed (${res.status}) to=${payload.to} subject="${payload.subject}": ${msg}`);
    return { ok: false, error: msg };
  }

  return { ok: true };
}
