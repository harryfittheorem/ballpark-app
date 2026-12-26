'use client';

import { Fragment, useState, useEffect, useRef, useMemo, useTransition } from 'react';
import { PauseSummary } from './PauseSummary';
import { RiskSummary } from './RiskSummary';
import { currentPause, hasPause, type PauseDetails } from '@/lib/owner/pauseDetails';
import { getRiskDetails } from '@/lib/owner/riskDetails';
import { useRouter, useSearchParams } from 'next/navigation';
import { brand, fonts, withAlpha } from '@/lib/ownerBrandTokens';
import { OButton, PageHeader, OPageBody, OCard, Chip, FlashToast, OOverlay } from '@/components/owner/ui';
import { ConfirmDialog } from '@/components/ui';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { RowActions } from '@/components/owner/RowActions';
import { PlayerLink } from '@/components/owner/PlayerLink';
import { emptyInvite, invitePrograms } from '@/lib/memberInvite';
import { exportCsv } from '@/lib/exportCsv';
import { getPaginationWindow } from '@/lib/transactionsTableUtils';
import type { OwnerMember } from '@/lib/supabase/ownerQueries';
import {
  computeMemberDirectoryCounts,
  deriveMemberStatus,
  filterMemberGroups,
  findPossibleDuplicateMembers,
  formatCardBrandLabel,
  formatLastSessionLabel,
  formatMemberName,
  formatNextChargeLabel,
  formatPhoneNumber,
  getEffectiveMemberMrr,
  getEngagementBand,
  groupMembersByAthlete,
  isCardAlreadyExpired,
  isCardExpiringWithin60Days,
  MEMBER_STATUS_META,
  sortMemberGroups,
  type AthleteMemberGroup,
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
  SlidersHorizontal,
  Eye,
  Pencil,
  PauseCircle,
  XCircle,
  Users,
  AlertCircle,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';

type Directory = Awaited<ReturnType<typeof import('@/lib/owner/memberPage').memberPage>>;
async function fetchPage(body: import('@/lib/owner/memberPage').Options, signal?: AbortSignal): Promise<Directory> {
  const init = {method:'POST', signal, headers:{'Content-Type':'application/json'},body:JSON.stringify(body)};
  // This POST is read-only. Retry only the export read, never the download.
  for (let attempt = 0; ; attempt++) {
    const canRetry = body.exportAll && attempt === 0;
    try {
      const response = await fetch('/api/owner/members/directory', init);
      if (response.ok) return await response.json();
      if (!canRetry || ![500, 502, 503, 504].includes(response.status)) throw Error('Directory unavailable');
    } catch (error) {
      if (!canRetry || signal?.aborted || !(error instanceof TypeError)) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
}

type Props = {
  initial?: Directory;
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

export function MembersContent({ members: initialMembers, initial, pauses: providedPauses = {}, initialError = null }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isRefreshing, startRefreshTransition] = useTransition();

  const [source, setSource] = useState<OwnerMember[]>(initialMembers);
  const [directory,setDirectory] = useState(initial);
  const pauses = directory ? directory.pauses : providedPauses;
  const [revision,reload] = useState(0);
  const [fetching,setFetching] = useState(false);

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

  // Row selection (per athlete kidId) & bulk actions
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedKidIds, setExpandedKidIds] = useState<Set<string>>(new Set());
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkSending, setBulkSending] = useState(false);
  const bulkLockRef = useRef(false);

  // Row action menu & modals
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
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
  const [form, setForm] = useState(emptyInvite);
  const [sendingInvite, setSendingInvite] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const inviteLock = useRef(false);
  const inviteAttempt = useRef<{ body: string; key: string } | null>(null);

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

  const request = useMemo(() => ({page,pageSize,statusFilter,programFilter,searchQuery,sortKey,sortDir}),
    [page,pageSize,statusFilter,programFilter,searchQuery,sortKey,sortDir]);
  const candidate = useMemo(() => showAddModal && (form.kidName || form.parentEmail || form.parentPhone) ?
    {kidName:form.kidName,parentEmail:form.parentEmail,parentPhone:form.parentPhone} : undefined,
    [showAddModal,form.kidName,form.parentEmail,form.parentPhone]);
  const firstView = useRef(true);
  useEffect(() => {
    if ((!initial && !revision) || (firstView.current && !revision && !candidate && page===1 && pageSize===10 && statusFilter==='all' && programFilter==='all' && !searchQuery && sortKey==='name' && sortDir==='asc')) {
      setDirectory(initial); setSource(initialMembers); setFetching(false); setLoadError(initialError); return;
    }
    firstView.current = false;
    const ctrl = new AbortController();
    setFetching(true);
    const timer = setTimeout(() => {
      fetchPage({...request,candidate},ctrl.signal).then(data => {
        if (ctrl.signal.aborted) return;
        setDirectory(data); setSource(data.members); setLoadError(null);
      }).catch(() => {
        if (!ctrl.signal.aborted) setLoadError('Members unavailable. Nothing changed. Please retry.');
      }).finally(() => { if (!ctrl.signal.aborted) setFetching(false); });
    },searchQuery || candidate ? 220 : 0);
    return () => { clearTimeout(timer); ctrl.abort(); };
  },[initial,initialMembers,initialError,request,candidate,revision]);
  const groups = useMemo(() => groupMembersByAthlete(source), [source]);
  const counts = directory?.counts ?? computeMemberDirectoryCounts(source);
  const availablePrograms = directory?.programs ?? [...new Set(source.map(m=>m.program))].sort();
  const sortedGroups = directory ? groups : sortMemberGroups(filterMemberGroups(groups,request),sortKey,sortDir);
  const total = directory?.total ?? sortedGroups.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIndex = (safePage - 1) * pageSize;
  const pagedGroups = directory ? groups : sortedGroups.slice(startIndex,startIndex+pageSize);
  const showingFrom = total === 0 ? 0 : startIndex + 1;
  const showingTo = Math.min(startIndex + pageSize,total);
  const pageWindow = getPaginationWindow(safePage,totalPages);
  const possibleDuplicates = directory?.duplicates ?? findPossibleDuplicateMembers(source,form);
  const [remembered,remember] = useState<AthleteMemberGroup[]>([]);
  useEffect(() => {
    remember(previous => [...previous.filter(g => selectedIds.has(g.kidId) && !groups.some(row=>row.kidId===g.kidId)),
      ...groups.filter(g=>selectedIds.has(g.kidId))]);
  },[groups,selectedIds]);
  const selectedGroups = remembered;

  const allOnPageSelected = pagedGroups.length > 0 && pagedGroups.every((g) => selectedIds.has(g.kidId));

  const toggleSelectAllOnPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) {
        for (const g of pagedGroups) next.delete(g.kidId);
      } else {
        for (const g of pagedGroups) next.add(g.kidId);
      }
      return next;
    });
  };

  const toggleRowSelect = (kidId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(kidId)) next.delete(kidId);
      else next.add(kidId);
      return next;
    });
  };

  const toggleExpandAthlete = (kidId: string) => {
    setExpandedKidIds((prev) => {
      const next = new Set(prev);
      if (next.has(kidId)) next.delete(kidId);
      else next.add(kidId);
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
    window.history.replaceState(null, "", qs ? `/owner/members?${qs}` : '/owner/members');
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
    if (initial) { reload(n=>n+1); return; }
    startRefreshTransition(() => {
      router.refresh();
    });
  };

  const handleExport = (groupsToExport: AthleteMemberGroup[] = sortedGroups) => {
    const rowsToExport = groupsToExport.flatMap((g) => g.plans);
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
          mrr: m.planType === 'otc' ? '' : getEffectiveMemberMrr(m),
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
    setToast(`Exported ${rowsToExport.length} plan${rowsToExport.length === 1 ? '' : 's'} as CSV`);
  };

  const handleBulkSendEmail = async () => {
    if (bulkLockRef.current || bulkSending || selectedGroups.length === 0) return;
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
          recipients: selectedGroups.map((g) => ({
            id: g.primaryPlan.id,
            parentName: formatMemberName(g.parent),
            parentEmail: g.parentEmail,
            memberName: formatMemberName(g.name),
            amount: g.mrr,
            planName: g.plans.length > 1 ? `${g.plans.length} plans` : g.primaryPlan.program,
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
          reload(n=>n+1);
          setSource((prev) => prev.map((m) => (m.id === member.id ? { ...m, status: 'paused', mrr: 0, nextCharge: 'Not scheduled' } : m)));
          setToast(`Paused ${member.program} for ${formatMemberName(member.name)}.`);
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
          reload(n=>n+1);
          setSource((prev) => prev.map((m) => (m.id === member.id ? { ...m, status: 'cancelled', atRisk: false, mrr: 0, nextCharge: 'Not scheduled' } : m)));
          setToast(`Cancelled ${member.program} for ${formatMemberName(member.name)}.`);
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

  const closeInvite = () => {
    if (inviteLock.current) return;
    setShowAddModal(false);
    setInviteError(null);
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inviteLock.current) return;
    inviteLock.current = true;
    setSendingInvite(true);
    setInviteError(null);
    try {
      // Phone is for the local duplicate warning only.
      const { parentName, parentEmail, kidName, program, planType } = form;
      const body = JSON.stringify({ parentName, parentEmail, kidName, program, planType });
      if (inviteAttempt.current?.body !== body) inviteAttempt.current = { body, key: crypto.randomUUID() };
      const res = await fetch('/api/owner/members/invite', {
        method: 'POST', body,
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': inviteAttempt.current.key },
        signal: AbortSignal.timeout(30_000),
      });
      const data = await res.json();
      if (!res.ok || data?.ok !== true || data.emailSent !== true || data.parentEmail !== parentEmail.trim().toLowerCase()) {
        setInviteError(typeof data?.error === 'string' ? data.error : 'Could not confirm delivery. Please retry.');
        return;
      }
      inviteAttempt.current = null;
      setShowAddModal(false);
      setToast(`Invitation sent to ${data.parentEmail}`);
      setForm(emptyInvite);
    } catch {
      setInviteError('Could not confirm delivery. Check your connection and retry.');
    } finally {
      inviteLock.current = false;
      setSendingInvite(false);
    }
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

  const renderPlanRow = (m: OwnerMember, nested: boolean) => {
                    const derived = deriveMemberStatus(m);
                    const pause = hasPause(m) ? pauses?.[m.id] ?? currentPause(m, [], pauses === null) : null;
                    const riskDetails = derived === 'at_risk' ? getRiskDetails(m, { isAtRisk: true }) : null;
                    const statusMeta = MEMBER_STATUS_META[derived];
                    const effectiveMrr = getEffectiveMemberMrr(m);
                    const isInactiveMrr = derived === 'cancelled' || derived === 'paused' || derived === 'pending';
                    const formattedPhone = formatPhoneNumber(m.parentPhone);
                    const memberName = formatMemberName(m.name);
                    const parentName = formatMemberName(m.parent);
                    const band = getEngagementBand(m.engagementScore);
                    const barColor = band.tone === 'success' ? brand.success : band.tone === 'warning' ? brand.warning : brand.danger;
                    const menuOpen = openMenuId === m.id;
                    const isOneTime = m.planType === 'otc';
                    const actionName = nested ? `${memberName} — ${m.program}` : memberName;
                    const checked = selectedIds.has(m.kidId);

                    return (
                      <tr key={m.id} data-plan-id={m.id} style={nested ? { background: brand.surfaceAlt } : undefined}>
                        {nested ? (
                          <>
                            <td style={{ padding: '12px' }} />
                            <td style={{ padding: '12px 12px 12px 58px' }}>
                              <div style={{ fontWeight: 700 }}>{m.program}</div>
                              <div style={{ fontSize: 12, color: brand.textMuted }}>Plan for {memberName}</div>
                            </td>
                          </>
                        ) : (
                          <>
                        <td style={{ padding: '12px' }} onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={`Select ${memberName}`}
                            checked={checked}
                            onChange={() => toggleRowSelect(m.kidId)}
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
                          </>
                        )}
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
                              {riskDetails && (
                                <details style={{ fontSize: 12, color: brand.textMuted }}>
                                  <summary style={{ cursor: 'pointer' }} title={riskDetails.fullText}>
                                    <Chip color={statusMeta.chipColor} size="sm">{statusMeta.label}</Chip>
                                    <div style={{ marginTop: 4, maxWidth: 135, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{riskDetails.shortReason}</div>
                                  </summary>
                                  <div style={{ marginTop: 6, width: 195 }}><RiskSummary risk={riskDetails} /></div>
                                </details>
                              )}
                              {pause ? (
                                <details style={{ fontSize: 12, color: brand.textMuted, marginTop: riskDetails ? 6 : 0 }}>
                                  <summary style={{ cursor: 'pointer' }} title={`${pause.reason} · ${pause.start} – ${pause.end} · ${pause.by || 'Not recorded'}`}>
                                    <Chip color={pause.scheduled ? 'warning' : statusMeta.chipColor} size="sm">
                                      {pause.scheduled ? 'Pause scheduled' : statusMeta.label}
                                    </Chip>
                                    <div style={{ marginTop: 4, maxWidth: 135, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{pause.shortReason}</div>
                                  </summary>
                                  <div style={{ marginTop: 6, width: 195 }}><PauseSummary pause={pause} /></div>
                                </details>
                              ) : !riskDetails ? <Chip color={statusMeta.chipColor} size="sm">{statusMeta.label}</Chip> : null}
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
                            {nested ? null : derived === 'pending' ? (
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
                            {nested ? null : formatLastSessionLabel(m.lastSession)}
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
                            {isOneTime ? '—' : `$${effectiveMrr.toLocaleString()}`}
                          </td>
                        )}
                        <td style={{ padding: '12px', textAlign: 'right' }}>
                          <RowActions
                            id={m.id} label={`Actions for ${actionName}`}
                            open={menuOpen} setOpenId={setOpenMenuId}
                          >
                            <button type="button" role="menuitem" onClick={() => { setOpenMenuId(null); router.push(`/owner/members/${m.id}`); }} style={menuItemStyle}>
                              <Eye size={14} aria-hidden="true" /> View
                            </button>
                            <button type="button" role="menuitem" onClick={() => { setOpenMenuId(null); router.push(`/owner/members/${m.id}?edit=1`); }} style={menuItemStyle}>
                              <Pencil size={14} aria-hidden="true" /> Edit
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuId(null);
                                setMessageMember(m);
                                setMsgSubject(`Checking in on ${memberName}`);
                                setMsgBody('');
                              }}
                              style={menuItemStyle}
                            >
                              <Mail size={14} aria-hidden="true" /> Message parent
                            </button>
                            <button type="button" role="menuitem" onClick={() => { setOpenMenuId(null); router.push(`/owner/members/${m.id}#payment-method`); }} style={menuItemStyle}>
                              <CreditCard size={14} aria-hidden="true" /> Update card
                            </button>
                            <div style={{ height: 1, background: brand.border, margin: '4px 0' }} />
                            <button
                              type="button"
                              role="menuitem"
                              disabled={derived === 'paused' || derived === 'cancelled'}
                              onClick={() => { setOpenMenuId(null); setPendingRowAction({ kind: 'pause', member: m }); }}
                              style={menuItemStyle}
                            >
                              <PauseCircle size={14} aria-hidden="true" /> Pause
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              disabled={derived === 'cancelled'}
                              onClick={() => { setOpenMenuId(null); setPendingRowAction({ kind: 'cancel', member: m }); }}
                              style={{ ...menuItemStyle, color: brand.danger }}
                            >
                              <XCircle size={14} aria-hidden="true" /> Cancel
                            </button>
                          </RowActions>
                        </td>
                      </tr>
                    );
  };

  const renderGroupRow = (g: AthleteMemberGroup, expanded: boolean) => {
    const memberName = formatMemberName(g.name);
    const parentName = formatMemberName(g.parent);
    const formattedPhone = formatPhoneNumber(g.parentPhone);
    const m = g.primaryPlan;
    const statusMeta = MEMBER_STATUS_META[g.status];
    const riskPlan = g.atRiskPlans[0];
    const riskDetails = riskPlan ? getRiskDetails(riskPlan, { isAtRisk: true }) : null;
    const band = getEngagementBand(g.engagementScore);
    const barColor = band.tone === 'success' ? brand.success : band.tone === 'warning' ? brand.warning : brand.danger;
    const nextChargeText = formatNextChargeLabel(g.nextCharge, g.status);
    const menuId = `athlete-${g.kidId}`;

    return (
      <tr data-athlete-id={g.kidId}>
                        <td style={{ padding: '12px' }} onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={`Select ${memberName}`}
                            checked={selectedIds.has(g.kidId)}
                            onChange={() => toggleRowSelect(g.kidId)}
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
                                <PlayerLink name={memberName} reference={{ kidId: g.kidId }} />
                              </div>
                              <div style={{ fontSize: 12, color: brand.textMuted }}>
                                Parent: {parentName}{m.age && m.age !== '—' ? ` · ${m.age}` : ''}
                              </div>
                              <button
                                type="button"
                                aria-expanded={expanded}
                                aria-label={`${expanded ? 'Hide' : 'Show'} ${g.plans.length} plans for ${memberName}`}
                                onClick={() => toggleExpandAthlete(g.kidId)}
                                style={{
                                  display: 'flex', alignItems: 'center', gap: 4, marginTop: 4, padding: '3px 8px',
                                  borderRadius: 999, border: `1px solid ${brand.border}`, background: brand.surface,
                                  color: brand.text, fontSize: 12, fontWeight: 700, cursor: 'pointer',
                                }}
                              >
                                {expanded ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
                                {g.plans.length} plans
                              </button>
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
                            <div style={{ fontSize: 13, fontWeight: 600, color: brand.text }}>{g.plans.length} plans</div>
                            <div style={{ fontSize: 12, color: brand.textMuted }}>
                              {[...new Set(g.plans.map((p) => p.program))].join(', ')}
                            </div>
                          </td>
                        )}
                        {visibleCols.status && (
                          <td style={{ padding: '12px' }}>
                            {riskDetails ? (
                              <details style={{ fontSize: 12, color: brand.textMuted }}>
                                <summary style={{ cursor: 'pointer' }} title={riskDetails.fullText}>
                                  <Chip color={statusMeta.chipColor} size="sm">{statusMeta.label}</Chip>
                                  <div style={{ marginTop: 4, maxWidth: 135, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{riskDetails.shortReason}</div>
                                </summary>
                                <div style={{ marginTop: 6, width: 195 }}><RiskSummary risk={riskDetails} /></div>
                              </details>
                            ) : (
                              <Chip color={statusMeta.chipColor} size="sm">{statusMeta.label}</Chip>
                            )}
                          </td>
                        )}
                        {visibleCols.payment && (
                          <td style={{ padding: '12px' }}>
                            <PaymentCell member={g.paymentPlan} />
                          </td>
                        )}
                        {visibleCols.engagement && (
                          <td style={{ padding: '12px' }}>
                            {g.status === 'pending' ? (
                              <span style={{ fontSize: 12, color: brand.textMuted }}>Not scheduled</span>
                            ) : (
                              <div style={{ display: 'grid', gap: 4 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                  <div
                                    role="progressbar"
                                    aria-label={`Engagement ${g.engagementScore} out of 100 (${band.label})`}
                                    aria-valuenow={g.engagementScore}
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
                                        width: `${Math.max(g.engagementScore > 0 ? 8 : 0, Math.min(100, g.engagementScore))}%`,
                                        height: '100%',
                                        background: barColor,
                                      }}
                                    />
                                  </div>
                                  <span style={{ fontSize: 12, fontWeight: 700, fontFamily: fonts.mono, color: brand.text, whiteSpace: 'nowrap' }}>
                                    {g.engagementScore}/100
                                  </span>
                                </div>
                                <span style={{ fontSize: 12, fontWeight: 600, color: brand.textMuted }}>{band.label}</span>
                              </div>
                            )}
                          </td>
                        )}
                        {visibleCols.lastSession && (
                          <td style={{ padding: '12px', fontSize: 12, color: brand.textMuted, whiteSpace: 'nowrap' }}>
                            {formatLastSessionLabel(g.lastSession)}
                          </td>
                        )}
                        {visibleCols.nextCharge && (
                          <td style={{ padding: '12px', fontSize: 12, whiteSpace: 'nowrap', color: nextChargeText === 'Not scheduled' ? brand.textMuted : brand.text }}>
                            {nextChargeText}
                          </td>
                        )}
                        {visibleCols.mrr && (
                          <td style={{ padding: '12px', textAlign: 'right', fontFamily: fonts.mono, fontWeight: 700, color: brand.text, whiteSpace: 'nowrap' }}>
                            {g.hasRecurringPlan ? `$${g.mrr.toLocaleString()}` : '—'}
                          </td>
                        )}
                        <td style={{ padding: '12px', textAlign: 'right' }}>
                          <RowActions
                            id={menuId} label={`Actions for ${memberName}`}
                            open={openMenuId === menuId} setOpenId={setOpenMenuId}
                          >
                            <button type="button" role="menuitem" onClick={() => { setOpenMenuId(null); router.push(`/owner/players/${g.kidId}`); }} style={menuItemStyle}>
                              <Eye size={14} aria-hidden="true" /> View athlete
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuId(null);
                                setMessageMember(m);
                                setMsgSubject(`Checking in on ${memberName}`);
                                setMsgBody('');
                              }}
                              style={menuItemStyle}
                            >
                              <Mail size={14} aria-hidden="true" /> Message parent
                            </button>
                            <button type="button" role="menuitem" onClick={() => { setOpenMenuId(null); if (!expanded) toggleExpandAthlete(g.kidId); }} style={menuItemStyle}>
                              <ChevronDown size={14} aria-hidden="true" /> Show plans
                            </button>
                          </RowActions>
                        </td>
      </tr>
    );
  };

  return (
    <div>
      <PageHeader
        title="Members"
        subtitle={`${counts.all} total · ${counts.active} active (${counts.at_risk} at risk)${counts.paused > 0 ? ` · ${counts.paused} paused` : ''}${counts.pending > 0 ? ` · ${counts.pending} pending` : ''}`}
        actions={
          <>
            <OButton variant="secondary" icon={RefreshCw} loading={isRefreshing} onClick={handleRefresh}>Refresh</OButton>
            <OButton variant="secondary" icon={Download} disabled={!!loadError && !directory} onClick={async () => {
              setToast(null);
              try {
                if (!directory) return handleExport(sortedGroups);
                const data = await fetchPage({...request,exportAll:true});
                const all = groupMembersByAthlete(data.members);
                if (all.length !== data.total) throw Error('Incomplete directory');
                handleExport(all);
              }
              catch { setToast('Export failed. No file created. Please retry.'); }
            }}>Export</OButton>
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
                aria-label="Search by member, last name, parent, email, or phone"
                placeholder="Search member, last name, parent, email, or phone…"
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
              <OButton variant="secondary" size="sm" icon={Download} onClick={() => handleExport(selectedGroups)}>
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
        ) : (fetching && !candidate) || (isRefreshing && source.length === 0) ? (
          <OCard style={{ padding: 32, textAlign: 'center' }}>
            <div role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 10, color: brand.textMuted, fontSize: 13 }}>
              <span className="gx-spinner" style={{ width: 16, height: 16 }} aria-hidden="true" />
              Loading members…
            </div>
          </OCard>
        ) : sortedGroups.length === 0 ? (
          <OCard style={{ padding: 36, textAlign: 'center' }}>
            <Users size={36} color={brand.goldDeep} style={{ margin: '0 auto 10px', opacity: 0.75 }} />
            <div style={{ fontSize: 15, fontWeight: 700, color: brand.text, marginBottom: 4 }}>
              {counts.all === 0 ? 'No members enrolled yet' : 'No members match your filters'}
            </div>
            <div style={{ fontSize: 13, color: brand.textMuted, marginBottom: 14 }}>
              {counts.all === 0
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
                  {pagedGroups.map((g) => {
                    if (g.plans.length === 1) return renderPlanRow(g.primaryPlan, false);
                    const expanded = expandedKidIds.has(g.kidId);
                    return (
                      <Fragment key={g.kidId}>
                        {renderGroupRow(g, expanded)}
                        {expanded && g.plans.map((plan) => renderPlanRow(plan, true))}
                      </Fragment>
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
                  Showing <strong style={{ color: brand.text }}>{showingFrom}–{showingTo}</strong> of <strong style={{ color: brand.text }}>{total}</strong> members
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
          { label: 'Selected members', value: String(selectedGroups.length) },
          { label: 'With email on file', value: String(selectedGroups.filter((g) => Boolean(g.parentEmail)).length) },
        ]}
        confirmLabel={`Send to ${selectedGroups.length} parent${selectedGroups.length === 1 ? '' : 's'}`}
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
            ? pendingRowAction.member.planType === 'otc'
              ? 'This will cancel this one-time plan only.'
              : 'This will cancel this plan and set its active MRR to $0.'
            : pendingRowAction?.member.planType === 'otc'
              ? 'This will pause this one-time plan only, for 1 month.'
              : 'This will pause this plan for 1 month and exclude it from active MRR.'
        }
        details={pendingRowAction ? [
          { label: 'Member', value: formatMemberName(pendingRowAction.member.name) },
          { label: 'Parent', value: formatMemberName(pendingRowAction.member.parent) },
          { label: 'Plan', value: `${pendingRowAction.member.program} (${pendingRowAction.member.planType.toUpperCase()})` },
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
      <OOverlay open={showAddModal} zIndex={200} onClick={closeInvite}>
        {showAddModal ? (
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ width: 'min(500px, calc(100vw - 32px))', maxHeight: '90dvh', overflowY: 'auto', background: brand.surface, borderRadius: 12, border: `1px solid ${brand.border}`, boxShadow: '0 16px 48px rgba(0,0,0,0.2)' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '18px 24px', borderBottom: `1px solid ${brand.border}` }}>
              <div style={{ fontSize: 16, fontWeight: 700, fontFamily: fonts.display }}>Invite Member</div>
              <button type="button" aria-label="Close" disabled={sendingInvite} onClick={closeInvite} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}>
                <X size={16} color={brand.textMuted} />
              </button>
            </div>
            <form onSubmit={handleAddMember} style={{ padding: 24 }}>
              <fieldset disabled={sendingInvite} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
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
                    Verify before sending an invitation.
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
                    {invitePrograms.map((p) => <option key={p}>{p}</option>)}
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
              </fieldset>
              {inviteError && <div role="alert" style={{ color: brand.danger, marginBottom: 12 }}>{inviteError}</div>}
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <OButton variant="secondary" disabled={sendingInvite} onClick={closeInvite}>Cancel</OButton>
                <OButton variant="gold" type="submit" loading={sendingInvite} icon={Plus}>{sendingInvite ? 'Sending…' : 'Send Invitation'}</OButton>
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
