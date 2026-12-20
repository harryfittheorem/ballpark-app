'use client';

import { useEffect, useState } from 'react';
import { loadConnectAndInitialize, type StripeConnectInstance } from '@stripe/connect-js';
import {
  ConnectAccountManagement,
  ConnectAccountOnboarding,
  ConnectBalances,
  ConnectComponentsProvider,
  ConnectDocuments,
  ConnectNotificationBanner,
  ConnectPayouts,
} from '@stripe/react-connect-js';
import { brand, fonts } from '@/lib/ownerBrandTokens';
import { AlertCircle, Building2, FileText, Loader2, Wallet } from 'lucide-react';

type WorkspaceMode = 'onboarding' | 'dashboard';
type DashboardTab = 'payouts' | 'account' | 'documents';

interface Props {
  locationId: string;
  locationName: string;
  mode: WorkspaceMode;
  onOnboardingExit?: () => void;
}

function buildConnectAppearance() {
  // Read live portal theme CSS variables when in browser so embedded Stripe
  // components seamlessly match the active Gold Glass / portal palette.
  let colorBackground = '#ffffff';
  let colorText = '#111827';
  let colorSecondaryText = '#6b7280';
  let colorBorder = '#e5e7eb';

  if (typeof window !== 'undefined') {
    const cs = getComputedStyle(document.documentElement);
    const bg = cs.getPropertyValue('--ui-surface-1').trim();
    const text = cs.getPropertyValue('--ui-text').trim();
    const muted = cs.getPropertyValue('--ui-text-2').trim();
    const border = cs.getPropertyValue('--ui-border').trim();
    if (bg && (bg.startsWith('#') || bg.startsWith('rgb'))) colorBackground = bg;
    if (text && (text.startsWith('#') || text.startsWith('rgb'))) colorText = text;
    if (muted && (muted.startsWith('#') || muted.startsWith('rgb'))) colorSecondaryText = muted;
    if (border && (border.startsWith('#') || border.startsWith('rgb'))) colorBorder = border;
  }

  return {
    overlays: 'dialog' as const,
    variables: {
      colorPrimary: '#b8892a',
      colorBackground,
      colorText,
      colorSecondaryText,
      colorBorder,
      colorDanger: '#dc2626',
      borderRadius: '10px',
      buttonPrimaryColorBackground: '#b8892a',
      buttonPrimaryColorText: '#ffffff',
      fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
    },
  };
}

