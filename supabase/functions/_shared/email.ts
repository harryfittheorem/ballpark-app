/**
 * Shared helpers for outbound transactional email (Resend) — Deno edge functions.
 *
 * Branded-sender pattern (Option 1): every email is sent from the platform's
 * single verified domain (RESEND_FROM_EMAIL), but the display name is the
 * customer's own business/location, and Reply-To is set to that location's
 * real contact email so replies go straight to the business — not to us.
 *
 * Mirrors `portal/lib/emailTheme.ts` and `portal/lib/email.ts` using the exact
 * Obsidian & Gold Light (default) and Dark palette tokens from `portal/app/theme.css`.
 */

const PLATFORM_FROM_EMAIL_DEFAULT = 'onboarding@resend.dev';
export const HQ_PRIMARY_TENANT_ID = '00000000-0000-0000-0000-000000000001';

export type EmailTheme = 'light' | 'dark';

export const DEFAULT_EMAIL_THEME: EmailTheme = 'light';

export interface EmailPalette {
  theme: EmailTheme;
  canvas: string;
  surface: string;
  surface2: string;
  surface3: string;
  headerBg: string;
  headerBorder: string;
  headerText: string;
  headerGold: string;
  headerMuted: string;
  text: string;
  textBright: string;
  textMuted: string;
  textSubtle: string;
  accent: string;
  accentBright: string;
  accentDeep: string;
  border: string;
  borderStrong: string;
  ctaBg: string;
  ctaText: string;
  ctaBorder: string;
  success: string;
  successBg: string;
  warning: string;
  warningBg: string;
  danger: string;
  dangerBg: string;
  info: string;
  infoBg: string;
  tableHeadBg: string;
  tableHeadText: string;
}

export const EMAIL_PALETTES: Record<EmailTheme, EmailPalette> = {
  light: {
    theme: 'light',
    canvas: '#f7f6f2',
    surface: '#ffffff',
    surface2: '#f2efe8',
    surface3: '#efeae0',
    headerBg: '#141311',
    headerBorder: '#e5b85b',
    headerText: '#f2efe9',
    headerGold: '#e5b85b',
    headerMuted: '#a39d93',
    text: '#181614',
    textBright: '#141311',
    textMuted: '#524e4a',
    textSubtle: '#57534e',
    accent: '#8a5f14',
    accentBright: '#734e0f',
    accentDeep: '#7a5414',
    border: '#ddd9ce',
    borderStrong: '#c9c3b4',
    ctaBg: '#181614',
    ctaText: '#ffffff',
    ctaBorder: '#181614',
    success: '#166534',
    successBg: '#ecfdf3',
    warning: '#9a3412',
    warningBg: '#fff4ed',
    danger: '#b91c1c',
    dangerBg: '#fef2f2',
    info: '#2a5876',
    infoBg: '#eaf1f5',
    tableHeadBg: '#f2efe8',
    tableHeadText: '#292524',
  },
  dark: {
    theme: 'dark',
    canvas: '#0f0e0d',
    surface: '#181715',
    surface2: '#211f1c',
    surface3: '#26231f',
    headerBg: '#11100e',
    headerBorder: '#e5b85b',
    headerText: '#f2efe9',
    headerGold: '#e5b85b',
    headerMuted: '#9e978d',
    text: '#f5f3ee',
    textBright: '#faf7f0',
    textMuted: '#a8a298',
    textSubtle: '#9e978d',
    accent: '#e5b85b',
    accentBright: '#f8dfa4',
    accentDeep: '#c9b58a',
    border: '#2c2924',
    borderStrong: '#3d3830',
    ctaBg: '#e5b85b',
    ctaText: '#14120e',
    ctaBorder: '#e5b85b',
    success: '#78a885',
    successBg: '#1e2821',
    warning: '#fb923c',
    warningBg: '#2b1e16',
    danger: '#f87171',
    dangerBg: '#2c1b1b',
    info: '#7ba8c4',
    infoBg: '#1c2429',
    tableHeadBg: '#1e1c19',
    tableHeadText: '#d4c4a2',
  },
};

