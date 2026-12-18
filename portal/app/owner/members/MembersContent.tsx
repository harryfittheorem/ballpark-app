'use client';

import { useState, useEffect, useRef, useMemo, useTransition } from 'react';
import { PauseSummary } from './PauseSummary';
import { currentPause, hasPause, type PauseDetails } from '@/lib/owner/pauseDetails';
import { createPortal } from 'react-dom';
import { useRouter, useSearchParams } from 'next/navigation';
import { brand, fonts, withAlpha } from '@/lib/ownerBrandTokens';
import { OButton, PageHeader, OPageBody, OCard, Chip, FlashToast, OOverlay } from '@/components/owner/ui';
import { ConfirmDialog } from '@/components/ui';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { PlayerLink } from '@/components/owner/PlayerLink';
import { exportCsv } from '@/lib/exportCsv';
import { getPaginationWindow } from '@/lib/transactionsTableUtils';
import type { OwnerMember } from '@/lib/supabase/ownerQueries';
import {
  computeMemberDirectoryCounts,
  deriveMemberStatus,
  filterMemberDirectory,
  findPossibleDuplicateMembers,
  formatCardBrandLabel,
  formatLastSessionLabel,
  formatMemberName,
  formatNextChargeLabel,
  formatPhoneNumber,
  getEffectiveMemberMrr,
  getEngagementBand,
  isCardAlreadyExpired,
  isCardExpiringWithin60Days,
  MEMBER_STATUS_META,
  sortMemberDirectory,
  type MemberColumnId,
  type MemberSortDir,
  type MemberSortKey,
  type MemberStatusFilter,
} from '@/lib/memberDirectoryUtils';
import {
  Download,
  Plus,
  X,
  CreditCard,
  AlertTriangle,
  UserPlus,
  Phone,
  Mail,
  ArrowRight,
  Search,
  RefreshCw,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  MoreHorizontal,
  SlidersHorizontal,
  Eye,
  Pencil,
  PauseCircle,
  XCircle,
  Users,
  AlertCircle,
} from 'lucide-react';

type Props = {
  members: OwnerMember[];
  pauses?: Record<string, PauseDetails> | null;
  initialError?: string | null;
};

export type MemberFilter = MemberStatusFilter;

const URL_FILTER_MAP: Record<string, MemberStatusFilter> = {
  all: 'all',
  active: 'active',
  'at-risk': 'at_risk',
  at_risk: 'at_risk',
  paused: 'paused',
  cancelled: 'cancelled',
  pending: 'pending',
  'pending-enrollment': 'pending',
  'card-expiring': 'card_expiring',
  card_expiring: 'card_expiring',
};

const FILTER_TO_URL: Record<MemberStatusFilter, string> = {
  all: 'all',
  active: 'active',
  at_risk: 'at-risk',
  paused: 'paused',
  cancelled: 'cancelled',
  pending: 'pending-enrollment',
  card_expiring: 'card-expiring',
};

const ALL_OPTIONAL_COLUMNS: Array<{ id: MemberColumnId; label: string }> = [
  { id: 'program', label: 'Program' },
  { id: 'status', label: 'Status' },
  { id: 'payment', label: 'Payment Method' },
  { id: 'engagement', label: 'Engagement' },
  { id: 'lastSession', label: 'Last Session' },
  { id: 'nextCharge', label: 'Next Charge' },
  { id: 'mrr', label: 'MRR' },
];

export function matchesSportFilter(sportType: string | null | undefined, target: 'baseball' | 'softball'): boolean {
  if (!sportType) return false;
  const normalized = sportType.trim().toLowerCase();
  if (!normalized) return false;
  if (normalized === 'both') return true;
  if (target === 'baseball') return normalized === 'baseball' || normalized.includes('baseball');
  return normalized === 'softball' || normalized.includes('softball') || normalized.includes('fastpitch') || normalized.includes('slowpitch');
}

const inputStyle: React.CSSProperties = {
  width: '100%', padding: '9px 12px', border: `1px solid ${brand.border}`,
  borderRadius: 7, fontSize: 13, color: brand.text, background: brand.surface,
  fontFamily: fonts.body, outline: 'none', boxSizing: 'border-box',
};

const controlStyle: React.CSSProperties = {
  padding: '7px 10px', borderRadius: 7, fontSize: 12,
  border: `1px solid ${brand.border}`, background: brand.surface,
  color: brand.text, fontFamily: fonts.body, outline: 'none',
};

const labelStyle: React.CSSProperties = {
  fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5,
  textTransform: 'uppercase', marginBottom: 5, display: 'block',
};

function PaymentCell({ member }: { member: OwnerMember }) {
  const { cardLast4, cardBrand, cardExpMonth, cardExpYear, planType, status } = member;

  if (status === 'pending_enrollment') {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
        <CreditCard size={13} color={brand.info} aria-hidden="true" />
        <span style={{ fontSize: 12, color: brand.info, fontWeight: 600 }}>Awaiting payment</span>
      </div>
    );
  }

  if (planType === 'otc') {
    return <span style={{ fontSize: 12, color: brand.textMuted }}>OTC — no autopay</span>;
  }

  if (!cardLast4) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
        <CreditCard size={13} color={brand.danger} aria-hidden="true" />
        <span style={{ fontSize: 12, color: brand.danger, fontWeight: 600 }}>No card on file</span>
      </div>
    );
  }

  const expiring = isCardExpiringWithin60Days(cardExpMonth, cardExpYear);
  const expired = isCardAlreadyExpired(cardExpMonth, cardExpYear);
  const expLabel = cardExpMonth && cardExpYear
    ? `${String(cardExpMonth).padStart(2, '0')}/${String(cardExpYear).slice(-2)}`
    : '';
  const brandLabel = formatCardBrandLabel(cardBrand);

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 3 }}>
        <CreditCard size={12} color={brand.textMuted} aria-hidden="true" />
        <span style={{ fontSize: 12, fontWeight: 600, fontFamily: fonts.mono }}>
          {brandLabel} ····{cardLast4}
        </span>
      </div>
      {expired ? (
        <Chip color="danger" size="sm">Expired {expLabel}</Chip>
      ) : expiring ? (
        <Chip color="warning" size="sm">Expiring {expLabel}</Chip>
      ) : (
        <span style={{ fontSize: 12, color: brand.textMuted }}>Exp {expLabel || '—'}</span>
      )}
    </div>
  );
}

