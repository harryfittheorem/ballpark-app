'use client';

import { useState, useEffect, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { brand, fonts } from '@/lib/ownerBrandTokens';
import {
  KPICard,
  OButton,
  PageHeader,
  SectionHeader,
  OPageBody,
  OCard,
  Chip,
  FlashToast,
} from '@/components/owner/ui';
import { BillingDrawer } from '@/components/owner/BillingDrawer';
import {
  CheckCircle2,
  AlertCircle,
  Download,
  FileText,
  ShoppingBag,
  ChevronRight,
  RotateCcw,
  TrendingUp,
  Search,
  MinusCircle,
  Layers,
  ExternalLink,
} from 'lucide-react';
import type {
  BillingData,
  FailedPayment,
  MembershipPackage,
  RecentTransaction,
} from '@/lib/supabase/ownerQueries';
import {
  formatCurrency,
  formatShortTxId,
  formatTransactionDateTime,
  isTransactionRefunded,
  toTitleCase,
  type TransactionStatusFilter,
} from '@/lib/transactionsTableUtils';
import { exportCsv } from '@/lib/exportCsv';
import { PlayerLink } from '@/components/owner/PlayerLink';
import { TransactionsTable } from '@/components/owner/TransactionsTable';

type Props = {
  data: BillingData;
  failedPayments?: FailedPayment[];
  failedPaymentsError?: string | null;
};

type DrawerKind =
  | null
  | 'collected'
  | 'refunded'
  | 'net'
  | 'outstanding'
  | 'packages'
  | 'autoCollect';

type PackageCategory = 'recurring' | 'one_time';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const drawerInputStyle: React.CSSProperties = {
  padding: '8px 10px',
  borderRadius: 8,
  fontSize: 13,
  border: `1px solid ${brand.border}`,
  background: brand.surfaceAlt,
  color: brand.text,
  fontFamily: fonts.body,
  outline: 'none',
};

function isSameCalendarMonth(isoOrDate: string | undefined, refDate: Date): boolean {
  if (!isoOrDate) return false;
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return false;
  return d.getFullYear() === refDate.getFullYear() && d.getMonth() === refDate.getMonth();
}

function getPackageRevenue(pkg: MembershipPackage, category: PackageCategory): number {
  return category === 'recurring' ? pkg.mrr : (pkg.collected ?? 0);
}

// ── Component ──────────────────────────────────────────────────────────────

export function BillingContent({ data, failedPayments = [], failedPaymentsError = null }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [toast, setToast] = useState<string | null>(null);

  // Contextual drawer state
  const [activeDrawer, setActiveDrawer] = useState<DrawerKind>(null);
  const [autoCollectFilter, setAutoCollectFilter] = useState<'all' | 'paid' | 'failed'>('all');
  const [drawerSearch, setDrawerSearch] = useState('');
  const [drawerMethodFilter, setDrawerMethodFilter] = useState('all');

  // Revenue by Package category toggle
  const hasRecurringPackages = useMemo(
    () => data.packages.some(p => p.planType === 'eft'),
    [data.packages],
  );
  const [packageTab, setPackageTab] = useState<PackageCategory>(() =>
    hasRecurringPackages ? 'recurring' : 'one_time',
  );

  // Transactions table external filter presets (URL-synced or applied via drawer CTA)
  const [txRange, setTxRange] = useState<'all' | 'today' | 'mtd'>(() => {
    const r = searchParams.get('range');
    return r === 'today' || r === 'mtd' ? r : 'all';
  });
  const [txStatus, setTxStatus] = useState<TransactionStatusFilter>(() => {
    const s = searchParams.get('status');
    return s === 'paid' || s === 'failed' || s === 'refunded' || s === 'disputed' || s === 'refunded_or_disputed' || s === 'waived' ? s : 'all';
  });
  const [txMethod, setTxMethod] = useState<'all' | 'EFT'>(() => {
    return searchParams.get('method')?.toUpperCase() === 'EFT' ? 'EFT' : 'all';
  });

  useEffect(() => {
    const r = searchParams.get('range');
    const s = searchParams.get('status');
    const m = searchParams.get('method');
    if (r === 'today' || r === 'mtd') setTxRange(r);
    if (s === 'paid' || s === 'failed' || s === 'refunded' || s === 'disputed' || s === 'refunded_or_disputed' || s === 'waived') setTxStatus(s);
    if (m?.toUpperCase() === 'EFT') setTxMethod('EFT');
  }, [searchParams]);

  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(null), 3500);
      return () => clearTimeout(t);
    }
  }, [toast]);

  const openDrawer = (kind: Exclude<DrawerKind, null>) => {
    setDrawerSearch('');
    setDrawerMethodFilter('all');
    setActiveDrawer(kind);
  };

  const openAutoCollectDrawer = (filter: 'all' | 'paid' | 'failed') => {
    setDrawerSearch('');
    setAutoCollectFilter(filter);
    setActiveDrawer('autoCollect');
  };

  const closeDrawer = () => setActiveDrawer(null);

  // Reference date derived from fetchedAt when valid (keeps SSR/hydration deterministic)
  const refDate = useMemo(() => {
    const parsed = data.fetchedAt ? new Date(data.fetchedAt) : new Date();
    return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  }, [data.fetchedAt]);

  const currentMonthLabel = `${MONTH_NAMES[refDate.getMonth()]} ${refDate.getFullYear()}`;
  const kpis = data.kpis;
  const mtdAdj = data.mtdAdjustments ?? {
    collected: kpis.collectedMtd,
    refunded: 0,
    disputed: 0,
    net: kpis.collectedMtd,
  };

  const allTransactions = data.recentTransactions;

  // Filtered transactions for page-level CSV Export
  const filteredExportTransactions = useMemo(() => {
    return allTransactions.filter(tx => {
      if (txStatus !== 'all' && tx.status !== txStatus) return false;
      if (txMethod === 'EFT' && !tx.method.toUpperCase().includes('EFT')) return false;
      if (txRange !== 'all') {
        const txDate = new Date(tx.createdAt ?? tx.date);
        if (Number.isNaN(txDate.getTime())) return false;
        if (txRange === 'today') {
          if (
            txDate.getFullYear() !== refDate.getFullYear() ||
            txDate.getMonth() !== refDate.getMonth() ||
            txDate.getDate() !== refDate.getDate()
          ) return false;
        } else if (txRange === 'mtd') {
          if (txDate.getFullYear() !== refDate.getFullYear() || txDate.getMonth() !== refDate.getMonth()) return false;
        }
      }
      return true;
    });
  }, [allTransactions, txStatus, txMethod, txRange, refDate]);

  // MTD subsets for KPI drawers
  const mtdCollectedTxs = useMemo(
    () => allTransactions.filter(tx => tx.status === 'paid' && isSameCalendarMonth(tx.createdAt ?? tx.date, refDate)),
    [allTransactions, refDate],
  );
  const mtdRefundedTxs = useMemo(
    () => allTransactions.filter(tx => isTransactionRefunded(tx) && isSameCalendarMonth(tx.createdAt ?? tx.date, refDate)),
    [allTransactions, refDate],
  );

  // Outstanding payments: prefer live failedPayments from getFailedPayments
  const outstandingPayments = failedPayments;
  const pausedOutstandingCount = useMemo(
    () => outstandingPayments.filter(p => p.isPaused).length,
    [outstandingPayments],
  );

  // Auto-Collect Health (strictly 30-day recurring EFT attempts)
  const hasScopedAttempts = Array.isArray(data.autoCollectAttempts);
  const autoCollectAttempts = useMemo(
    () => (data.autoCollectAttempts ?? []).filter(tx => tx.status === 'paid' || tx.status === 'failed'),
    [data.autoCollectAttempts],
  );
  const paidCount = hasScopedAttempts ? autoCollectAttempts.filter(tx => tx.status === 'paid').length : data.paidCount;
  const failedCount = hasScopedAttempts ? autoCollectAttempts.filter(tx => tx.status === 'failed').length : data.failedCount;
  const totalAttempted = paidCount + failedCount;
  const successRate = totalAttempted > 0 ? Math.round((paidCount / totalAttempted) * 100) : 100;
  const autoCollectStatus = totalAttempted === 0
    ? { label: 'No Attempts', color: 'default' as const, Icon: MinusCircle }
    : successRate >= 95
    ? { label: 'Healthy', color: 'success' as const, Icon: CheckCircle2 }
    : successRate >= 85
    ? { label: 'Monitor', color: 'warning' as const, Icon: AlertCircle }
    : { label: 'Needs Attention', color: 'danger' as const, Icon: AlertCircle };

  // Revenue by Package — strictly separated into Recurring (MRR) vs One-Time (Collected)
  const recurringPackages = useMemo(
    () => [...data.packages].filter(p => p.planType === 'eft').sort((a, b) => b.mrr - a.mrr),
    [data.packages],
  );
  const oneTimePackages = useMemo(
    () => [...data.packages].filter(p => p.planType !== 'eft').sort((a, b) => (b.collected ?? 0) - (a.collected ?? 0)),
    [data.packages],
  );
  const activePackages = packageTab === 'recurring' ? recurringPackages : oneTimePackages;
  const activeCategoryTotal = useMemo(
    () => activePackages.reduce((sum, p) => sum + getPackageRevenue(p, packageTab), 0),
    [activePackages, packageTab],
  );
  const topFivePackages = useMemo(() => activePackages.slice(0, 5), [activePackages]);

  // Drawer filtered lists
  const drawerQuery = drawerSearch.trim().toLowerCase();

  const filteredCollectedDrawerTxs = useMemo(() => {
    return mtdCollectedTxs.filter(tx => {
      if (drawerMethodFilter !== 'all' && tx.method.toUpperCase() !== drawerMethodFilter) return false;
      if (!drawerQuery) return true;
      const shortId = formatShortTxId(tx.id, tx.stripePaymentIntentId).toLowerCase();
      return (
        tx.member.toLowerCase().includes(drawerQuery) ||
        tx.package.toLowerCase().includes(drawerQuery) ||
        shortId.includes(drawerQuery)
      );
    });
  }, [mtdCollectedTxs, drawerMethodFilter, drawerQuery]);

  const collectedDrawerMethods = useMemo(() => {
    const s = new Set<string>();
    for (const tx of mtdCollectedTxs) {
      if (tx.method) s.add(tx.method.toUpperCase());
    }
    return [...s].sort();
  }, [mtdCollectedTxs]);

  const filteredRefundedDrawerTxs = useMemo(() => {
    if (!drawerQuery) return mtdRefundedTxs;
    return mtdRefundedTxs.filter(tx => {
      const shortId = formatShortTxId(tx.id, tx.stripePaymentIntentId).toLowerCase();
      return (
        tx.member.toLowerCase().includes(drawerQuery) ||
        tx.package.toLowerCase().includes(drawerQuery) ||
        shortId.includes(drawerQuery)
      );
    });
  }, [mtdRefundedTxs, drawerQuery]);

  const filteredOutstanding = useMemo(() => {
    if (!drawerQuery) return outstandingPayments;
    return outstandingPayments.filter(p =>
      p.member.toLowerCase().includes(drawerQuery) ||
      p.parent.toLowerCase().includes(drawerQuery) ||
      p.package.toLowerCase().includes(drawerQuery) ||
      p.reason.toLowerCase().includes(drawerQuery),
    );
  }, [outstandingPayments, drawerQuery]);

  const filteredDrawerPackages = useMemo(() => {
    if (!drawerQuery) return activePackages;
    return activePackages.filter(p => p.name.toLowerCase().includes(drawerQuery));
  }, [activePackages, drawerQuery]);

  const filteredAutoCollectAttempts = useMemo(() => {
    const byStatus = autoCollectFilter === 'paid'
      ? autoCollectAttempts.filter(tx => tx.status === 'paid')
      : autoCollectFilter === 'failed'
      ? autoCollectAttempts.filter(tx => tx.status === 'failed')
      : autoCollectAttempts;
    if (!drawerQuery) return byStatus;
    return byStatus.filter(tx =>
      tx.member.toLowerCase().includes(drawerQuery) ||
      tx.package.toLowerCase().includes(drawerQuery),
    );
  }, [autoCollectAttempts, autoCollectFilter, drawerQuery]);

  const handleExport = () => {
    exportCsv(
      `billing-transactions-${new Date().toISOString().slice(0, 10)}.csv`,
      filteredExportTransactions as unknown as Record<string, unknown>[],
      [
        { label: 'Date',    key: 'date' },
        { label: 'Member',  key: 'member' },
        { label: 'Package', key: 'package' },
        { label: 'Amount',  key: 'amount' },
        { label: 'Method',  key: 'method' },
        { label: 'Status',  key: 'status' },
      ],
    );
    setToast(`Exported ${filteredExportTransactions.length} transactions as CSV`);
  };

  const handleGenerateStatement = () => {
    const rows = [
      { label: 'MRR',                   value: `$${kpis.mrr.toLocaleString()}` },
      { label: 'Collected (MTD)',       value: formatCurrency(mtdAdj.collected) },
      { label: 'Refunded (MTD)',        value: formatCurrency(mtdAdj.refunded) },
      { label: 'Disputed (MTD)',        value: formatCurrency(mtdAdj.disputed) },
      { label: 'Net Collected (MTD)',   value: formatCurrency(mtdAdj.net) },
      { label: 'Auto-Pay Rate',         value: `${kpis.autoPayRate}%` },
      { label: 'Past Due',              value: formatCurrency(kpis.pastDue) },
      { label: 'Active Members',        value: String(kpis.activeMembers) },
      { label: 'Success Rate',          value: totalAttempted > 0 ? `${successRate}%` : 'Unavailable — no payment attempts recorded' },
      { label: 'Failed Payments · 30d', value: String(kpis.failedPaymentsCount) },
    ];

    exportCsv(
      `billing-statement-${new Date().toISOString().slice(0, 10)}.csv`,
      rows as unknown as Record<string, unknown>[],
      [{ label: 'Metric', key: 'label' }, { label: 'Value', key: 'value' }],
    );
    setToast('Statement downloaded as CSV');
  };

  const applyFilterToTransactionsTable = (status: TransactionStatusFilter, range: 'all' | 'today' | 'mtd') => {
    setTxRange(range);
    setTxStatus(status);
    setTxMethod('all');
    closeDrawer();
  };

  const renderDrawerTransactionRow = (tx: RecentTransaction, showRefundDetail = false) => {
    const { datePart, timePart } = formatTransactionDateTime(tx.createdAt, tx.date);
    const displayName = toTitleCase(tx.member);
    const refundedAmt = tx.refundedAmount && tx.refundedAmount > 0
      ? tx.refundedAmount
      : tx.status === 'refunded'
      ? tx.amount
      : 0;
    const StatusIcon =
      tx.status === 'paid' && !showRefundDetail
        ? CheckCircle2
        : tx.status === 'failed'
        ? AlertCircle
        : RotateCcw;
    const badgeColor =
      showRefundDetail || tx.status === 'refunded'
        ? 'warning'
        : tx.status === 'paid'
        ? 'success'
        : 'danger';
    const badgeLabel =
      showRefundDetail && tx.status === 'paid' && refundedAmt < tx.amount
        ? 'Partial Refund'
        : showRefundDetail || tx.status === 'refunded'
        ? 'Refunded'
        : tx.status === 'paid'
        ? 'Paid'
        : 'Failed';

    return (
      <div
        key={tx.id}
        style={{
          padding: '12px 14px',
          borderRadius: 9,
          border: `1px solid ${brand.border}`,
          background: brand.surfaceAlt,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: brand.text }}>
            {tx.kidId || tx.membershipId ? (
              <PlayerLink name={displayName} reference={tx} section="payment-history" />
            ) : (
              displayName
            )}
          </div>
          <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
            {tx.package} · <span suppressHydrationWarning>{datePart}{timePart ? ` · ${timePart}` : ''}</span>
          </div>
        </div>
        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          <div style={{ fontFamily: fonts.mono, fontSize: 14, fontWeight: 700, color: showRefundDetail ? brand.warning : brand.text }}>
            {showRefundDetail ? `-${formatCurrency(refundedAmt)}` : formatCurrency(tx.amount)}
          </div>
          <div style={{ marginTop: 4, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 12, fontFamily: fonts.mono, color: brand.textMuted }}>{tx.method}</span>
            <Chip color={badgeColor} size="sm">
              <StatusIcon size={10} aria-hidden="true" />
              <span>{badgeLabel}</span>
            </Chip>
          </div>
        </div>
      </div>
    );
  };

  const renderPackageRow = (pkg: MembershipPackage, index: number, totalRows: number, category: PackageCategory, categoryTotal: number) => {
    const rev = getPackageRevenue(pkg, category);
    const sharePct = categoryTotal > 0 ? Math.round((rev / categoryTotal) * 1000) / 10 : 0;
    const barWidth = rev > 0 ? Math.max(sharePct, 3) : 0;
    const isRecurring = category === 'recurring';

    return (
      <div
        key={`${category}-${pkg.name}`}
        style={{
          padding: '11px 0',
          borderBottom: index < totalRows - 1 ? `1px solid ${brand.border}` : 'none',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, marginBottom: 6 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: brand.text }}>{pkg.name}</div>
            <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
              {pkg.activeCount} active · ${pkg.price.toLocaleString()}{isRecurring ? '/mo' : ' one-time'}
            </div>
          </div>
          <div style={{ textAlign: 'right', flexShrink: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 700, fontFamily: fonts.mono, color: brand.text }}>
              {isRecurring ? `$${rev.toLocaleString()}/mo` : `$${rev.toLocaleString()}`}
            </div>
            <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 600 }}>
              {sharePct}% share
            </div>
          </div>
        </div>
        <div style={{ height: 5, background: brand.border, borderRadius: 999, overflow: 'hidden' }}>
          <div
            className="gx-grow-x"
            style={{
              width: `${Math.min(100, barWidth)}%`,
              height: '100%',
              borderRadius: 999,
              background: isRecurring ? brand.goldDeep : brand.success,
            }}
          />
        </div>
      </div>
    );
  };

  // Net reconciliation proportions
  const netSharePct = mtdAdj.collected > 0 ? Math.max(0, Math.min(100, Math.round((mtdAdj.net / mtdAdj.collected) * 100))) : 0;
  const refundedSharePct = mtdAdj.collected > 0 ? Math.max(0, Math.min(100, Math.round((mtdAdj.refunded / mtdAdj.collected) * 100))) : 0;
  const disputedSharePct = mtdAdj.collected > 0 ? Math.max(0, Math.min(100, Math.round((mtdAdj.disputed / mtdAdj.collected) * 100))) : 0;

  return (
    <div>
      <PageHeader
        title="Billing Overview"
        subtitle="Monitor collections, payment health, and outstanding balances."
        actions={
          <>
            <OButton variant="secondary" icon={ShoppingBag} onClick={() => router.push('/owner/pos')}>Quick Sale (POS)</OButton>
            <OButton variant="secondary" icon={Download} onClick={handleExport}>Export</OButton>
            <OButton variant="gold" icon={FileText} onClick={handleGenerateStatement}>Generate Statement</OButton>
          </>
        }
      />

      <OPageBody>
        {/* 4-Card Financial Summary Row */}
        <div className="gx-kpi-grid--4" role="region" aria-label="Financial summary">
          <KPICard
            label="Collected (MTD)"
            value={formatCurrency(mtdAdj.collected)}
            deltaLabel={`${currentMonthLabel} · ${mtdCollectedTxs.length} payment${mtdCollectedTxs.length === 1 ? '' : 's'}`}
            icon={CheckCircle2}
            color="success"
            active={activeDrawer === 'collected'}
            onClick={() => openDrawer('collected')}
          />
          <KPICard
            label="Refunded (MTD)"
            value={formatCurrency(mtdAdj.refunded)}
            deltaLabel={`${currentMonthLabel} · ${mtdRefundedTxs.length} refunded`}
            icon={RotateCcw}
            color={mtdAdj.refunded > 0 ? 'warning' : 'default'}
            active={activeDrawer === 'refunded'}
            onClick={() => openDrawer('refunded')}
          />
          <KPICard
            label="Net Collected (MTD)"
            value={formatCurrency(mtdAdj.net)}
            deltaLabel={`${currentMonthLabel} · After refunds & disputes`}
            icon={TrendingUp}
            color="gold"
            active={activeDrawer === 'net'}
            onClick={() => openDrawer('net')}
          />
          <KPICard
            label="Past Due"
            value={formatCurrency(kpis.pastDue)}
            deltaLabel={
              outstandingPayments.length > 0
                ? `${outstandingPayments.length} overdue balance${outstandingPayments.length === 1 ? '' : 's'}`
                : kpis.pastDue > 0
                ? 'Overdue balance awaiting review'
                : 'All accounts current'
            }
            icon={AlertCircle}
            color={kpis.pastDue > 0 ? 'danger' : 'success'}
            active={activeDrawer === 'outstanding'}
            onClick={() => openDrawer('outstanding')}
          />
        </div>

        {/* Insights Row: Revenue by Package (~60%) + Auto-Collect Health (~40%) */}
        <div className="gx-billing-insights">
          {/* Revenue by Package */}
          <section aria-label="Revenue by Package">
            <SectionHeader
              title="Revenue by Package"
              subtitle={
                packageTab === 'recurring'
                  ? 'Top 5 recurring plans by monthly recurring revenue (MRR)'
                  : 'Top 5 one-time plans by collected revenue'
              }
              action={
                <OButton
                  variant="ghost"
                  size="sm"
                  icon={Layers}
                  onClick={() => openDrawer('packages')}
                >
                  View All Packages ({data.packages.length})
                </OButton>
              }
            />
            <OCard>
              {/* Category Toggle: Recurring (MRR) vs One-Time (Collected) */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                  marginBottom: 12,
                  paddingBottom: 12,
                  borderBottom: `1px solid ${brand.border}`,
                }}
              >
                <div
                  role="tablist"
                  aria-label="Package revenue category"
                  style={{
                    display: 'inline-flex',
                    padding: 3,
                    borderRadius: 9,
                    background: brand.surfaceAlt,
                    border: `1px solid ${brand.border}`,
                    gap: 3,
                  }}
                >
                  {([
                    { id: 'recurring' as const, label: 'Recurring (MRR)', count: recurringPackages.length },
                    { id: 'one_time' as const, label: 'One-Time (Collected)', count: oneTimePackages.length },
                  ]).map(tab => {
                    const selected = packageTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => setPackageTab(tab.id)}
                        style={{
                          padding: '6px 11px',
                          borderRadius: 7,
                          border: 'none',
                          cursor: 'pointer',
                          fontSize: 12,
                          fontWeight: 700,
                          fontFamily: fonts.display,
                          letterSpacing: 0.3,
                          background: selected ? brand.dark : 'transparent',
                          color: selected ? brand.gold : brand.textMuted,
                        }}
                      >
                        {tab.label} <span style={{ opacity: 0.75, marginLeft: 3 }}>{tab.count}</span>
                      </button>
                    );
                  })}
                </div>
                <div style={{ fontSize: 12, color: brand.textMuted, fontFamily: fonts.mono, fontWeight: 600 }}>
                  {packageTab === 'recurring'
                    ? `Total MRR: $${activeCategoryTotal.toLocaleString()}/mo`
                    : `Total Collected: $${activeCategoryTotal.toLocaleString()}`}
                </div>
              </div>

              {topFivePackages.length > 0 ? (
                <div style={{ flex: 1 }}>
                  {topFivePackages.map((p, i) =>
                    renderPackageRow(p, i, topFivePackages.length, packageTab, activeCategoryTotal),
                  )}
                </div>
              ) : (
                <div
                  role="status"
                  style={{
                    flex: 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '28px 16px',
                    textAlign: 'center',
                    fontSize: 13,
                    color: brand.textMuted,
                  }}
                >
                  {packageTab === 'recurring'
                    ? 'No recurring (EFT) packages recorded yet.'
                    : 'No one-time packages recorded yet.'}
                </div>
              )}

              {activePackages.length > 5 && (
                <div style={{ marginTop: 12, paddingTop: 10, borderTop: `1px solid ${brand.border}`, display: 'flex', justifyContent: 'flex-end' }}>
                  <OButton variant="ghost" size="sm" onClick={() => openDrawer('packages')}>
                    Showing top 5 of {activePackages.length} · View All Packages →
                  </OButton>
                </div>
              )}
            </OCard>
          </section>

          {/* Auto-Collect Health */}
          <section aria-label="Auto-Collect Health">
            <SectionHeader
              title="Auto-Collect Health"
              subtitle="Recurring EFT attempts · Last 30 days"
              action={
                <OButton variant="ghost" size="sm" onClick={() => openAutoCollectDrawer('all')}>
                  View attempts →
                </OButton>
              }
            />
            <OCard>
              {/* Headline rate + status pill */}
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
                <div>
                  <div
                    style={{
                      fontSize: 32,
                      fontWeight: 700,
                      lineHeight: 1.05,
                      fontFamily: fonts.display,
                      color: totalAttempted > 0
                        ? (successRate >= 95 ? brand.success : successRate >= 85 ? brand.warning : brand.danger)
                        : brand.textMuted,
                    }}
                  >
                    {totalAttempted > 0 ? `${successRate}%` : 'Unavailable'}
                  </div>
                  <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 4 }}>
                    {totalAttempted > 0
                      ? `${totalAttempted} recurring EFT attempt${totalAttempted === 1 ? '' : 's'} in the last 30 days`
                      : 'No payment attempts recorded'}
                  </div>
                </div>
                <Chip color={autoCollectStatus.color}>
                  <autoCollectStatus.Icon size={11} aria-hidden="true" />
                  <span>{autoCollectStatus.label}</span>
                </Chip>
              </div>

              {/* Compact horizontal success bar */}
              <div style={{ marginBottom: 16 }}>
                <div
                  role="progressbar"
                  aria-label="Auto-Collect 30-day recurring EFT success rate"
                  aria-valuenow={totalAttempted > 0 ? successRate : 0}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  style={{
                    height: 10,
                    borderRadius: 999,
                    background: brand.border,
                    overflow: 'hidden',
                    display: 'flex',
                  }}
                >
                  {totalAttempted > 0 && paidCount > 0 && (
                    <div
                      className="gx-grow-x"
                      style={{
                        width: `${(paidCount / totalAttempted) * 100}%`,
                        background: brand.success,
                        height: '100%',
                      }}
                    />
                  )}
                  {totalAttempted > 0 && failedCount > 0 && (
                    <div
                      className="gx-grow-x"
                      style={{
                        width: `${(failedCount / totalAttempted) * 100}%`,
                        background: brand.danger,
                        height: '100%',
                      }}
                    />
                  )}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: brand.textMuted, marginTop: 6, fontFamily: fonts.mono }}>
                  <span>{paidCount} charged</span>
                  <span>{failedCount} failed</span>
                </div>
              </div>

              {/* Interactive Charged / Failed rows */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 }}>
                {([
                  { color: brand.success, Icon: CheckCircle2, label: 'Charged successfully', value: paidCount,   filter: 'paid' as const },
                  { color: brand.danger,  Icon: AlertCircle,  label: 'Failed',               value: failedCount, filter: 'failed' as const },
                ]).map(row => (
                  <button
                    key={row.filter}
                    type="button"
                    onClick={() => openAutoCollectDrawer(row.filter)}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      background: brand.surfaceAlt,
                      border: `1px solid ${brand.border}`,
                      borderRadius: 8,
                      cursor: 'pointer',
                      textAlign: 'left',
                      color: brand.text,
                    }}
                  >
                    <row.Icon size={15} color={row.color} aria-hidden="true" style={{ flexShrink: 0 }} />
                    <span style={{ fontSize: 13, fontWeight: 600, flex: 1 }}>{row.label}</span>
                    <span style={{ fontSize: 14, fontWeight: 700, fontFamily: fonts.mono }}>{row.value}</span>
                    <ChevronRight size={14} color={brand.textMuted} aria-hidden="true" />
                  </button>
                ))}
              </div>

              {/* Bottom CTA pinned cleanly */}
              <div style={{ marginTop: 'auto' }}>
                {failedCount > 0 ? (
                  <OButton
                    variant="secondary"
                    size="sm"
                    icon={AlertCircle}
                    onClick={() => router.push('/owner/failed-payments?window=30d')}
                    style={{ width: '100%', justifyContent: 'center' }}
                  >
                    Review {failedCount} Failed Payment{failedCount !== 1 ? 's' : ''} →
                  </OButton>
                ) : (
                  <OButton
                    variant="secondary"
                    size="sm"
                    onClick={() => openAutoCollectDrawer('all')}
                    style={{ width: '100%', justifyContent: 'center' }}
                  >
                    Inspect 30-Day Attempt Log →
                  </OButton>
                )}
              </div>
            </OCard>
          </section>
        </div>

        {/* Transactions Section — directly below insights row */}
        <TransactionsTable
          transactions={allTransactions}
          fetchedAt={data.fetchedAt}
          externalRange={txRange}
          externalStatus={txStatus}
          externalMethod={txMethod}
          onToast={setToast}
          headerAction={
            <OButton variant="ghost" size="sm" onClick={() => router.push('/owner/revenue-reports')}>
              Revenue reports →
            </OButton>
          }
          urlParamPrefix="tx"
        />
      </OPageBody>

      {/* ── Contextual Drawers ─────────────────────────────────────────────── */}

      {/* 1. Collected Payments Drawer */}
      <BillingDrawer
        open={activeDrawer === 'collected'}
        onClose={closeDrawer}
        title="Collected Payments"
        subtitle={`Month to date (${currentMonthLabel}) · Gross paid collections`}
        badge={<Chip color="success" size="sm">{mtdCollectedTxs.length} Paid</Chip>}
        footer={
          <>
            <OButton variant="secondary" size="sm" onClick={closeDrawer}>Close</OButton>
            <OButton
              variant="gold"
              size="sm"
              onClick={() => applyFilterToTransactionsTable('paid', 'mtd')}
            >
              View All Transactions
            </OButton>
          </>
        }
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            gap: 10,
            padding: 14,
            borderRadius: 10,
            background: brand.surfaceAlt,
            border: `1px solid ${brand.border}`,
          }}
        >
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.6, color: brand.textMuted }}>
              Collected (MTD)
            </div>
            <div style={{ fontSize: 22, fontWeight: 700, fontFamily: fonts.mono, color: brand.success, marginTop: 2 }}>
              {formatCurrency(mtdAdj.collected)}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.6, color: brand.textMuted }}>
              Paid Transactions
            </div>
            <div style={{ fontSize: 22, fontWeight: 700, fontFamily: fonts.mono, color: brand.text, marginTop: 2 }}>
              {mtdCollectedTxs.length}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: '1 1 200px' }}>
            <Search size={14} color={brand.textMuted} aria-hidden="true" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
            <input
              type="search"
              aria-label="Search collected payments"
              placeholder="Search member, package, or ID…"
              value={drawerSearch}
              onChange={e => setDrawerSearch(e.target.value)}
              style={{ ...drawerInputStyle, width: '100%', paddingLeft: 32, boxSizing: 'border-box' }}
            />
          </div>
          {collectedDrawerMethods.length > 1 && (
            <select
              aria-label="Filter collected payments by method"
              value={drawerMethodFilter}
              onChange={e => setDrawerMethodFilter(e.target.value)}
              style={drawerInputStyle}
            >
              <option value="all">All Methods</option>
              {collectedDrawerMethods.map(m => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          )}
        </div>

        {filteredCollectedDrawerTxs.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {filteredCollectedDrawerTxs.map(tx => renderDrawerTransactionRow(tx, false))}
          </div>
        ) : (
          <div role="status" style={{ padding: '28px 16px', textAlign: 'center', fontSize: 13, color: brand.textMuted }}>
            {mtdCollectedTxs.length === 0
              ? `No collected payments recorded yet for ${currentMonthLabel}.`
              : 'No collected payments match your search or filter.'}
          </div>
        )}
      </BillingDrawer>

      {/* 2. Refunded Transactions Drawer */}
      <BillingDrawer
        open={activeDrawer === 'refunded'}
        onClose={closeDrawer}
        title="Refunded Transactions"
        subtitle={`Month to date (${currentMonthLabel}) · Full and partial refunds`}
        badge={<Chip color={mtdRefundedTxs.length > 0 ? 'warning' : 'default'} size="sm">{mtdRefundedTxs.length} Refunded</Chip>}
        footer={
          <>
            <OButton variant="secondary" size="sm" onClick={closeDrawer}>Close</OButton>
            <OButton
              variant="gold"
              size="sm"
              onClick={() => applyFilterToTransactionsTable('refunded', 'mtd')}
            >
              View All Transactions
            </OButton>
          </>
        }
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            gap: 10,
            padding: 14,
            borderRadius: 10,
            background: brand.surfaceAlt,
            border: `1px solid ${brand.border}`,
          }}
        >
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.6, color: brand.textMuted }}>
              Refunded (MTD)
            </div>
            <div style={{ fontSize: 22, fontWeight: 700, fontFamily: fonts.mono, color: mtdAdj.refunded > 0 ? brand.warning : brand.text, marginTop: 2 }}>
              {formatCurrency(mtdAdj.refunded)}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.6, color: brand.textMuted }}>
              Refunded Transactions
            </div>
            <div style={{ fontSize: 22, fontWeight: 700, fontFamily: fonts.mono, color: brand.text, marginTop: 2 }}>
              {mtdRefundedTxs.length}
            </div>
          </div>
        </div>

        <div style={{ position: 'relative' }}>
          <Search size={14} color={brand.textMuted} aria-hidden="true" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
          <input
            type="search"
            aria-label="Search refunded transactions"
            placeholder="Search member, package, or ID…"
            value={drawerSearch}
            onChange={e => setDrawerSearch(e.target.value)}
            style={{ ...drawerInputStyle, width: '100%', paddingLeft: 32, boxSizing: 'border-box' }}
          />
        </div>

        {filteredRefundedDrawerTxs.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {filteredRefundedDrawerTxs.map(tx => renderDrawerTransactionRow(tx, true))}
          </div>
        ) : (
          <div role="status" style={{ padding: '28px 16px', textAlign: 'center', fontSize: 13, color: brand.textMuted }}>
            {mtdRefundedTxs.length === 0
              ? `No refunds recorded for ${currentMonthLabel}.`
              : 'No refunded transactions match your search.'}
          </div>
        )}
      </BillingDrawer>

      {/* 3. Net Collections Breakdown Drawer */}
      <BillingDrawer
        open={activeDrawer === 'net'}
        onClose={closeDrawer}
        title="Net Collections Breakdown"
        subtitle={`Month to date (${currentMonthLabel}) · Financial reconciliation`}
        badge={<Chip color="gold" size="sm">MTD</Chip>}
        footer={
          <>
            <OButton variant="secondary" size="sm" onClick={closeDrawer}>Close</OButton>
            <OButton
              variant="gold"
              size="sm"
              icon={ExternalLink}
              onClick={() => {
                closeDrawer();
                router.push('/owner/revenue-reports');
              }}
            >
              Open Revenue Reports
            </OButton>
          </>
        }
      >
        <div
          style={{
            padding: 16,
            borderRadius: 10,
            border: `1px solid ${brand.border}`,
            background: brand.surfaceAlt,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.6, color: brand.textMuted }}>
            Reconciliation · {currentMonthLabel}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 14 }}>
            <span style={{ color: brand.text, fontWeight: 600 }}>Gross Collected (MTD)</span>
            <span style={{ fontFamily: fonts.mono, fontWeight: 700, color: brand.success }}>
              {formatCurrency(mtdAdj.collected)}
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 14 }}>
            <span style={{ color: brand.textMuted }}>Less: Refunds (MTD)</span>
            <span style={{ fontFamily: fonts.mono, fontWeight: 700, color: mtdAdj.refunded > 0 ? brand.warning : brand.textMuted }}>
              −{formatCurrency(mtdAdj.refunded)}
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 14 }}>
            <span style={{ color: brand.textMuted }}>Less: Active &amp; Lost Disputes (MTD)</span>
            <span style={{ fontFamily: fonts.mono, fontWeight: 700, color: mtdAdj.disputed > 0 ? brand.danger : brand.textMuted }}>
              −{formatCurrency(mtdAdj.disputed)}
            </span>
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingTop: 12,
              borderTop: `1px solid ${brand.borderStrong}`,
              fontSize: 16,
            }}
          >
            <span style={{ color: brand.text, fontWeight: 700 }}>Net Collected (MTD)</span>
            <span style={{ fontFamily: fonts.mono, fontWeight: 700, color: brand.gold }}>
              {formatCurrency(mtdAdj.net)}
            </span>
          </div>
        </div>

        {mtdAdj.collected > 0 && (
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: brand.textMuted, marginBottom: 6 }}>
              Share of Gross Collected ({currentMonthLabel})
            </div>
            <div style={{ height: 10, borderRadius: 999, background: brand.border, overflow: 'hidden', display: 'flex' }}>
              <div style={{ width: `${netSharePct}%`, background: brand.goldDeep }} />
              {refundedSharePct > 0 && <div style={{ width: `${refundedSharePct}%`, background: brand.warning }} />}
              {disputedSharePct > 0 && <div style={{ width: `${disputedSharePct}%`, background: brand.danger }} />}
            </div>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12, color: brand.textMuted, marginTop: 8 }}>
              <span>Net retained: <strong style={{ color: brand.text }}>{netSharePct}%</strong></span>
              <span>Refunded: <strong style={{ color: brand.text }}>{refundedSharePct}%</strong></span>
              <span>Disputed: <strong style={{ color: brand.text }}>{disputedSharePct}%</strong></span>
            </div>
          </div>
        )}

        <p style={{ margin: 0, fontSize: 12, color: brand.textMuted, lineHeight: 1.5 }}>
          Net Collected (MTD) equals Gross Collected minus full/partial refunds and active or lost payment disputes recorded during {currentMonthLabel}. Won disputes are excluded from deductions.
        </p>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <OButton variant="secondary" size="sm" onClick={() => openDrawer('collected')}>
            Inspect Collected Payments →
          </OButton>
          <OButton variant="secondary" size="sm" onClick={() => openDrawer('refunded')}>
            Inspect Refunded Transactions →
          </OButton>
        </div>
      </BillingDrawer>

      {/* 4. Outstanding Payments Drawer */}
      <BillingDrawer
        open={activeDrawer === 'outstanding'}
        onClose={closeDrawer}
        title="Outstanding Payments"
        subtitle="Failed and overdue balances requiring attention"
        badge={
          <Chip color={outstandingPayments.length > 0 ? 'danger' : 'success'} size="sm">
            {outstandingPayments.length > 0 ? `${outstandingPayments.length} Overdue` : 'All Current'}
          </Chip>
        }
        error={failedPaymentsError}
        onRetry={() => router.refresh()}
        footer={
          <>
            <OButton variant="secondary" size="sm" onClick={closeDrawer}>Close</OButton>
            <OButton
              variant="gold"
              size="sm"
              icon={AlertCircle}
              onClick={() => {
                closeDrawer();
                router.push('/owner/failed-payments');
              }}
            >
              Open Failed Payments →
            </OButton>
          </>
        }
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: 10,
            padding: 14,
            borderRadius: 10,
            background: brand.surfaceAlt,
            border: `1px solid ${brand.border}`,
          }}
        >
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.6, color: brand.textMuted }}>
              Past Due
            </div>
            <div style={{ fontSize: 18, fontWeight: 700, fontFamily: fonts.mono, color: kpis.pastDue > 0 ? brand.danger : brand.success, marginTop: 2 }}>
              {formatCurrency(kpis.pastDue)}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.6, color: brand.textMuted }}>
              Records
            </div>
            <div style={{ fontSize: 18, fontWeight: 700, fontFamily: fonts.mono, color: brand.text, marginTop: 2 }}>
              {outstandingPayments.length}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.6, color: brand.textMuted }}>
              Paused
            </div>
            <div style={{ fontSize: 18, fontWeight: 700, fontFamily: fonts.mono, color: pausedOutstandingCount > 0 ? brand.warning : brand.text, marginTop: 2 }}>
              {pausedOutstandingCount}
            </div>
          </div>
        </div>

        <div style={{ position: 'relative' }}>
          <Search size={14} color={brand.textMuted} aria-hidden="true" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
          <input
            type="search"
            aria-label="Search outstanding payments"
            placeholder="Search member, parent, package, or reason…"
            value={drawerSearch}
            onChange={e => setDrawerSearch(e.target.value)}
            style={{ ...drawerInputStyle, width: '100%', paddingLeft: 32, boxSizing: 'border-box' }}
          />
        </div>

        {filteredOutstanding.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {filteredOutstanding.map(fp => (
              <div
                key={fp.id}
                style={{
                  padding: '12px 14px',
                  borderRadius: 9,
                  border: `1px solid ${brand.border}`,
                  background: brand.surfaceAlt,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: brand.text }}>
                      {fp.kidId || fp.membershipId ? (
                        <PlayerLink
                          name={toTitleCase(fp.member)}
                          reference={{ kidId: fp.kidId, membershipId: fp.membershipId }}
                          section="payment-history"
                        />
                      ) : (
                        toTitleCase(fp.member)
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
                      {fp.package} · Parent: {toTitleCase(fp.parent)}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div style={{ fontFamily: fonts.mono, fontSize: 14, fontWeight: 700, color: brand.danger }}>
                      {formatCurrency(fp.amount)}
                    </div>
                    <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
                      Failed {fp.failedDate}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <Chip color="danger" size="sm">
                      <AlertCircle size={10} aria-hidden="true" />
                      <span>{fp.reason}</span>
                    </Chip>
                    {fp.isPaused && (
                      <Chip color="warning" size="sm">Membership Paused</Chip>
                    )}
                  </div>
                  {fp.membershipId && (
                    <OButton
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        closeDrawer();
                        router.push(`/owner/members/${fp.membershipId}`);
                      }}
                    >
                      Member Profile →
                    </OButton>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div role="status" style={{ padding: '28px 16px', textAlign: 'center', fontSize: 13, color: brand.textMuted }}>
            {outstandingPayments.length === 0
              ? 'No outstanding or failed payments — all accounts are current.'
              : 'No outstanding payments match your search.'}
          </div>
        )}
      </BillingDrawer>

      {/* 5. All Packages Drawer */}
      <BillingDrawer
        open={activeDrawer === 'packages'}
        onClose={closeDrawer}
        title="All Packages"
        subtitle={
          packageTab === 'recurring'
            ? `Recurring plans ranked by monthly recurring revenue (${recurringPackages.length} total)`
            : `One-time plans ranked by collected revenue (${oneTimePackages.length} total)`
        }
        footer={<OButton variant="secondary" size="sm" onClick={closeDrawer}>Close</OButton>}
      >
        <div
          role="tablist"
          aria-label="All packages revenue category"
          style={{
            display: 'inline-flex',
            padding: 3,
            borderRadius: 9,
            background: brand.surfaceAlt,
            border: `1px solid ${brand.border}`,
            gap: 3,
            alignSelf: 'flex-start',
          }}
        >
          {([
            { id: 'recurring' as const, label: 'Recurring (MRR)', count: recurringPackages.length },
            { id: 'one_time' as const, label: 'One-Time (Collected)', count: oneTimePackages.length },
          ]).map(tab => {
            const selected = packageTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setPackageTab(tab.id)}
                style={{
                  padding: '6px 11px',
                  borderRadius: 7,
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: 12,
                  fontWeight: 700,
                  fontFamily: fonts.display,
                  letterSpacing: 0.3,
                  background: selected ? brand.dark : 'transparent',
                  color: selected ? brand.gold : brand.textMuted,
                }}
              >
                {tab.label} <span style={{ opacity: 0.75, marginLeft: 3 }}>{tab.count}</span>
              </button>
            );
          })}
        </div>

        <div style={{ position: 'relative' }}>
          <Search size={14} color={brand.textMuted} aria-hidden="true" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
          <input
            type="search"
            aria-label="Search packages"
            placeholder="Search package name…"
            value={drawerSearch}
            onChange={e => setDrawerSearch(e.target.value)}
            style={{ ...drawerInputStyle, width: '100%', paddingLeft: 32, boxSizing: 'border-box' }}
          />
        </div>

        {filteredDrawerPackages.length > 0 ? (
          <div>
            {filteredDrawerPackages.map((p, i) =>
              renderPackageRow(p, i, filteredDrawerPackages.length, packageTab, activeCategoryTotal),
            )}
          </div>
        ) : (
          <div role="status" style={{ padding: '28px 16px', textAlign: 'center', fontSize: 13, color: brand.textMuted }}>
            {activePackages.length === 0
              ? (packageTab === 'recurring' ? 'No recurring (EFT) packages found.' : 'No one-time packages found.')
              : 'No packages match your search.'}
          </div>
        )}
      </BillingDrawer>

      {/* 6. Auto-Collect Health Attempts Drawer */}
      <BillingDrawer
        open={activeDrawer === 'autoCollect'}
        onClose={closeDrawer}
        title="Auto-Collect Health — Payment Attempts"
        subtitle={
          totalAttempted > 0
            ? `Recurring EFT attempts · Last 30 days · ${successRate}% success rate · ${paidCount} charged · ${failedCount} failed`
            : 'Recurring EFT attempts · Last 30 days · No payment attempts recorded'
        }
        footer={
          <>
            <OButton variant="secondary" size="sm" onClick={closeDrawer}>Close</OButton>
            <OButton
              variant="gold"
              size="sm"
              icon={AlertCircle}
              onClick={() => {
                closeDrawer();
                router.push('/owner/failed-payments?window=30d');
              }}
            >
              Open Failed Payments →
            </OButton>
          </>
        }
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {([
            { id: 'all',    label: 'All',    count: autoCollectAttempts.length },
            { id: 'paid',   label: 'Paid',   count: paidCount },
            { id: 'failed', label: 'Failed', count: failedCount },
          ] as const).map(tab => {
            const active = autoCollectFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => setAutoCollectFilter(tab.id)}
                style={{
                  padding: '6px 12px',
                  borderRadius: 16,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontFamily: fonts.display,
                  letterSpacing: 0.4,
                  textTransform: 'uppercase',
                  background: active ? brand.dark : brand.surfaceAlt,
                  color: active ? brand.gold : brand.textMuted,
                  border: `1px solid ${active ? brand.dark : brand.border}`,
                }}
              >
                {tab.label} <span style={{ opacity: 0.75, marginLeft: 4 }}>{tab.count}</span>
              </button>
            );
          })}
        </div>

        <div style={{ position: 'relative' }}>
          <Search size={14} color={brand.textMuted} aria-hidden="true" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
          <input
            type="search"
            aria-label="Search payment attempts"
            placeholder="Search member or package…"
            value={drawerSearch}
            onChange={e => setDrawerSearch(e.target.value)}
            style={{ ...drawerInputStyle, width: '100%', paddingLeft: 32, boxSizing: 'border-box' }}
          />
        </div>

        {filteredAutoCollectAttempts.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {filteredAutoCollectAttempts.map(tx => renderDrawerTransactionRow(tx, false))}
          </div>
        ) : (
          <div role="status" style={{ padding: '28px 16px', textAlign: 'center', fontSize: 13, color: brand.textMuted }}>
            {autoCollectFilter === 'failed'
              ? 'No failed recurring EFT attempts in the last 30 days.'
              : autoCollectFilter === 'paid'
              ? 'No successful recurring EFT attempts in the last 30 days.'
              : 'No recurring EFT payment attempts in the last 30 days.'}
          </div>
        )}
      </BillingDrawer>

      <FlashToast message={toast} />
    </div>
  );
}
