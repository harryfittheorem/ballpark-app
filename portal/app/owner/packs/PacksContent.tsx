'use client';

import Link from 'next/link';
import { useState, useRef, useMemo, useEffect, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { brand, fonts } from '@/lib/ownerBrandTokens';
import { PageHeader, OPageBody, OCard, OButton, Chip, FlashToast } from '@/components/owner/ui';
import { ConfirmDialog } from '@/components/ui';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { PlayerLink } from '@/components/owner/PlayerLink';
import { getPaginationWindow } from '@/lib/transactionsTableUtils';
import {
  computeSessionPacksSummary,
  countPacksByStatus,
  enrichSessionPack,
  filterSessionPacks,
  formatPackDate,
  formatPackMoney,
  formatSessionsLabel,
  PACK_STATUS_META,
  sortSessionPacks,
  type EnrichedSessionPack,
  type PackFilterStatus,
  type PackSortDir,
  type PackSortKey,
  type SessionPackRow,
} from '@/lib/sessionPacksUtils';
import {
  Package,
  Plus,
  Search,
  RefreshCw,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  MoreHorizontal,
  CheckSquare,
  History,
  CalendarPlus,
  PlusCircle,
  RotateCcw,
  Mail,
  AlertCircle,
} from 'lucide-react';

type SessionType = {
  id: string; name: string; category: string; durationMinutes: number; basePriceCents: number;
};

type UsageHistoryItem = {
  id: string;
  date: string;
  status: string;
  sessionType: string;
  notes: string | null;
};

export type PackAthleteOption = {
  kidId: string;
  familyId: string;
  athleteName: string;
  parentName: string;
  parentEmail: string;
  parentPhone: string | null;
};

type Props = {
  packs: SessionPackRow[];
  sessionTypes: SessionType[];
  athletes: PackAthleteOption[];
  tenantId: string;
  initialError?: string | null;
};

type AssignForm = {
  kidId: string;
  familyId: string;
  athleteName: string;
  email: string;
  phone: string;
  sessionTypeId: string;
  sessions: string;
  priceDollars: string;
  notes: string;
};
const EMPTY_FORM: AssignForm = {
  kidId: '',
  familyId: '',
  athleteName: '',
  email: '',
  phone: '',
  sessionTypeId: '',
  sessions: '8',
  priceDollars: '',
  notes: '',
};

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

const FILTER_CHIPS: Array<{ id: PackFilterStatus; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'low_balance', label: 'Low balance' },
  { id: 'expiring_soon', label: 'Expiring soon' },
  { id: 'used_up', label: 'Used up' },
  { id: 'expired', label: 'Expired' },
];