export function EmbeddedConnectWorkspace({
  locationId,
  locationName,
  mode,
  onOnboardingExit,
}: Props) {
  const [connectInstance, setConnectInstance] = useState<StripeConnectInstance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [legacyFallback, setLegacyFallback] = useState(false);
  const [activeTab, setActiveTab] = useState<DashboardTab>('payouts');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setConnectInstance(null);

    async function init() {
      try {
        const initialRes = await fetch('/api/stripe/connect/account-session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ location_id: locationId, mode }),
        });
        const initialData = (await initialRes.json()) as {
          ok?: boolean;
          client_secret?: string;
          publishable_key?: string;
          legacy_fallback?: boolean;
          error?: string;
        };

        if (!initialRes.ok || !initialData.client_secret || !initialData.publishable_key) {
          throw new Error(initialData.error ?? 'Could not initialize embedded Clubhouse Payments.');
        }

        if (cancelled) return;
        setLegacyFallback(Boolean(initialData.legacy_fallback));

        let consumedInitial = false;
        const instance = loadConnectAndInitialize({
          publishableKey: initialData.publishable_key,
          fetchClientSecret: async () => {
            if (!consumedInitial && initialData.client_secret) {
              consumedInitial = true;
              return initialData.client_secret;
            }
            const res = await fetch('/api/stripe/connect/account-session', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ location_id: locationId, mode }),
            });
            const data = (await res.json()) as { client_secret?: string; error?: string };
            if (!res.ok || !data.client_secret) {
              throw new Error(data.error ?? 'Failed to refresh Stripe Account Session');
            }
            return data.client_secret;
          },
          appearance: buildConnectAppearance(),
        });

        if (!cancelled) {
          setConnectInstance(instance);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load embedded payments workspace.');
          setLoading(false);
        }
      }
    }

    init();
    return () => {
      cancelled = true;
    };
  }, [locationId, mode]);

  if (loading) {
    return (
      <div
        style={{
          marginTop: 16,
          padding: '28px 20px',
          borderRadius: 10,
          border: `1px solid ${brand.border}`,
          background: brand.surfaceAlt,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 10,
          color: brand.textMuted,
          fontSize: 13,
        }}
      >
        <Loader2 size={16} className="animate-spin" />
        <span>Loading Clubhouse Payments for {locationName}…</span>
      </div>
    );
  }

  if (error || !connectInstance) {
    return (
      <div
        role="alert"
        style={{
          marginTop: 16,
          padding: '14px 16px',
          borderRadius: 10,
          border: `1px solid ${brand.danger}`,
          background: brand.dangerBg,
          color: brand.danger,
          fontSize: 13,
          display: 'flex',
          alignItems: 'flex-start',
          gap: 10,
        }}
      >
        <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
        <div>
          <div style={{ fontWeight: 700 }}>Could not load embedded Clubhouse Payments</div>
          <div style={{ marginTop: 4, opacity: 0.9 }}>{error ?? 'Unknown initialization error.'}</div>
        </div>
      </div>
    );
  }

  const tabs: Array<{ id: DashboardTab; label: string; icon: React.ElementType }> = [
    { id: 'payouts', label: 'Balances & Payouts', icon: Wallet },
    { id: 'account', label: 'Bank & Account', icon: Building2 },
    { id: 'documents', label: 'Tax & Documents', icon: FileText },
  ];

  return (
    <div
      style={{
        marginTop: 16,
        padding: 18,
        borderRadius: 12,
        border: `1px solid ${brand.border}`,
        background: brand.surfaceAlt,
      }}
    >
      <ConnectComponentsProvider connectInstance={connectInstance}>
        {/* Compliance / verification notification banner */}
        <div style={{ marginBottom: 14 }}>
          <ConnectNotificationBanner />
        </div>

        {mode === 'onboarding' ? (
          <div>
            <div
              style={{
                fontSize: 13,
                fontWeight: 700,
                fontFamily: fonts.display,
                color: brand.text,
                marginBottom: 12,
              }}
            >
              Complete Clubhouse Payments Verification — {locationName}
            </div>
            <ConnectAccountOnboarding
              onExit={() => {
                onOnboardingExit?.();
              }}
            />
          </div>
        ) : (
          <div>
            {/* Embedded workspace tabs */}
            <div
              role="tablist"
              aria-label={`Clubhouse Payments sections for ${locationName}`}
              style={{
                display: 'flex',
                gap: 8,
                flexWrap: 'wrap',
                borderBottom: `1px solid ${brand.border}`,
                paddingBottom: 12,
                marginBottom: 16,
              }}
            >
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveTab(tab.id)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '7px 12px',
                      borderRadius: 8,
                      border: `1px solid ${active ? brand.goldDeep : brand.border}`,
                      background: active ? 'rgba(184, 137, 42, 0.14)' : brand.surface,
                      color: active ? brand.text : brand.textMuted,
                      fontSize: 12,
                      fontWeight: active ? 700 : 600,
                      cursor: 'pointer',
                    }}
                  >
                    <Icon size={13} />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {activeTab === 'payouts' && (
              <div style={{ display: 'grid', gap: 18 }}>
                <ConnectBalances />
                <ConnectPayouts />
              </div>
            )}

            {activeTab === 'account' && (
              legacyFallback ? (
                <div style={{ fontSize: 13, color: brand.textMuted, lineHeight: 1.6 }}>
                  This location is linked to a legacy Stripe Express test account that does not support embedded account management. Use <strong>Disconnect &amp; Recreate</strong> above to upgrade to an Option A embedded Clubhouse Payments account.
                </div>
              ) : (
                <ConnectAccountManagement />
              )
            )}

            {activeTab === 'documents' && <ConnectDocuments />}
          </div>
        )}
      </ConnectComponentsProvider>
    </div>
  );
}
