'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Input, Table, Td, Th, Tr } from '@/components/ui';
import { HQPageHeader } from '@/components/hq/HQPageHeader';
import { HqAdAccountPanel } from '@/components/marketing/AdAccountSettings';
import { Settings, Globe, Percent, CheckCircle2, Save, Megaphone } from 'lucide-react';

interface Tenant {
  id: string;
  name: string;
  slug: string;
  royaltyRate: number;
}

interface HQSettingsData {
  network_logo_url: string | null;
  network_favicon_url: string | null;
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
  });
  const [brandingSaving, setBrandingSaving] = useState(false);
  const [brandingSaved, setBrandingSaved] = useState(false);
  const [brandingError, setBrandingError] = useState<string | null>(null);

  const [royaltyRates, setRoyaltyRates] = useState<Record<string, string>>(
    Object.fromEntries(tenants.map(t => [t.id, (t.royaltyRate * 100).toFixed(2)]))
  );
  const [royaltySaving, setRoyaltySaving] = useState<string | null>(null);
  const [royaltySaved, setRoyaltySaved] = useState<string | null>(null);
  const [royaltyError, setRoyaltyError] = useState<Record<string, string>>({});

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
        <form onSubmit={saveBranding} className="grid gap-4">
          <Input
            id="hq-network-logo"
            label="Network Logo URL"
            type="url"
            placeholder="https://example.com/logo.png"
            helper="Full URL to the network-wide logo image (PNG or SVG, recommended 200×60px)."
            value={branding.networkLogoUrl}
            onChange={e => setBranding(prev => ({ ...prev, networkLogoUrl: e.target.value }))}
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

      {/* Royalty Rates */}
      <SectionCard title="Royalty Rates per Franchise" icon={Percent}>
        <p className="m-0 mb-5 text-[13px]" style={{ color: 'var(--ui-text-2)' }}>
          Set the royalty rate (%) applied to each franchise&apos;s transaction volume. Changes take effect on the next billing cycle.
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
    </div>
  );
}
