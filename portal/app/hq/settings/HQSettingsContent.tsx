'use client';

import PerformanceHistory from './PerformanceHistory';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Input, Table, Td, Th, Tr } from '@/components/ui';
import { HQPageHeader } from '@/components/hq/HQPageHeader';
import { HqAdAccountPanel } from '@/components/marketing/AdAccountSettings';
import {
  EMAIL_THEME_OPTIONS,
  getEmailPalette,
  normalizeEmailTheme,
  sanitizeEmailUrl,
  type EmailTheme,
} from '@/lib/emailTheme';
import { Activity, Settings, Globe, Percent, CheckCircle2, Save, Megaphone, Mail, CreditCard } from 'lucide-react';
import type { ProcessingFeeConfig } from '@/lib/stripe/processingFees';

interface Tenant {
  id: string;
  name: string;
  slug: string;
  royaltyRate: number;
  processingFeeConfig: ProcessingFeeConfig;
}

interface HQSettingsData {
  network_logo_url: string | null;
  network_favicon_url: string | null;
  email_theme: EmailTheme;
}

interface Props {
  settings: HQSettingsData;
  tenants: Tenant[];
}

function SectionCard({ title, icon: Icon, children }: {
  title: string;
  icon: React.ElementType;
  children: React.ReactNode;
}) {
  return (
    <Card padding="none" className="mb-5 overflow-hidden">
      <div className="flex items-center gap-2 border-b px-5 py-4" style={{ borderColor: 'var(--ui-line)' }}>
        <Icon size={16} style={{ color: 'var(--ui-accent)' }} />
        <h2 className="m-0 font-display text-sm" style={{ color: 'var(--ui-text)', fontWeight: 500 }}>{title}</h2>
      </div>
      <div className="p-6">{children}</div>
    </Card>
  );
}

const errorBoxClass = 'rounded-lg px-3.5 py-2.5 text-[13px]';
const errorBoxStyle: React.CSSProperties = { background: 'var(--ui-danger-bg)', color: 'var(--ui-danger-text)' };

