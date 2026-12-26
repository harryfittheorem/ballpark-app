'use client';

import { useState, useEffect, useMemo, useRef, useTransition } from 'react';
import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { brand, fonts, withAlpha } from '@/lib/ownerBrandTokens';
import { OButton, SectionHeader, OCard, Chip, OOverlay } from '@/components/owner/ui';
import { ConfirmDialog } from '@/components/ui';
import { Tooltip } from '@/components/ui/Tooltip';
import { PlayerLink } from '@/components/owner/PlayerLink';
import { exportCsv } from '@/lib/exportCsv';
import {
  Search,
  Download,
  RefreshCw,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Receipt,
  Mail,
  RotateCcw,
  User,
  MoreHorizontal,
  X,
  CreditCard,
  AlertCircle,
  CheckCircle2,
  MinusCircle,
  FileText,
  Printer,
} from 'lucide-react';
import {
  computeTransactionSummary,
  filterTransactions,
  formatCardMethod,
  formatCurrency,
  formatShortTxId,
  formatTransactionDateTime,
  getPaginationWindow,
  getTransactionBadges,
  sortTransactions,
  toTitleCase,
  type NormalizedTransaction,
  type SortDirection,
  type TransactionFilterState,
  type TransactionSortKey,
  type TransactionStatusFilter,
} from '@/lib/transactionsTableUtils';

export interface TransactionsTableProps {
  transactions: NormalizedTransaction[];
  fetchedAt?: string;
  /** Optional external presets synced from KPI cards (e.g. Billing Overview). */
  externalRange?: 'all' | 'today' | 'mtd';
  externalStatus?: TransactionStatusFilter;
  externalMethod?: string;
  /** Optional suffix shown only when table is scoped externally (e.g. Revenue Reports date window). */
  scopedRangeLabel?: string;
  /** Optional custom refresh callback; defaults to router.refresh(). */
  onRefresh?: () => Promise<void> | void;
  /** Optional loading / error overrides for server-driven refreshes. */
  isLoading?: boolean;
  errorMessage?: string | null;
  /** Optional toast callback so parent page can display FlashToast. */
  onToast?: (msg: string) => void;
  /** Optional trailing action in the section header (e.g. "All transactions ->"). */
  headerAction?: React.ReactNode;
  /** Query-string prefix for URL pagination persistence (defaults to "tx"). */
  urlParamPrefix?: string;
  /** Set when the page already filters by date, so the table offers no second date filter. */
  hideDateFilter?: boolean;
}

function formatFetchedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  const ampm = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 || 12;
  return `${months[d.getMonth()]} ${d.getDate()} at ${hour12}:${m} ${ampm}`;
}

const controlStyle: React.CSSProperties = {
  padding: '7px 10px',
  borderRadius: 7,
  fontSize: 12,
  border: `1px solid ${brand.border}`,
  background: brand.surface,
  color: brand.text,
  fontFamily: fonts.body,
  outline: 'none',
};

const statusDisplayLabel = (status: TransactionStatusFilter): string => {
  if (status === 'paid') return 'Paid';
  if (status === 'failed') return 'Failed';
  if (status === 'refunded') return 'Refunded';
  if (status === 'disputed') return 'Disputed';
  if (status === 'refunded_or_disputed') return 'Refunded & Disputed';
  if (status === 'waived') return 'Waived';
  return 'All';
};