export function normalizeEmailTheme(value: unknown): EmailTheme {
  return value === 'dark' ? 'dark' : 'light';
}

export function getEmailPalette(theme?: EmailTheme | null): EmailPalette {
  return EMAIL_PALETTES[normalizeEmailTheme(theme)];
}

export function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeEmailUrl(url: string | null | undefined): string | null {
  const trimmed = url?.trim();
  if (!trimmed) return null;
  if (/^https?:\/\/\S+$/i.test(trimmed)) return trimmed;
  return null;
}

export function sanitizeCtaUrl(url: string | null | undefined): string | null {
  const trimmed = url?.trim();
  if (!trimmed) return null;
  if (/^(https?:\/\/|mailto:|ballpark:\/\/)/i.test(trimmed)) return trimmed;
  return null;
}

export interface EmailBranding {
  theme: EmailTheme;
  businessName: string;
  logoUrl: string | null;
  locationName?: string | null;
  replyToEmail?: string | null;
}

export interface EmailCta {
  label: string;
  url: string;
}

export interface EmailDetailRow {
  label: string;
  value: string;
  emphasize?: boolean;
  tone?: 'default' | 'accent' | 'success' | 'warning' | 'danger';
  strikethrough?: boolean;
}

export interface EmailCallout {
  title?: string;
  text: string;
  tone?: 'accent' | 'success' | 'warning' | 'danger' | 'info';
}

export interface RenderEmailLayoutOptions {
  theme?: EmailTheme | null;
  businessName: string;
  logoUrl?: string | null;
  locationName?: string | null;
  eyebrow?: string | null;
  heading?: string | null;
  subtitle?: string | null;
  preheader?: string | null;
  paragraphs?: ReadonlyArray<string>;
  details?: ReadonlyArray<EmailDetailRow>;
  callout?: EmailCallout | null;
  bodyHtml?: string;
  cta?: EmailCta | null;
  secondaryCta?: EmailCta | null;
  afterCtaHtml?: string;
  footerNote?: string | null;
}

const FONT_STACK = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

export function renderEmailButton(
  cta: EmailCta,
  palette: EmailPalette,
  variant: 'primary' | 'secondary' = 'primary',
): string {
  const safeUrl = sanitizeCtaUrl(cta.url);
  if (!safeUrl) return '';
  const bg = variant === 'primary' ? palette.ctaBg : palette.surface2;
  const fg = variant === 'primary' ? palette.ctaText : palette.textBright;
  const border = variant === 'primary' ? palette.ctaBorder : palette.borderStrong;
  return `<a href="${escapeEmailHtml(safeUrl)}" style="display:inline-block;background-color:${bg};color:${fg};border:1px solid ${border};font-family:${FONT_STACK};font-size:14px;font-weight:700;line-height:1.2;text-decoration:none;padding:12px 24px;border-radius:9px;">${escapeEmailHtml(cta.label)}</a>`;
}

