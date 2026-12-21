'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useSearchParams, useRouter } from 'next/navigation';
import { brand, fonts } from '@/lib/ownerBrandTokens';
import { PageHeader, SectionHeader, OCard, OButton, Chip, KPICard } from '@/components/owner/ui';
import {
  CreditCard, CheckCircle2, AlertCircle, Link2, Link2Off,
  Info, Clock, RefreshCw, ShieldAlert, ChevronDown, ChevronUp,
} from 'lucide-react';
import type { LocationStripeStatus } from '@/lib/supabase/ownerQueries';
import {
  DEFAULT_PROCESSING_FEE_CONFIG,
  formatProcessingFeeSummary,
  type ProcessingFeeConfig,
} from '@/lib/stripe/processingFees';
import { EmbeddedConnectWorkspace } from './EmbeddedConnectWorkspace';
import { OwnerRoyaltiesSection } from './OwnerRoyaltiesSection';
import type {
  LocationAchMandate,
  OwnerRoyaltyStatementRow,
} from '@/lib/royalties/service';

type Props = {
  locations: LocationStripeStatus[];
  processingFeeConfig?: ProcessingFeeConfig;
  royaltyOverview?: {
    schemaReady: boolean;
    mandates: LocationAchMandate[];
    statements: OwnerRoyaltyStatementRow[];
  };
};

type ConnectingState = Record<string, boolean>;

function statusChip(status: LocationStripeStatus['stripe_onboarding_status']) {
  if (status === 'connected')   return <Chip color="success">CONNECTED</Chip>;
  if (status === 'pending')     return <Chip color="warning">PENDING VERIFICATION</Chip>;
  if (status === 'restricted')  return <Chip color="danger">RESTRICTED</Chip>;
  return <Chip color="danger">NOT CONNECTED</Chip>;
}

function statusIcon(status: LocationStripeStatus['stripe_onboarding_status']) {
  if (status === 'connected')   return <CheckCircle2 size={15} color={brand.success} />;
  if (status === 'pending')     return <Clock        size={15} color={brand.warning} />;
  if (status === 'restricted')  return <AlertCircle  size={15} color={brand.danger} />;
  return <AlertCircle size={15} color={brand.textLight} />;
}

function statusText(status: LocationStripeStatus['stripe_onboarding_status']) {
  if (status === 'connected')   return 'Card payments are enabled via Clubhouse Payments. Manage balances, payouts, bank details, and tax documents below.';
  if (status === 'pending')     return 'Verification is in progress. Resume onboarding below to finish activating card payments and payouts.';
  if (status === 'restricted')  return 'Your account has an outstanding verification requirement. Resolve it directly below to keep payouts active.';
  return 'No payout account connected yet. Complete embedded setup below to start accepting card payments.';
}