export function PacksContent({ packs: initialPacks, sessionTypes, athletes, initialError = null }: Props) {
  const router = useRouter();
  const [isRefreshing, startRefreshTransition] = useTransition();

  const [rawPacks, setRawPacks] = useState<SessionPackRow[]>(initialPacks);
  useEffect(() => { setRawPacks(initialPacks); }, [initialPacks]);

  const [loadError, setLoadError] = useState<string | null>(initialError);
  const [toast, setToast] = useState<string | null>(null);

  // Assign pack form
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<AssignForm>(EMPTY_FORM);
  const [athleteQuery, setAthleteQuery] = useState('');
  const [athleteDropdownOpen, setAthleteDropdownOpen] = useState(false);
  const [athleteError, setAthleteError] = useState('');
  const athleteComboRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const assignLockRef = useRef(false);
  const assignIdemRef = useRef<{ payload: string; key: string } | null>(null);

  // Filter, search, sort, pagination
  const [statusFilter, setStatusFilter] = useState<PackFilterStatus>('all');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<PackSortKey>('expires');
  const [sortDir, setSortDir] = useState<PackSortDir>('asc');
  const [pageSize, setPageSize] = useState<10 | 20 | 50>(10);
  const [page, setPage] = useState(1);

  // Row action menu & modals
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [historyPack, setHistoryPack] = useState<EnrichedSessionPack | null>(null);
  const [historyItems, setHistoryItems] = useState<UsageHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [extendPack, setExtendPack] = useState<EnrichedSessionPack | null>(null);
  const [extendDays, setExtendDays] = useState('30');
  const [extendCustomDate, setExtendCustomDate] = useState('');

  const [addSessionsPack, setAddSessionsPack] = useState<EnrichedSessionPack | null>(null);
  const [sessionsToAdd, setSessionsToAdd] = useState('4');

  const [pendingConfirm, setPendingConfirm] = useState<
    | { kind: 'refund'; pack: EnrichedSessionPack }
    | { kind: 'reminder'; pack: EnrichedSessionPack }
    | null
  >(null);
  const [refundReason, setRefundReason] = useState('');
  const [rowActionBusy, setRowActionBusy] = useState(false);
  const rowActionLockRef = useRef(false);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  // Close row action menu on Escape or outside click
  useEffect(() => {
    if (!openMenuId) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpenMenuId(null); };
    const onClick = () => setOpenMenuId(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', onClick);
    };
  }, [openMenuId]);

  const enrichedPacks = useMemo(() => rawPacks.map((p) => enrichSessionPack(p)), [rawPacks]);
  const statusCounts = useMemo(() => countPacksByStatus(enrichedPacks), [enrichedPacks]);
  const filteredPacks = useMemo(
    () => filterSessionPacks(enrichedPacks, statusFilter, search),
    [enrichedPacks, statusFilter, search],
  );
  const sortedPacks = useMemo(
    () => sortSessionPacks(filteredPacks, sortKey, sortDir),
    [filteredPacks, sortKey, sortDir],
  );
  const summary = useMemo(() => computeSessionPacksSummary(filteredPacks), [filteredPacks]);

  const totalPages = Math.max(1, Math.ceil(sortedPacks.length / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  useEffect(() => {
    if (page > totalPages && sortedPacks.length > 0) setPage(totalPages);
  }, [page, totalPages, sortedPacks.length]);

  const startIndex = (safePage - 1) * pageSize;
  const pagedPacks = sortedPacks.slice(startIndex, startIndex + pageSize);
  const showingFrom = sortedPacks.length === 0 ? 0 : startIndex + 1;
  const showingTo = Math.min(startIndex + pageSize, sortedPacks.length);
  const pageWindow = getPaginationWindow(safePage, totalPages);

  const visibleChips = statusCounts.needs_review > 0
    ? [...FILTER_CHIPS, { id: 'needs_review' as PackFilterStatus, label: 'Needs review' }]
    : FILTER_CHIPS;

  const handleSort = (key: PackSortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(key === 'paid' || key === 'remainingValue' || key === 'purchased' ? 'desc' : 'asc');
    }
    setPage(1);
  };

  const handleRefresh = () => {
    setLoadError(null);
    startRefreshTransition(() => {
      router.refresh();
    });
  };

  // Assign pack handlers
  const field = (key: keyof AssignForm) => ({
    value: form[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setForm((prev) => ({ ...prev, [key]: e.target.value })),
  });

  const inputStyle: React.CSSProperties = {
    display: 'block', width: '100%', padding: '9px 12px', marginTop: 4,
    border: `1px solid ${brand.border}`, borderRadius: 7, fontSize: 13,
    color: brand.text, background: brand.surface, fontFamily: fonts.body, outline: 'none', boxSizing: 'border-box',
  };

  // Close athlete dropdown on outside click or Escape
  useEffect(() => {
    if (!athleteDropdownOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (athleteComboRef.current && !athleteComboRef.current.contains(e.target as Node)) {
        setAthleteDropdownOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAthleteDropdownOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [athleteDropdownOpen]);

  const filteredAthletes = useMemo(() => {
    const q = athleteQuery.trim().toLowerCase();
    if (!q) return athletes.slice(0, 50);
    return athletes
      .filter((a) =>
        a.athleteName.toLowerCase().includes(q)
        || a.parentName.toLowerCase().includes(q)
        || a.parentEmail.toLowerCase().includes(q),
      )
      .slice(0, 50);
  }, [athletes, athleteQuery]);

  const selectAthlete = (a: PackAthleteOption) => {
    setForm((prev) => ({
      ...prev,
      kidId: a.kidId,
      familyId: a.familyId,
      athleteName: a.athleteName,
      email: a.parentEmail,
      phone: a.parentPhone ?? '',
    }));
    setAthleteQuery(a.athleteName);
    setAthleteDropdownOpen(false);
    setAthleteError('');
    setError('');
  };

  const clearSelectedAthlete = () => {
    setForm((prev) => ({
      ...prev,
      kidId: '',
      familyId: '',
      athleteName: '',
      email: '',
      phone: '',
    }));
    setAthleteQuery('');
    setAthleteError('');
  };

  const resetAssignForm = () => {
    setForm(EMPTY_FORM);
    setAthleteQuery('');
    setAthleteDropdownOpen(false);
    setAthleteError('');
    setError('');
  };

  const selectedType = sessionTypes.find((t) => t.id === form.sessionTypeId);

  const handleAssign = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || assignLockRef.current) return;
    if (!form.kidId) {
      setAthleteError('Select an existing athlete from the list.');
      return;
    }
    if (!form.sessionTypeId) { setError('Select a session type.'); return; }
    setAthleteError('');
    setError('');
    setConfirmOpen(true);
  };

  const executeAssign = async () => {
    if (busy || assignLockRef.current) return;
    if (!form.kidId) { setAthleteError('Select an existing athlete from the list.'); setConfirmOpen(false); return; }
    if (!form.sessionTypeId) { setError('Select a session type.'); setConfirmOpen(false); return; }
    const payload = {
      kidId: form.kidId,
      familyId: form.familyId,
      sessionTypeId: form.sessionTypeId,
      sessions: parseInt(form.sessions, 10),
      priceCents: Math.round(parseFloat(form.priceDollars || '0') * 100),
      notes: form.notes.trim() || null,
    };
    const serialized = JSON.stringify(payload);
    if (assignIdemRef.current?.payload !== serialized) {
      assignIdemRef.current = { payload: serialized, key: crypto.randomUUID() };
    }
    assignLockRef.current = true;
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/owner/packs/assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': assignIdemRef.current.key },
        body: JSON.stringify({ ...payload, idempotencyKey: assignIdemRef.current.key }),
      });
      const data = await res.json() as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error ?? 'Failed to assign pack');
      setConfirmOpen(false);
      setToast('Pack assigned successfully.');
      resetAssignForm();
      assignIdemRef.current = null;
      setShowForm(false);
      router.refresh();
    } catch (err) {
      setConfirmOpen(false);
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      assignLockRef.current = false;
      setBusy(false);
    }
  };

  // Row action handlers
  const handleLogSession = async (pack: EnrichedSessionPack) => {
    if (rowActionLockRef.current || rowActionBusy) return;
    rowActionLockRef.current = true;
    setRowActionBusy(true);
    const idemKey = crypto.randomUUID();
    try {
      const res = await fetch(`/api/owner/packs/${pack.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
        body: JSON.stringify({ action: 'log_session', idempotencyKey: idemKey }),
      });
      const data = await res.json() as { ok?: boolean; sessionsRemaining?: number; error?: string };
      if (!res.ok || !data.ok) {
        setToast(data.error ?? 'Could not log session');
      } else {
        setRawPacks((prev) =>
          prev.map((p) =>
            p.id === pack.id
              ? { ...p, sessionsRemaining: data.sessionsRemaining ?? Math.max(0, p.sessionsRemaining - 1), lastUsedAt: new Date().toISOString() }
              : p,
          ),
        );
        setToast(`Logged 1 session for ${pack.kidName} (${data.sessionsRemaining ?? 0} left).`);
      }
    } catch {
      setToast('Network error — could not log session.');
    } finally {
      rowActionLockRef.current = false;
      setRowActionBusy(false);
    }
  };

  const handleOpenUsageHistory = async (pack: EnrichedSessionPack) => {
    setHistoryPack(pack);
    setHistoryItems([]);
    setHistoryError(null);
    setHistoryLoading(true);
    try {
      const res = await fetch(`/api/owner/packs/${pack.id}`, { cache: 'no-store' });
      const data = await res.json() as { ok?: boolean; history?: UsageHistoryItem[]; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error ?? 'Unable to load usage history');
      setHistoryItems(data.history ?? []);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Unable to load usage history');
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleExtendExpirySubmit = async () => {
    if (!extendPack || rowActionLockRef.current || rowActionBusy) return;
    rowActionLockRef.current = true;
    setRowActionBusy(true);
    const idemKey = crypto.randomUUID();
    try {
      const res = await fetch(`/api/owner/packs/${extendPack.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
        body: JSON.stringify({
          action: 'extend_expiry',
          days: extendCustomDate ? undefined : parseInt(extendDays, 10) || 30,
          newExpiresAt: extendCustomDate || undefined,
          idempotencyKey: idemKey,
        }),
      });
      const data = await res.json() as { ok?: boolean; expiresAt?: string; error?: string };
      if (!res.ok || !data.ok) {
        setToast(data.error ?? 'Could not extend expiry');
      } else {
        setRawPacks((prev) => prev.map((p) => (p.id === extendPack.id ? { ...p, expiresAt: data.expiresAt ?? p.expiresAt } : p)));
        setToast(`Extended expiry for ${extendPack.kidName} to ${formatPackDate(data.expiresAt ?? null, 'No expiry')}.`);
        setExtendPack(null);
        setExtendCustomDate('');
      }
    } catch {
      setToast('Network error — could not extend expiry.');
    } finally {
      rowActionLockRef.current = false;
      setRowActionBusy(false);
    }
  };

  const handleAddSessionsSubmit = async () => {
    if (!addSessionsPack || rowActionLockRef.current || rowActionBusy) return;
    const count = Math.max(1, Math.min(52, parseInt(sessionsToAdd, 10) || 1));
    rowActionLockRef.current = true;
    setRowActionBusy(true);
    const idemKey = crypto.randomUUID();
    try {
      const res = await fetch(`/api/owner/packs/${addSessionsPack.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
        body: JSON.stringify({ action: 'add_sessions', sessionsToAdd: count, idempotencyKey: idemKey }),
      });
      const data = await res.json() as { ok?: boolean; sessionsRemaining?: number; sessionsTotal?: number; error?: string };
      if (!res.ok || !data.ok) {
        setToast(data.error ?? 'Could not add sessions');
      } else {
        setRawPacks((prev) =>
          prev.map((p) =>
            p.id === addSessionsPack.id
              ? {
                  ...p,
                  sessionsRemaining: data.sessionsRemaining ?? p.sessionsRemaining + count,
                  sessionsTotal: data.sessionsTotal ?? p.sessionsTotal + count,
                }
              : p,
          ),
        );
        setToast(`Added ${count} session${count === 1 ? '' : 's'} to ${addSessionsPack.kidName}'s pack.`);
        setAddSessionsPack(null);
      }
    } catch {
      setToast('Network error — could not add sessions.');
    } finally {
      rowActionLockRef.current = false;
      setRowActionBusy(false);
    }
  };

  const executeConfirmedRowAction = async () => {
    if (!pendingConfirm || rowActionLockRef.current || rowActionBusy) return;
    rowActionLockRef.current = true;
    setRowActionBusy(true);
    const { kind, pack } = pendingConfirm;
    const idemKey = crypto.randomUUID();
    try {
      if (kind === 'reminder') {
        const res = await fetch('/api/owner/send-renewal-reminder', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
          body: JSON.stringify({
            parentName: pack.parentName,
            parentEmail: pack.parentEmail,
            kidName: pack.kidName,
            planName: pack.planName,
            sessionsRemaining: pack.sessionsRemaining,
            expiresAtLabel: pack.expiresAt ? formatPackDate(pack.expiresAt) : null,
            idempotencyKey: idemKey,
          }),
        });
        const data = await res.json() as { success?: boolean; skipped?: boolean; error?: string };
        if (!res.ok || data.error) {
          setToast(data.error ?? `Could not send reminder (${res.status})`);
        } else if (data.skipped) {
          setToast(`Reminder queued for ${pack.parentName} — email delivery not configured.`);
        } else {
          setToast(`Renewal reminder sent to ${pack.parentName} (${pack.parentEmail}).`);
        }
      } else {
        const res = await fetch(`/api/owner/packs/${pack.id}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
          body: JSON.stringify({
            action: 'refund',
            reason: refundReason.trim() || undefined,
            idempotencyKey: idemKey,
          }),
        });
        const data = await res.json() as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          setToast(data.error ?? `Refund failed (${res.status})`);
        } else {
          setToast(`Refund initiated for ${pack.kidName}'s ${pack.planName}.`);
          router.refresh();
        }
      }
      setPendingConfirm(null);
      setRefundReason('');
    } catch {
      setToast('Network error — action could not be completed.');
    } finally {
      rowActionLockRef.current = false;
      setRowActionBusy(false);
    }
  };

  const renderSortIcon = (key: PackSortKey) => {
    if (sortKey !== key) return <ArrowUpDown size={12} aria-hidden="true" style={{ opacity: 0.65 }} />;
    return sortDir === 'asc'
      ? <ArrowUp size={12} aria-hidden="true" color={brand.gold} />
      : <ArrowDown size={12} aria-hidden="true" color={brand.gold} />;
  };

  const sortableHeader = (label: string, key: PackSortKey, align: 'left' | 'right' = 'left', minWidth?: number) => (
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

  const progressBarColor = (tone: EnrichedSessionPack['progressTone']): string => {
    if (tone === 'empty' || tone === 'review') return brand.danger;
    if (tone === 'low') return brand.warning;
    if (tone === 'unlimited') return brand.info;
    return brand.success;
  };

  return (
    <div>
      <PageHeader
        title="Session Packs"
        subtitle={`${summary.activePacksCount} active pack${summary.activePacksCount !== 1 ? 's' : ''} · ${rawPacks.length} total`}
        actions={
          <>
            <OButton variant="secondary" icon={RefreshCw} loading={isRefreshing} onClick={handleRefresh}>
              Refresh
            </OButton>
            <OButton variant="gold" icon={Plus} onClick={() => { setShowForm((v) => !v); setError(''); }}>
              {showForm ? 'Cancel' : 'Assign Pack'}
            </OButton>
          </>
        }
      />

      <OPageBody>
        {showForm && (
          <OCard style={{ padding: 24 }}>
            <div style={{ fontSize: 15, fontWeight: 700, fontFamily: fonts.display, color: brand.text, marginBottom: 16 }}>
              Assign Session Pack
            </div>
            {error && <p style={{ color: brand.danger, fontSize: 13, marginBottom: 12 }}>{error}</p>}
            <form onSubmit={handleAssign}>
              <div className="gx-form-grid" style={{ gap: 16 }}>
                <div ref={athleteComboRef} style={{ position: 'relative' }}>
                  <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                    Athlete Name
                    <div style={{ position: 'relative' }}>
                      <input
                        type="text"
                        role="combobox"
                        aria-expanded={athleteDropdownOpen}
                        aria-autocomplete="list"
                        aria-controls="pack-athlete-listbox"
                        aria-invalid={!!athleteError}
                        style={{
                          ...inputStyle,
                          paddingRight: form.kidId ? 32 : 12,
                          borderColor: athleteError ? brand.danger : form.kidId ? brand.goldDeep : brand.border,
                        }}
                        placeholder="Search athlete, parent, or email…"
                        value={athleteQuery}
                        onFocus={() => setAthleteDropdownOpen(true)}
                        onChange={(e) => {
                          const val = e.target.value;
                          setAthleteQuery(val);
                          setAthleteDropdownOpen(true);
                          setAthleteError('');
                          if (form.kidId) {
                            setForm((prev) => ({ ...prev, kidId: '', familyId: '', athleteName: '', email: '', phone: '' }));
                          }
                        }}
                      />
                      {form.kidId && (
                        <button
                          type="button"
                          aria-label="Clear selected athlete"
                          onClick={clearSelectedAthlete}
                          style={{
                            position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)',
                            background: 'none', border: 'none', color: brand.textMuted, cursor: 'pointer',
                            fontSize: 16, lineHeight: 1, padding: 4,
                          }}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </label>
                  {athleteError && (
                    <div role="alert" style={{ fontSize: 12, color: brand.danger, marginTop: 4 }}>{athleteError}</div>
                  )}
                  {athleteDropdownOpen && (
                    <div
                      id="pack-athlete-listbox"
                      role="listbox"
                      aria-label="Existing athletes"
                      style={{
                        position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, zIndex: 40,
                        maxHeight: 240, overflowY: 'auto', borderRadius: 8,
                        background: brand.surface, border: `1px solid ${brand.border}`,
                        boxShadow: '0 12px 28px rgba(0,0,0,0.22)',
                      }}
                    >
                      {filteredAthletes.length === 0 ? (
                        <div style={{ padding: '12px 14px', fontSize: 13, color: brand.textMuted }}>
                          <div>No matching athletes found.</div>
                          <Link
                            href="/owner/enroll"
                            style={{ display: 'inline-block', marginTop: 6, color: brand.goldDeep, fontWeight: 700, textDecoration: 'underline' }}
                          >
                            Enroll new member →
                          </Link>
                        </div>
                      ) : (
                        filteredAthletes.map((a) => {
                          const selected = form.kidId === a.kidId;
                          return (
                            <button
                              key={a.kidId}
                              type="button"
                              role="option"
                              aria-selected={selected}
                              onClick={() => selectAthlete(a)}
                              style={{
                                display: 'block', width: '100%', textAlign: 'left',
                                padding: '10px 12px', border: 'none',
                                borderBottom: `1px solid ${brand.border}`,
                                background: selected ? brand.surfaceAlt : 'transparent',
                                cursor: 'pointer', fontFamily: fonts.body,
                              }}
                            >
                              <div style={{ fontSize: 13, fontWeight: 700, color: brand.text }}>
                                {a.athleteName}
                              </div>
                              <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
                                {a.parentName ? `${a.parentName} · ` : ''}{a.parentEmail}
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                    Parent Email
                    <input
                      readOnly
                      tabIndex={-1}
                      type="email"
                      style={{ ...inputStyle, background: brand.surfaceAlt, color: form.email ? brand.text : brand.textMuted }}
                      placeholder="Auto-filled after selecting athlete"
                      value={form.email}
                    />
                  </label>
                </div>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                    Parent Phone
                    <input
                      readOnly
                      tabIndex={-1}
                      type="tel"
                      style={{ ...inputStyle, background: brand.surfaceAlt, color: form.phone ? brand.text : brand.textMuted }}
                      placeholder="Auto-filled after selecting athlete"
                      value={form.phone}
                    />
                  </label>
                </div>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                    Session Type
                    <select required style={inputStyle} {...field('sessionTypeId')}>
                      <option value="">Select type</option>
                      {sessionTypes.map((t) => (
                        <option key={t.id} value={t.id}>{t.name} ({t.durationMinutes} min)</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                    Number of Sessions
                    <input required type="number" min="1" max="52" style={inputStyle} {...field('sessions')} />
                  </label>
                </div>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                    Total Price ($)
                    <input
                      required
                      type="number"
                      min="0"
                      step="0.01"
                      style={inputStyle}
                      placeholder={selectedType ? `Suggested: $${(selectedType.basePriceCents * parseInt(form.sessions || '1', 10) / 100).toFixed(2)}` : '0.00'}
                      {...field('priceDollars')}
                    />
                  </label>
                </div>
              </div>
              <div style={{ marginTop: 16 }}>
                <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                  Notes (optional)
                  <textarea style={{ ...inputStyle, resize: 'vertical' }} rows={2} {...field('notes')} />
                </label>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
                <OButton variant="secondary" type="button" onClick={() => { setShowForm(false); resetAssignForm(); }}>Cancel</OButton>
                <OButton variant="gold" type="submit" disabled={busy}>{busy ? 'Assigning…' : 'Assign Pack'}</OButton>
              </div>
            </form>
          </OCard>
        )}

        {/* Dynamic summary bar — updates whenever filters or search change */}
        <div
          role="region"
          aria-label="Session packs summary"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
            gap: 12,
            padding: '14px 18px',
            borderRadius: 10,
            background: brand.surfaceAlt,
            border: `1px solid ${brand.border}`,
          }}
        >
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.6 }}>
              Active Packs
            </div>
            <div style={{ fontSize: 20, fontWeight: 700, fontFamily: fonts.mono, color: brand.text, marginTop: 2 }}>
              {summary.activePacksCount}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.6 }}>
              Sessions Remaining
            </div>
            <div style={{ fontSize: 20, fontWeight: 700, fontFamily: fonts.mono, color: brand.goldDeep, marginTop: 2 }}>
              {summary.sessionsRemainingTotal.toLocaleString()}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.6 }}>
              Unused Value
            </div>
            <div style={{ fontSize: 20, fontWeight: 700, fontFamily: fonts.mono, color: brand.success, marginTop: 2 }}>
              {formatPackMoney(summary.unusedValueCents)}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.6 }}>
              Expiring in 30 Days
            </div>
            <div style={{ fontSize: 20, fontWeight: 700, fontFamily: fonts.mono, color: summary.expiringIn30DaysCount > 0 ? brand.warning : brand.text, marginTop: 2 }}>
              {summary.expiringIn30DaysCount}
            </div>
          </div>
        </div>

        {/* Filter chips with counts + athlete/parent search */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
          <div role="tablist" aria-label="Filter packs by status" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {visibleChips.map((chip) => {
              const active = statusFilter === chip.id;
              const count = statusCounts[chip.id];
              return (
                <button
                  key={chip.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => { setStatusFilter(chip.id); setPage(1); }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '6px 12px',
                    borderRadius: 999,
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: active ? brand.dark : brand.surface,
                    color: active ? brand.gold : brand.text,
                    border: `1px solid ${active ? brand.goldDeep : brand.border}`,
                    fontFamily: fonts.body,
                  }}
                >
                  <span>{chip.label}</span>
                  <span style={{
                    padding: '1px 6px',
                    borderRadius: 999,
                    fontSize: 12,
                    fontFamily: fonts.mono,
                    background: active ? brand.gold : brand.surfaceAlt,
                    color: active ? brand.dark : brand.textMuted,
                  }}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: 320, minWidth: 200 }}>
            <Search
              size={14}
              color={brand.textMuted}
              aria-hidden="true"
              style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
            />
            <input
              type="search"
              aria-label="Search by athlete or parent"
              placeholder="Search athlete or parent…"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              style={{ ...controlStyle, width: '100%', paddingLeft: 30, boxSizing: 'border-box' }}
            />
          </div>
        </div>

        {/* Error / Loading / Empty / Data Table states */}
        {loadError ? (
          <OCard style={{ padding: 32, textAlign: 'center' }}>
            <AlertCircle size={28} color={brand.danger} style={{ margin: '0 auto 10px' }} />
            <div style={{ fontSize: 15, fontWeight: 700, color: brand.text, marginBottom: 4 }}>
              Could not load session packs
            </div>
            <p style={{ fontSize: 13, color: brand.textMuted, margin: '0 0 14px' }}>{loadError}</p>
            <OButton variant="secondary" size="sm" icon={RefreshCw} onClick={handleRefresh}>
              Retry
            </OButton>
          </OCard>
        ) : isRefreshing && rawPacks.length === 0 ? (
          <OCard style={{ padding: 32, textAlign: 'center' }}>
            <div role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 10, color: brand.textMuted, fontSize: 13 }}>
              <span className="gx-spinner" style={{ width: 16, height: 16 }} aria-hidden="true" />
              Loading session packs…
            </div>
          </OCard>
        ) : sortedPacks.length === 0 ? (
          <OCard style={{ padding: 36, textAlign: 'center' }}>
            <Package size={36} color={brand.goldDeep} style={{ margin: '0 auto 10px', opacity: 0.75 }} />
            <div style={{ fontSize: 15, fontWeight: 700, color: brand.text, marginBottom: 4 }}>
              {rawPacks.length === 0 ? 'No session packs yet' : 'No packs match your filters'}
            </div>
            <div style={{ fontSize: 13, color: brand.textMuted, marginBottom: 14 }}>
              {rawPacks.length === 0
                ? 'Use "Assign Pack" to create a session pack for a member.'
                : 'Try switching status chips or clearing your search query.'}
            </div>
            {(statusFilter !== 'all' || search.trim()) && (
              <OButton variant="secondary" size="sm" onClick={() => { setStatusFilter('all'); setSearch(''); setPage(1); }}>
                Clear filters
              </OButton>
            )}
          </OCard>
        ) : (
          <OCard padding={0}>
            <div
              role="region"
              aria-label="Session packs table"
              tabIndex={0}
              className="portal-table-scroll gx-table-wrap gx-table-wrap--bare"
            >
              <table className="gx-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr>
                    {sortableHeader('Athlete', 'athlete', 'left', 140)}
                    {sortableHeader('Parent', 'parent', 'left', 140)}
                    {sortableHeader('Pack', 'pack', 'left', 150)}
                    {sortableHeader('Purchased', 'purchased', 'left', 110)}
                    {sortableHeader('Last used', 'lastUsed', 'left', 110)}
                    {sortableHeader('Sessions', 'sessions', 'left', 150)}
                    {sortableHeader('Expires', 'expires', 'left', 115)}
                    {sortableHeader('Paid', 'paid', 'right', 95)}
                    {sortableHeader('Remaining value', 'remainingValue', 'right', 130)}
                    {sortableHeader('Status', 'status', 'left', 120)}
                    <th
                      scope="col"
                      style={{
                        position: 'sticky',
                        top: 0,
                        zIndex: 2,
                        background: brand.surfaceAlt,
                        padding: '11px 12px',
                        textAlign: 'right',
                        color: brand.text,
                        fontSize: 12,
                        fontWeight: 800,
                        letterSpacing: 0.8,
                        textTransform: 'uppercase',
                        fontFamily: fonts.display,
                        borderBottom: `1px solid ${brand.border}`,
                        whiteSpace: 'nowrap',
                        minWidth: 72,
                      }}
                    >
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pagedPacks.map((p) => {
                    const statusMeta = PACK_STATUS_META[p.derivedStatus];
                    const barColor = progressBarColor(p.progressTone);
                    const memberRef = { kidId: p.kidId, membershipId: p.id };
                    const isExpired = p.derivedStatus === 'expired';
                    const isExpiringSoon = p.derivedStatus === 'expiring_soon';
                    const menuOpen = openMenuId === p.id;

                    return (
                      <tr key={p.id}>
                        <td style={{ padding: '12px', fontWeight: 600 }}>
                          <PlayerLink name={p.kidName} reference={memberRef} />
                        </td>
                        <td style={{ padding: '12px' }}>
                          <PlayerLink name={p.parentName || 'Parent'} reference={memberRef} />
                        </td>
                        <td style={{ padding: '12px', color: brand.text }}>{p.planName}</td>
                        <td style={{ padding: '12px', color: brand.textMuted, fontSize: 12, whiteSpace: 'nowrap' }}>
                          {formatPackDate(p.purchasedAt, '—')}
                        </td>
                        <td style={{ padding: '12px', color: brand.textMuted, fontSize: 12, whiteSpace: 'nowrap' }}>
                          {formatPackDate(p.lastUsedAt, 'Never')}
                        </td>
                        <td style={{ padding: '12px' }}>
                          <div style={{
                            fontFamily: fonts.mono,
                            fontSize: 12,
                            fontWeight: 700,
                            color: p.progressTone === 'empty' || p.progressTone === 'review'
                              ? brand.danger
                              : p.progressTone === 'low'
                              ? brand.warning
                              : brand.text,
                            whiteSpace: 'nowrap',
                          }}>
                            {formatSessionsLabel(p)}
                          </div>
                          {!p.isUnlimitedPack && (
                            <div
                              role="progressbar"
                              aria-label={`Sessions remaining: ${formatSessionsLabel(p)}`}
                              aria-valuenow={p.progressPct}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              style={{ width: 96, height: 5, background: brand.border, borderRadius: 3, marginTop: 5, overflow: 'hidden' }}
                            >
                              <div
                                className="gx-grow-x"
                                style={{
                                  width: `${p.progressTone === 'empty' || p.progressTone === 'review' ? 100 : Math.max(6, p.progressPct)}%`,
                                  height: '100%',
                                  background: barColor,
                                  opacity: p.progressTone === 'empty' || p.progressTone === 'review' ? 0.35 : 1,
                                }}
                              />
                            </div>
                          )}
                        </td>
                        <td style={{
                          padding: '12px',
                          fontSize: 12,
                          whiteSpace: 'nowrap',
                          fontWeight: isExpired || isExpiringSoon ? 700 : 400,
                          color: isExpired ? brand.danger : isExpiringSoon ? brand.warning : brand.textMuted,
                        }}>
                          {formatPackDate(p.expiresAt, 'No expiry')}
                        </td>
                        <td style={{ padding: '12px', textAlign: 'right', fontFamily: fonts.mono, fontWeight: 600, color: brand.text, whiteSpace: 'nowrap' }}>
                          {formatPackMoney(p.amountCents)}
                        </td>
                        <td style={{ padding: '12px', textAlign: 'right', fontFamily: fonts.mono, fontWeight: 600, color: brand.text, whiteSpace: 'nowrap' }}>
                          {p.remainingValueCents === null ? '—' : formatPackMoney(p.remainingValueCents)}
                        </td>
                        <td style={{ padding: '12px', whiteSpace: 'nowrap' }}>
                          <Chip color={statusMeta.chipColor} size="sm">{statusMeta.label}</Chip>
                        </td>
                        <td style={{ padding: '12px', textAlign: 'right', position: 'relative' }}>
                          <button
                            type="button"
                            aria-label={`Actions for ${p.kidName}'s ${p.planName}`}
                            aria-haspopup="menu"
                            aria-expanded={menuOpen}
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuId((cur) => (cur === p.id ? null : p.id));
                            }}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              width: 32,
                              height: 32,
                              borderRadius: 7,
                              border: `1px solid ${brand.border}`,
                              background: brand.surface,
                              color: brand.text,
                              cursor: 'pointer',
                            }}
                          >
                            <MoreHorizontal size={16} aria-hidden="true" />
                          </button>

                          {menuOpen && (
                            <div
                              role="menu"
                              aria-label={`Pack actions for ${p.kidName}`}
                              onClick={(e) => e.stopPropagation()}
                              style={{
                                position: 'absolute',
                                right: 12,
                                top: 'calc(100% - 4px)',
                                zIndex: 30,
                                minWidth: 210,
                                padding: 6,
                                borderRadius: 10,
                                border: `1px solid ${brand.border}`,
                                background: brand.surface,
                                boxShadow: '0 14px 32px rgba(0,0,0,0.28)',
                                display: 'grid',
                                gap: 2,
                                textAlign: 'left',
                              }}
                            >
                              <button
                                type="button"
                                role="menuitem"
                                disabled={rowActionBusy || (!p.isUnlimitedPack && p.sessionsRemaining <= 0)}
                                onClick={() => { setOpenMenuId(null); void handleLogSession(p); }}
                                style={menuItemStyle}
                              >
                                <CheckSquare size={14} aria-hidden="true" /> Log session
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => { setOpenMenuId(null); void handleOpenUsageHistory(p); }}
                                style={menuItemStyle}
                              >
                                <History size={14} aria-hidden="true" /> View usage history
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => { setOpenMenuId(null); setExtendPack(p); setExtendDays('30'); setExtendCustomDate(''); }}
                                style={menuItemStyle}
                              >
                                <CalendarPlus size={14} aria-hidden="true" /> Extend expiry
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => { setOpenMenuId(null); setAddSessionsPack(p); setSessionsToAdd('4'); }}
                                style={menuItemStyle}
                              >
                                <PlusCircle size={14} aria-hidden="true" /> Add sessions
                              </button>
                              <div style={{ height: 1, background: brand.border, margin: '4px 0' }} />
                              <button
                                type="button"
                                role="menuitem"
                                disabled={rowActionBusy}
                                onClick={() => { setOpenMenuId(null); setPendingConfirm({ kind: 'reminder', pack: p }); }}
                                style={menuItemStyle}
                              >
                                <Mail size={14} aria-hidden="true" /> Send renewal reminder
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                disabled={rowActionBusy}
                                onClick={() => { setOpenMenuId(null); setRefundReason(''); setPendingConfirm({ kind: 'refund', pack: p }); }}
                                style={{ ...menuItemStyle, color: brand.danger }}
                              >
                                <RotateCcw size={14} aria-hidden="true" /> Refund
                              </button>
                            </div>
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
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '12px 16px',
                borderTop: `1px solid ${brand.border}`,
                fontSize: 12,
                color: brand.textMuted,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <span>
                  Showing <strong style={{ color: brand.text }}>{showingFrom}–{showingTo}</strong> of <strong style={{ color: brand.text }}>{sortedPacks.length}</strong> packs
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

              <nav aria-label="Session packs pagination" style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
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

      {/* Assign pack confirmation */}
      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => void executeAssign()}
        title="Assign Session Pack?"
        description="Confirm the athlete and pack details before creating this active pack."
        details={[
          { label: 'Athlete', value: form.athleteName.trim() || '—' },
          { label: 'Parent email', value: form.email.trim() || '—' },
          { label: 'Session type', value: selectedType?.name ?? '—' },
          { label: 'Sessions', value: form.sessions || '0' },
          { label: 'Paid', value: `$${Number(form.priceDollars || 0).toFixed(2)}` },
        ]}
        confirmLabel="Assign Pack"
        loading={busy}
      />

      {/* Refund / Renewal reminder confirmation with duplicate-click protection */}
      <ConfirmDialog
        open={pendingConfirm !== null}
        onClose={() => { if (!rowActionBusy) { setPendingConfirm(null); setRefundReason(''); } }}
        onConfirm={() => void executeConfirmedRowAction()}
        title={pendingConfirm?.kind === 'refund' ? 'Refund Session Pack?' : 'Send Renewal Reminder?'}
        description={
          pendingConfirm?.kind === 'refund'
            ? 'This will request a refund for the pack payment. Refunds cannot be undone once settled.'
            : 'Confirm the parent and pack details before sending a renewal reminder email.'
        }
        details={pendingConfirm ? [
          { label: 'Athlete', value: pendingConfirm.pack.kidName },
          { label: 'Parent', value: `${pendingConfirm.pack.parentName} (${pendingConfirm.pack.parentEmail || 'no email'})` },
          { label: 'Pack', value: pendingConfirm.pack.planName },
          { label: 'Sessions', value: formatSessionsLabel(pendingConfirm.pack) },
          { label: 'Paid', value: formatPackMoney(pendingConfirm.pack.amountCents) },
          { label: 'Remaining value', value: pendingConfirm.pack.remainingValueCents === null ? '—' : formatPackMoney(pendingConfirm.pack.remainingValueCents) },
        ] : undefined}
        warning={
          pendingConfirm?.kind === 'refund'
            ? 'Verify remaining sessions before issuing a refund. Duplicate clicks are blocked automatically.'
            : undefined
        }
        confirmLabel={pendingConfirm?.kind === 'refund' ? 'Confirm Refund' : 'Send Reminder'}
        tone={pendingConfirm?.kind === 'refund' ? 'danger' : 'primary'}
        loading={rowActionBusy}
      />

      {/* Usage history modal */}
      <Modal
        open={historyPack !== null}
        onClose={() => setHistoryPack(null)}
        title={historyPack ? `Usage History — ${historyPack.kidName}` : 'Usage History'}
        description={historyPack ? `${historyPack.planName} · ${formatSessionsLabel(historyPack)}` : undefined}
        size="md"
        footer={<Button type="button" variant="secondary" onClick={() => setHistoryPack(null)} data-autofocus="">Close</Button>}
      >
        {historyLoading ? (
          <div role="status" style={{ padding: 20, textAlign: 'center', color: brand.textMuted, fontSize: 13 }}>
            Loading usage history…
          </div>
        ) : historyError ? (
          <div role="alert" style={{ padding: 16, color: brand.danger, fontSize: 13 }}>{historyError}</div>
        ) : historyItems.length === 0 ? (
          <div style={{ padding: 20, textAlign: 'center', color: brand.textMuted, fontSize: 13 }}>
            No completed or scheduled sessions found for this athlete yet.
          </div>
        ) : (
          <div style={{ maxHeight: 320, overflowY: 'auto', borderRadius: 8, border: `1px solid ${brand.border}` }}>
            {historyItems.map((h, i) => (
              <div
                key={h.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  padding: '10px 12px',
                  borderBottom: i < historyItems.length - 1 ? `1px solid ${brand.border}` : 'none',
                  fontSize: 12,
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, color: brand.text }}>{h.sessionType}</div>
                  <div style={{ color: brand.textMuted }}>{formatPackDate(h.date)}</div>
                </div>
                <Chip size="sm" color={h.status === 'completed' ? 'success' : h.status === 'cancelled' ? 'danger' : 'default'}>
                  {h.status}
                </Chip>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* Extend expiry modal */}
      <Modal
        open={extendPack !== null}
        onClose={() => { if (!rowActionBusy) setExtendPack(null); }}
        title={extendPack ? `Extend Expiry — ${extendPack.kidName}` : 'Extend Expiry'}
        description={extendPack ? `Current expiry: ${formatPackDate(extendPack.expiresAt, 'No expiry')}` : undefined}
        size="sm"
        dismissible={!rowActionBusy}
        footer={
          <>
            <Button type="button" variant="secondary" onClick={() => setExtendPack(null)} disabled={rowActionBusy} data-autofocus="">
              Cancel
            </Button>
            <Button type="button" variant="primary" loading={rowActionBusy} disabled={rowActionBusy} onClick={() => void handleExtendExpirySubmit()}>
              Save Expiry
            </Button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted }}>
            Extend by days
            <select value={extendDays} onChange={(e) => { setExtendDays(e.target.value); setExtendCustomDate(''); }} style={inputStyle}>
              <option value="30">+30 days</option>
              <option value="60">+60 days</option>
              <option value="90">+90 days</option>
              <option value="180">+180 days</option>
            </select>
          </label>
          <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted }}>
            Or pick exact date
            <input type="date" value={extendCustomDate} onChange={(e) => setExtendCustomDate(e.target.value)} style={inputStyle} />
          </label>
        </div>
      </Modal>

      {/* Add sessions modal */}
      <Modal
        open={addSessionsPack !== null}
        onClose={() => { if (!rowActionBusy) setAddSessionsPack(null); }}
        title={addSessionsPack ? `Add Sessions — ${addSessionsPack.kidName}` : 'Add Sessions'}
        description={addSessionsPack ? `Current balance: ${formatSessionsLabel(addSessionsPack)}` : undefined}
        size="sm"
        dismissible={!rowActionBusy}
        footer={
          <>
            <Button type="button" variant="secondary" onClick={() => setAddSessionsPack(null)} disabled={rowActionBusy} data-autofocus="">
              Cancel
            </Button>
            <Button type="button" variant="primary" loading={rowActionBusy} disabled={rowActionBusy} onClick={() => void handleAddSessionsSubmit()}>
              Add Sessions
            </Button>
          </>
        }
      >
        <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted }}>
          Number of sessions to add
          <input
            type="number"
            min="1"
            max="52"
            value={sessionsToAdd}
            onChange={(e) => setSessionsToAdd(e.target.value)}
            style={inputStyle}
          />
        </label>
      </Modal>

      <FlashToast message={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

const menuItemStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  width: '100%',
  padding: '8px 10px',
  borderRadius: 6,
  border: 'none',
  background: 'transparent',
  color: brand.text,
  fontSize: 12,
  fontWeight: 600,
  cursor: 'pointer',
  textAlign: 'left',
};

function pageBtnStyle(active: boolean, disabled: boolean): React.CSSProperties {
  return {
    padding: '5px 10px',
    borderRadius: 6,
    fontSize: 12,
    fontWeight: active ? 700 : 600,
    border: `1px solid ${active ? brand.goldDeep : brand.border}`,
    background: active ? brand.dark : brand.surface,
    color: active ? brand.gold : brand.text,
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.45 : 1,
  };
}