export function renderEmailDetailsTable(
  details: ReadonlyArray<EmailDetailRow>,
  palette: EmailPalette,
): string {
  if (details.length === 0) return '';
  const rows = details
    .map((row, idx) => {
      const isLast = idx === details.length - 1;
      const borderBottom = isLast ? 'none' : `1px solid ${palette.border}`;
      const valueColor =
        row.tone === 'accent'
          ? palette.accent
          : row.tone === 'success'
            ? palette.success
            : row.tone === 'warning'
              ? palette.warning
              : row.tone === 'danger'
                ? palette.danger
                : palette.textBright;
      const weight = row.emphasize ? '700' : '600';
      const size = row.emphasize ? '16px' : '14px';
      const decoration = row.strikethrough ? 'text-decoration:line-through;' : '';
      return `
        <tr>
          <td style="padding:10px 0;border-bottom:${borderBottom};color:${palette.textMuted};font-size:13px;font-weight:500;vertical-align:top;width:42%;">${escapeEmailHtml(row.label)}</td>
          <td style="padding:10px 0;border-bottom:${borderBottom};color:${valueColor};font-size:${size};font-weight:${weight};${decoration}text-align:right;vertical-align:top;">${escapeEmailHtml(row.value)}</td>
        </tr>`;
    })
    .join('');

  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;background-color:${palette.surface2};border:1px solid ${palette.border};border-radius:10px;margin:0 0 20px;">
      <tr>
        <td style="padding:6px 18px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;">
            ${rows}
          </table>
        </td>
      </tr>
    </table>`;
}

export function renderEmailCallout(
  callout: EmailCallout,
  palette: EmailPalette,
): string {
  const tone = callout.tone ?? 'accent';
  let bg = palette.surface2;
  let accentColor = palette.accent;
  if (tone === 'success') {
    bg = palette.successBg;
    accentColor = palette.success;
  } else if (tone === 'warning') {
    bg = palette.warningBg;
    accentColor = palette.warning;
  } else if (tone === 'danger') {
    bg = palette.dangerBg;
    accentColor = palette.danger;
  } else if (tone === 'info') {
    bg = palette.infoBg;
    accentColor = palette.info;
  }

  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;background-color:${bg};border:1px solid ${palette.border};border-left:3px solid ${accentColor};border-radius:9px;margin:0 0 20px;">
      <tr>
        <td style="padding:14px 16px;font-family:${FONT_STACK};">
          ${callout.title ? `<div style="font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:${accentColor};margin:0 0 4px;">${escapeEmailHtml(callout.title)}</div>` : ''}
          <div style="font-size:14px;line-height:1.55;color:${palette.text};">${escapeEmailHtml(callout.text).replace(/\n/g, '<br/>')}</div>
        </td>
      </tr>
    </table>`;
}