export function MembersContent({ members: initialMembers, pauses = {}, initialError = null }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isRefreshing, startRefreshTransition] = useTransition();

  const [source, setSource] = useState<OwnerMember[]>(initialMembers);
  useEffect(() => { setSource(initialMembers); }, [initialMembers]);

  const [loadError, setLoadError] = useState<string | null>(initialError);

  const rawParam = searchParams.get('filter') ?? 'all';
  const initialFilter: MemberStatusFilter = URL_FILTER_MAP[rawParam] ?? 'all';
  const [statusFilter, setStatusFilter] = useState<MemberStatusFilter>(initialFilter);
  const [programFilter, setProgramFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortKey, setSortKey] = useState<MemberSortKey>('name');
  const [sortDir, setSortDir] = useState<MemberSortDir>('asc');
  const [pageSize, setPageSize] = useState<10 | 20 | 50>(10);
  const [page, setPage] = useState(1);

  // Column visibility
  const [visibleCols, setVisibleCols] = useState<Record<MemberColumnId, boolean>>({
    program: true,
    status: true,
    payment: true,
    engagement: true,
    lastSession: true,
    nextCharge: true,
    mrr: true,
  });
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const columnsRef = useRef<HTMLDivElement>(null);

  // Row selection & bulk actions
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkSending, setBulkSending] = useState(false);
  const bulkLockRef = useRef(false);

  // Row action menu & modals
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const [messageMember, setMessageMember] = useState<OwnerMember | null>(null);
  const [msgSubject, setMsgSubject] = useState('');
  const [msgBody, setMsgBody] = useState('');
  const [rowBusy, setRowBusy] = useState(false);
  const rowLockRef = useRef(false);
  const [pendingRowAction, setPendingRowAction] = useState<
    | { kind: 'pause'; member: OwnerMember }
    | { kind: 'cancel'; member: OwnerMember }
    | null
  >(null);

  // Add / invite member modal + duplicate warning
  const [showAddModal, setShowAddModal] = useState(false);
  const [form, setForm] = useState({
    parentName: '', parentEmail: '', parentPhone: '', kidName: '',
    ageGroup: '12U', program: 'Unlimited Monthly', planType: 'eft',
  });

  // Pending enrollment recovery modal
  const [pendingActionMember, setPendingActionMember] = useState<OwnerMember | null>(null);
  const [resendingLink, setResendingLink] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);
  const resendLockRef = useRef(false);

  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const param = searchParams.get('filter') ?? 'all';
    setStatusFilter(URL_FILTER_MAP[param] ?? 'all');
  }, [searchParams]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  // Close floating row actions on Escape, outside click, scroll, or resize
  useEffect(() => {
    if (!openMenuId) return;
    const closeAll = () => { setOpenMenuId(null); setMenuAnchor(null); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAll();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', closeAll);
    window.addEventListener('scroll', closeAll, true);
    window.addEventListener('resize', closeAll);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', closeAll);
      window.removeEventListener('scroll', closeAll, true);
      window.removeEventListener('resize', closeAll);
    };
  }, [openMenuId]);

  // The trigger and the checkboxes are one control. Never dismiss it on its opening click.
  useEffect(() => {
    if (!colMenuOpen) return;
    const closeOutside = (event: Event) => {
      if (!columnsRef.current?.contains(event.target as Node)) setColMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setColMenuOpen(false);
      columnsRef.current?.querySelector('button')?.focus();
    };
    document.addEventListener('click', closeOutside, true);
    document.addEventListener('focusin', closeOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', closeOutside, true);
      document.removeEventListener('focusin', closeOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [colMenuOpen]);

  // Single source of truth for header subtitle & filter chip counts
  const counts = useMemo(() => computeMemberDirectoryCounts(source), [source]);

  const availablePrograms = useMemo(() => {
    const set = new Set<string>();
    for (const m of source) {
      if (m.program) set.add(m.program);
    }
    return [...set].sort();
  }, [source]);

  const filtered = useMemo(
    () => filterMemberDirectory(source, { statusFilter, programFilter, searchQuery }),
    [source, statusFilter, programFilter, searchQuery],
  );

  const sorted = useMemo(
    () => sortMemberDirectory(filtered, sortKey, sortDir),
    [filtered, sortKey, sortDir],
  );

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

  const possibleDuplicates = useMemo(
    () => findPossibleDuplicateMembers(source, { kidName: form.kidName, parentEmail: form.parentEmail, parentPhone: form.parentPhone }),
    [source, form.kidName, form.parentEmail, form.parentPhone],
  );

  const selectedMembers = useMemo(
    () => source.filter((m) => selectedIds.has(m.id)),
    [source, selectedIds],
  );

  const allOnPageSelected = pagedRows.length > 0 && pagedRows.every((m) => selectedIds.has(m.id));

  const toggleSelectAllOnPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) {
        for (const m of pagedRows) next.delete(m.id);
      } else {
        for (const m of pagedRows) next.add(m.id);
      }
      return next;
    });
  };

  const toggleRowSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectStatusFilter = (nextFilter: MemberStatusFilter) => {
    setStatusFilter(nextFilter);
    setPage(1);
    const params = new URLSearchParams(searchParams.toString());
    if (nextFilter === 'all') params.delete('filter');
    else params.set('filter', FILTER_TO_URL[nextFilter]);
    const qs = params.toString();
    router.replace(qs ? `/owner/members?${qs}` : '/owner/members', { scroll: false });
  };

  const handleSort = (key: MemberSortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(key === 'mrr' || key === 'engagement' ? 'desc' : 'asc');
    }
    setPage(1);
  };

  const handleRefresh = () => {
    setLoadError(null);
    startRefreshTransition(() => {
      router.refresh();
    });
  };

  const handleExport = (rowsToExport: OwnerMember[] = sorted) => {
    exportCsv(
      `members-${new Date().toISOString().slice(0, 10)}.csv`,
      rowsToExport.map((m) => {
        const derived = deriveMemberStatus(m);
        return {
          name: formatMemberName(m.name),
          age: m.age,
          parent: formatMemberName(m.parent),
          parentPhone: formatPhoneNumber(m.parentPhone) ?? '',
          parentEmail: m.parentEmail,
          program: m.program,
          planType: m.planType.toUpperCase(),
          status: MEMBER_STATUS_META[derived].label,
          cardBrand: formatCardBrandLabel(m.cardBrand),
          cardLast4: m.cardLast4 ?? '',
          engagement: m.engagementScore,
          lastSession: formatLastSessionLabel(m.lastSession),
          nextCharge: formatNextChargeLabel(m.nextCharge, derived),
          mrr: getEffectiveMemberMrr(m),
        };
      }) as unknown as Record<string, unknown>[],
      [
        { label: 'Member', key: 'name' },
        { label: 'Age', key: 'age' },
        { label: 'Parent', key: 'parent' },
        { label: 'Parent Phone', key: 'parentPhone' },
        { label: 'Parent Email', key: 'parentEmail' },
        { label: 'Program', key: 'program' },
        { label: 'Plan', key: 'planType' },
        { label: 'Status', key: 'status' },
        { label: 'Card Brand', key: 'cardBrand' },
        { label: 'Card Last4', key: 'cardLast4' },
        { label: 'Engagement', key: 'engagement' },
        { label: 'Last Session', key: 'lastSession' },
        { label: 'Next Charge', key: 'nextCharge' },
        { label: 'MRR ($)', key: 'mrr' },
      ],
    );
    setToast(`Exported ${rowsToExport.length} member${rowsToExport.length === 1 ? '' : 's'} as CSV`);
  };

  const handleBulkSendEmail = async () => {
    if (bulkLockRef.current || bulkSending || selectedMembers.length === 0) return;
    bulkLockRef.current = true;
    setBulkSending(true);
    const idemKey = crypto.randomUUID();
    try {
      const res = await fetch('/api/owner/followup/bulk-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
        body: JSON.stringify({
          category: 'at_risk',
          idempotencyKey: idemKey,
          recipients: selectedMembers.map((m) => ({
            id: m.id,
            parentName: formatMemberName(m.parent),
            parentEmail: m.parentEmail,
            memberName: formatMemberName(m.name),
            amount: getEffectiveMemberMrr(m),
            planName: m.program,
          })),
        }),
      });
      const data = await res.json() as { ok?: boolean; sentCount?: number; skippedRecentCount?: number; skippedNoEmailCount?: number; error?: string };
      if (!res.ok || !data.ok) {
        setToast(data.error ?? `Could not send bulk message (${res.status})`);
      } else {
        const skipped = (data.skippedRecentCount ?? 0) + (data.skippedNoEmailCount ?? 0);
        setToast(`Sent check-in email to ${data.sentCount ?? 0} parent${data.sentCount === 1 ? '' : 's'}${skipped > 0 ? ` (${skipped} skipped)` : ''}.`);
        setSelectedIds(new Set());
        setBulkConfirmOpen(false);
      }
    } catch {
      setToast('Network error — bulk email not sent.');
    } finally {
      bulkLockRef.current = false;
      setBulkSending(false);
    }
  };

  const handleSendDirectMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!messageMember || rowLockRef.current || rowBusy) return;
    rowLockRef.current = true;
    setRowBusy(true);
    const idemKey = crypto.randomUUID();
    try {
      const res = await fetch('/api/owner/members/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
        body: JSON.stringify({
          parentEmail: messageMember.parentEmail,
          parentName: formatMemberName(messageMember.parent),
          kidName: formatMemberName(messageMember.name),
          subject: msgSubject.trim(),
          message: msgBody.trim(),
          idempotencyKey: idemKey,
        }),
      });
      const data = await res.json() as { ok?: boolean; skipped?: boolean; error?: string };
      if (!res.ok || data.error) {
        setToast(data.error ?? `Could not send message (${res.status})`);
      } else if (data.skipped) {
        setToast(`Message queued for ${formatMemberName(messageMember.parent)} — email delivery not configured.`);
      } else {
        setToast(`Message sent to ${formatMemberName(messageMember.parent)}.`);
      }
      setMessageMember(null);
      setMsgSubject('');
      setMsgBody('');
    } catch {
      setToast('Network error — message not sent.');
    } finally {
      rowLockRef.current = false;
      setRowBusy(false);
    }
  };

  const executeRowStatusChange = async () => {
    if (!pendingRowAction || rowLockRef.current || rowBusy) return;
    rowLockRef.current = true;
    setRowBusy(true);
    const { kind, member } = pendingRowAction;
    const idemKey = crypto.randomUUID();
    try {
      if (kind === 'pause') {
        const today = new Date().toISOString().slice(0, 10);
        const res = await fetch('/api/owner/memberships/pause', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
          body: JSON.stringify({ membershipId: member.id, pauseStartDate: today, pauseMonths: 1, reason: 'Paused from Member Directory' }),
        });
        const data = await res.json() as { ok?: boolean; error?: string };
        if (!res.ok || data.error) {
          setToast(data.error ?? 'Could not pause membership.');
        } else {
          setSource((prev) => prev.map((m) => (m.id === member.id ? { ...m, status: 'paused', mrr: 0, nextCharge: 'Not scheduled' } : m)));
          setToast(`Paused membership for ${formatMemberName(member.name)}.`);
        }
      } else {
        const res = await fetch(`/api/owner/memberships/${member.id}/update`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
          body: JSON.stringify({ status: 'cancelled' }),
        });
        const data = await res.json() as { ok?: boolean; error?: string };
        if (!res.ok || data.error) {
          setToast(data.error ?? 'Could not cancel membership.');
        } else {
          setSource((prev) => prev.map((m) => (m.id === member.id ? { ...m, status: 'cancelled', mrr: 0, nextCharge: 'Not scheduled' } : m)));
          setToast(`Cancelled membership for ${formatMemberName(member.name)}.`);
        }
      }
      setPendingRowAction(null);
    } catch {
      setToast('Network error — membership status unchanged.');
    } finally {
      rowLockRef.current = false;
      setRowBusy(false);
    }
  };

  const handleResendEnrollmentLink = async (member: OwnerMember) => {
    if (resendLockRef.current || resendingLink) return;
    resendLockRef.current = true;
    setResendingLink(true);
    setResendError(null);
    const idemKey = crypto.randomUUID();
    try {
      const res = await fetch('/api/owner/enroll/resend-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
        body: JSON.stringify({ membership_id: member.id, idempotencyKey: idemKey }),
      });
      const data = await res.json() as { ok?: boolean; emailSent?: boolean; parentEmail?: string; error?: string };
      if (!res.ok || !data.ok) {
        setResendError(data.error ?? `Could not resend enrollment link (${res.status})`);
      } else {
        setPendingActionMember(null);
        setToast(
          data.emailSent
            ? `Enrollment link resent to ${data.parentEmail ?? member.parentEmail}`
            : `Email delivery not configured — use "Complete Enrollment Now" for ${formatMemberName(member.name)}`,
        );
      }
    } catch (err) {
      setResendError(err instanceof Error ? err.message : 'Network error');
    } finally {
      resendLockRef.current = false;
      setResendingLink(false);
    }
  };

  const handleAddMember = (e: React.FormEvent) => {
    e.preventDefault();
    setShowAddModal(false);
    setToast(`Invitation sent to ${form.parentEmail} — ${formatMemberName(form.kidName)} will appear once they complete signup`);
    setForm({ parentName: '', parentEmail: '', parentPhone: '', kidName: '', ageGroup: '12U', program: 'Unlimited Monthly', planType: 'eft' });
  };

  const statusChips: Array<{ id: MemberStatusFilter; label: string; count: number; alert?: boolean }> = [
    { id: 'all',           label: 'All',                count: counts.all },
    { id: 'active',        label: 'Active',             count: counts.active },
    { id: 'at_risk',       label: 'At Risk',            count: counts.at_risk, alert: counts.at_risk > 0 },
    { id: 'paused',        label: 'Paused',             count: counts.paused },
    { id: 'cancelled',     label: 'Cancelled',          count: counts.cancelled },
    { id: 'pending',       label: 'Pending',            count: counts.pending },
    { id: 'card_expiring', label: 'Card Expiring Soon', count: counts.card_expiring, alert: counts.card_expiring > 0 },
  ];

  const renderSortIcon = (key: MemberSortKey) => {
    if (sortKey !== key) return <ArrowUpDown size={13} aria-hidden="true" style={{ opacity: 0.65 }} />;
    return sortDir === 'asc'
      ? <ArrowUp size={13} aria-hidden="true" color={brand.gold} />
      : <ArrowDown size={13} aria-hidden="true" color={brand.gold} />;
  };

  const sortableHeader = (label: string, key: MemberSortKey, align: 'left' | 'right' = 'left', minWidth?: number) => (
    <th
      scope="col"
      aria-sort={sortKey === key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 2,
        background: brand.surfaceAlt,
        padding: '12px',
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
          fontSize: 13,
          fontWeight: 800,
          letterSpacing: 0.7,
          textTransform: 'uppercase',
          fontFamily: fonts.display,
        }}
      >
        {label}
        {renderSortIcon(key)}
      </button>
    </th>
  );

  return (
    <div>
      <PageHeader
        title="Members"
        subtitle={`${counts.all} total · ${counts.active} active (${counts.at_risk} at risk)${counts.paused > 0 ? ` · ${counts.paused} paused` : ''}${counts.pending > 0 ? ` · ${counts.pending} pending` : ''}`}
        actions={
          <>
            <OButton variant="secondary" icon={RefreshCw} loading={isRefreshing} onClick={handleRefresh}>Refresh</OButton>
            <OButton variant="secondary" icon={Download} onClick={() => handleExport(sorted)}>Export</OButton>
            <OButton variant="secondary" icon={Plus} onClick={() => setShowAddModal(true)}>Invite Member</OButton>
            <OButton variant="gold" icon={UserPlus} onClick={() => router.push('/owner/enroll')}>Enroll New Member</OButton>
          </>
        }
      />

      <OPageBody>
        {/* Status filter chips (separated from Program filter; handles overflow cleanly on mobile/tablet) */}
        <div
          role="tablist"
          aria-label="Filter members by status"
          style={{
            display: 'flex',
            gap: 8,
            overflowX: 'auto',
            paddingBottom: 4,
            WebkitOverflowScrolling: 'touch',
          }}
        >
          {statusChips.map((chip) => {
            const isActive = statusFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleSelectStatusFilter(chip.id)}
                style={{
                  flexShrink: 0,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 7,
                  padding: '8px 14px',
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontFamily: fonts.display,
                  letterSpacing: 0.5,
                  textTransform: 'uppercase',
                  background: isActive ? brand.dark : chip.alert ? brand.warningChipBg : brand.surface,
                  color: isActive ? brand.gold : chip.alert ? brand.warningChipText : brand.text,
                  border: `2px solid ${isActive ? brand.gold : chip.alert ? brand.warningChipBorder : brand.border}`,
                  boxShadow: isActive ? `0 0 0 2px ${withAlpha(brand.gold, '33')}` : 'none',
                }}
              >
                {chip.id === 'card_expiring' && chip.count > 0 && !isActive && (
                  <AlertTriangle size={12} color={brand.warningChipText} aria-hidden="true" />
                )}
                <span>{chip.label}</span>
                <span style={{
                  padding: '1px 7px',
                  borderRadius: 999,
                  fontSize: 12,
                  fontFamily: fonts.mono,
                  background: isActive ? brand.gold : brand.surfaceAlt,
                  color: isActive ? brand.dark : brand.text,
                }}>
                  {chip.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search + Program dropdown + Columns toggle */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', flex: '1 1 360px' }}>
            <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: 360, minWidth: 200 }}>
              <Search
                size={14}
                color={brand.textMuted}
                aria-hidden="true"
                style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
              />
              <input
                type="search"
                aria-label="Search by member, parent, or phone"
                placeholder="Search member, parent, or phone…"
                value={searchQuery}
                onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }}
                style={{ ...controlStyle, width: '100%', paddingLeft: 30, boxSizing: 'border-box' }}
              />
            </div>

            <select
              aria-label="Filter by program"
              value={programFilter}
              onChange={(e) => { setProgramFilter(e.target.value); setPage(1); }}
              style={{ ...controlStyle, minWidth: 180 }}
            >
              <option value="all">All Programs</option>
              {availablePrograms.map((prog) => (
                <option key={prog} value={prog}>{prog}</option>
              ))}
            </select>

            {(statusFilter !== 'all' || programFilter !== 'all' || searchQuery.trim()) && (
              <button
                type="button"
                onClick={() => { handleSelectStatusFilter('all'); setProgramFilter('all'); setSearchQuery(''); setPage(1); }}
                style={{
                  padding: '6px 10px', borderRadius: 6, fontSize: 12, fontWeight: 700,
                  background: 'transparent', color: brand.text, border: `1px solid ${brand.border}`, cursor: 'pointer',
                }}
              >
                Clear filters
              </button>
            )}
          </div>

          {/* Column show/hide menu */}
          <div ref={columnsRef} style={{ position: 'relative', marginLeft: 'auto' }}>
            <button
              type="button"
              className="gx-btn gx-btn--secondary gx-btn--sm"
              aria-expanded={colMenuOpen}
              aria-controls={colMenuOpen ? 'member-columns' : undefined}
              onClick={() => setColMenuOpen((v) => !v)}
            >
              <SlidersHorizontal size={13} aria-hidden="true" /> Columns
            </button>
            {colMenuOpen && (
              <div
                id="member-columns"
                role="group"
                aria-label="Toggle table columns"
                style={{
                  position: 'absolute',
                  right: 0,
                  top: 'calc(100% + 6px)',
                  zIndex: 30,
                  minWidth: 200,
                  maxHeight: '60dvh',
                  overflowY: 'auto',
                  padding: 10,
                  borderRadius: 10,
                  border: `1px solid ${brand.border}`,
                  background: brand.surface,
                  boxShadow: '0 14px 32px rgba(0,0,0,0.28)',
                  display: 'grid',
                  gap: 6,
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, padding: '2px 4px', textTransform: 'uppercase', letterSpacing: 0.6 }}>
                  Show / Hide Columns
                </div>
                {ALL_OPTIONAL_COLUMNS.map((col) => (
                  <label
                    key={col.id}
                    style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px', fontSize: 13, color: brand.text, cursor: 'pointer' }}
                  >
                    <input
                      type="checkbox"
                      checked={visibleCols[col.id]}
                      onChange={() => setVisibleCols((prev) => ({ ...prev, [col.id]: !prev[col.id] }))}
                    />
                    <span>{col.label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Contextual bulk actions bar */}
        {selectedIds.size > 0 && (
          <div
            role="region"
            aria-label="Bulk member actions"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '10px 14px',
              borderRadius: 10,
              background: brand.surfaceAlt,
              border: `1px solid ${brand.goldDeep}`,
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 700, color: brand.text }}>
              {selectedIds.size} member{selectedIds.size === 1 ? '' : 's'} selected
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <OButton variant="gold" size="sm" icon={Mail} onClick={() => setBulkConfirmOpen(true)}>
                Message Selected ({selectedIds.size})
              </OButton>
              <OButton variant="secondary" size="sm" icon={Download} onClick={() => handleExport(selectedMembers)}>
                Export Selected
              </OButton>
              <OButton variant="ghost" size="sm" onClick={() => setSelectedIds(new Set())}>
                Clear
              </OButton>
            </div>
          </div>
        )}

        {/* Error / Loading / Empty / Table */}
        {loadError ? (
          <OCard style={{ padding: 32, textAlign: 'center' }}>
            <AlertCircle size={28} color={brand.danger} style={{ margin: '0 auto 10px' }} />
            <div style={{ fontSize: 15, fontWeight: 700, color: brand.text, marginBottom: 4 }}>
              Could not load member directory
            </div>
            <p style={{ fontSize: 13, color: brand.textMuted, margin: '0 0 14px' }}>{loadError}</p>
            <OButton variant="secondary" size="sm" icon={RefreshCw} onClick={handleRefresh}>Retry</OButton>
          </OCard>
        ) : isRefreshing && source.length === 0 ? (
          <OCard style={{ padding: 32, textAlign: 'center' }}>
            <div role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 10, color: brand.textMuted, fontSize: 13 }}>
              <span className="gx-spinner" style={{ width: 16, height: 16 }} aria-hidden="true" />
              Loading members…
            </div>
          </OCard>
        ) : sorted.length === 0 ? (
          <OCard style={{ padding: 36, textAlign: 'center' }}>
            <Users size={36} color={brand.goldDeep} style={{ margin: '0 auto 10px', opacity: 0.75 }} />
            <div style={{ fontSize: 15, fontWeight: 700, color: brand.text, marginBottom: 4 }}>
              {source.length === 0 ? 'No members enrolled yet' : 'No members match your filters'}
            </div>
            <div style={{ fontSize: 13, color: brand.textMuted, marginBottom: 14 }}>
              {source.length === 0
                ? 'Enroll your first member or send an invite to get started.'
                : 'Try switching status filters, choosing another program, or clearing your search.'}
            </div>
            {(statusFilter !== 'all' || programFilter !== 'all' || searchQuery.trim()) && (
              <OButton
                variant="secondary"
                size="sm"
                onClick={() => { handleSelectStatusFilter('all'); setProgramFilter('all'); setSearchQuery(''); setPage(1); }}
              >
                Clear filters
              </OButton>
            )}
          </OCard>
        ) : (
          <OCard padding={0}>
            <div
              role="region"
              aria-label="Member directory table"
              tabIndex={0}
              className="portal-table-scroll gx-table-wrap gx-table-wrap--bare"
            >
              <table className="gx-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr>
                    <th
                      scope="col"
                      style={{
                        position: 'sticky', top: 0, zIndex: 2, background: brand.surfaceAlt,
                        padding: '12px', borderBottom: `1px solid ${brand.border}`, width: 40,
                      }}
                    >
                      <input
                        type="checkbox"
                        aria-label="Select all members on this page"
                        checked={allOnPageSelected}
                        onChange={toggleSelectAllOnPage}
                      />
                    </th>
                    {sortableHeader('Member', 'name', 'left', 220)}
                    {visibleCols.program && sortableHeader('Program', 'program', 'left', 165)}
                    {visibleCols.status && sortableHeader('Status', 'status', 'left', 130)}
                    {visibleCols.payment && sortableHeader('Payment Method', 'payment', 'left', 165)}
                    {visibleCols.engagement && sortableHeader('Engagement', 'engagement', 'left', 175)}
                    {visibleCols.lastSession && sortableHeader('Last Session', 'lastSession', 'left', 120)}
                    {visibleCols.nextCharge && sortableHeader('Next Charge', 'nextCharge', 'left', 125)}
                    {visibleCols.mrr && sortableHeader('MRR', 'mrr', 'right', 90)}
                    <th
                      scope="col"
                      style={{
                        position: 'sticky', top: 0, zIndex: 2, background: brand.surfaceAlt,
                        padding: '12px', textAlign: 'right', color: brand.text,
                        fontSize: 13, fontWeight: 800, letterSpacing: 0.7, textTransform: 'uppercase',
                        fontFamily: fonts.display, borderBottom: `1px solid ${brand.border}`, whiteSpace: 'nowrap', width: 64,
                      }}
                    >
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pagedRows.map((m) => {
                    const derived = deriveMemberStatus(m);
                    const pause = hasPause(m) ? pauses?.[m.id] ?? currentPause(m, [], pauses === null) : null;
                    const statusMeta = MEMBER_STATUS_META[derived];
                    const effectiveMrr = getEffectiveMemberMrr(m);
                    const isInactiveMrr = derived === 'cancelled' || derived === 'paused' || derived === 'pending';
                    const formattedPhone = formatPhoneNumber(m.parentPhone);
                    const memberName = formatMemberName(m.name);
                    const parentName = formatMemberName(m.parent);
                    const band = getEngagementBand(m.engagementScore);
                    const barColor = band.tone === 'success' ? brand.success : band.tone === 'warning' ? brand.warning : brand.danger;
                    const menuOpen = openMenuId === m.id;
                    const checked = selectedIds.has(m.id);

                    return (
                      <tr key={m.id}>
                        <td style={{ padding: '12px' }} onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={`Select ${memberName}`}
                            checked={checked}
                            onChange={() => toggleRowSelect(m.id)}
                          />
                        </td>
                        <td style={{ padding: '12px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <div style={{
                              width: 36, height: 36, borderRadius: 18, background: brand.dark, color: brand.gold,
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                              fontWeight: 700, fontSize: 13, fontFamily: fonts.display, flexShrink: 0,
                            }}>
                              {memberName.charAt(0)}
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 700 }}>
                                <PlayerLink name={memberName} reference={{ kidId: m.kidId, membershipId: m.id }} />
                              </div>
                              <div style={{ fontSize: 12, color: brand.textMuted }}>
                                Parent: {parentName}{m.age && m.age !== '—' ? ` · ${m.age}` : ''}
                              </div>
                              {formattedPhone && (
                                <a
                                  href={`tel:${formattedPhone}`}
                                  onClick={(e) => e.stopPropagation()}
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: brand.goldDeep, textDecoration: 'none', marginTop: 2, fontWeight: 600 }}
                                >
                                  <Phone size={11} aria-hidden="true" />
                                  {formattedPhone}
                                </a>
                              )}
                            </div>
                          </div>
                        </td>
                        {visibleCols.program && (
                          <td style={{ padding: '12px' }}>
                            <div style={{ fontSize: 13, fontWeight: 600, color: brand.text }}>{m.program}</div>
                            <div style={{ fontSize: 12, color: brand.textMuted }}>
                              {derived === 'pending'
                                ? `Pending payment · ${m.planType.toUpperCase()}`
                                : `${m.planType.toUpperCase()}`}
                            </div>
                          </td>
                        )}
                        {visibleCols.status && (
                          <td style={{ padding: '12px' }}>
                            <div>
                              {pause ? (
                                <details style={{ fontSize: 12, color: brand.textMuted }}>
                                  <summary style={{ cursor: 'pointer' }} title={`${pause.reason} · ${pause.start} – ${pause.end} · ${pause.by || 'Not recorded'}`}>
                                    <Chip color={pause.scheduled ? 'warning' : statusMeta.chipColor} size="sm">
                                      {pause.scheduled ? 'Pause scheduled' : statusMeta.label}
                                    </Chip>
                                    <div style={{ marginTop: 4, maxWidth: 135, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{pause.shortReason}</div>
                                  </summary>
                                  <div style={{ marginTop: 6, width: 195 }}><PauseSummary pause={pause} /></div>
                                </details>
                              ) : <Chip color={statusMeta.chipColor} size="sm">{statusMeta.label}</Chip>}
                              {derived === 'pending' && (
                                <div style={{ marginTop: 6 }}>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setResendError(null);
                                      setPendingActionMember(m);
                                    }}
                                    style={{
                                      fontSize: 12, fontWeight: 700, color: brand.goldDeep,
                                      background: withAlpha(brand.gold, '18'),
                                      border: `1px solid ${withAlpha(brand.goldDeep, '55')}`,
                                      borderRadius: 6, padding: '4px 8px', cursor: 'pointer', whiteSpace: 'nowrap',
                                    }}
                                  >
                                    Complete enrollment / Resend link
                                  </button>
                                </div>
                              )}
                            </div>
                          </td>
                        )}
                        {visibleCols.payment && (
                          <td style={{ padding: '12px' }}>
                            <PaymentCell member={m} />
                          </td>
                        )}
                        {visibleCols.engagement && (
                          <td style={{ padding: '12px' }}>
                            {derived === 'pending' ? (
                              <span style={{ fontSize: 12, color: brand.textMuted }}>Not scheduled</span>
                            ) : (
                              <div style={{ display: 'grid', gap: 4 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                  <div
                                    role="progressbar"
                                    aria-label={`Engagement ${m.engagementScore} out of 100 (${band.label})`}
                                    aria-valuenow={m.engagementScore}
                                    aria-valuemin={0}
                                    aria-valuemax={100}
                                    style={{
                                      width: 72,
                                      height: 8,
                                      background: brand.surfaceAlt,
                                      border: `1px solid ${brand.border}`,
                                      borderRadius: 4,
                                      overflow: 'hidden',
                                      flexShrink: 0,
                                    }}
                                  >
                                    <div
                                      className="gx-grow-x"
                                      style={{
                                        width: `${Math.max(m.engagementScore > 0 ? 8 : 0, Math.min(100, m.engagementScore))}%`,
                                        height: '100%',
                                        background: barColor,
                                      }}
                                    />
                                  </div>
                                  <span style={{ fontSize: 12, fontWeight: 700, fontFamily: fonts.mono, color: brand.text, whiteSpace: 'nowrap' }}>
                                    {m.engagementScore}/100
                                  </span>
                                </div>
                                <span style={{ fontSize: 12, fontWeight: 600, color: brand.textMuted }}>{band.label}</span>
                              </div>
                            )}
                          </td>
                        )}
                        {visibleCols.lastSession && (
                          <td style={{ padding: '12px', fontSize: 12, color: brand.textMuted, whiteSpace: 'nowrap' }}>
                            {formatLastSessionLabel(m.lastSession)}
                          </td>
                        )}
                        {visibleCols.nextCharge && (
                          <td style={{ padding: '12px', fontSize: 12, whiteSpace: 'nowrap' }}>
                            {(() => {
                              const label = formatNextChargeLabel(m.nextCharge, derived);
                              return (
                                <span style={{
                                  color: label === 'Overdue' ? brand.danger : label === 'Not scheduled' ? brand.textMuted : brand.text,
                                  fontWeight: label === 'Overdue' ? 700 : 500,
                                }}>
                                  {label}
                                </span>
                              );
                            })()}
                          </td>
                        )}
                        {visibleCols.mrr && (
                          <td style={{
                            padding: '12px',
                            textAlign: 'right',
                            fontFamily: fonts.mono,
                            fontWeight: 700,
                            color: isInactiveMrr ? brand.textMuted : brand.text,
                            opacity: isInactiveMrr ? 0.65 : 1,
                            whiteSpace: 'nowrap',
                          }}>
                            ${effectiveMrr.toLocaleString()}
                          </td>
                        )}
                        <td style={{ padding: '12px', textAlign: 'right' }}>
                          <button
                            type="button"
                            aria-label={`Actions for ${memberName}`}
                            aria-haspopup="menu"
                            aria-expanded={menuOpen}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (openMenuId === m.id) {
                                setOpenMenuId(null);
                                setMenuAnchor(null);
                                return;
                              }
                              const rect = e.currentTarget.getBoundingClientRect();
                              const estimatedMenuHeight = 256;
                              const spaceBelow = window.innerHeight - rect.bottom;
                              const openAbove = spaceBelow < estimatedMenuHeight && rect.top > spaceBelow;
                              setMenuAnchor(
                                openAbove
                                  ? { bottom: window.innerHeight - rect.top + 6, right: Math.max(8, window.innerWidth - rect.right) }
                                  : { top: rect.bottom + 6, right: Math.max(8, window.innerWidth - rect.right) },
                              );
                              setOpenMenuId(m.id);
                            }}
                            style={{
                              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                              width: 32, height: 32, borderRadius: 7,
                              border: `1px solid ${brand.border}`, background: brand.surface,
                              color: brand.text, cursor: 'pointer',
                            }}
                          >
                            <MoreHorizontal size={16} aria-hidden="true" />
                          </button>

                          {menuOpen && menuAnchor && typeof document !== 'undefined' && createPortal(
                            <div
                              role="menu"
                              aria-label={`Actions for ${memberName}`}
                              onClick={(e) => e.stopPropagation()}
                              style={{
                                position: 'fixed',
                                top: menuAnchor.top,
                                bottom: menuAnchor.bottom,
                                right: menuAnchor.right,
                                zIndex: 1000,
                                minWidth: 190, padding: 6, borderRadius: 10,
                                border: `1px solid ${brand.border}`, background: brand.surface,
                                boxShadow: '0 14px 32px rgba(0,0,0,0.28)', display: 'grid', gap: 2, textAlign: 'left',
                              }}
                            >
                              <button type="button" role="menuitem" onClick={() => { setOpenMenuId(null); setMenuAnchor(null); router.push(`/owner/members/${m.id}`); }} style={menuItemStyle}>
                                <Eye size={14} aria-hidden="true" /> View
                              </button>
                              <button type="button" role="menuitem" onClick={() => { setOpenMenuId(null); setMenuAnchor(null); router.push(`/owner/members/${m.id}?edit=1`); }} style={menuItemStyle}>
                                <Pencil size={14} aria-hidden="true" /> Edit
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  setMenuAnchor(null);
                                  setMessageMember(m);
                                  setMsgSubject(`Checking in on ${memberName}`);
                                  setMsgBody('');
                                }}
                                style={menuItemStyle}
                              >
                                <Mail size={14} aria-hidden="true" /> Message parent
                              </button>
                              <button type="button" role="menuitem" onClick={() => { setOpenMenuId(null); setMenuAnchor(null); router.push(`/owner/members/${m.id}#payment-method`); }} style={menuItemStyle}>
                                <CreditCard size={14} aria-hidden="true" /> Update card
                              </button>
                              <div style={{ height: 1, background: brand.border, margin: '4px 0' }} />
                              <button
                                type="button"
                                role="menuitem"
                                disabled={derived === 'paused' || derived === 'cancelled'}
                                onClick={() => { setOpenMenuId(null); setMenuAnchor(null); setPendingRowAction({ kind: 'pause', member: m }); }}
                                style={menuItemStyle}
                              >
                                <PauseCircle size={14} aria-hidden="true" /> Pause
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                disabled={derived === 'cancelled'}
                                onClick={() => { setOpenMenuId(null); setMenuAnchor(null); setPendingRowAction({ kind: 'cancel', member: m }); }}
                                style={{ ...menuItemStyle, color: brand.danger }}
                              >
                                <XCircle size={14} aria-hidden="true" /> Cancel
                              </button>
                            </div>,
                            document.body,
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination footer */}
            <div
              style={{
                display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',
                gap: 12, padding: '12px 16px', borderTop: `1px solid ${brand.border}`, fontSize: 12, color: brand.textMuted,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <span>
                  Showing <strong style={{ color: brand.text }}>{showingFrom}–{showingTo}</strong> of <strong style={{ color: brand.text }}>{sorted.length}</strong> members
                </span>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span>Rows per page:</span>
                  <select
                    aria-label="Rows per page"
                    value={pageSize}
                    onChange={(e) => { setPageSize(Number(e.target.value) as 10 | 20 | 50); setPage(1); }}
                    style={controlStyle}
                  >
                    <option value={10}>10</option>
                    <option value={20}>20</option>
                    <option value={50}>50</option>
                  </select>
                </label>
              </div>

              <nav aria-label="Members pagination" style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                <button type="button" disabled={safePage <= 1} onClick={() => setPage(1)} style={pageBtnStyle(false, safePage <= 1)}>First</button>
                <button type="button" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)} style={pageBtnStyle(false, safePage <= 1)}>Previous</button>
                {pageWindow.map((item, idx) =>
                  item === 'ellipsis' ? (
                    <span key={`el-${idx}`} style={{ padding: '0 4px' }}>…</span>
                  ) : (
                    <button
                      key={item}
                      type="button"
                      aria-current={item === safePage ? 'page' : undefined}
                      onClick={() => setPage(item)}
                      style={pageBtnStyle(item === safePage, false)}
                    >
                      {item}
                    </button>
                  ),
                )}
                <button type="button" disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)} style={pageBtnStyle(false, safePage >= totalPages)}>Next</button>
                <button type="button" disabled={safePage >= totalPages} onClick={() => setPage(totalPages)} style={pageBtnStyle(false, safePage >= totalPages)}>Last</button>
              </nav>
            </div>
          </OCard>
        )}
      </OPageBody>

      {/* Bulk send confirmation */}
      <ConfirmDialog
        open={bulkConfirmOpen}
        onClose={() => { if (!bulkSending) setBulkConfirmOpen(false); }}
        onConfirm={() => void handleBulkSendEmail()}
        title="Send Check-In Email to Selected Parents?"
        description="Parents already emailed in the last 24 hours are automatically skipped."
        details={[
          { label: 'Selected members', value: String(selectedMembers.length) },
          { label: 'With email on file', value: String(selectedMembers.filter((m) => Boolean(m.parentEmail)).length) },
        ]}
        confirmLabel={`Send to ${selectedMembers.length} parent${selectedMembers.length === 1 ? '' : 's'}`}
        loading={bulkSending}
      />

      {/* Pause / Cancel row action confirmation */}
      <ConfirmDialog
        open={pendingRowAction !== null}
        onClose={() => { if (!rowBusy) setPendingRowAction(null); }}
        onConfirm={() => void executeRowStatusChange()}
        title={pendingRowAction?.kind === 'cancel' ? 'Cancel Membership?' : 'Pause Membership?'}
        description={
          pendingRowAction?.kind === 'cancel'
            ? 'This will cancel the membership and set its active MRR to $0.'
            : 'This will pause the membership for 1 month and exclude it from active MRR.'
        }
        details={pendingRowAction ? [
          { label: 'Member', value: formatMemberName(pendingRowAction.member.name) },
          { label: 'Parent', value: formatMemberName(pendingRowAction.member.parent) },
          { label: 'Program', value: pendingRowAction.member.program },
        ] : undefined}
        confirmLabel={pendingRowAction?.kind === 'cancel' ? 'Cancel Membership' : 'Pause Membership'}
        tone={pendingRowAction?.kind === 'cancel' ? 'danger' : 'primary'}
        loading={rowBusy}
      />

      {/* Direct Message parent modal */}
      <Modal
        open={messageMember !== null}
        onClose={() => { if (!rowBusy) setMessageMember(null); }}
        title={messageMember ? `Message ${formatMemberName(messageMember.parent)}` : 'Message Parent'}
        description={messageMember ? `Regarding ${formatMemberName(messageMember.name)} (${messageMember.parentEmail || 'no email on file'})` : undefined}
        size="md"
        dismissible={!rowBusy}
        footer={
          <>
            <Button type="button" variant="secondary" onClick={() => setMessageMember(null)} disabled={rowBusy} data-autofocus="">
              Cancel
            </Button>
            <Button
              type="submit"
              form="member-direct-message-form"
              variant="primary"
              loading={rowBusy}
              disabled={rowBusy || !messageMember?.parentEmail || !msgSubject.trim() || !msgBody.trim()}
            >
              Send Message
            </Button>
          </>
        }
      >
        <form id="member-direct-message-form" onSubmit={handleSendDirectMessage} style={{ display: 'grid', gap: 12 }}>
          <div>
            <label style={labelStyle}>Subject</label>
            <input required style={inputStyle} value={msgSubject} onChange={(e) => setMsgSubject(e.target.value)} />
          </div>
          <div>
            <label style={labelStyle}>Message</label>
            <textarea required rows={4} style={{ ...inputStyle, resize: 'vertical' }} value={msgBody} onChange={(e) => setMsgBody(e.target.value)} placeholder="Write your message to the parent…" />
          </div>
        </form>
      </Modal>

      {/* Add / Invite Member modal with duplicate warning */}
      <OOverlay open={showAddModal} zIndex={200} onClick={() => setShowAddModal(false)}>
        {showAddModal ? (
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ width: 'min(500px, calc(100vw - 32px))', maxHeight: '90dvh', overflowY: 'auto', background: brand.surface, borderRadius: 12, border: `1px solid ${brand.border}`, boxShadow: '0 16px 48px rgba(0,0,0,0.2)' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '18px 24px', borderBottom: `1px solid ${brand.border}` }}>
              <div style={{ fontSize: 16, fontWeight: 700, fontFamily: fonts.display }}>Invite / Enroll Member</div>
              <button type="button" aria-label="Close" onClick={() => setShowAddModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}>
                <X size={16} color={brand.textMuted} />
              </button>
            </div>
            <form onSubmit={handleAddMember} style={{ padding: 24 }}>
              {possibleDuplicates.length > 0 && (
                <div
                  role="alert"
                  style={{
                    display: 'flex', alignItems: 'flex-start', gap: 8, padding: '10px 12px',
                    borderRadius: 8, marginBottom: 16,
                    background: brand.warningChipBg, border: `1px solid ${brand.warningChipBorder}`,
                    color: brand.warningChipText, fontSize: 12, lineHeight: 1.45,
                  }}
                >
                  <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
                  <div>
                    <strong>Possible duplicate detected:</strong>{' '}
                    {possibleDuplicates.slice(0, 3).map((d) => `${formatMemberName(d.name)} (${d.parentEmail || formatMemberName(d.parent)})`).join(', ')}.
                    Verify before creating another record.
                  </div>
                </div>
              )}

              <div className="gx-form-grid" style={{ gap: 16, marginBottom: 16 }}>
                <div>
                  <label style={labelStyle}>Parent Name</label>
                  <input required style={inputStyle} value={form.parentName} onChange={(e) => setForm((f) => ({ ...f, parentName: e.target.value }))} placeholder="Carlos Martinez" />
                </div>
                <div>
                  <label style={labelStyle}>Parent Email</label>
                  <input required type="email" style={inputStyle} value={form.parentEmail} onChange={(e) => setForm((f) => ({ ...f, parentEmail: e.target.value }))} placeholder="carlos@email.com" />
                </div>
              </div>
              <div className="gx-form-grid" style={{ gap: 16, marginBottom: 16 }}>
                <div>
                  <label style={labelStyle}>Athlete Name</label>
                  <input required style={inputStyle} value={form.kidName} onChange={(e) => setForm((f) => ({ ...f, kidName: e.target.value }))} placeholder="Jake Martinez" />
                </div>
                <div>
                  <label style={labelStyle}>Parent Phone</label>
                  <input type="tel" style={inputStyle} value={form.parentPhone} onChange={(e) => setForm((f) => ({ ...f, parentPhone: e.target.value }))} placeholder="(312) 555-0101" />
                </div>
              </div>
              <div className="gx-form-grid" style={{ gap: 16, marginBottom: 24 }}>
                <div>
                  <label style={labelStyle}>Program</label>
                  <select style={{ ...inputStyle, appearance: 'auto' }} value={form.program} onChange={(e) => setForm((f) => ({ ...f, program: e.target.value }))}>
                    {['Unlimited Monthly', 'Team Training', 'Cage Rental Monthly', '8-Pack Lessons', '4-Pack Lessons'].map((p) => <option key={p}>{p}</option>)}
                  </select>
                </div>
                <div>
                  <label style={labelStyle}>Plan Type</label>
                  <select style={{ ...inputStyle, appearance: 'auto' }} value={form.planType} onChange={(e) => setForm((f) => ({ ...f, planType: e.target.value }))}>
                    <option value="eft">EFT (Monthly)</option>
                    <option value="otc">OTC (Upfront)</option>
                  </select>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <OButton variant="secondary" onClick={() => setShowAddModal(false)}>Cancel</OButton>
                <OButton variant="gold" type="submit" icon={Plus}>Send Invitation</OButton>
              </div>
            </form>
          </div>
        ) : null}
      </OOverlay>

      {/* Complete enrollment / Resend link modal */}
      <OOverlay
        open={!!pendingActionMember}
        zIndex={210}
        onClick={() => { if (!resendingLink) setPendingActionMember(null); }}
      >
        {pendingActionMember ? (
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ width: 'min(480px, calc(100vw - 32px))', background: brand.surface, borderRadius: 12, border: `1px solid ${brand.border}`, boxShadow: '0 16px 48px rgba(0,0,0,0.25)' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '18px 24px', borderBottom: `1px solid ${brand.border}` }}>
              <div style={{ fontSize: 16, fontWeight: 700, fontFamily: fonts.display }}>Pending Enrollment</div>
              <button
                type="button"
                aria-label="Close"
                disabled={resendingLink}
                onClick={() => setPendingActionMember(null)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}
              >
                <X size={16} color={brand.textMuted} />
              </button>
            </div>
            <div style={{ padding: 24 }}>
              <p style={{ fontSize: 13, color: brand.textMuted, margin: '0 0 16px', lineHeight: 1.5 }}>
                <strong style={{ color: brand.text }}>{formatMemberName(pendingActionMember.name)}</strong> has a signed agreement on file, but payment was not completed. They are excluded from MRR and At Risk counts until payment finishes.
              </p>
              <div style={{ background: brand.surfaceAlt, border: `1px solid ${brand.border}`, borderRadius: 8, padding: 14, marginBottom: 18, fontSize: 13 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                  <span style={{ color: brand.textMuted }}>Parent</span>
                  <strong style={{ color: brand.text }}>{formatMemberName(pendingActionMember.parent)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                  <span style={{ color: brand.textMuted }}>Email</span>
                  <span style={{ color: brand.text }}>{pendingActionMember.parentEmail || '—'}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: brand.textMuted }}>Plan</span>
                  <span style={{ color: brand.text }}>{pendingActionMember.program} ({pendingActionMember.planType.toUpperCase()})</span>
                </div>
              </div>

              {resendError && (
                <div style={{ marginBottom: 14, padding: '10px 12px', borderRadius: 8, background: withAlpha(brand.danger, '18'), border: `1px solid ${brand.danger}`, color: brand.danger, fontSize: 12, fontWeight: 600 }}>
                  {resendError}
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <OButton
                  variant="gold"
                  icon={ArrowRight}
                  disabled={resendingLink}
                  onClick={() => {
                    const id = pendingActionMember.id;
                    setPendingActionMember(null);
                    router.push(`/owner/enroll?resume=${encodeURIComponent(id)}`);
                  }}
                >
                  Complete Enrollment Now
                </OButton>
                <OButton
                  variant="secondary"
                  icon={Mail}
                  loading={resendingLink}
                  disabled={resendingLink || !pendingActionMember.parentEmail}
                  onClick={() => void handleResendEnrollmentLink(pendingActionMember)}
                >
                  {resendingLink ? 'Sending…' : 'Resend Enrollment Link'}
                </OButton>
              </div>
            </div>
          </div>
        ) : null}
      </OOverlay>

      <FlashToast message={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

const menuItemStyle: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 8, width: '100%',
  padding: '8px 10px', borderRadius: 6, border: 'none', background: 'transparent',
  color: brand.text, fontSize: 12, fontWeight: 600, cursor: 'pointer', textAlign: 'left',
};

function pageBtnStyle(active: boolean, disabled: boolean): React.CSSProperties {
  return {
    padding: '5px 10px', borderRadius: 6, fontSize: 12, fontWeight: active ? 700 : 600,
    border: `1px solid ${active ? brand.goldDeep : brand.border}`,
    background: active ? brand.dark : brand.surface,
    color: active ? brand.gold : brand.text,
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.45 : 1,
  };
}
