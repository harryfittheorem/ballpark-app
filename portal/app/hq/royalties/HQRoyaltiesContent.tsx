'use client';

import { useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { HQPageHeader } from '@/components/hq/HQPageHeader';
import { Button } from '@/components/ui';
import { brand, fonts, withAlpha } from '@/lib/ownerBrandTokens';
import { exportCsv } from '@/lib/exportCsv';
import {
  checkChargeEligibility,
  formatCentsUsd,
  isStatementEditable,
  shiftBillingMonth,
  type FranchisorAccountStatus,
  type RoyaltyStatementStatus,
} from '@/lib/royalties/calculations';
import type {
  HQMonthlyRoyaltiesPayload,
  HQRoyaltyStatementRow,
} from '@/lib/royalties/service';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  DollarSign,
  Download,
  ExternalLink,
  Landmark,
  Plus,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';

interface Props {
  initialData: HQMonthlyRoyaltiesPayload;
}

function statusPill(status: RoyaltyStatementStatus) {
  const cfg: Record<
    RoyaltyStatementStatus,
    { label: string; bg: string; color: string; icon: React.ElementType }
  > = {
    draft: { label: 'Draft', bg: brand.surfaceAlt, color: brand.textMuted, icon: Clock },
    ready: { label: 'Ready', bg: withAlpha(brand.info, '18'), color: brand.info, icon: CheckCircle2 },
    processing: { label: 'Processing ACH', bg: brand.warningBg, color: brand.warning, icon: Clock },
    paid: { label: 'Paid', bg: brand.successBg, color: brand.success, icon: CheckCircle2 },
    failed: { label: 'Failed', bg: brand.dangerBg, color: brand.danger, icon: XCircle },
  };
  const c = cfg[status] ?? cfg.draft;
  const Icon = c.icon;
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        padding: '3px 9px',
        borderRadius: 999,
        fontSize: 11,
        fontWeight: 700,
        background: c.bg,
        color: c.color,
        whiteSpace: 'nowrap',
      }}
    >
      <Icon size={12} />
      {c.label}
    </span>
  );
}

function franchisorStatusPill(status: FranchisorAccountStatus) {
  if (status === 'connected') {
    return (
      <span style={{ padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: brand.successBg, color: brand.success }}>
        Connected
      </span>
    );
  }
  if (status === 'pending') {
    return (
      <span style={{ padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: brand.warningBg, color: brand.warning }}>
        Pending Verification
      </span>
    );
  }
  if (status === 'restricted') {
    return (
      <span style={{ padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: brand.dangerBg, color: brand.danger }}>
        Action Required
      </span>
    );
  }
  return (
    <span style={{ padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: brand.surfaceAlt, color: brand.textMuted }}>
      Not Connected
    </span>
  );
}