export function renderEmailLayout(opts: RenderEmailLayoutOptions): string {
  const palette = getEmailPalette(opts.theme);
  const safeBusiness = escapeEmailHtml(opts.businessName.trim() || 'Clubhouse');
  const safeLocation = opts.locationName?.trim() ? escapeEmailHtml(opts.locationName.trim()) : null;
  const safeLogoUrl = sanitizeEmailUrl(opts.logoUrl);

  const headerBrandHtml = safeLogoUrl
    ? `<img src="${escapeEmailHtml(safeLogoUrl)}" alt="${safeBusiness}" style="display:block;max-height:40px;max-width:200px;width:auto;height:auto;border:0;outline:none;text-decoration:none;margin:0 auto;" />`
    : `<div style="font-family:${FONT_STACK};font-size:20px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;color:${palette.headerGold};line-height:1.2;">${safeBusiness}</div>`;

  const locationSubHtml =
    safeLocation && safeLocation.toLowerCase() !== safeBusiness.toLowerCase()
      ? `<div style="font-family:${FONT_STACK};font-size:12px;color:${palette.headerMuted};margin-top:6px;letter-spacing:0.04em;">${safeLocation}</div>`
      : '';

  const eyebrowHtml = opts.eyebrow
    ? `<div style="font-family:${FONT_STACK};font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${palette.accent};margin:0 0 8px;">${escapeEmailHtml(opts.eyebrow)}</div>`
    : '';

  const headingHtml = opts.heading
    ? `<h1 style="font-family:${FONT_STACK};font-size:22px;font-weight:700;line-height:1.3;color:${palette.textBright};margin:0 0 ${opts.subtitle ? '8px' : '16px'};">${escapeEmailHtml(opts.heading)}</h1>`
    : '';

  const subtitleHtml = opts.subtitle
    ? `<p style="font-family:${FONT_STACK};font-size:14px;line-height:1.5;color:${palette.textMuted};margin:0 0 20px;">${escapeEmailHtml(opts.subtitle)}</p>`
    : '';

  const paragraphsHtml = (opts.paragraphs ?? [])
    .map(
      (p) =>
        `<p style="font-family:${FONT_STACK};font-size:15px;line-height:1.6;color:${palette.text};margin:0 0 14px;">${escapeEmailHtml(p).replace(/\n/g, '<br/>')}</p>`,
    )
    .join('');

  const detailsHtml = opts.details ? renderEmailDetailsTable(opts.details, palette) : '';
  const calloutHtml = opts.callout ? renderEmailCallout(opts.callout, palette) : '';

  const ctaParts: string[] = [];
  if (opts.cta) {
    const btn = renderEmailButton(opts.cta, palette, 'primary');
    if (btn) ctaParts.push(btn);
  }
  if (opts.secondaryCta) {
    const btn = renderEmailButton(opts.secondaryCta, palette, 'secondary');
    if (btn) ctaParts.push(btn);
  }
  const ctaBlockHtml =
    ctaParts.length > 0
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:24px 0 20px;">
          <tr>
            <td align="center" style="text-align:center;">
              ${ctaParts.join('&nbsp;&nbsp;')}
            </td>
          </tr>
        </table>`
      : '';

  const afterCtaHtml = opts.afterCtaHtml ? `<div style="margin:0 0 16px;">${opts.afterCtaHtml}</div>` : '';

  const footerText = opts.footerNote?.trim()
    ? escapeEmailHtml(opts.footerNote.trim())
    : `Sent by ${safeBusiness}${safeLocation && safeLocation.toLowerCase() !== safeBusiness.toLowerCase() ? ` · ${safeLocation}` : ''}`;

  const preheaderHtml = opts.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;font-size:1px;line-height:1px;">${escapeEmailHtml(opts.preheader)}</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="${palette.theme}" />
  <title>${opts.heading ? escapeEmailHtml(opts.heading) : safeBusiness}</title>
</head>
<body style="margin:0;padding:0;background-color:${palette.canvas};color:${palette.text};font-family:${FONT_STACK};-webkit-font-smoothing:antialiased;">
  ${preheaderHtml}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;background-color:${palette.canvas};">
    <tr>
      <td align="center" style="padding:28px 16px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:580px;border-collapse:collapse;background-color:${palette.surface};border:1px solid ${palette.border};border-radius:14px;overflow:hidden;">
          <tr>
            <td align="center" style="background-color:${palette.headerBg};border-bottom:2px solid ${palette.headerBorder};padding:22px 28px;text-align:center;">
              ${headerBrandHtml}
              ${locationSubHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:28px 28px 24px;background-color:${palette.surface};color:${palette.text};font-family:${FONT_STACK};">
              ${eyebrowHtml}
              ${headingHtml}
              ${subtitleHtml}
              ${paragraphsHtml}
              ${detailsHtml}
              ${calloutHtml}
              ${opts.bodyHtml ?? ''}
              ${ctaBlockHtml}
              ${afterCtaHtml}
            </td>
          </tr>
          <tr>
            <td align="center" style="background-color:${palette.surface2};border-top:1px solid ${palette.border};padding:16px 28px;text-align:center;font-family:${FONT_STACK};font-size:12px;line-height:1.5;color:${palette.textSubtle};">
              ${footerText}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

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
        const fallbackRes = await table
          .select('network_logo_url')
          .eq('tenant_id', HQ_PRIMARY_TENANT_ID)
          .maybeSingle();
        if (fallbackRes.data) {
          networkLogoUrl = sanitizeEmailUrl(fallbackRes.data.network_logo_url as string | null | undefined);
        }
      }
    } catch {
      // Graceful fallback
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
  const platformEmail = Deno.env.get('RESEND_FROM_EMAIL') ?? PLATFORM_FROM_EMAIL_DEFAULT;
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
}): Promise<{ ok: boolean; error?: string }> {
  const resendKey = Deno.env.get('RESEND_API_KEY');
  if (!resendKey) return { ok: false, error: 'RESEND_API_KEY not configured' };

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const msg = (body as { message?: string })?.message ?? `Resend API error ${res.status}`;
    console.error(`[email] Resend send failed (${res.status}) to=${payload.to} subject="${payload.subject}": ${msg}`);
    return { ok: false, error: msg };
  }

  return { ok: true };
}