export function PaymentsContent({
  locations,
  processingFeeConfig = DEFAULT_PROCESSING_FEE_CONFIG,
  royaltyOverview,
}: Props) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [disconnecting, setDisconnecting] = useState<ConnectingState>({});
  const [syncing, setSyncing] = useState<ConnectingState>({});
  const [expandedWorkspaces, setExpandedWorkspaces] = useState<Record<string, 'onboarding' | 'dashboard'>>(() => {
    // Auto-open the embedded dashboard for the first connected location
    const firstConnected = locations.find(l => l.stripe_onboarding_status === 'connected');
    if (firstConnected) return { [firstConnected.id]: 'dashboard' };
    return {};
  });
  const [flash, setFlash] = useState<{
    type: 'success' | 'error';
    text: string;
    errorType?: string;
    locationId?: string;
  } | null>(null);

  useEffect(() => {
    if (searchParams.get('connected') === '1') {
      const pendingLocations = locations.filter(
        l => l.stripe_onboarding_status === 'pending' && l.stripe_account_id,
      );

      if (pendingLocations.length === 0) {
        const alreadyConnected = locations.some(
          l => l.stripe_onboarding_status === 'connected' && l.stripe_account_id,
        );
        setFlash({
          type: alreadyConnected ? 'success' : 'error',
          text: alreadyConnected
            ? 'Clubhouse Payments connected and verified! Card payments are now enabled.'
            : 'Could not confirm a connected account. Check the location status below or sync status.',
        });
        return;
      }

      setFlash({ type: 'success', text: 'Syncing your Clubhouse Payments status…' });

      Promise.all(
        pendingLocations.map(loc =>
          fetch('/api/stripe/connect/sync-status', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ location_id: loc.id }),
          })
            .then(r => r.json() as Promise<{ ok?: boolean; status?: string; error?: string }>)
            .catch(() => ({ ok: false as const, status: undefined, error: 'Network error' })),
        ),
      ).then(results => {
        if (results.some(r => !r.ok || !r.status)) {
          setFlash({ type: 'error', text: 'Could not confirm every account status. Use Sync Status to retry.' });
          return;
        }
        const statuses = results.map(r => r.status);
        const allConnected = statuses.every(s => s === 'connected');
        setFlash({
          type: 'success',
          text: allConnected
            ? 'Clubhouse Payments connected and verified! Card payments are now enabled.'
            : 'Verification details submitted! Status updates automatically as checks complete.',
        });
        router.refresh();
      }).catch(() => {
        setFlash({ type: 'error', text: 'Unable to verify connection. Use Sync Status to retry.' });
      });
    }

    const err = searchParams.get('error');
    if (err) {
      setFlash({ type: 'error', text: `Connection failed: ${err}` });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const anyNotConnected = locations.some(l => l.stripe_onboarding_status === 'not_connected');
  const locationsWithAlerts = locations.filter(
    l =>
      (l.stripe_payout_alert_status && l.stripe_payout_alert_status !== 'none') ||
      (l.stripe_open_dispute_count ?? 0) > 0,
  );

  function openEmbedded(locationId: string, mode: 'onboarding' | 'dashboard') {
    setFlash(null);
    setExpandedWorkspaces(prev => ({ ...prev, [locationId]: mode }));
  }

  function closeEmbedded(locationId: string) {
    setExpandedWorkspaces(prev => {
      const next = { ...prev };
      delete next[locationId];
      return next;
    });
  }

  async function handleDisconnect(locationId: string, recreate = false) {
    const prompt = recreate
      ? 'Disconnect and recreate a fresh embedded Clubhouse Payments account for this location? (Test mode only)'
      : 'Disconnect this payment account? Card payments will be disabled for this location until you reconnect.';
    if (!window.confirm(prompt)) return;

    setDisconnecting(prev => ({ ...prev, [locationId]: true }));
    setFlash(null);
    try {
      const res = await fetch('/api/stripe/connect/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: locationId, recreate }),
      });
      const data = await res.json() as { ok?: boolean; recreated?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setFlash({ type: 'error', text: data.error ?? 'Failed to disconnect.' });
      } else {
        setFlash({
          type: 'success',
          text: data.recreated
            ? 'Created a fresh embedded Clubhouse Payments account. Complete onboarding below.'
            : 'Payment account disconnected.',
        });
        if (data.recreated) {
          setExpandedWorkspaces(prev => ({ ...prev, [locationId]: 'onboarding' }));
        } else {
          closeEmbedded(locationId);
        }
        router.refresh();
      }
    } catch (e) {
      setFlash({ type: 'error', text: e instanceof Error ? e.message : 'Network error' });
    } finally {
      setDisconnecting(prev => ({ ...prev, [locationId]: false }));
    }
  }

  async function handleSync(locationId: string) {
    setSyncing(prev => ({ ...prev, [locationId]: true }));
    setFlash(null);
    try {
      const res = await fetch('/api/stripe/connect/sync-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: locationId }),
      });
      const data = await res.json() as { ok?: boolean; status?: string; error?: string; error_type?: string };
      if (!res.ok || !data.ok) {
        setFlash({
          type: 'error',
          text: data.error ?? 'Failed to sync status.',
          errorType: data.error_type,
          locationId,
        });
      } else {
        setFlash({ type: 'success', text: `Status synced: ${data.status ?? 'updated'}.` });
        if (data.status === 'connected') {
          setExpandedWorkspaces(prev => ({ ...prev, [locationId]: 'dashboard' }));
        }
        router.refresh();
      }
    } catch (e) {
      setFlash({ type: 'error', text: e instanceof Error ? e.message : 'Network error' });
    } finally {
      setSyncing(prev => ({ ...prev, [locationId]: false }));
    }
  }

  const connectedCount = locations.filter(l => l.stripe_onboarding_status === 'connected').length;
  const totalCount = locations.length;
  const pendingCount = locations.filter(
    l => l.stripe_onboarding_status === 'not_connected' || l.stripe_onboarding_status === 'pending' || l.stripe_onboarding_status === 'restricted',
  ).length;
  const connectedLocations = locations.filter(l => l.stripe_onboarding_status === 'connected' && l.stripe_payout_interval);
  const payoutInterval = connectedLocations.length > 0
    ? connectedLocations[0].stripe_payout_interval ?? '—'
    : '—';

  return (
    <div>
      <PageHeader
        title="Clubhouse Payments"
        subtitle="Clubhouse by Infinite Hitting · Embedded payouts, bank onboarding, and billing tools"
      />

      <div style={{ padding: 24 }}>
        {/* KPI row */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16, marginBottom: 24 }}>
          <KPICard
            label="Locations Connected"
            value={`${connectedCount} / ${totalCount}`}
            icon={CreditCard}
            color={connectedCount === totalCount && totalCount > 0 ? 'success' : connectedCount > 0 ? 'warning' : 'danger'}
            onClick={() => document.getElementById('payment-connections')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          />
          <KPICard
            label="Needs Setup / Action"
            value={String(pendingCount)}
            icon={AlertCircle}
            color={pendingCount > 0 ? 'warning' : 'default'}
            onClick={() => document.getElementById('payment-connections')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          />
          <KPICard
            label="Payout Schedule"
            value={payoutInterval}
            icon={CheckCircle2}
            color="default"
            href="/owner/billing#transaction-history"
          />
        </div>

        {/* Quick nav links */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 20 }}>
          <Link href="/owner/pos"><OButton variant="gold" size="sm">Front-Desk Quick Sale (POS)</OButton></Link>
          <Link href="/owner/billing#transaction-history"><OButton variant="ghost" size="sm">Payment History</OButton></Link>
          <Link href="/owner/failed-payments"><OButton variant="ghost" size="sm">Failed Payments</OButton></Link>
          <Link href="/owner/members"><OButton variant="ghost" size="sm">Player Billing</OButton></Link>
          <Link href="/owner/revenue-reports"><OButton variant="ghost" size="sm">Transaction Reports</OButton></Link>
          <a href="#payment-connections"><OButton variant="ghost" size="sm">Payouts &amp; Bank Settings</OButton></a>
        </div>

        {/* Payout / dispute / compliance alert banner */}
        {locationsWithAlerts.length > 0 && (
          <div
            role="alert"
            style={{
              marginBottom: 20,
              padding: '14px 16px',
              borderRadius: 10,
              background: brand.dangerBg,
              border: `1px solid ${brand.danger}`,
              display: 'flex',
              gap: 12,
              alignItems: 'flex-start',
            }}
          >
            <ShieldAlert size={18} color={brand.danger} style={{ flexShrink: 0, marginTop: 1 }} />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: brand.danger }}>
                Payment &amp; payout attention required ({locationsWithAlerts.length} location{locationsWithAlerts.length === 1 ? '' : 's'})
              </div>
              <div style={{ fontSize: 12, color: brand.text, marginTop: 4, lineHeight: 1.5 }}>
                {locationsWithAlerts.map((loc) => (
                  <div key={loc.id}>
                    <strong>{loc.name}:</strong>{' '}
                    {loc.stripe_payout_alert_message ||
                      ((loc.stripe_open_dispute_count ?? 0) > 0
                        ? `${loc.stripe_open_dispute_count} open card dispute${loc.stripe_open_dispute_count === 1 ? '' : 's'}.`
                        : 'Action required on your payout account.')}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Flash message */}
        {flash && (
          <div role={flash.type === 'error' ? 'alert' : 'status'} style={{
            marginBottom: 20,
            padding: '12px 16px',
            borderRadius: 8,
            background: flash.type === 'success' ? brand.successBg : brand.dangerBg,
            border: `1px solid ${flash.type === 'success' ? brand.success : brand.danger}`,
            color: flash.type === 'success' ? brand.success : brand.danger,
            fontSize: 13,
            fontWeight: 600,
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
          }}>
            {flash.type === 'success'
              ? <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 1 }} />
              : <AlertCircle  size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            }
            <div style={{ flex: 1 }}>
              <div>{flash.text}</div>
              {flash.errorType === 'account_not_found' && flash.locationId && (
                <div style={{ marginTop: 10 }}>
                  <OButton
                    variant="gold"
                    icon={Link2Off}
                    onClick={() => flash.locationId && handleDisconnect(flash.locationId, true)}
                  >
                    Disconnect &amp; Recreate
                  </OButton>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Warning when any location lacks Stripe */}
        {anyNotConnected && !flash && (
          <div style={{
            marginBottom: 20,
            padding: '14px 16px',
            borderRadius: 8,
            background: brand.warningBg,
            border: `1px solid ${brand.warning}`,
            display: 'flex',
            gap: 12,
            alignItems: 'flex-start',
          }}>
            <AlertCircle size={18} color={brand.warning} style={{ flexShrink: 0, marginTop: 1 }} />
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: brand.warning }}>Card payments disabled for some locations</div>
              <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 4, lineHeight: 1.5 }}>
                Complete embedded Clubhouse Payments onboarding for each location below. Parents cannot pay by card at any unconnected location.
              </div>
            </div>
          </div>
        )}

        {/* Per-location cards */}
        <div id="payment-connections">
          <SectionHeader title="Location Payout Accounts" />
        </div>
        {locations.length === 0 && (
          <OCard>
            <div style={{ textAlign: 'center', padding: '24px 0', color: brand.textMuted, fontSize: 13 }}>
              No locations found for your account.
            </div>
          </OCard>
        )}

        {locations.map((loc) => {
          const isConnected    = loc.stripe_onboarding_status === 'connected';
          const isPending      = loc.stripe_onboarding_status === 'pending';
          const isRestricted   = loc.stripe_onboarding_status === 'restricted';
          const isNotConnected = loc.stripe_onboarding_status === 'not_connected';
          const isDisconnecting = !!disconnecting[loc.id];
          const isSyncing      = !!syncing[loc.id];
          const activeWorkspaceMode = expandedWorkspaces[loc.id] ?? null;
          const hasAlert =
            (loc.stripe_payout_alert_status && loc.stripe_payout_alert_status !== 'none') ||
            (loc.stripe_open_dispute_count ?? 0) > 0;

          return (
            <OCard key={loc.id} style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16 }}>
                <div style={{ width: 44, height: 44, borderRadius: 10, background: brand.surfaceAlt, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <CreditCard size={20} color={isConnected ? brand.success : brand.goldDeep} strokeWidth={2} />
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  {/* Header row */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6, flexWrap: 'wrap' }}>
                    <div style={{ fontSize: 15, fontWeight: 700, fontFamily: fonts.display }}>{loc.name}</div>
                    {statusChip(loc.stripe_onboarding_status)}
                    {(loc.stripe_open_dispute_count ?? 0) > 0 && (
                      <Chip color="danger">
                        {loc.stripe_open_dispute_count} OPEN DISPUTE{loc.stripe_open_dispute_count === 1 ? '' : 'S'}
                      </Chip>
                    )}
                  </div>

                  {/* Connected account details */}
                  {(isConnected || isPending || isRestricted) && (
                    <div style={{ marginBottom: 10 }}>
                      {loc.stripe_account_name && (
                        <div style={{ fontSize: 12, color: brand.textMuted, marginBottom: 2 }}>
                          Merchant: <strong style={{ color: brand.text }}>{loc.stripe_account_name}</strong>
                        </div>
                      )}
                      {loc.stripe_account_id && (
                        <div style={{ fontSize: 12, color: brand.textMuted, fontFamily: fonts.mono, marginBottom: 2, overflowWrap: 'anywhere' }}>
                          {loc.stripe_account_id}
                        </div>
                      )}
                      {isConnected && loc.stripe_payout_interval && (
                        <div style={{ fontSize: 12, color: brand.textMuted }}>
                          Payout schedule: <strong style={{ color: brand.text }}>{loc.stripe_payout_interval}</strong>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Status description */}
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, marginBottom: 14 }}>
                    <span style={{ marginTop: 2 }}>{statusIcon(loc.stripe_onboarding_status)}</span>
                    <span style={{ fontSize: 12, color: brand.textMuted, lineHeight: 1.5 }}>
                      {statusText(loc.stripe_onboarding_status)}
                    </span>
                  </div>

                  {/* Per-location payout/dispute alert */}
                  {hasAlert && (
                    <div style={{
                      marginBottom: 12,
                      padding: '10px 12px',
                      borderRadius: 6,
                      background: brand.dangerBg,
                      border: `1px solid ${brand.danger}`,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 12,
                      color: brand.danger,
                    }}>
                      <ShieldAlert size={14} style={{ flexShrink: 0 }} />
                      <span>
                        {loc.stripe_payout_alert_message ||
                          `${loc.stripe_open_dispute_count} open dispute(s) require attention.`}
                      </span>
                    </div>
                  )}

                  {/* Inline account_not_found alert */}
                  {flash?.errorType === 'account_not_found' && flash.locationId === loc.id && (
                    <div style={{
                      marginBottom: 12,
                      padding: '10px 12px',
                      borderRadius: 6,
                      background: brand.dangerBg,
                      border: `1px solid ${brand.danger}`,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 12,
                      color: brand.danger,
                    }}>
                      <AlertCircle size={14} style={{ flexShrink: 0 }} />
                      <span>Connected account not found — this account ID is no longer valid. Disconnect and recreate to start over.</span>
                    </div>
                  )}

                  {/* Action buttons — 100% embedded, zero external Stripe redirects */}
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    {isNotConnected && (
                      <OButton
                        variant="gold"
                        icon={Link2}
                        onClick={() => openEmbedded(loc.id, 'onboarding')}
                      >
                        {activeWorkspaceMode === 'onboarding' ? 'Onboarding Open Below' : 'Set Up Clubhouse Payments'}
                      </OButton>
                    )}

                    {(isPending || isRestricted) && (
                      <>
                        <OButton
                          variant="gold"
                          icon={activeWorkspaceMode === 'onboarding' ? ChevronUp : Link2}
                          onClick={() =>
                            activeWorkspaceMode === 'onboarding'
                              ? closeEmbedded(loc.id)
                              : openEmbedded(loc.id, 'onboarding')
                          }
                        >
                          {activeWorkspaceMode === 'onboarding'
                            ? 'Hide Onboarding'
                            : isRestricted
                              ? 'Resolve Verification Requirements'
                              : 'Resume Verification'}
                        </OButton>
                        <OButton
                          variant="secondary"
                          icon={RefreshCw}
                          onClick={isSyncing ? undefined : () => handleSync(loc.id)}
                          style={isSyncing ? { opacity: 0.6, pointerEvents: 'none' } : undefined}
                        >
                          {isSyncing ? 'Syncing…' : 'Sync Status'}
                        </OButton>
                        <OButton
                          variant={flash?.errorType === 'account_not_found' && flash.locationId === loc.id ? 'gold' : 'ghost'}
                          icon={Link2Off}
                          onClick={isDisconnecting ? undefined : () => handleDisconnect(loc.id, true)}
                          style={isDisconnecting ? { opacity: 0.6, pointerEvents: 'none' } : undefined}
                        >
                          {isDisconnecting ? 'Resetting…' : 'Disconnect & Recreate'}
                        </OButton>
                      </>
                    )}

                    {isConnected && (
                      <>
                        <OButton
                          variant={activeWorkspaceMode === 'dashboard' ? 'secondary' : 'gold'}
                          icon={activeWorkspaceMode === 'dashboard' ? ChevronUp : ChevronDown}
                          onClick={() =>
                            activeWorkspaceMode === 'dashboard'
                              ? closeEmbedded(loc.id)
                              : openEmbedded(loc.id, 'dashboard')
                          }
                        >
                          {activeWorkspaceMode === 'dashboard' ? 'Hide Payouts & Settings' : 'View Balances & Payouts'}
                        </OButton>
                        <OButton
                          variant="secondary"
                          icon={RefreshCw}
                          onClick={isSyncing ? undefined : () => handleSync(loc.id)}
                          style={isSyncing ? { opacity: 0.6, pointerEvents: 'none' } : undefined}
                        >
                          {isSyncing ? 'Syncing…' : 'Sync Status'}
                        </OButton>
                        <OButton
                          variant="ghost"
                          icon={Link2Off}
                          onClick={isDisconnecting ? undefined : () => handleDisconnect(loc.id, false)}
                          style={isDisconnecting ? { opacity: 0.6, pointerEvents: 'none' } : undefined}
                        >
                          {isDisconnecting ? 'Disconnecting…' : 'Disconnect'}
                        </OButton>
                      </>
                    )}
                  </div>

                  {/* Embedded Stripe Connect Components Workspace */}
                  {activeWorkspaceMode && (
                    <EmbeddedConnectWorkspace
                      locationId={loc.id}
                      locationName={loc.name}
                      mode={activeWorkspaceMode}
                      onOnboardingExit={() => {
                        handleSync(loc.id);
                      }}
                    />
                  )}
                </div>
              </div>
            </OCard>
          );
        })}

        <div style={{ marginTop: 20 }}>
          <OCard style={{ background: brand.surfaceAlt }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <Info size={15} color={brand.info} style={{ flexShrink: 0, marginTop: 1 }} />
              <div style={{ fontSize: 12, color: brand.textMuted, lineHeight: 1.6 }}>
                <strong style={{ color: brand.text }}>Clubhouse Payments blended processing rate:</strong>{' '}
                {formatProcessingFeeSummary(processingFeeConfig)}. Processing fees are deducted automatically per card transaction; net proceeds are deposited to your connected bank account on your configured payout schedule.
              </div>
            </div>
          </OCard>
        </div>

        {royaltyOverview && (
          <OwnerRoyaltiesSection
            locations={locations}
            mandates={royaltyOverview.mandates}
            statements={royaltyOverview.statements}
            schemaReady={royaltyOverview.schemaReady}
          />
        )}
      </div>
    </div>
  );
}