function KPICard({
  label,
  value,
  sub,
  icon: Icon,
  accent = brand.goldDeep,
}: {
  label: string;
  value: string;
  sub?: string;
  icon: React.ElementType;
  accent?: string;
}) {
  return (
    <div
      style={{
        background: brand.surface,
        borderRadius: 12,
        border: `1px solid ${brand.border}`,
        padding: '18px 20px',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span
          style={{
            fontSize: 11,
            fontWeight: 700,
            color: brand.textMuted,
            letterSpacing: 0.8,
            textTransform: 'uppercase',
            fontFamily: fonts.display,
          }}
        >
          {label}
        </span>
        <div
          style={{
            width: 30,
            height: 30,
            borderRadius: 8,
            background: withAlpha(accent, '18'),
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon size={15} color={accent} />
        </div>
      </div>
      <div style={{ fontSize: 24, fontWeight: 800, color: brand.text, fontFamily: fonts.display, lineHeight: 1.1 }}>
        {value}
      </div>
      {sub && <div style={{ fontSize: 12, color: brand.textMuted }}>{sub}</div>}
    </div>
  );
}

export function HQRoyaltiesContent({ initialData }: Props) {
  const router = useRouter();
  const [data, setData] = useState<HQMonthlyRoyaltiesPayload>(initialData);
  const [loadingMonth, setLoadingMonth] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const [chargingIds, setChargingIds] = useState<Record<string, boolean>>({});
  const [batchCharging, setBatchCharging] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [flash, setFlash] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Adjustment modal state
  const [adjustStmt, setAdjustStmt] = useState<HQRoyaltyStatementRow | null>(null);
  const [adjDirection, setAdjDirection] = useState<'credit' | 'debit'>('credit');
  const [adjAmountDollars, setAdjAmountDollars] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjSaving, setAdjSaving] = useState(false);
  const [adjError, setAdjError] = useState<string | null>(null);

  // Franchisor setup modal state
  const [showFranchisorModal, setShowFranchisorModal] = useState(false);
  const [linkAccountId, setLinkAccountId] = useState(
    initialData.franchisorConfig.franchisorStripeAccountId ?? '',
  );
  const [linkAccountName, setLinkAccountName] = useState(
    initialData.franchisorConfig.franchisorAccountName ?? 'Infinite Hitting HQ',
  );
  const [defaultRatePct, setDefaultRatePct] = useState(
    (initialData.franchisorConfig.defaultRoyaltyRate * 100).toFixed(2),
  );
  const [notifyEmail, setNotifyEmail] = useState(
    initialData.franchisorConfig.notificationEmail ?? '',
  );
  const [franchisorBusy, setFranchisorBusy] = useState(false);
  const [franchisorError, setFranchisorError] = useState<string | null>(null);

  const hasFranchisorConnected =
    Boolean(data.franchisorConfig.franchisorStripeAccountId) &&
    data.franchisorConfig.franchisorAccountStatus === 'connected';

  const eligibleStatements = useMemo(() => {
    return data.statements.filter((stmt) =>
      checkChargeEligibility({
        status: stmt.status,
        totalDueCents: stmt.totalDueCents,
        hasFranchisorAccount: hasFranchisorConnected,
        mandateStatus: stmt.mandate.mandateStatus,
        hasStripeCustomer: Boolean(stmt.mandate.stripeCustomerId),
        hasStripePaymentMethod: Boolean(stmt.mandate.stripePaymentMethodId),
      }).eligible,
    );
  }, [data.statements, hasFranchisorConnected]);

  const selectedEligibleIds = useMemo(
    () => eligibleStatements.filter((s) => selectedIds[s.id]).map((s) => s.id),
    [eligibleStatements, selectedIds],
  );

  async function loadMonth(month: string, recalculate = false) {
    setLoadingMonth(!recalculate);
    setRecalculating(recalculate);
    setFlash(null);
    try {
      const res = await fetch(
        `/api/hq/royalties/statements?month=${encodeURIComponent(month)}${recalculate ? '&recalculate=1' : ''}`,
        { cache: 'no-store' },
      );
      const body = (await res.json()) as HQMonthlyRoyaltiesPayload & { ok?: boolean; error?: string };
      if (!res.ok || !body.ok) {
        throw new Error(body.error ?? 'Failed to load royalty statements');
      }
      setData(body);
      setSelectedIds({});
      router.replace(`/hq/royalties?month=${encodeURIComponent(month)}`, { scroll: false });
      if (recalculate) {
        setFlash({
          type: 'success',
          text: `Recalculated ${body.monthLabel} ledger figures across ${body.statements.length} location(s).`,
        });
      }
    } catch (err) {
      setFlash({ type: 'error', text: err instanceof Error ? err.message : 'Network error' });
    } finally {
      setLoadingMonth(false);
      setRecalculating(false);
    }
  }

  async function handleCharge(statementIds: string[], confirmLabel: string) {
    if (statementIds.length === 0) return;
    const totalCents = data.statements
      .filter((s) => statementIds.includes(s.id))
      .reduce((sum, s) => sum + s.totalDueCents, 0);

    const confirmed = window.confirm(
      `${confirmLabel}\n\n` +
        `Locations: ${statementIds.length}\n` +
        `Total ACH Collection: ${formatCentsUsd(totalCents)}\n` +
        `Destination Account: ${data.franchisorConfig.franchisorAccountName ?? data.franchisorConfig.franchisorStripeAccountId}\n\n` +
        `Proceed to initiate ACH Direct Debit collection?`,
    );
    if (!confirmed) return;

    const isBatch = statementIds.length > 1;
    if (isBatch) setBatchCharging(true);
    setChargingIds((prev) => {
      const next = { ...prev };
      for (const id of statementIds) next[id] = true;
      return next;
    });
    setFlash(null);

    try {
      const res = await fetch('/api/hq/royalties/charge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ statementIds }),
      });
      const body = (await res.json()) as {
        ok?: boolean;
        chargedCount?: number;
        failedCount?: number;
        error?: string;
        results?: Array<{ locationName: string; ok: boolean; status: string; error?: string }>;
      };

      if (!res.ok && !body.results) {
        throw new Error(body.error ?? 'Failed to initiate ACH royalty charge');
      }

      const charged = body.chargedCount ?? 0;
      const failed = body.failedCount ?? 0;
      const firstErr = body.results?.find((r) => !r.ok);

      if (failed === 0 && charged > 0) {
        setFlash({
          type: 'success',
          text: `Initiated ACH royalty collection for ${charged} location${charged === 1 ? '' : 's'}. Status will move to Paid automatically once ACH settles.`,
        });
      } else if (charged > 0 && failed > 0) {
        setFlash({
          type: 'error',
          text: `Initiated ${charged} charge(s); ${failed} failed (${firstErr?.locationName}: ${firstErr?.error ?? 'check details'}).`,
        });
      } else {
        setFlash({
          type: 'error',
          text: firstErr?.error ?? body.error ?? 'Royalty charge could not be initiated.',
        });
      }

      await loadMonth(data.billingMonth, false);
    } catch (err) {
      setFlash({ type: 'error', text: err instanceof Error ? err.message : 'Network error' });
    } finally {
      setBatchCharging(false);
      setChargingIds({});
    }
  }

  async function handleAddAdjustment(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustStmt) return;
    const parsedDollars = parseFloat(adjAmountDollars);
    if (!Number.isFinite(parsedDollars) || parsedDollars <= 0) {
      setAdjError('Enter a positive dollar amount.');
      return;
    }
    const reason = adjReason.trim();
    if (reason.length < 2) {
      setAdjError('Enter a brief reason for this adjustment.');
      return;
    }

    const signedCents =
      Math.round(parsedDollars * 100) * (adjDirection === 'credit' ? -1 : 1);

    setAdjSaving(true);
    setAdjError(null);
    try {
      const res = await fetch(`/api/hq/royalties/statements/${adjustStmt.id}/adjustments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amountCents: signedCents, reason }),
      });
      const body = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !body.ok) {
        throw new Error(body.error ?? 'Failed to add adjustment');
      }
      setAdjAmountDollars('');
      setAdjReason('');
      await loadMonth(data.billingMonth, false);
      setAdjustStmt(null);
      setFlash({ type: 'success', text: `Adjustment saved for ${adjustStmt.locationName}.` });
    } catch (err) {
      setAdjError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setAdjSaving(false);
    }
  }

  async function handleDeleteAdjustment(statementId: string, adjustmentId: string) {
    setAdjSaving(true);
    setAdjError(null);
    try {
      const res = await fetch(
        `/api/hq/royalties/statements/${statementId}/adjustments?adjustmentId=${encodeURIComponent(adjustmentId)}`,
        { method: 'DELETE' },
      );
      const body = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !body.ok) throw new Error(body.error ?? 'Failed to remove adjustment');
      await loadMonth(data.billingMonth, false);
      setAdjustStmt(null);
    } catch (err) {
      setAdjError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setAdjSaving(false);
    }
  }

  async function runFranchisorAction(
    action: 'create_and_onboard' | 'link_existing' | 'sync' | 'update_config' | 'disconnect',
  ) {
    setFranchisorBusy(true);
    setFranchisorError(null);
    try {
      if (action === 'disconnect') {
        if (!window.confirm('Disconnect the franchisor receiving Stripe account?')) {
          setFranchisorBusy(false);
          return;
        }
        const res = await fetch('/api/hq/royalties/franchisor-account', { method: 'DELETE' });
        const body = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !body.ok) throw new Error(body.error ?? 'Failed to disconnect');
        await loadMonth(data.billingMonth, false);
        setShowFranchisorModal(false);
        setFlash({ type: 'success', text: 'Franchisor receiving account disconnected.' });
        return;
      }

      const payload: Record<string, unknown> = { action };
      if (action === 'link_existing') {
        payload.stripeAccountId = linkAccountId.trim();
        payload.accountName = linkAccountName.trim();
      } else if (action === 'create_and_onboard') {
        payload.accountName = linkAccountName.trim() || 'Infinite Hitting HQ';
        payload.notificationEmail = notifyEmail.trim() || null;
      } else if (action === 'update_config') {
        const pct = parseFloat(defaultRatePct);
        if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
          throw new Error('Default royalty rate must be between 0% and 100%.');
        }
        payload.defaultRoyaltyRate = Math.round((pct / 100) * 10000) / 10000;
        payload.notificationEmail = notifyEmail.trim() || null;
      }

      const res = await fetch('/api/hq/royalties/franchisor-account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = (await res.json()) as {
        ok?: boolean;
        onboardingUrl?: string;
        error?: string;
      };
      if (!res.ok || !body.ok) throw new Error(body.error ?? 'Request failed');

      if (body.onboardingUrl) {
        window.location.href = body.onboardingUrl;
        return;
      }

      await loadMonth(data.billingMonth, false);
      setShowFranchisorModal(false);
      setFlash({
        type: 'success',
        text:
          action === 'sync'
            ? 'Synced franchisor receiving account status from Stripe.'
            : 'Franchisor royalty settings updated.',
      });
    } catch (err) {
      setFranchisorError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setFranchisorBusy(false);
    }
  }

  function handleExportCsv() {
    exportCsv(
      `hq-monthly-royalties-${data.billingMonth}.csv`,
      data.statements.map((s) => ({
        billingMonth: s.billingMonth,
        location: s.locationName,
        franchise: s.tenantName,
        grossRevenue: (s.grossRevenueCents / 100).toFixed(2),
        refunds: (s.refundsCents / 100).toFixed(2),
        netEligible: (s.netEligibleRevenueCents / 100).toFixed(2),
        ratePct: `${(s.royaltyRate * 100).toFixed(2)}%`,
        calculatedRoyalty: (s.calculatedRoyaltyCents / 100).toFixed(2),
        adjustments: (s.adjustmentCents / 100).toFixed(2),
        totalDue: (s.totalDueCents / 100).toFixed(2),
        achMandate: s.mandate.mandateStatus,
        status: s.status,
        paymentIntent: s.stripePaymentIntentId ?? '',
      })),
      [
        { label: 'Month', key: 'billingMonth' },
        { label: 'Location', key: 'location' },
        { label: 'Franchise', key: 'franchise' },
        { label: 'Gross Revenue ($)', key: 'grossRevenue' },
        { label: 'Refunds ($)', key: 'refunds' },
        { label: 'Net Eligible ($)', key: 'netEligible' },
        { label: 'Rate', key: 'ratePct' },
        { label: 'Calculated Royalty ($)', key: 'calculatedRoyalty' },
        { label: 'Adjustments ($)', key: 'adjustments' },
        { label: 'Total Due ($)', key: 'totalDue' },
        { label: 'ACH Mandate', key: 'achMandate' },
        { label: 'Status', key: 'status' },
        { label: 'Stripe PaymentIntent', key: 'paymentIntent' },
      ],
    );
  }

  const allEligibleSelected =
    eligibleStatements.length > 0 && selectedEligibleIds.length === eligibleStatements.length;

  function toggleSelectAll() {
    if (allEligibleSelected) {
      setSelectedIds({});
    } else {
      const next: Record<string, boolean> = {};
      for (const s of eligibleStatements) next[s.id] = true;
      setSelectedIds(next);
    }
  }

  const pendingOrFailedCount = data.summary.processingCount + data.summary.failedCount;
  const pendingOrFailedCents = data.summary.processingCents + data.summary.failedCents;

  return (
    <div style={{ padding: 28 }}>
      <HQPageHeader
        title="Monthly Royalties"
        icon={<Landmark size={22} />}
        subtitle="Franchisor monthly royalty statements · HQ-initiated ACH collection into the franchisor account"
        actions={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Button
              variant="secondary"
              size="sm"
              loading={recalculating}
              icon={<RefreshCw size={13} />}
              onClick={() => loadMonth(data.billingMonth, true)}
            >
              Recalculate
            </Button>
            <Button variant="secondary" size="sm" icon={<Download size={13} />} onClick={handleExportCsv}>
              Export CSV
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<Building2 size={13} />}
              onClick={() => {
                setFranchisorError(null);
                setShowFranchisorModal(true);
              }}
            >
              Franchisor Account
            </Button>
          </div>
        }
      />

      {!data.schemaReady && (
        <div
          role="alert"
          style={{
            marginBottom: 20,
            padding: '14px 18px',
            borderRadius: 12,
            background: brand.warningBg,
            border: `1px solid ${withAlpha(brand.warning, '50')}`,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            fontSize: 13,
            color: brand.text,
          }}
        >
          <AlertCircle size={18} color={brand.warning} style={{ flexShrink: 0 }} />
          <div>
            <strong>Database migration pending:</strong> Apply the HQ Monthly Royalties migration
            to enable royalty statement generation and ACH collection.
          </div>
        </div>
      )}

      {/* Franchisor Receiving Account Strip */}
      <div
        style={{
          marginBottom: 20,
          padding: '14px 18px',
          borderRadius: 12,
          background: hasFranchisorConnected ? brand.surface : brand.warningBg,
          border: `1px solid ${hasFranchisorConnected ? brand.border : withAlpha(brand.warning, '55')}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 10,
              background: hasFranchisorConnected ? brand.successBg : withAlpha(brand.warning, '22'),
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Building2 size={18} color={hasFranchisorConnected ? brand.success : brand.warning} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: brand.text }}>
                Franchisor Receiving Account: {data.franchisorConfig.franchisorAccountName ?? 'Not Configured'}
              </span>
              {franchisorStatusPill(data.franchisorConfig.franchisorAccountStatus)}
            </div>
            <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
              {data.franchisorConfig.franchisorStripeAccountId ? (
                <>
                  Destination <span style={{ fontFamily: fonts.mono }}>{data.franchisorConfig.franchisorStripeAccountId}</span>
                  {' · '}Default Rate {(data.franchisorConfig.defaultRoyaltyRate * 100).toFixed(2)}%
                  {data.franchisorConfig.notificationEmail ? ` · Receipts → ${data.franchisorConfig.notificationEmail}` : ''}
                </>
              ) : (
                'Connect Infinite Hitting HQ’s receiving Stripe account so ACH royalty collections settle directly into the franchisor account.'
              )}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {data.franchisorConfig.franchisorStripeAccountId && (
            <Button
              variant="secondary"
              size="sm"
              loading={franchisorBusy}
              icon={<RefreshCw size={12} />}
              onClick={() => runFranchisorAction('sync')}
            >
              Sync
            </Button>
          )}
          <Button
            variant={hasFranchisorConnected ? 'secondary' : 'primary'}
            size="sm"
            onClick={() => {
              setFranchisorError(null);
              setShowFranchisorModal(true);
            }}
          >
            {hasFranchisorConnected ? 'Manage Receiving Account' : 'Connect Franchisor Account'}
          </Button>
        </div>
      </div>

      {/* Month Picker Bar */}
      <div
        style={{
          marginBottom: 20,
          padding: '12px 16px',
          borderRadius: 12,
          background: brand.surface,
          border: `1px solid ${brand.border}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Button
            variant="secondary"
            size="sm"
            aria-label="Previous billing month"
            disabled={loadingMonth}
            onClick={() => loadMonth(shiftBillingMonth(data.billingMonth, -1), false)}
          >
            <ChevronLeft size={14} />
          </Button>
          <input
            type="month"
            aria-label="Billing month"
            value={data.billingMonth}
            disabled={loadingMonth}
            onChange={(e) => {
              if (e.target.value) loadMonth(e.target.value, false);
            }}
            style={{
              padding: '6px 10px',
              borderRadius: 8,
              border: `1px solid ${brand.border}`,
              background: brand.surfaceAlt,
              color: brand.text,
              fontSize: 13,
              fontWeight: 700,
              fontFamily: fonts.display,
            }}
          />
          <Button
            variant="secondary"
            size="sm"
            aria-label="Next billing month"
            disabled={loadingMonth}
            onClick={() => loadMonth(shiftBillingMonth(data.billingMonth, 1), false)}
          >
            <ChevronRight size={14} />
          </Button>
          <span
            style={{
              marginLeft: 6,
              padding: '3px 9px',
              borderRadius: 999,
              fontSize: 11,
              fontWeight: 700,
              background: data.isClosed ? brand.successBg : brand.warningBg,
              color: data.isClosed ? brand.success : brand.warning,
            }}
          >
            {data.isClosed ? 'Closed Month' : 'Month In Progress'}
          </span>
        </div>

        {/* Batch Charge Controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {selectedEligibleIds.length > 0 && (
            <Button
              size="sm"
              loading={batchCharging}
              icon={<Send size={13} />}
              onClick={() =>
                handleCharge(
                  selectedEligibleIds,
                  `Charge Monthly Royalties for ${selectedEligibleIds.length} Selected Location(s)`,
                )
              }
            >
              Charge Selected ({selectedEligibleIds.length})
            </Button>
          )}
          {eligibleStatements.length > 0 && (
            <Button
              variant={selectedEligibleIds.length > 0 ? 'secondary' : 'primary'}
              size="sm"
              loading={batchCharging}
              icon={<Send size={13} />}
              onClick={() =>
                handleCharge(
                  eligibleStatements.map((s) => s.id),
                  `Batch Charge All Ready Locations for ${data.monthLabel}`,
                )
              }
            >
              Charge All Ready ({eligibleStatements.length})
            </Button>
          )}
        </div>
      </div>

      {/* Flash banner */}
      {flash && (
        <div
          role={flash.type === 'error' ? 'alert' : 'status'}
          style={{
            marginBottom: 20,
            padding: '12px 16px',
            borderRadius: 10,
            background: flash.type === 'success' ? brand.successBg : brand.dangerBg,
            border: `1px solid ${flash.type === 'success' ? brand.success : brand.danger}`,
            color: flash.type === 'success' ? brand.success : brand.danger,
            fontSize: 13,
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          {flash.type === 'success' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
          <span>{flash.text}</span>
        </div>
      )}

      {/* KPI Row */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: 16,
          marginBottom: 24,
        }}
      >
        <KPICard
          label="Net Eligible Revenue"
          value={formatCentsUsd(data.summary.totalNetEligibleRevenueCents)}
          sub={`Gross ${formatCentsUsd(data.summary.totalGrossRevenueCents)} · Refunds ${formatCentsUsd(data.summary.totalRefundsCents)}`}
          icon={DollarSign}
          accent={brand.info}
        />
        <KPICard
          label="Total Royalty Due"
          value={formatCentsUsd(data.summary.totalDueCents)}
          sub={`Calculated ${formatCentsUsd(data.summary.totalCalculatedRoyaltyCents)} · Adj ${formatCentsUsd(data.summary.totalAdjustmentCents)}`}
          icon={Landmark}
          accent={brand.goldDeep}
        />
        <KPICard
          label="Collected (Paid)"
          value={formatCentsUsd(data.summary.paidCents)}
          sub={`${data.summary.paidCount} of ${data.summary.locationCount} locations settled`}
          icon={CheckCircle2}
          accent={brand.success}
        />
        <KPICard
          label="Processing / Failed"
          value={formatCentsUsd(pendingOrFailedCents)}
          sub={`${data.summary.processingCount} processing · ${data.summary.failedCount} failed · ${data.summary.readyCount} ready`}
          icon={pendingOrFailedCount > 0 ? AlertCircle : Clock}
          accent={data.summary.failedCount > 0 ? brand.danger : brand.warning}
        />
      </div>

      {/* Per-Location Statements Table */}
      <div
        style={{
          background: brand.surface,
          borderRadius: 12,
          border: `1px solid ${brand.border}`,
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            padding: '14px 18px',
            borderBottom: `1px solid ${brand.border}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ fontSize: 14, fontWeight: 700, color: brand.text, fontFamily: fonts.display }}>
            {data.monthLabel} — Location Royalty Statements ({data.statements.length})
          </div>
          <div style={{ fontSize: 12, color: brand.textMuted }}>
            {loadingMonth ? 'Loading…' : 'Review revenue, apply adjustments, then trigger ACH collection'}
          </div>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
            <thead>
              <tr style={{ background: brand.surfaceAlt }}>
                <th style={{ padding: '10px 8px', width: 30, textAlign: 'center' }}>
                  <input
                    type="checkbox"
                    aria-label="Select all ready locations"
                    checked={allEligibleSelected}
                    disabled={eligibleStatements.length === 0}
                    onChange={toggleSelectAll}
                  />
                </th>
                {[
                  'Location',
                  'Gross Rev',
                  'Refunds',
                  'Net Eligible',
                  'Rate',
                  'Calculated',
                  'Adjustments',
                  'Total Due',
                  'ACH Mandate',
                  'Status',
                  'Action',
                ].map((h) => (
                  <th
                    key={h}
                    style={{
                      padding: '10px 8px',
                      textAlign: ['Gross Rev', 'Refunds', 'Net Eligible', 'Rate', 'Calculated', 'Adjustments', 'Total Due'].includes(h)
                        ? 'right'
                        : 'left',
                      fontSize: 11,
                      fontWeight: 700,
                      color: brand.textMuted,
                      letterSpacing: 0.7,
                      textTransform: 'uppercase',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.statements.length === 0 ? (
                <tr>
                  <td colSpan={12} style={{ padding: 32, textAlign: 'center', color: brand.textMuted }}>
                    No active locations found for {data.monthLabel}.
                  </td>
                </tr>
              ) : (
                data.statements.map((stmt, idx) => {
                  const elig = checkChargeEligibility({
                    status: stmt.status,
                    totalDueCents: stmt.totalDueCents,
                    hasFranchisorAccount: hasFranchisorConnected,
                    mandateStatus: stmt.mandate.mandateStatus,
                    hasStripeCustomer: Boolean(stmt.mandate.stripeCustomerId),
                    hasStripePaymentMethod: Boolean(stmt.mandate.stripePaymentMethodId),
                  });
                  const editable = isStatementEditable(stmt.status);
                  const isCharging = Boolean(chargingIds[stmt.id]);

                  return (
                    <tr
                      key={stmt.id}
                      style={{
                        borderTop: idx > 0 ? `1px solid ${brand.border}` : 'none',
                        background: stmt.status === 'failed' ? withAlpha(brand.danger, '08') : undefined,
                      }}
                    >
                      <td style={{ padding: '12px 12px', textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${stmt.locationName}`}
                          disabled={!elig.eligible}
                          checked={Boolean(selectedIds[stmt.id])}
                          onChange={(e) =>
                            setSelectedIds((prev) => ({ ...prev, [stmt.id]: e.target.checked }))
                          }
                        />
                      </td>
                      <td style={{ padding: '12px 12px' }}>
                        <div style={{ fontWeight: 700, color: brand.text }}>{stmt.locationName}</div>
                        <div style={{ fontSize: 11, color: brand.textMuted }}>{stmt.tenantName}</div>
                        {stmt.failureReason && (
                          <div style={{ fontSize: 11, color: brand.danger, marginTop: 3 }}>
                            {stmt.failureReason}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '12px 12px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {formatCentsUsd(stmt.grossRevenueCents)}
                      </td>
                      <td style={{ padding: '12px 12px', textAlign: 'right', color: stmt.refundsCents > 0 ? brand.danger : brand.textMuted, whiteSpace: 'nowrap' }}>
                        {stmt.refundsCents > 0 ? `-${formatCentsUsd(stmt.refundsCents)}` : '$0.00'}
                      </td>
                      <td style={{ padding: '12px 12px', textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap' }}>
                        {formatCentsUsd(stmt.netEligibleRevenueCents)}
                      </td>
                      <td style={{ padding: '12px 12px', textAlign: 'right', color: brand.textMuted, whiteSpace: 'nowrap' }}>
                        {(stmt.royaltyRate * 100).toFixed(2)}%
                      </td>
                      <td style={{ padding: '12px 12px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {formatCentsUsd(stmt.calculatedRoyaltyCents)}
                      </td>
                      <td style={{ padding: '12px 12px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <span
                            style={{
                              color:
                                stmt.adjustmentCents < 0
                                  ? brand.success
                                  : stmt.adjustmentCents > 0
                                    ? brand.warning
                                    : brand.textMuted,
                              fontWeight: stmt.adjustmentCents !== 0 ? 700 : 400,
                            }}
                          >
                            {stmt.adjustmentCents > 0 ? '+' : ''}
                            {formatCentsUsd(stmt.adjustmentCents)}
                          </span>
                          {editable && (
                            <button
                              type="button"
                              title="Add or manage manual adjustments"
                              onClick={() => {
                                setAdjustStmt(stmt);
                                setAdjDirection('credit');
                                setAdjAmountDollars('');
                                setAdjReason('');
                                setAdjError(null);
                              }}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                width: 22,
                                height: 22,
                                borderRadius: 6,
                                border: `1px solid ${brand.border}`,
                                background: brand.surfaceAlt,
                                color: brand.text,
                                cursor: 'pointer',
                              }}
                            >
                              <SlidersHorizontal size={11} />
                            </button>
                          )}
                        </div>
                        {stmt.adjustments.length > 0 && (
                          <div style={{ fontSize: 10, color: brand.textMuted, marginTop: 2 }}>
                            {stmt.adjustments.length} item{stmt.adjustments.length === 1 ? '' : 's'}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '12px 12px', textAlign: 'right', fontWeight: 800, color: brand.text, whiteSpace: 'nowrap' }}>
                        {formatCentsUsd(stmt.totalDueCents)}
                      </td>
                      <td style={{ padding: '12px 12px', whiteSpace: 'nowrap' }}>
                        {stmt.mandate.mandateStatus === 'active' ? (
                          <div>
                            <div style={{ fontSize: 12, fontWeight: 600, color: brand.success }}>
                              {stmt.mandate.bankName ?? 'US Bank'} ••••{stmt.mandate.bankLast4 ?? '—'}
                            </div>
                            <div style={{ fontSize: 10, color: brand.textMuted }}>ACH Authorized</div>
                          </div>
                        ) : (
                          <span style={{ fontSize: 11, color: brand.textMuted }}>
                            {stmt.mandate.mandateStatus === 'pending'
                              ? 'Pending verification'
                              : stmt.mandate.mandateStatus === 'revoked'
                                ? 'Revoked'
                                : 'Not linked'}
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '12px 12px', whiteSpace: 'nowrap' }}>
                        {statusPill(stmt.status)}
                        {stmt.paidAt && (
                          <div style={{ fontSize: 10, color: brand.textMuted, marginTop: 2 }}>
                            {new Date(stmt.paidAt).toLocaleDateString()}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '12px 12px', whiteSpace: 'nowrap' }}>
                        {stmt.status === 'paid' ? (
                          stmt.receiptUrl ? (
                            <a
                              href={stmt.receiptUrl}
                              target="_blank"
                              rel="noreferrer"
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                fontSize: 12,
                                fontWeight: 600,
                                color: brand.goldDeep,
                                textDecoration: 'none',
                              }}
                            >
                              Receipt <ExternalLink size={12} />
                            </a>
                          ) : (
                            <span style={{ fontSize: 12, color: brand.success, fontWeight: 600 }}>Settled</span>
                          )
                        ) : stmt.status === 'processing' ? (
                          <span style={{ fontSize: 12, color: brand.warning, fontWeight: 600 }}>Awaiting ACH</span>
                        ) : (
                          <Button
                            size="sm"
                            variant={stmt.status === 'failed' ? 'secondary' : 'primary'}
                            disabled={!elig.eligible || isCharging || batchCharging}
                            loading={isCharging}
                            title={!elig.eligible ? elig.reason : 'Initiate ACH royalty collection'}
                            onClick={() =>
                              handleCharge(
                                [stmt.id],
                                `Charge Monthly Royalty — ${stmt.locationName} (${stmt.billingMonth})`,
                              )
                            }
                          >
                            {stmt.status === 'failed' ? 'Retry Charge' : 'Charge Royalty'}
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Manual Adjustment Modal */}
      {adjustStmt && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Adjust royalty statement for ${adjustStmt.locationName}`}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 60,
            background: 'rgba(0,0,0,0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: 480,
              background: brand.surface,
              borderRadius: 14,
              border: `1px solid ${brand.border}`,
              padding: 22,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: brand.text, fontFamily: fonts.display }}>
                  Royalty Adjustments — {adjustStmt.locationName}
                </h3>
                <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
                  {data.monthLabel} · Base calculated royalty: {formatCentsUsd(adjustStmt.calculatedRoyaltyCents)}
                </div>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setAdjustStmt(null)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: brand.textMuted }}
              >
                <X size={18} />
              </button>
            </div>

            {adjustStmt.adjustments.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: brand.textMuted, marginBottom: 6 }}>
                  Existing Line-Item Adjustments
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {adjustStmt.adjustments.map((adj) => (
                    <div
                      key={adj.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: brand.surfaceAlt,
                        fontSize: 12,
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600, color: brand.text }}>{adj.reason}</div>
                        {adj.createdByEmail && (
                          <div style={{ fontSize: 11, color: brand.textMuted }}>{adj.createdByEmail}</div>
                        )}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontWeight: 700, color: adj.amountCents < 0 ? brand.success : brand.warning }}>
                          {adj.amountCents > 0 ? '+' : ''}
                          {formatCentsUsd(adj.amountCents)}
                        </span>
                        <button
                          type="button"
                          title="Remove adjustment"
                          disabled={adjSaving}
                          onClick={() => handleDeleteAdjustment(adjustStmt.id, adj.id)}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', color: brand.danger }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={handleAddAdjustment} style={{ display: 'grid', gap: 12 }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setAdjDirection('credit')}
                  style={{
                    flex: 1,
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: `1px solid ${adjDirection === 'credit' ? brand.success : brand.border}`,
                    background: adjDirection === 'credit' ? brand.successBg : brand.surfaceAlt,
                    color: adjDirection === 'credit' ? brand.success : brand.textMuted,
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: 'pointer',
                  }}
                >
                  Credit (Reduce Royalty)
                </button>
                <button
                  type="button"
                  onClick={() => setAdjDirection('debit')}
                  style={{
                    flex: 1,
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: `1px solid ${adjDirection === 'debit' ? brand.warning : brand.border}`,
                    background: adjDirection === 'debit' ? brand.warningBg : brand.surfaceAlt,
                    color: adjDirection === 'debit' ? brand.warning : brand.textMuted,
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: 'pointer',
                  }}
                >
                  Debit (Add to Royalty)
                </button>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: brand.text, marginBottom: 4 }}>
                  Amount (USD)
                </label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  placeholder="0.00"
                  value={adjAmountDollars}
                  onChange={(e) => setAdjAmountDollars(e.target.value)}
                  className="ui-input w-full"
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: brand.text, marginBottom: 4 }}>
                  Reason
                </label>
                <input
                  type="text"
                  required
                  maxLength={500}
                  placeholder="e.g. Promotional launch credit or prior-month reconciliation"
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  className="ui-input w-full"
                />
              </div>

              {adjError && (
                <div role="alert" style={{ fontSize: 12, color: brand.danger }}>
                  {adjError}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                <Button type="button" variant="secondary" size="sm" onClick={() => setAdjustStmt(null)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" loading={adjSaving} icon={<Plus size={13} />}>
                  Add Adjustment
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Franchisor Receiving Account Setup Modal */}
      {showFranchisorModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Franchisor Receiving Stripe Account Setup"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 60,
            background: 'rgba(0,0,0,0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: 520,
              background: brand.surface,
              borderRadius: 14,
              border: `1px solid ${brand.border}`,
              padding: 22,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: brand.text, fontFamily: fonts.display }}>
                  Franchisor Receiving Account &amp; Royalty Config
                </h3>
                <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
                  ACH royalty collections route directly into this Infinite Hitting HQ Stripe account.
                </div>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setShowFranchisorModal(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: brand.textMuted }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ display: 'grid', gap: 16 }}>
              {/* Option 1: Create & Onboard */}
              <div style={{ padding: 14, borderRadius: 10, background: brand.surfaceAlt, border: `1px solid ${brand.border}` }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: brand.text, marginBottom: 4 }}>
                  Option 1: Onboard Infinite Hitting HQ Receiving Account
                </div>
                <div style={{ fontSize: 12, color: brand.textMuted, marginBottom: 10 }}>
                  Create or resume Stripe Connect Express onboarding for the franchisor’s bank account.
                </div>
                <Button
                  size="sm"
                  loading={franchisorBusy}
                  onClick={() => runFranchisorAction('create_and_onboard')}
                >
                  {data.franchisorConfig.franchisorStripeAccountId
                    ? 'Resume Stripe Onboarding'
                    : 'Create & Onboard Franchisor Account'}
                </Button>
              </div>

              {/* Option 2: Link existing Stripe Connected Account */}
              <div style={{ padding: 14, borderRadius: 10, background: brand.surfaceAlt, border: `1px solid ${brand.border}`, display: 'grid', gap: 10 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: brand.text }}>
                  Option 2: Link Existing Stripe Account ID
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: brand.textMuted, marginBottom: 3 }}>
                      Stripe Account ID
                    </label>
                    <input
                      type="text"
                      placeholder="acct_..."
                      value={linkAccountId}
                      onChange={(e) => setLinkAccountId(e.target.value)}
                      className="ui-input w-full"
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: brand.textMuted, marginBottom: 3 }}>
                      Display Name
                    </label>
                    <input
                      type="text"
                      placeholder="Infinite Hitting HQ"
                      value={linkAccountName}
                      onChange={(e) => setLinkAccountName(e.target.value)}
                      className="ui-input w-full"
                    />
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={franchisorBusy}
                    onClick={() => runFranchisorAction('link_existing')}
                  >
                    Verify &amp; Link Account
                  </Button>
                  {data.franchisorConfig.franchisorStripeAccountId && (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={franchisorBusy}
                      onClick={() => runFranchisorAction('disconnect')}
                    >
                      Disconnect
                    </Button>
                  )}
                </div>
              </div>

              {/* Default Rate & Notification Email */}
              <div style={{ padding: 14, borderRadius: 10, background: brand.surfaceAlt, border: `1px solid ${brand.border}`, display: 'grid', gap: 10 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: brand.text }}>
                  Default Monthly Rate &amp; Receipts
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: 8 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: brand.textMuted, marginBottom: 3 }}>
                      Default Rate (%)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.05"
                      value={defaultRatePct}
                      onChange={(e) => setDefaultRatePct(e.target.value)}
                      className="ui-input w-full"
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: brand.textMuted, marginBottom: 3 }}>
                      HQ Receipt / Alert Email
                    </label>
                    <input
                      type="email"
                      placeholder="finance@infinitehitting.com"
                      value={notifyEmail}
                      onChange={(e) => setNotifyEmail(e.target.value)}
                      className="ui-input w-full"
                    />
                  </div>
                </div>
                <div>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={franchisorBusy}
                    onClick={() => runFranchisorAction('update_config')}
                  >
                    Save Royalty Config
                  </Button>
                </div>
              </div>

              {franchisorError && (
                <div role="alert" style={{ fontSize: 12, color: brand.danger }}>
                  {franchisorError}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