export function TransactionsTable({
  transactions,
  fetchedAt,
  externalRange,
  externalStatus,
  externalMethod,
  scopedRangeLabel,
  onRefresh,
  isLoading: externalLoading = false,
  errorMessage: externalError = null,
  onToast,
  headerAction,
  urlParamPrefix = 'tx',
  hideDateFilter = false,
}: TransactionsTableProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isRefreshing, startRefreshTransition] = useTransition();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const pageParam = `${urlParamPrefix}Page`;
  const sizeParam = `${urlParamPrefix}Size`;

  // Initialize pagination from URL so navigating to a member and clicking Back restores the exact page.
  const [pageSize, setPageSize] = useState<10 | 25 | 50>(() => {
    const raw = Number(searchParams.get(sizeParam));
    return raw === 25 || raw === 50 ? raw : 10;
  });
  const [page, setPage] = useState<number>(() => {
    const raw = Number(searchParams.get(pageParam));
    return Number.isInteger(raw) && raw >= 1 ? raw : 1;
  });
  const [goToInput, setGoToInput] = useState<string>('');

  // Search & filter state
  const [filters, setFilters] = useState<TransactionFilterState>(() => ({
    search: '',
    status: externalStatus ?? 'all',
    method: externalMethod ?? 'all',
    pkg: 'all',
    datePreset: externalRange ?? 'all',
    dateFrom: '',
    dateTo: '',
  }));

  // Sync external KPI card clicks into local filter state
  useEffect(() => {
    if (externalRange === undefined && externalStatus === undefined && externalMethod === undefined) return;
    setFilters(prev => ({
      ...prev,
      datePreset: externalRange ?? prev.datePreset,
      status: externalStatus ?? prev.status,
      method: externalMethod ?? prev.method,
    }));
    setPage(1);
  }, [externalRange, externalStatus, externalMethod]);

  // Sorting: default newest first (date desc)
  const [sortKey, setSortKey] = useState<TransactionSortKey>('date');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');

  // Local refresh / error state
  const [localLoading, setLocalLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localBanner, setLocalBanner] = useState<string | null>(null);

  // Row action state
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [receiptTx, setReceiptTx] = useState<NormalizedTransaction | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<
    | { kind: 'resend'; tx: NormalizedTransaction }
    | { kind: 'refund'; tx: NormalizedTransaction }
    | null
  >(null);
  const [refundReason, setRefundReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const actionLockRef = useRef(false);

  // Sync URL params when page or pageSize changes
  useEffect(() => {
    const currentUrlPage = Number(searchParams.get(pageParam)) || 1;
    const currentUrlSize = Number(searchParams.get(sizeParam)) || 10;
    if (currentUrlPage === page && currentUrlSize === pageSize) return;
    const params = new URLSearchParams(searchParams.toString());
    if (page <= 1) params.delete(pageParam);
    else params.set(pageParam, String(page));
    if (pageSize === 10) params.delete(sizeParam);
    else params.set(sizeParam, String(pageSize));
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [page, pageSize, pathname, router, searchParams, pageParam, sizeParam]);

  // Close row action menu on Escape or outside click
  useEffect(() => {
    if (!openMenuId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuId(null);
    };
    const onClick = () => setOpenMenuId(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', onClick);
    };
  }, [openMenuId]);

  const notify = (msg: string) => {
    if (onToast) onToast(msg);
    else {
      setLocalBanner(msg);
      setTimeout(() => setLocalBanner(null), 4000);
    }
  };

  // Distinct dropdown options
  const availableMethods = useMemo(() => {
    const set = new Set<string>();
    for (const tx of transactions) {
      if (tx.method) set.add(tx.method.toUpperCase());
    }
    return [...set].sort();
  }, [transactions]);

  const availablePackages = useMemo(() => {
    const set = new Set<string>();
    for (const tx of transactions) {
      if (tx.package && tx.package !== '—') set.add(tx.package);
    }
    return [...set].sort();
  }, [transactions]);

  // Filter -> Sort -> Summary -> Paginate
  const filtered = useMemo(() => filterTransactions(transactions, filters), [transactions, filters]);
  const sorted = useMemo(() => sortTransactions(filtered, sortKey, sortDir), [filtered, sortKey, sortDir]);
  const summary = useMemo(() => computeTransactionSummary(filtered), [filtered]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  useEffect(() => {
    if (page > totalPages && sorted.length > 0) setPage(totalPages);
  }, [page, totalPages, sorted.length]);

  const startIndex = (safePage - 1) * pageSize;
  const pagedRows = sorted.slice(startIndex, startIndex + pageSize);
  const showingFrom = sorted.length === 0 ? 0 : startIndex + 1;
  const showingTo = Math.min(startIndex + pageSize, sorted.length);
  const pageWindow = getPaginationWindow(safePage, totalPages);

  // Active filter pills
  const activeFilterPills: Array<{ key: string; label: string; clear: () => void }> = [];
  if (filters.search.trim()) {
    activeFilterPills.push({
      key: 'search',
      label: `Search: "${filters.search.trim()}"`,
      clear: () => { setFilters(f => ({ ...f, search: '' })); setPage(1); },
    });
  }
  if (filters.status !== 'all') {
    activeFilterPills.push({
      key: 'status',
      label: `Status: ${statusDisplayLabel(filters.status)}`,
      clear: () => { setFilters(f => ({ ...f, status: 'all' })); setPage(1); },
    });
  }
  if (filters.method !== 'all') {
    activeFilterPills.push({
      key: 'method',
      label: `Method: ${filters.method}`,
      clear: () => { setFilters(f => ({ ...f, method: 'all' })); setPage(1); },
    });
  }
  if (filters.pkg !== 'all') {
    activeFilterPills.push({
      key: 'pkg',
      label: `Package: ${filters.pkg}`,
      clear: () => { setFilters(f => ({ ...f, pkg: 'all' })); setPage(1); },
    });
  }
  if (filters.datePreset !== 'all') {
    const label = filters.datePreset === 'today'
      ? 'Date: Today'
      : filters.datePreset === 'mtd'
      ? 'Date: This Month'
      : `Date: ${filters.dateFrom || '…'} to ${filters.dateTo || '…'}`;
    activeFilterPills.push({
      key: 'date',
      label,
      clear: () => { setFilters(f => ({ ...f, datePreset: 'all', dateFrom: '', dateTo: '' })); setPage(1); },
    });
  }

  const clearAllFilters = () => {
    setFilters({ search: '', status: 'all', method: 'all', pkg: 'all', datePreset: 'all', dateFrom: '', dateTo: '' });
    setPage(1);
  };

  const handleSort = (key: TransactionSortKey) => {
    if (sortKey === key) {
      setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'date' || key === 'amount' ? 'desc' : 'asc');
    }
    setPage(1);
  };

  const handleRefresh = async () => {
    setLocalError(null);
    setLocalLoading(true);
    try {
      if (onRefresh) {
        await onRefresh();
      } else {
        startRefreshTransition(() => {
          router.refresh();
        });
      }
      notify('Transactions refreshed');
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : 'Unable to refresh transactions.');
    } finally {
      setLocalLoading(false);
    }
  };

  const handleExportCsv = () => {
    const exportRows = sorted.map(tx => {
      const { datePart, timePart } = formatTransactionDateTime(tx.createdAt, tx.date);
      const card = formatCardMethod(tx.method, tx.cardBrand, tx.cardLast4);
      const badges = getTransactionBadges(tx).map(b => b.label).join('; ');
      return {
        transactionId: formatShortTxId(tx.id, tx.stripePaymentIntentId),
        dateTime: timePart ? `${datePart} ${timePart}` : datePart,
        member: toTitleCase(tx.member),
        package: tx.package,
        amount: tx.status === 'waived' ? 0 : tx.amount,
        originalAmount: tx.amount,
        refundedAmount: tx.refundedAmount ?? 0,
        disputedAmount: tx.disputedAmount ?? 0,
        method: card.detail ? `${card.primary} (${card.detail})` : card.primary,
        status: badges,
      };
    });
    exportCsv(
      `transactions-${new Date().toISOString().slice(0, 10)}.csv`,
      exportRows as unknown as Record<string, unknown>[],
      [
        { label: 'Transaction ID', key: 'transactionId' },
        { label: 'Date & Time', key: 'dateTime' },
        { label: 'Member', key: 'member' },
        { label: 'Package', key: 'package' },
        { label: 'Amount ($)', key: 'amount' },
        { label: 'Original Amount ($)', key: 'originalAmount' },
        { label: 'Refunded ($)', key: 'refundedAmount' },
        { label: 'Disputed ($)', key: 'disputedAmount' },
        { label: 'Method', key: 'method' },
        { label: 'Status', key: 'status' },
      ],
    );
    notify(`Exported ${exportRows.length} filtered transaction${exportRows.length === 1 ? '' : 's'} as CSV`);
  };

  const executeConfirmedAction = async () => {
    if (!pendingConfirm || actionLockRef.current || actionBusy) return;
    actionLockRef.current = true;
    setActionBusy(true);
    const { kind, tx } = pendingConfirm;
    const idemKey = crypto.randomUUID();
    try {
      if (kind === 'resend') {
        const res = await fetch('/api/owner/transactions/resend-receipt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
          body: JSON.stringify({ transactionId: tx.id, idempotencyKey: idemKey }),
        });
        const data = await res.json() as { ok?: boolean; emailSent?: boolean; recipientEmail?: string; error?: string };
        if (!res.ok || !data.ok) {
          notify(data.error ?? `Could not resend receipt (${res.status})`);
        } else {
          notify(
            data.emailSent
              ? `Receipt resent to ${data.recipientEmail ?? tx.parentEmail ?? 'parent'}`
              : 'Email delivery is not configured — use View Receipt to print or save.',
          );
        }
      } else {
        const res = await fetch('/api/owner/transactions/refund', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
          body: JSON.stringify({ transactionId: tx.id, reason: refundReason.trim() || undefined, idempotencyKey: idemKey }),
        });
        const data = await res.json() as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          notify(data.error ?? `Refund failed (${res.status})`);
        } else {
          notify(`Refund initiated for ${toTitleCase(tx.member)} (${formatCurrency(tx.amount)})`);
          router.refresh();
        }
      }
      setPendingConfirm(null);
      setRefundReason('');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Network error — please retry');
    } finally {
      actionLockRef.current = false;
      setActionBusy(false);
    }
  };

  const handleGoToPageSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(goToInput, 10);
    if (!Number.isNaN(parsed)) {
      setPage(Math.min(Math.max(1, parsed), totalPages));
      setGoToInput('');
    }
  };

  const isBusy = externalLoading || localLoading || isRefreshing;
  const activeError = externalError || localError;

  // Rename to "Transactions" whenever showing all dates (or contextual range label if scoped)
  const tableTitle = scopedRangeLabel
    ? `Transactions — ${scopedRangeLabel}`
    : filters.datePreset === 'today'
    ? 'Transactions — Today'
    : filters.datePreset === 'mtd'
    ? 'Transactions — This Month'
    : filters.datePreset === 'custom' && (filters.dateFrom || filters.dateTo)
    ? `Transactions — ${filters.dateFrom || 'Start'} to ${filters.dateTo || 'Now'}`
    : 'Transactions';

  const renderSortIcon = (key: TransactionSortKey) => {
    if (sortKey !== key) return <ArrowUpDown size={12} aria-hidden="true" style={{ opacity: 0.65 }} />;
    return sortDir === 'asc'
      ? <ArrowUp size={12} aria-hidden="true" color={brand.gold} />
      : <ArrowDown size={12} aria-hidden="true" color={brand.gold} />;
  };

  const sortableHeader = (label: string, key: TransactionSortKey, align: 'left' | 'right' = 'left', minWidth?: number) => (
    <th
      scope="col"
      aria-sort={sortKey === key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 2,
        background: brand.surfaceAlt,
        padding: '11px 12px',
        textAlign: align,
        borderBottom: `1px solid ${brand.border}`,
        whiteSpace: 'nowrap',
        minWidth,
      }}
    >
      <button
        type="button"
        onClick={() => handleSort(key)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: align === 'right' ? 'flex-end' : 'flex-start',
          gap: 5,
          background: 'none',
          border: 'none',
          padding: '2px 0',
          cursor: 'pointer',
          color: brand.text,
          fontSize: 12,
          fontWeight: 800,
          letterSpacing: 0.8,
          textTransform: 'uppercase',
          fontFamily: fonts.display,
        }}
      >
        {label}
        {renderSortIcon(key)}
      </button>
    </th>
  );

  const staticHeader = (label: string, align: 'left' | 'right' = 'left', minWidth?: number) => (
    <th
      scope="col"
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 2,
        background: brand.surfaceAlt,
        padding: '11px 12px',
        textAlign: align,
        color: brand.text,
        fontSize: 12,
        fontWeight: 800,
        letterSpacing: 0.8,
        textTransform: 'uppercase',
        fontFamily: fonts.display,
        borderBottom: `1px solid ${brand.border}`,
        whiteSpace: 'nowrap',
        minWidth,
      }}
    >
      {label}
    </th>
  );

  const renderStatusChip = (badge: { label: string; color: 'success' | 'danger' | 'warning' | 'default' }, key: number) => {
    const StatusIcon =
      badge.color === 'success'
        ? CheckCircle2
        : badge.color === 'danger'
        ? AlertCircle
        : badge.color === 'warning'
        ? RotateCcw
        : MinusCircle;
    return (
      <Chip key={key} color={badge.color}>
        <StatusIcon size={11} strokeWidth={2.2} aria-hidden="true" />
        <span>{badge.label}</span>
      </Chip>
    );
  };

  return (
    <section id="transaction-history" aria-label="Transactions">
      <SectionHeader
        title={tableTitle}
        subtitle={mounted && fetchedAt ? `Refreshed ${formatFetchedAt(fetchedAt)}` : undefined}
        action={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <OButton
              variant="secondary"
              size="sm"
              icon={RefreshCw}
              loading={isBusy}
              onClick={() => void handleRefresh()}
            >
              Refresh
            </OButton>
            <OButton
              variant="secondary"
              size="sm"
              icon={Download}
              disabled={sorted.length === 0}
              onClick={handleExportCsv}
            >
              Export CSV
            </OButton>
            {headerAction}
          </div>
        }
      />

      {localBanner && (
        <div role="status" style={{
          marginBottom: 12, padding: '8px 12px', borderRadius: 8, fontSize: 12, fontWeight: 600,
          background: brand.surfaceAlt, border: `1px solid ${brand.border}`, color: brand.text,
        }}>
          {localBanner}
        </div>
      )}

      {/* Summary bar — dynamically updates with active filters */}
      <div
        role="region"
        aria-label="Filtered transaction summary"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))',
          gap: 10,
          marginBottom: 14,
          padding: '12px 16px',
          borderRadius: 10,
          background: brand.surfaceAlt,
          border: `1px solid ${brand.border}`,
        }}
      >
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.6 }}>
            Collected
          </div>
          <div style={{ fontSize: 18, fontWeight: 700, fontFamily: fonts.mono, color: brand.success, marginTop: 2 }}>
            {formatCurrency(summary.totalCollected)}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.6 }}>
            Refunded
          </div>
          <div style={{ fontSize: 18, fontWeight: 700, fontFamily: fonts.mono, color: summary.totalRefunded > 0 ? brand.warning : brand.text, marginTop: 2 }}>
            {formatCurrency(summary.totalRefunded)}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.6 }}>
            Disputed
          </div>
          <div style={{ fontSize: 18, fontWeight: 700, fontFamily: fonts.mono, color: summary.totalDisputed > 0 ? brand.danger : brand.text, marginTop: 2 }}>
            {formatCurrency(summary.totalDisputed)}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.6 }}>
            Net
          </div>
          <div style={{ fontSize: 18, fontWeight: 700, fontFamily: fonts.mono, color: brand.gold, marginTop: 2 }}>
            {formatCurrency(summary.totalNet)}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.6 }}>Paid</div>
          <div style={{ fontSize: 16, fontWeight: 700, fontFamily: fonts.mono, color: brand.text, marginTop: 2 }}>{summary.paidCount}</div>
        </div>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.6 }}>Failed</div>
          <div style={{ fontSize: 16, fontWeight: 700, fontFamily: fonts.mono, color: summary.failedCount > 0 ? brand.danger : brand.text, marginTop: 2 }}>{summary.failedCount}</div>
        </div>
      </div>

      {/* Search & Filters toolbar (tablet-friendly wrapping) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 10 }}>
        <div style={{ position: 'relative', flex: '1 1 220px', minWidth: 200 }}>
          <Search
            size={14}
            color={brand.textMuted}
            aria-hidden="true"
            style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
          />
          <input
            type="search"
            aria-label="Search by member name or transaction ID"
            placeholder="Search member or transaction ID…"
            value={filters.search}
            onChange={e => { setFilters(f => ({ ...f, search: e.target.value })); setPage(1); }}
            style={{ ...controlStyle, width: '100%', paddingLeft: 30, boxSizing: 'border-box' }}
          />
        </div>

        <select
          aria-label="Filter by status"
          value={filters.status}
          onChange={e => { setFilters(f => ({ ...f, status: e.target.value as TransactionFilterState['status'] })); setPage(1); }}
          style={controlStyle}
        >
          <option value="all">All Statuses</option>
          <option value="paid">Paid</option>
          <option value="failed">Failed</option>
          <option value="refunded_or_disputed">Refunded &amp; Disputed</option>
          <option value="refunded">Refunded</option>
          <option value="disputed">Disputed</option>
          <option value="waived">Waived</option>
        </select>

        <select
          aria-label="Filter by payment method"
          value={filters.method}
          onChange={e => { setFilters(f => ({ ...f, method: e.target.value })); setPage(1); }}
          style={controlStyle}
        >
          <option value="all">All Methods</option>
          {availableMethods.map(m => (
            <option key={m} value={m}>{m}</option>
          ))}
        </select>

        <select
          aria-label="Filter by package"
          value={filters.pkg}
          onChange={e => { setFilters(f => ({ ...f, pkg: e.target.value })); setPage(1); }}
          style={{ ...controlStyle, maxWidth: 200 }}
        >
          <option value="all">All Packages</option>
          {availablePackages.map(p => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>

        {!hideDateFilter && (
          <>
            <select
              aria-label="Filter by date range"
              value={filters.datePreset}
              onChange={e => {
                const next = e.target.value as TransactionFilterState['datePreset'];
                setFilters(f => ({
                  ...f,
                  datePreset: next,
                  dateFrom: next === 'custom' ? f.dateFrom : '',
                  dateTo: next === 'custom' ? f.dateTo : '',
                }));
                setPage(1);
              }}
              style={controlStyle}
            >
              <option value="all">All Dates</option>
              <option value="today">Today</option>
              <option value="mtd">This Month (MTD)</option>
              <option value="custom">Custom Range…</option>
            </select>

            {filters.datePreset === 'custom' && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <input
                  type="date"
                  aria-label="Start date"
                  value={filters.dateFrom}
                  onChange={e => { setFilters(f => ({ ...f, dateFrom: e.target.value })); setPage(1); }}
                  style={controlStyle}
                />
                <span style={{ fontSize: 12, color: brand.textMuted }}>to</span>
                <input
                  type="date"
                  aria-label="End date"
                  value={filters.dateTo}
                  onChange={e => { setFilters(f => ({ ...f, dateTo: e.target.value })); setPage(1); }}
                  style={controlStyle}
                />
              </div>
            )}
          </>
        )}
      </div>

      {/* Active filters bar */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <span
            role="status"
            aria-live="polite"
            style={{ fontSize: 12, color: brand.textMuted, fontWeight: 600 }}
          >
            {activeFilterPills.length > 0
              ? `${sorted.length} of ${transactions.length} matching`
              : `${transactions.length} transaction${transactions.length === 1 ? '' : 's'}`}
          </span>
          {activeFilterPills.map(pill => (
            <button
              key={pill.key}
              type="button"
              onClick={pill.clear}
              aria-label={`Remove filter ${pill.label}`}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 5,
                padding: '4px 10px', borderRadius: 999, fontSize: 12, fontWeight: 600,
                background: brand.dark, color: brand.gold, border: `1px solid ${brand.goldDeep}`,
                cursor: 'pointer',
              }}
            >
              {pill.label}
              <X size={12} aria-hidden="true" />
            </button>
          ))}
        </div>
        {activeFilterPills.length > 0 && (
          <button
            type="button"
            onClick={clearAllFilters}
            style={{
              padding: '4px 10px', borderRadius: 6, fontSize: 12, fontWeight: 700,
              background: 'transparent', color: brand.text, border: `1px solid ${brand.border}`,
              cursor: 'pointer',
            }}
          >
            Clear all filters
          </button>
        )}
      </div>

      {/* Error state */}
      {activeError ? (
        <OCard style={{ padding: 24, textAlign: 'center' }}>
          <AlertCircle size={24} color={brand.danger} style={{ margin: '0 auto 8px' }} />
          <div style={{ fontSize: 14, fontWeight: 700, color: brand.text, marginBottom: 4 }}>
            Could not load transactions
          </div>
          <p style={{ fontSize: 13, color: brand.textMuted, margin: '0 0 14px' }}>{activeError}</p>
          <OButton variant="secondary" size="sm" icon={RefreshCw} onClick={() => void handleRefresh()}>
            Retry
          </OButton>
        </OCard>
      ) : isBusy && transactions.length === 0 ? (
        /* Loading state */
        <OCard style={{ padding: 32, textAlign: 'center' }}>
          <div role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 10, color: brand.textMuted, fontSize: 13 }}>
            <span className="gx-spinner" style={{ width: 16, height: 16 }} aria-hidden="true" />
            Loading transactions…
          </div>
        </OCard>
      ) : sorted.length === 0 ? (
        /* Empty state */
        <OCard style={{ padding: 32, textAlign: 'center' }}>
          <FileText size={24} color={brand.textMuted} style={{ margin: '0 auto 8px' }} />
          <div style={{ fontSize: 14, fontWeight: 700, color: brand.text, marginBottom: 4 }}>
            {transactions.length === 0 ? 'No transactions recorded yet' : 'No transactions match your filters'}
          </div>
          <p style={{ fontSize: 13, color: brand.textMuted, margin: '0 0 14px' }}>
            {transactions.length === 0
              ? 'Live payments will appear here once members are charged.'
              : 'Try adjusting your search query, status, method, package, or date range.'}
          </p>
          {activeFilterPills.length > 0 && (
            <OButton variant="secondary" size="sm" onClick={clearAllFilters}>
              Clear all filters
            </OButton>
          )}
        </OCard>
      ) : (
        /* Natural page-scrolling data table (desktop/tablet) + responsive card list (mobile) */
        <>
          <div
            role="region"
            aria-label="Transactions table. Scroll horizontally to view all columns."
            tabIndex={0}
            className="portal-table-scroll gx-table-wrap gx-tx-desktop"
            style={{
              overflowX: 'auto',
              overflowY: 'visible',
              borderRadius: 10,
              border: `1px solid ${brand.border}`,
              background: brand.surface,
              opacity: isBusy ? 0.72 : 1,
              transition: 'opacity 150ms ease',
            }}
          >
            <table className="gx-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr>
                  {staticHeader('Transaction ID', 'left', 120)}
                  {sortableHeader('Date & Time', 'date', 'left', 155)}
                  {sortableHeader('Member', 'member', 'left', 165)}
                  {staticHeader('Package', 'left', 160)}
                  {staticHeader('Method', 'left', 145)}
                  {sortableHeader('Amount', 'amount', 'right', 115)}
                  {sortableHeader('Status', 'status', 'left', 115)}
                  {staticHeader('Actions', 'right', 110)}
                </tr>
              </thead>
              <tbody>
                {pagedRows.map((tx, idx) => {
                  const { datePart, timePart } = formatTransactionDateTime(tx.createdAt, tx.date);
                  const shortId = formatShortTxId(tx.id, tx.stripePaymentIntentId);
                  const displayName = toTitleCase(tx.member);
                  const card = formatCardMethod(tx.method, tx.cardBrand, tx.cardLast4);
                  const isRetail = Boolean(tx.posOrderId) || (tx.revenueCategory != null && tx.revenueCategory !== 'membership');
                  const isWaived = tx.status === 'waived';
                  const canViewMember = Boolean(tx.membershipId);
                  const canRefund = tx.status === 'paid';
                  const menuOpen = openMenuId === tx.id;

                  return (
                    <tr
                      key={tx.id}
                      style={{
                        borderBottom: idx < pagedRows.length - 1 ? `1px solid ${brand.border}` : 'none',
                      }}
                    >
                      <td style={{ padding: '12px', fontFamily: fonts.mono, fontSize: 12, color: brand.textMuted, whiteSpace: 'nowrap' }}>
                        <span title={tx.stripePaymentIntentId || tx.id}>{shortId}</span>
                      </td>
                      <td style={{ padding: '12px', whiteSpace: 'nowrap' }}>
                        <div suppressHydrationWarning style={{ fontSize: 13, fontWeight: 600, color: brand.text }}>{datePart}</div>
                        {timePart && (
                          <div suppressHydrationWarning style={{ fontSize: 12, color: brand.textMuted, fontFamily: fonts.mono }}>{timePart}</div>
                        )}
                      </td>
                      <td style={{ padding: '12px', fontWeight: 600, fontSize: 13, color: brand.text }}>
                        {tx.kidId || tx.membershipId ? (
                          <PlayerLink name={displayName} reference={tx} section="payment-history" />
                        ) : (
                          <span>{displayName}</span>
                        )}
                      </td>
                      <td style={{ padding: '12px', color: brand.text }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          {isRetail && (
                            <Chip color="gold">{(tx.revenueCategory ?? 'retail').toUpperCase().replace('_', '-')}</Chip>
                          )}
                          <span style={{ fontSize: 13 }}>{tx.package}</span>
                        </span>
                      </td>
                      <td style={{ padding: '12px', whiteSpace: 'nowrap' }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: brand.text }}>{card.primary}</div>
                        {card.detail && (
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: brand.textMuted, fontFamily: fonts.mono }}>
                            <CreditCard size={11} aria-hidden="true" />
                            {card.detail}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '12px', textAlign: 'right', fontFamily: fonts.mono, fontSize: 13, whiteSpace: 'nowrap' }}>
                        {isWaived ? (
                          <div>
                            <div style={{ fontWeight: 700, color: brand.text }}>$0.00</div>
                            {tx.amount > 0 && (
                              <s style={{ fontSize: 12, color: brand.textMuted }}>{formatCurrency(tx.amount)}</s>
                            )}
                          </div>
                        ) : (
                          <span style={{ fontWeight: 700, color: brand.text }}>{formatCurrency(tx.amount)}</span>
                        )}
                      </td>
                      <td style={{ padding: '12px', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                          {getTransactionBadges(tx).map((badge, bi) => renderStatusChip(badge, bi))}
                        </div>
                      </td>
                      <td style={{ padding: '12px', textAlign: 'right', position: 'relative', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Tooltip content="View payment receipt">
                            <button
                              type="button"
                              aria-label={`View receipt for ${displayName}`}
                              onClick={() => setReceiptTx(tx)}
                              style={{
                                padding: '6px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600,
                                border: `1px solid ${brand.border}`, background: brand.surfaceAlt, color: brand.text,
                                cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4,
                              }}
                            >
                              <Receipt size={13} aria-hidden="true" />
                            </button>
                          </Tooltip>
                          <Tooltip content="More transaction actions">
                            <button
                              type="button"
                              aria-label={`More actions for ${displayName} (${shortId})`}
                              aria-haspopup="menu"
                              aria-expanded={menuOpen}
                              onClick={e => {
                                e.stopPropagation();
                                setOpenMenuId(menuOpen ? null : tx.id);
                              }}
                              style={{
                                padding: '6px 8px', borderRadius: 6, fontSize: 12,
                                border: `1px solid ${brand.border}`, background: brand.surfaceAlt, color: brand.text,
                                cursor: 'pointer', display: 'inline-flex', alignItems: 'center',
                              }}
                            >
                              <MoreHorizontal size={14} aria-hidden="true" />
                            </button>
                          </Tooltip>
                        </div>

                        {menuOpen && (
                          <div
                            role="menu"
                            onClick={e => e.stopPropagation()}
                            style={{
                              position: 'absolute',
                              right: 12,
                              top: 'calc(100% - 4px)',
                              zIndex: 20,
                              minWidth: 175,
                              background: brand.surface,
                              border: `1px solid ${brand.borderStrong}`,
                              borderRadius: 8,
                              boxShadow: '0 10px 28px rgba(0,0,0,0.35)',
                              padding: 4,
                              textAlign: 'left',
                            }}
                          >
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => { setOpenMenuId(null); setReceiptTx(tx); }}
                              style={{
                                width: '100%', padding: '8px 10px', border: 'none', background: 'transparent',
                                color: brand.text, fontSize: 12, fontWeight: 600, cursor: 'pointer', borderRadius: 6,
                                display: 'flex', alignItems: 'center', gap: 8,
                              }}
                            >
                              <Receipt size={13} aria-hidden="true" /> View receipt
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuId(null);
                                setPendingConfirm({ kind: 'resend', tx });
                              }}
                              style={{
                                width: '100%', padding: '8px 10px', border: 'none', background: 'transparent',
                                color: brand.text, fontSize: 12, fontWeight: 600, cursor: 'pointer', borderRadius: 6,
                                display: 'flex', alignItems: 'center', gap: 8,
                              }}
                            >
                              <Mail size={13} aria-hidden="true" /> Resend receipt
                            </button>
                            {canRefund && (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  setRefundReason('');
                                  setPendingConfirm({ kind: 'refund', tx });
                                }}
                                style={{
                                  width: '100%', padding: '8px 10px', border: 'none', background: 'transparent',
                                  color: brand.dangerText, fontSize: 12, fontWeight: 600, cursor: 'pointer', borderRadius: 6,
                                  display: 'flex', alignItems: 'center', gap: 8,
                                }}
                              >
                                <RotateCcw size={13} aria-hidden="true" /> Refund
                              </button>
                            )}
                            {canViewMember && (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  router.push(`/owner/members/${tx.membershipId}`);
                                }}
                                style={{
                                  width: '100%', padding: '8px 10px', border: 'none', background: 'transparent',
                                  color: brand.text, fontSize: 12, fontWeight: 600, cursor: 'pointer', borderRadius: 6,
                                  display: 'flex', alignItems: 'center', gap: 8,
                                }}
                              >
                                <User size={13} aria-hidden="true" /> View member
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile card list (<= 767px) */}
          <div className="gx-tx-mobile" role="list" aria-label="Transactions mobile list">
            {pagedRows.map((tx) => {
              const { datePart, timePart } = formatTransactionDateTime(tx.createdAt, tx.date);
              const shortId = formatShortTxId(tx.id, tx.stripePaymentIntentId);
              const displayName = toTitleCase(tx.member);
              const card = formatCardMethod(tx.method, tx.cardBrand, tx.cardLast4);
              const isWaived = tx.status === 'waived';
              const canViewMember = Boolean(tx.membershipId);
              const canRefund = tx.status === 'paid';

              return (
                <article
                  key={`mobile-${tx.id}`}
                  role="listitem"
                  style={{
                    padding: 14,
                    borderRadius: 10,
                    border: `1px solid ${brand.border}`,
                    background: brand.surface,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 700, color: brand.text }}>
                        {tx.kidId || tx.membershipId ? (
                          <PlayerLink name={displayName} reference={tx} section="payment-history" />
                        ) : (
                          displayName
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>{tx.package}</div>
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <div style={{ fontFamily: fonts.mono, fontSize: 15, fontWeight: 700, color: brand.text }}>
                        {isWaived ? '$0.00' : formatCurrency(tx.amount)}
                      </div>
                      <div style={{ display: 'inline-flex', gap: 4, marginTop: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        {getTransactionBadges(tx).map((badge, bi) => renderStatusChip(badge, bi))}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: 12, color: brand.textMuted, borderTop: `1px solid ${brand.border}`, paddingTop: 8 }}>
                    <span suppressHydrationWarning>{datePart}{timePart ? ` · ${timePart}` : ''}</span>
                    <span style={{ fontFamily: fonts.mono }}>{card.detail ? `${card.primary} (${card.detail})` : card.primary} · {shortId}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <OButton variant="secondary" size="sm" icon={Receipt} onClick={() => setReceiptTx(tx)}>
                      Receipt
                    </OButton>
                    <OButton variant="secondary" size="sm" icon={Mail} onClick={() => setPendingConfirm({ kind: 'resend', tx })}>
                      Resend
                    </OButton>
                    {canRefund && (
                      <OButton
                        variant="ghost"
                        size="sm"
                        icon={RotateCcw}
                        onClick={() => { setRefundReason(''); setPendingConfirm({ kind: 'refund', tx }); }}
                      >
                        Refund
                      </OButton>
                    )}
                    {canViewMember && (
                      <OButton variant="ghost" size="sm" icon={User} onClick={() => router.push(`/owner/members/${tx.membershipId}`)}>
                        Member
                      </OButton>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* Bottom pagination & rows-per-page footer */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
          marginTop: 12,
          padding: '10px 14px',
          borderRadius: 8,
          background: brand.surfaceAlt,
          border: `1px solid ${brand.border}`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, color: brand.text, fontWeight: 600 }}>
            Showing {showingFrom}–{showingTo} of {sorted.length} transaction{sorted.length === 1 ? '' : 's'}
          </span>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: brand.textMuted }}>
            Rows per page:
            <select
              aria-label="Rows per page"
              value={pageSize}
              onChange={e => { setPageSize(Number(e.target.value) as 10 | 25 | 50); setPage(1); }}
              style={{ ...controlStyle, padding: '4px 8px' }}
            >
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>
          </label>
        </div>

        <nav aria-label="Transactions pagination" style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setPage(1)}
            style={{
              padding: '5px 9px', borderRadius: 6, fontSize: 12, fontWeight: 600,
              border: `1px solid ${brand.border}`, background: brand.surface,
              color: safePage <= 1 ? brand.textMuted : brand.text,
              cursor: safePage <= 1 ? 'not-allowed' : 'pointer', opacity: safePage <= 1 ? 0.5 : 1,
            }}
          >
            First
          </button>
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setPage(p => Math.max(1, p - 1))}
            style={{
              padding: '5px 9px', borderRadius: 6, fontSize: 12, fontWeight: 600,
              border: `1px solid ${brand.border}`, background: brand.surface,
              color: safePage <= 1 ? brand.textMuted : brand.text,
              cursor: safePage <= 1 ? 'not-allowed' : 'pointer', opacity: safePage <= 1 ? 0.5 : 1,
            }}
          >
            Previous
          </button>

          {pageWindow.map((item, idx) =>
            item === 'ellipsis' ? (
              <span key={`e-${idx}`} style={{ padding: '0 4px', fontSize: 12, color: brand.textMuted }} aria-hidden="true">…</span>
            ) : (
              <button
                key={item}
                type="button"
                aria-current={item === safePage ? 'page' : undefined}
                onClick={() => setPage(item)}
                style={{
                  minWidth: 30, padding: '5px 8px', borderRadius: 6, fontSize: 12, fontWeight: 700,
                  border: `1px solid ${item === safePage ? brand.goldDeep : brand.border}`,
                  background: item === safePage ? brand.dark : brand.surface,
                  color: item === safePage ? brand.gold : brand.text,
                  cursor: 'pointer',
                }}
              >
                {item}
              </button>
            ),
          )}

          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setPage(p => Math.min(totalPages, p + 1))}
            style={{
              padding: '5px 9px', borderRadius: 6, fontSize: 12, fontWeight: 600,
              border: `1px solid ${brand.border}`, background: brand.surface,
              color: safePage >= totalPages ? brand.textMuted : brand.text,
              cursor: safePage >= totalPages ? 'not-allowed' : 'pointer', opacity: safePage >= totalPages ? 0.5 : 1,
            }}
          >
            Next
          </button>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setPage(totalPages)}
            style={{
              padding: '5px 9px', borderRadius: 6, fontSize: 12, fontWeight: 600,
              border: `1px solid ${brand.border}`, background: brand.surface,
              color: safePage >= totalPages ? brand.textMuted : brand.text,
              cursor: safePage >= totalPages ? 'not-allowed' : 'pointer', opacity: safePage >= totalPages ? 0.5 : 1,
            }}
          >
            Last
          </button>

          <form onSubmit={handleGoToPageSubmit} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginLeft: 6 }}>
            <label htmlFor={`${urlParamPrefix}-goto-page`} style={{ fontSize: 12, color: brand.textMuted }}>
              Go to page
            </label>
            <input
              id={`${urlParamPrefix}-goto-page`}
              type="number"
              min={1}
              max={totalPages}
              value={goToInput}
              onChange={e => setGoToInput(e.target.value)}
              placeholder={String(safePage)}
              style={{ ...controlStyle, width: 54, padding: '4px 6px', textAlign: 'center' }}
            />
            <button
              type="submit"
              style={{
                padding: '5px 8px', borderRadius: 6, fontSize: 12, fontWeight: 700,
                border: `1px solid ${brand.border}`, background: brand.surface, color: brand.text,
                cursor: 'pointer',
              }}
            >
              Go
            </button>
          </form>
        </nav>
      </div>

      {/* View Receipt modal */}
      <OOverlay open={!!receiptTx} zIndex={220} onClick={() => setReceiptTx(null)}>
        {receiptTx ? (() => {
          const { datePart, timePart } = formatTransactionDateTime(receiptTx.createdAt, receiptTx.date);
          const card = formatCardMethod(receiptTx.method, receiptTx.cardBrand, receiptTx.cardLast4);
          const shortId = formatShortTxId(receiptTx.id, receiptTx.stripePaymentIntentId);
          return (
            <div
              onClick={e => e.stopPropagation()}
              style={{
                width: 'min(460px, calc(100vw - 32px))',
                background: brand.surface,
                borderRadius: 12,
                border: `1px solid ${brand.border}`,
                boxShadow: '0 16px 48px rgba(0,0,0,0.3)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: `1px solid ${brand.border}` }}>
                <div>
                  <div style={{ fontSize: 16, fontWeight: 700, fontFamily: fonts.display, color: brand.text }}>Payment Receipt</div>
                  <div style={{ fontSize: 12, color: brand.textMuted, fontFamily: fonts.mono }}>{shortId}</div>
                </div>
                <button type="button" aria-label="Close receipt" onClick={() => setReceiptTx(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}>
                  <X size={16} color={brand.textMuted} />
                </button>
              </div>
              <div style={{ padding: 20, fontSize: 13 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 14, borderRadius: 8, background: brand.surfaceAlt, border: `1px solid ${brand.border}`, marginBottom: 16 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: brand.textMuted }}>Date & Time</span>
                    <strong style={{ color: brand.text }}>{datePart}{timePart ? ` · ${timePart}` : ''}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: brand.textMuted }}>Member</span>
                    <strong style={{ color: brand.text }}>{toTitleCase(receiptTx.member)}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: brand.textMuted }}>Package</span>
                    <span style={{ color: brand.text }}>{receiptTx.package}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: brand.textMuted }}>Payment Method</span>
                    <span style={{ color: brand.text, fontFamily: fonts.mono }}>{card.detail ? `${card.primary} (${card.detail})` : card.primary}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ color: brand.textMuted }}>Status</span>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                      {getTransactionBadges(receiptTx).map((badge, bi) => (
                        <Chip key={bi} color={badge.color}>{badge.label}</Chip>
                      ))}
                    </div>
                  </div>
                  {(receiptTx.refundedAmount ?? 0) > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: brand.textMuted }}>Refunded</span>
                      <span style={{ color: brand.warning, fontFamily: fonts.mono, fontWeight: 700 }}>-{formatCurrency(receiptTx.refundedAmount!)}</span>
                    </div>
                  )}
                  {(receiptTx.disputedAmount ?? 0) > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: brand.textMuted }}>Disputed</span>
                      <span style={{ color: brand.danger, fontFamily: fonts.mono, fontWeight: 700 }}>-{formatCurrency(receiptTx.disputedAmount!)}</span>
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 10, borderTop: `1px solid ${brand.border}`, fontSize: 15 }}>
                    <span style={{ color: brand.textMuted, fontWeight: 600 }}>Amount Charged</span>
                    <strong style={{ fontFamily: fonts.mono, color: brand.text }}>
                      {receiptTx.status === 'waived' ? (
                        <span>$0.00 <s style={{ fontSize: 12, color: brand.textMuted, marginLeft: 4 }}>{formatCurrency(receiptTx.amount)}</s></span>
                      ) : formatCurrency(receiptTx.amount)}
                    </strong>
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <OButton variant="secondary" size="sm" icon={Printer} onClick={() => window.print()}>Print</OButton>
                  <OButton
                    variant="gold"
                    size="sm"
                    icon={Mail}
                    onClick={() => {
                      const target = receiptTx;
                      setReceiptTx(null);
                      setPendingConfirm({ kind: 'resend', tx: target });
                    }}
                  >
                    Resend Receipt
                  </OButton>
                </div>
              </div>
            </div>
          );
        })() : null}
      </OOverlay>

      {/* Confirmation dialog for Resend Receipt & Refund */}
      <ConfirmDialog
        open={pendingConfirm !== null}
        onClose={() => { if (!actionBusy) { setPendingConfirm(null); setRefundReason(''); } }}
        onConfirm={() => void executeConfirmedAction()}
        title={pendingConfirm?.kind === 'refund' ? 'Confirm Transaction Refund' : 'Resend Payment Receipt?'}
        description={
          pendingConfirm?.kind === 'refund'
            ? 'Review the transaction details before initiating this refund.'
            : 'Send a copy of this payment receipt to the parent email address on file.'
        }
        warning={
          pendingConfirm?.kind === 'refund'
            ? 'Refunds cannot be reversed once processed with Stripe.'
            : undefined
        }
        details={
          pendingConfirm
            ? [
                { label: 'Transaction ID', value: formatShortTxId(pendingConfirm.tx.id, pendingConfirm.tx.stripePaymentIntentId) },
                { label: 'Member', value: toTitleCase(pendingConfirm.tx.member) },
                { label: 'Package', value: pendingConfirm.tx.package },
                {
                  label: 'Amount',
                  value: pendingConfirm.tx.status === 'waived'
                    ? `$0.00 (waived from ${formatCurrency(pendingConfirm.tx.amount)})`
                    : formatCurrency(pendingConfirm.tx.amount),
                },
              ]
            : undefined
        }
        confirmLabel={pendingConfirm?.kind === 'refund' ? 'Confirm Refund' : 'Resend Receipt'}
        tone={pendingConfirm?.kind === 'refund' ? 'danger' : 'primary'}
        loading={actionBusy}
      />
    </section>
  );
}