export function HQSettingsContent({ settings, tenants }: Props) {
  const router = useRouter();

  const [branding, setBranding] = useState({
    networkLogoUrl: settings.network_logo_url ?? '',
    networkFaviconUrl: settings.network_favicon_url ?? '',
    emailTheme: normalizeEmailTheme(settings.email_theme),
  });
  const [logoPreviewFailed, setLogoPreviewFailed] = useState(false);
  const [brandingSaving, setBrandingSaving] = useState(false);
  const [brandingSaved, setBrandingSaved] = useState(false);
  const [brandingError, setBrandingError] = useState<string | null>(null);

  const [royaltyRates, setRoyaltyRates] = useState<Record<string, string>>(
    Object.fromEntries(tenants.map(t => [t.id, (t.royaltyRate * 100).toFixed(2)]))
  );
  const [royaltySaving, setRoyaltySaving] = useState<string | null>(null);
  const [royaltySaved, setRoyaltySaved] = useState<string | null>(null);
  const [royaltyError, setRoyaltyError] = useState<Record<string, string>>({});

  const [feeInputs, setFeeInputs] = useState<Record<string, {
    oneOffPercent: string;
    oneOffFixedDollars: string;
    recurringPercent: string;
  }>>(
    Object.fromEntries(
      tenants.map(t => [
        t.id,
        {
          oneOffPercent: t.processingFeeConfig.one_off_percent.toFixed(2),
          oneOffFixedDollars: (t.processingFeeConfig.one_off_fixed_cents / 100).toFixed(2),
          recurringPercent: t.processingFeeConfig.recurring_percent.toFixed(2),
        },
      ]),
    ),
  );
  const [feeSaving, setFeeSaving] = useState<string | null>(null);
  const [feeSaved, setFeeSaved] = useState<string | null>(null);
  const [feeError, setFeeError] = useState<Record<string, string>>({});

  async function saveProcessingFees(tenantId: string) {
    const entry = feeInputs[tenantId];
    if (!entry) return;
    const oneOffPercent = parseFloat(entry.oneOffPercent);
    const oneOffFixedCents = Math.round(parseFloat(entry.oneOffFixedDollars) * 100);
    const recurringPercent = parseFloat(entry.recurringPercent);
    if (
      isNaN(oneOffPercent) || oneOffPercent < 0 || oneOffPercent > 25 ||
      isNaN(oneOffFixedCents) || oneOffFixedCents < 0 || oneOffFixedCents > 500 ||
      isNaN(recurringPercent) || recurringPercent < 0 || recurringPercent > 25
    ) {
      setFeeError(prev => ({ ...prev, [tenantId]: 'Enter valid rates (0–25%, fixed $0.00–$5.00)' }));
      return;
    }
    setFeeSaving(tenantId);
    setFeeError(prev => ({ ...prev, [tenantId]: '' }));
    setFeeSaved(null);
    try {
      const res = await fetch('/api/hq/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'processing_fees',
          tenantId,
          oneOffPercent,
          oneOffFixedCents,
          recurringPercent,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? 'Failed to save processing rates');
      setFeeSaved(tenantId);
      router.refresh();
      setTimeout(() => setFeeSaved(null), 3000);
    } catch (err) {
      setFeeError(prev => ({ ...prev, [tenantId]: err instanceof Error ? err.message : 'Unknown error' }));
    } finally {
      setFeeSaving(null);
    }
  }

  async function saveBranding(e: React.FormEvent) {
    e.preventDefault();
    setBrandingSaving(true);
    setBrandingError(null);
    setBrandingSaved(false);
    try {
      const res = await fetch('/api/hq/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'branding',
          networkLogoUrl: branding.networkLogoUrl || null,
          networkFaviconUrl: branding.networkFaviconUrl || null,
          emailTheme: branding.emailTheme,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? 'Failed to save');
      setBrandingSaved(true);
      router.refresh();
      setTimeout(() => setBrandingSaved(false), 3000);
    } catch (err) {
      setBrandingError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setBrandingSaving(false);
    }
  }

  async function saveRoyalty(tenantId: string) {
    const rateStr = royaltyRates[tenantId] ?? '';
    const rate = parseFloat(rateStr) / 100;
    if (isNaN(rate) || rate < 0 || rate > 100) {
      setRoyaltyError(prev => ({ ...prev, [tenantId]: 'Enter a valid percentage (0–100)' }));
      return;
    }
    setRoyaltySaving(tenantId);
    setRoyaltyError(prev => ({ ...prev, [tenantId]: '' }));
    setRoyaltySaved(null);
    try {
      const res = await fetch('/api/hq/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'royalty', tenantId, rate }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? 'Failed to save');
      setRoyaltySaved(tenantId);
      router.refresh();
      setTimeout(() => setRoyaltySaved(null), 3000);
    } catch (err) {
      setRoyaltyError(prev => ({ ...prev, [tenantId]: err instanceof Error ? err.message : 'Unknown error' }));
    } finally {
      setRoyaltySaving(null);
    }
  }

  return (
    <div style={{ padding: 28, maxWidth: 780 }}>
      <HQPageHeader
        title="Settings"
        icon={<Settings size={22} />}
        subtitle="Global HQ configuration for the Clubhouse by Infinite Hitting network."
      />

      {/* Network Branding */}
      <SectionCard title="Network Branding" icon={Globe}>
        <form onSubmit={saveBranding} className="grid gap-5">
          <Input
            id="hq-network-logo"
            label="Network Logo URL"
            type="url"
            placeholder="https://example.com/logo.png"
            helper="Full URL to the network-wide logo image (PNG or SVG, recommended 200×60px)."
            value={branding.networkLogoUrl}
            onChange={e => {
              setLogoPreviewFailed(false);
              setBranding(prev => ({ ...prev, networkLogoUrl: e.target.value }));
            }}
          />
          <Input
            id="hq-network-favicon"
            label="Network Favicon URL"
            type="url"
            placeholder="https://example.com/favicon.ico"
            helper="Full URL to the favicon (ICO or PNG, 32×32px)."
            value={branding.networkFaviconUrl}
            onChange={e => setBranding(prev => ({ ...prev, networkFaviconUrl: e.target.value }))}
          />

          {/* Email Theme Selector */}
          <fieldset className="m-0 border-0 p-0">
            <legend className="mb-1.5 flex items-center gap-1.5 text-sm font-medium" style={{ color: 'var(--ui-text)' }}>
              <Mail size={14} style={{ color: 'var(--ui-accent)' }} />
              Email Theme
            </legend>
            <p className="m-0 mb-3 text-[13px]" style={{ color: 'var(--ui-text-2)' }}>
              Choose the Obsidian &amp; Gold theme used for all outbound transactional emails across the portal and backend notifications.
            </p>
            <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Email Theme">
              {EMAIL_THEME_OPTIONS.map((option) => {
                const selected = branding.emailTheme === option.value;
                const pal = getEmailPalette(option.value);
                return (
                  <label
                    key={option.value}
                    className="flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-colors"
                    style={{
                      borderColor: selected ? 'var(--ui-accent)' : 'var(--ui-border)',
                      background: selected ? 'var(--ui-surface-2)' : 'var(--ui-surface-1)',
                    }}
                  >
                    <input
                      type="radio"
                      name="hq-email-theme"
                      value={option.value}
                      checked={selected}
                      onChange={() => setBranding(prev => ({ ...prev, emailTheme: option.value }))}
                      className="mt-1"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold" style={{ color: 'var(--ui-text)' }}>
                          {option.label}
                        </span>
                        <span className="flex items-center gap-1" aria-hidden="true">
                          <span className="inline-block h-3.5 w-3.5 rounded-full border" style={{ background: pal.canvas, borderColor: pal.borderStrong }} />
                          <span className="inline-block h-3.5 w-3.5 rounded-full border" style={{ background: pal.headerBg, borderColor: pal.headerBorder }} />
                          <span className="inline-block h-3.5 w-3.5 rounded-full border" style={{ background: pal.ctaBg, borderColor: pal.ctaBorder }} />
                        </span>
                      </div>
                      <p className="m-0 mt-1 text-xs leading-relaxed" style={{ color: 'var(--ui-text-2)' }}>
                        {option.description}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          </fieldset>

          {/* Live Outbound Email Preview */}
          {(() => {
            const previewPalette = getEmailPalette(branding.emailTheme);
            const previewLogo = !logoPreviewFailed ? sanitizeEmailUrl(branding.networkLogoUrl) : null;
            const sampleBusiness = tenants[0]?.name || 'Infinite Hitting';
            return (
              <div
                data-email-preview-theme={branding.emailTheme}
                className="overflow-hidden rounded-xl border"
                style={{ borderColor: 'var(--ui-border)' }}
              >
                <div
                  className="flex items-center justify-between border-b px-4 py-2.5 text-xs font-semibold"
                  style={{
                    borderColor: 'var(--ui-border)',
                    background: 'var(--ui-surface-2)',
                    color: 'var(--ui-text-2)',
                  }}
                >
                  <span>Live Email Preview</span>
                  <span style={{ color: 'var(--ui-accent)' }}>
                    {branding.emailTheme === 'dark' ? 'Obsidian & Gold (Dark)' : 'Obsidian & Gold (Light)'}
                  </span>
                </div>
                <div className="p-5" style={{ background: previewPalette.canvas }}>
                  <div
                    className="mx-auto max-w-[480px] overflow-hidden rounded-[14px] border"
                    style={{
                      background: previewPalette.surface,
                      borderColor: previewPalette.border,
                    }}
                  >
                    <div
                      className="px-6 py-5 text-center"
                      style={{
                        background: previewPalette.headerBg,
                        borderBottom: `2px solid ${previewPalette.headerBorder}`,
                      }}
                    >
                      {previewLogo ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={previewLogo}
                          alt={sampleBusiness}
                          onError={() => setLogoPreviewFailed(true)}
                          className="mx-auto block max-h-9 max-w-[180px] object-contain"
                        />
                      ) : (
                        <div
                          className="text-base font-extrabold uppercase tracking-[0.12em]"
                          style={{ color: previewPalette.headerGold }}
                        >
                          {sampleBusiness}
                        </div>
                      )}
                    </div>
                    <div className="p-6" style={{ color: previewPalette.text }}>
                      <div
                        className="mb-1.5 text-xs font-bold uppercase tracking-[0.08em]"
                        style={{ color: previewPalette.accent }}
                      >
                        Booking Confirmed
                      </div>
                      <div
                        className="mb-2 text-lg font-bold"
                        style={{ color: previewPalette.textBright }}
                      >
                        You&apos;re all set, Jordan!
                      </div>
                      <p className="m-0 mb-4 text-sm leading-relaxed" style={{ color: previewPalette.textMuted }}>
                        Your training session has been confirmed. Here are your upcoming details:
                      </p>
                      <div
                        className="mb-4 rounded-[10px] border px-4 py-2.5 text-[13px]"
                        style={{
                          background: previewPalette.surface2,
                          borderColor: previewPalette.border,
                        }}
                      >
                        <div
                          className="flex items-center justify-between border-b py-1.5"
                          style={{ borderColor: previewPalette.border }}
                        >
                          <span style={{ color: previewPalette.textMuted }}>Athlete</span>
                          <strong style={{ color: previewPalette.textBright }}>Alex Rivera</strong>
                        </div>
                        <div className="flex items-center justify-between py-1.5">
                          <span style={{ color: previewPalette.textMuted }}>Session</span>
                          <strong style={{ color: previewPalette.accent }}>Hitting Assessment · Thu 4:30 PM</strong>
                        </div>
                      </div>
                      <div className="text-center">
                        <span
                          className="inline-block rounded-[9px] px-5 py-2.5 text-sm font-bold"
                          style={{
                            background: previewPalette.ctaBg,
                            color: previewPalette.ctaText,
                            border: `1px solid ${previewPalette.ctaBorder}`,
                          }}
                        >
                          View Session Details
                        </span>
                      </div>
                    </div>
                    <div
                      className="border-t px-6 py-3 text-center text-xs"
                      style={{
                        background: previewPalette.surface2,
                        borderColor: previewPalette.border,
                        color: previewPalette.textSubtle,
                      }}
                    >
                      Sent by {sampleBusiness}
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {brandingError && <div role="alert" className={errorBoxClass} style={errorBoxStyle}>{brandingError}</div>}

          <div className="flex items-center gap-3">
            <Button type="submit" loading={brandingSaving} icon={<Save size={13} />}>Save Branding</Button>
            {brandingSaved && (
              <span role="status" className="flex items-center gap-1 text-[13px] font-semibold" style={{ color: 'var(--ui-success)' }}>
                <CheckCircle2 size={14} /> Saved
              </span>
            )}
          </div>
        </form>
      </SectionCard>

      <SectionCard title="Ad accounts" icon={Megaphone}>
        <HqAdAccountPanel />
      </SectionCard>

      {/* Blended Processing Rates (Clubhouse Payments) */}
      <SectionCard title="Clubhouse Payments — Blended Processing Rates" icon={CreditCard}>
        <p className="m-0 mb-5 text-[13px]" style={{ color: 'var(--ui-text-2)' }}>
          Option A blended card processing rates collected as platform application fees on Destination Charges (defaults: 3.49% + $0.30 one-off, 3.50% recurring).
        </p>

        {tenants.length === 0 ? (
          <p className="text-[13px]" style={{ color: 'var(--ui-text-2)' }}>No franchises found.</p>
        ) : (
          <Table caption="Blended processing rates per franchise">
            <thead>
              <tr>
                {['Franchise', 'One-Off Card (%)', 'One-Off Fixed ($)', 'Recurring (%)'].map(h => <Th key={h}>{h}</Th>)}
                <Th><span className="sr-only">Actions</span></Th>
              </tr>
            </thead>
            <tbody>
              {tenants.map(t => {
                const entry = feeInputs[t.id] ?? {
                  oneOffPercent: '3.49',
                  oneOffFixedDollars: '0.30',
                  recurringPercent: '3.50',
                };
                return (
                  <Tr key={t.id}>
                    <Td>
                      <div className="font-semibold" style={{ color: 'var(--ui-text)' }}>{t.name}</div>
                      <div className="text-xs" style={{ color: 'var(--ui-text-2)' }}>{t.slug}</div>
                      {feeError[t.id] && (
                        <div className="ui-error mt-1" role="alert">{feeError[t.id]}</div>
                      )}
                    </Td>
                    <Td>
                      <div className="flex items-center gap-1">
                        <input
                          className="ui-input w-20 text-right"
                          aria-label={`One-off card rate for ${t.name}`}
                          type="number"
                          min="0"
                          max="25"
                          step="0.01"
                          value={entry.oneOffPercent}
                          onChange={e => setFeeInputs(prev => ({
                            ...prev,
                            [t.id]: { ...entry, oneOffPercent: e.target.value },
                          }))}
                        />
                        <span className="text-[13px]" style={{ color: 'var(--ui-text-2)' }}>%</span>
                      </div>
                    </Td>
                    <Td>
                      <div className="flex items-center gap-1">
                        <span className="text-[13px]" style={{ color: 'var(--ui-text-2)' }}>$</span>
                        <input
                          className="ui-input w-20 text-right"
                          aria-label={`One-off fixed fee for ${t.name}`}
                          type="number"
                          min="0"
                          max="5"
                          step="0.01"
                          value={entry.oneOffFixedDollars}
                          onChange={e => setFeeInputs(prev => ({
                            ...prev,
                            [t.id]: { ...entry, oneOffFixedDollars: e.target.value },
                          }))}
                        />
                      </div>
                    </Td>
                    <Td>
                      <div className="flex items-center gap-1">
                        <input
                          className="ui-input w-20 text-right"
                          aria-label={`Recurring subscription rate for ${t.name}`}
                          type="number"
                          min="0"
                          max="25"
                          step="0.01"
                          value={entry.recurringPercent}
                          onChange={e => setFeeInputs(prev => ({
                            ...prev,
                            [t.id]: { ...entry, recurringPercent: e.target.value },
                          }))}
                        />
                        <span className="text-[13px]" style={{ color: 'var(--ui-text-2)' }}>%</span>
                      </div>
                    </Td>
                    <Td>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={feeSaving === t.id}
                          icon={<Save size={11} />}
                          onClick={() => saveProcessingFees(t.id)}
                        >
                          Save
                        </Button>
                        {feeSaved === t.id && (
                          <CheckCircle2 size={14} aria-label="Saved" style={{ color: 'var(--ui-success)' }} />
                        )}
                      </div>
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </SectionCard>

      {/* Royalty Rates */}
      <SectionCard title="Monthly Franchisor Royalty Rates per Franchise" icon={Percent}>
        <p className="m-0 mb-5 text-[13px]" style={{ color: 'var(--ui-text-2)' }}>
          Set the monthly franchisor royalty rate (%) applied to each franchise&apos;s monthly net eligible revenue (default 6.00%). Royalties are reviewed and collected monthly from the HQ Monthly Royalties console — never deducted per transaction.
        </p>

        {tenants.length === 0 ? (
          <p className="text-[13px]" style={{ color: 'var(--ui-text-2)' }}>No franchises found.</p>
        ) : (
          <Table caption="Royalty rates per franchise">
            <thead>
              <tr>
                {['Franchise', 'Slug', 'Royalty Rate'].map(h => <Th key={h}>{h}</Th>)}
                <Th><span className="sr-only">Actions</span></Th>
              </tr>
            </thead>
            <tbody>
              {tenants.map(t => (
                <Tr key={t.id}>
                  <Td className="font-semibold" style={{ color: 'var(--ui-text)' }}>{t.name}</Td>
                  <Td className="text-xs" style={{ color: 'var(--ui-text-2)' }}>{t.slug}</Td>
                  <Td>
                    <div className="flex items-center gap-1.5">
                      <input
                        className="ui-input w-20 text-right"
                        aria-label={`Royalty rate for ${t.name}`}
                        type="number"
                        min="0"
                        max="100"
                        step="0.1"
                        value={royaltyRates[t.id] ?? '2.50'}
                        onChange={e => setRoyaltyRates(prev => ({ ...prev, [t.id]: e.target.value }))}
                      />
                      <span className="text-[13px]" style={{ color: 'var(--ui-text-2)' }}>%</span>
                    </div>
                    {royaltyError[t.id] && (
                      <div className="ui-error mt-1" role="alert">{royaltyError[t.id]}</div>
                    )}
                  </Td>
                  <Td>
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="secondary" loading={royaltySaving === t.id} icon={<Save size={11} />} onClick={() => saveRoyalty(t.id)}>
                        Save
                      </Button>
                      {royaltySaved === t.id && (
                        <CheckCircle2 size={14} aria-label="Saved" style={{ color: 'var(--ui-success)' }} />
                      )}
                    </div>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </SectionCard>
      <SectionCard title="Portal performance" icon={Activity}>
        <PerformanceHistory />
      </SectionCard>
    </div>
  );
}
