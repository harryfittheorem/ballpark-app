'use client';

import { visiblePoll } from '@/lib/visiblePoll';
import { useState, useEffect, useCallback, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import { checkInBookingAction, markNoShowAction, undoCheckInAction, undoNoShowAction, fetchCheckInRoster, fetchCheckInInstructors, correctInstructorAction, fetchCheckInWaitlistCounts } from './actions';
import { Check, CheckCircle, CheckCircle2, XCircle, RotateCcw, Users, UserCheck, CalendarClock, AlertTriangle } from 'lucide-react';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { Spinner } from '@/components/ui/Loader';
import { StatTile } from '@/components/ui/StatTile';
import { Initials } from '@/components/staff/StaffUI';

export type CheckInBooking = {
  id: string;
  location_id: string;
  actual_coach_id: string | null;
  actual_coach_first_name: string | null;
  actual_coach_last_name: string | null;
  type_category: string;
  can_correct_instructor: boolean;
  scheduled_start: string;
  scheduled_end: string;
  cage_number: string | null;
  status: string;
  attended_at: string | null;
  kid_first_name: string | null;
  kid_last_name: string | null;
  coach_first_name: string | null;
  coach_last_name: string | null;
  session_type_name: string | null;
};

export type WaitlistCount = {
  hour_label: string;
  count: number;
};

type BookingState = CheckInBooking & { pending?: 'checkin' | 'noshow' | 'undo' | 'undonoshow' };

const STATUS_BADGE: Record<string, { label: string; tone: BadgeTone }> = {
  confirmed: { label: 'Confirmed', tone: 'accent' },
  pending: { label: 'Pending', tone: 'warning' },
  completed: { label: 'Arrived', tone: 'success' },
  no_show: { label: 'No Show', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

function statusChip(status: string) {
  const s = STATUS_BADGE[status] ?? { label: status, tone: 'neutral' as BadgeTone };
  return <Badge tone={s.tone} pill dot>{s.label}</Badge>;
}

function hourLabel(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours();
  const min = d.getMinutes();
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h > 12 ? h - 12 : h === 0 ? 12 : h;
  return min === 0 ? `${h12}:00 ${ampm}` : `${h12}:${String(min).padStart(2, '0')} ${ampm}`;
}

function kidName(b: CheckInBooking): string {
  return [b.kid_first_name, b.kid_last_name].filter(Boolean).join(' ') || 'Unknown';
}
function coachName(b: CheckInBooking): string {
  return [b.coach_first_name, b.coach_last_name].filter(Boolean).join(' ') || '—';
}

function isWithinUndo(b: CheckInBooking): boolean {
  if (!b.attended_at || b.status !== 'completed') return false;
  return Date.now() - new Date(b.attended_at).getTime() < 5 * 60 * 1000;
}

type Props = { initialBookings: CheckInBooking[]; waitlistCounts: WaitlistCount[]; tenantId: string };

export function CheckInBoard({ initialBookings, waitlistCounts, tenantId }: Props) {
  const [bookings, setBookings] = useState<BookingState[]>(initialBookings);
  const [liveWaitlist, setLiveWaitlist] = useState(waitlistCounts);
  const waitlistByHour = new Map(liveWaitlist.map((w) => [w.hour_label, w.count]));
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const [instructors, setInstructors] = useState<Record<string, {id: string; first_name: string; last_name: string | null}[]>>({});
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState<string | null>(null);
  // Bookings that just changed state: drives the on-card confirmation burst.
  const [confirmations, setConfirmations] = useState<Record<string, 'checkin' | 'noshow'>>({});
  const rosterVersion = useRef(0);

  const flashConfirmation = useCallback((bookingId: string, kind: 'checkin' | 'noshow') => {
    setConfirmations((prev) => ({ ...prev, [bookingId]: kind }));
    window.setTimeout(() => {
      setConfirmations((prev) => {
        if (prev[bookingId] !== kind) return prev;
        const next = { ...prev };
        delete next[bookingId];
        return next;
      });
    }, 1400);
  }, []);

  useEffect(() => { setBookings(initialBookings); }, [initialBookings]);

  const reload = useCallback(async () => {
    const version = ++rosterVersion.current;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
    try {
      const [rows, counts] = await Promise.all([
        fetchCheckInRoster(today.toISOString(), tomorrow.toISOString()),
        fetchCheckInWaitlistCounts(today.toISOString(), tomorrow.toISOString()),
      ]);
      if (version !== rosterVersion.current) return;
      setLiveWaitlist(counts);
      setBookings(rows); setRosterError(null);
      const locations = [...new Set(rows.map(row => row.location_id))];
      const pairs = await Promise.all(locations.map(async id => [id, await fetchCheckInInstructors(id)] as const));
      if (version !== rosterVersion.current) return;
      setInstructors(Object.fromEntries(pairs));
    } catch (error) { if (version === rosterVersion.current) setRosterError(error instanceof Error ? error.message : 'Roster unavailable.'); }
  }, []);

  const showToast = useCallback((msg: string, ok = true) => {
    setToast({ msg, ok });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // Realtime subscription
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel('checkin-bookings')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'bookings',
          filter: `tenant_id=eq.${tenantId}`,
        },
        () => { void reload(); },
      )
      .subscribe(status => { if (status === 'SUBSCRIBED') void reload(); });
    void reload();
    const timer = visiblePoll(() => { void reload(); }, 30000, true);
    const refresh = () => { if (!document.hidden) void reload(); };
    window.addEventListener('online', refresh);

    return () => {
      timer(); window.removeEventListener('online', refresh);
      void supabase.removeChannel(channel);
    };
  }, [tenantId, reload]);

  const callRpc = useCallback(
    async (
      rpc: 'check_in_booking' | 'mark_no_show' | 'undo_check_in' | 'undo_no_show',
      bookingId: string,
      pendingState: 'checkin' | 'noshow' | 'undo' | 'undonoshow',
    ) => {
      setBookings((prev) =>
        prev.map((b) => (b.id === bookingId ? { ...b, pending: pendingState } : b)),
      );

      const actionMap = {
        check_in_booking: checkInBookingAction,
        mark_no_show: markNoShowAction,
        undo_check_in: undoCheckInAction,
        undo_no_show: undoNoShowAction,
      };
      const result = await (rpc === 'check_in_booking'
        ? checkInBookingAction(bookingId, chosen[bookingId])
        : actionMap[rpc](bookingId))
        .catch(error => ({ ok: false as const, message: error instanceof Error ? error.message : 'Attendance was not saved. Retry safely.' }));

      if (!result.ok) {
        setBookings((prev) =>
          prev.map((b) => (b.id === bookingId ? { ...b, pending: undefined } : b)),
        );
        showToast(result.message, false);
        return;
      }

      const updated = result.data;
      ++rosterVersion.current;
      setBookings((prev) =>
        prev.map((b) =>
          b.id === bookingId
            ? { ...b, status: updated.status, attended_at: updated.attended_at, pending: undefined }
            : b,
        ),
      );

      const labels: Record<string, string> = {
        check_in_booking: 'Checked in!',
        mark_no_show: 'Marked no-show.',
        undo_check_in: 'Check-in undone.',
        undo_no_show: 'No-show undone.',
      };
      if (rpc === 'check_in_booking') flashConfirmation(bookingId, 'checkin');
      if (rpc === 'mark_no_show') flashConfirmation(bookingId, 'noshow');
      showToast(labels[rpc] ?? 'Done.');
      void reload();
    },
    [showToast, chosen, reload, flashConfirmation],
  );

  // Group by hour slot
  const groups = new Map<string, BookingState[]>();
  for (const b of bookings) {
    const label = hourLabel(b.scheduled_start);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label)!.push(b);
  }
  const sortedHours = Array.from(groups.keys()).sort((a, b) => {
    const toMin = (s: string) => {
      const [time, ampm] = s.split(' ');
      const [h, m] = time.split(':').map(Number);
      return (ampm === 'PM' && h !== 12 ? h + 12 : ampm === 'AM' && h === 12 ? 0 : h) * 60 + m;
    };
    return toMin(a) - toMin(b);
  });

  const arrivedCount = bookings.filter((b) => b.status === 'completed').length;
  const noShowCount = bookings.filter((b) => b.status === 'no_show').length;
  const waitingCount = bookings.filter((b) => b.status === 'confirmed' || b.status === 'pending').length;

  return (
    <div className="grid gap-7">
      {rosterError && (
        <div role="alert" className="st-notice st-notice--danger">
          <AlertTriangle size={16} aria-hidden="true" />
          <div className="flex flex-1 flex-wrap items-center justify-between gap-3">
            <span>Roster refresh failed: {rosterError}</span>
            <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => void reload()}>Retry</button>
          </div>
        </div>
      )}

      {toast && (
        <div className="ui-toast-region" aria-live="polite">
          <div className={`ui-toast ${toast.ok ? 'ui-toast--success' : 'ui-toast--danger'}`} role={toast.ok ? 'status' : 'alert'}>
            {toast.ok ? <CheckCircle2 size={17} aria-hidden="true" /> : <XCircle size={17} aria-hidden="true" />}
            <div className="ui-toast-body"><strong>{toast.msg}</strong></div>
          </div>
        </div>
      )}

      {bookings.length > 0 && (
        <div className="st-checkin-stats">
          <StatTile label="Booked today" value={bookings.length} icon={<CalendarClock size={15} />} />
          <StatTile label="Waiting" value={waitingCount} icon={<Users size={15} />} accent={waitingCount > 0} />
          <StatTile label="Arrived" value={arrivedCount} icon={<UserCheck size={15} />} />
          <StatTile label="No shows" value={noShowCount} icon={<XCircle size={15} />} />
        </div>
      )}

      {bookings.length === 0 && (
        <EmptyState icon={<CalendarClock size={20} />} title="No bookings scheduled for today.">
          New bookings appear here automatically — this roster refreshes in real time.
        </EmptyState>
      )}

      {sortedHours.map((hour) => {
        const slots = groups.get(hour)!;
        return (
          <section key={hour} className="st-slot" aria-label={`${hour} sessions`}>
            <div className="st-slot-head">
              <h2 className="st-slot-time">{hour}</h2>
              <span className="st-slot-meta">
                {slots.length} session{slots.length !== 1 ? 's' : ''}
              </span>
              {waitlistByHour.get(hour) ? (
                <Badge tone="warning" pill>
                  <Users size={11} aria-hidden="true" />
                  Waitlist: {waitlistByHour.get(hour)}
                </Badge>
              ) : null}
            </div>

            <div className="grid gap-2.5">
              {slots.map((b) => {
                const isLoading = !!b.pending || correcting === b.id;
                const canUndo = isWithinUndo(b);
                const confirmation = confirmations[b.id];
                const needsInstructor = b.type_category !== 'cage' && !chosen[b.id];

                return (
                  <article key={b.id} className="st-checkin-card" data-status={b.status} aria-busy={isLoading || undefined}>
                    {confirmation && (
                      <div className={`st-confirm ${confirmation === 'noshow' ? 'st-confirm--noshow' : ''}`} aria-hidden="true">
                        <span className="st-confirm-badge">
                          {confirmation === 'noshow' ? <XCircle size={20} /> : <Check size={20} strokeWidth={3} />}
                          {confirmation === 'noshow' ? 'No show' : 'Checked in'}
                        </span>
                      </div>
                    )}

                    <div className="st-checkin-who">
                      <Initials name={kidName(b)} size="lg" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="st-checkin-name">{kidName(b)}</p>
                          {statusChip(b.status)}
                        </div>
                        <p className="st-checkin-detail">
                          {b.session_type_name ?? 'Session'}
                          {b.cage_number ? ` · Cage ${b.cage_number}` : ''}
                          {' · Scheduled: '}<b>{coachName(b)}</b>
                          {' · Actual: '}<b>{[b.actual_coach_first_name, b.actual_coach_last_name].filter(Boolean).join(' ') || 'Not recorded'}</b>
                        </p>
                      </div>
                    </div>

                    <div className="st-checkin-actions">
                      {b.type_category !== 'cage' && (b.status === 'pending' || b.status === 'confirmed' || (b.status === 'completed' && b.can_correct_instructor)) && (
                        <select aria-label={`Actual instructor for ${kidName(b)}`} className="st-field"
                          value={chosen[b.id] ?? ''} onChange={e => setChosen(prev => ({...prev, [b.id]: e.target.value}))}>
                          <option value="">Choose actual instructor</option>
                          {(instructors[b.location_id] ?? []).map(c => <option key={c.id} value={c.id}>{[c.first_name,c.last_name].filter(Boolean).join(' ')}</option>)}
                        </select>
                      )}
                      {b.status === 'completed' && b.can_correct_instructor && b.type_category !== 'cage' && (
                        <button
                          type="button"
                          className="st-touch st-touch--quiet"
                          aria-busy={correcting === b.id || undefined}
                          disabled={!chosen[b.id] || chosen[b.id] === b.actual_coach_id || isLoading}
                          onClick={async () => {
                            const reason = window.prompt('Reason for instructor correction');
                            if (!reason?.trim()) return;
                            setCorrecting(b.id);
                            try {
                              const result = await correctInstructorAction(b.id, chosen[b.id], reason);
                              showToast(result.ok ? 'Instructor corrected.' : result.message, result.ok);
                              if (result.ok) { ++rosterVersion.current; void reload(); }
                            } catch (error) {
                              showToast(error instanceof Error ? error.message : 'Instructor correction failed.', false);
                            } finally { setCorrecting(null); }
                          }}
                        >
                          {correcting === b.id ? <Spinner size={14} /> : null}
                          Correct instructor
                        </button>
                      )}
                      {(b.status === 'confirmed' || b.status === 'pending') && (
                        <>
                          <button
                            type="button"
                            disabled={isLoading || needsInstructor}
                            aria-busy={b.pending === 'checkin' || undefined}
                            title={needsInstructor ? 'Choose the actual instructor first' : undefined}
                            onClick={() => callRpc('check_in_booking', b.id, 'checkin')}
                            className="st-touch st-touch--go"
                          >
                            {b.pending === 'checkin' ? <Spinner size={16} /> : <CheckCircle size={18} aria-hidden="true" />}
                            {b.pending === 'checkin' ? 'Checking in…' : 'Check In'}
                          </button>
                          <button
                            type="button"
                            disabled={isLoading}
                            aria-busy={b.pending === 'noshow' || undefined}
                            onClick={() => callRpc('mark_no_show', b.id, 'noshow')}
                            className="st-touch st-touch--stop"
                          >
                            {b.pending === 'noshow' ? <Spinner size={16} /> : <XCircle size={18} aria-hidden="true" />}
                            No Show
                          </button>
                        </>
                      )}

                      {b.status === 'completed' && canUndo && (
                        <button
                          type="button"
                          disabled={isLoading}
                          aria-busy={b.pending === 'undo' || undefined}
                          onClick={() => callRpc('undo_check_in', b.id, 'undo')}
                          className="st-touch st-touch--quiet"
                        >
                          {b.pending === 'undo' ? <Spinner size={16} /> : <RotateCcw size={17} aria-hidden="true" />}
                          Undo
                        </button>
                      )}

                      {b.status === 'completed' && !canUndo && (
                        <span className="st-checkin-hint">Arrived</span>
                      )}
                      {b.status === 'no_show' && (
                        <>
                          <span className="st-checkin-hint">No show recorded</span>
                          <button
                            type="button"
                            disabled={isLoading}
                            aria-busy={b.pending === 'undonoshow' || undefined}
                            onClick={() => callRpc('undo_no_show', b.id, 'undonoshow')}
                            className="st-touch st-touch--quiet"
                          >
                            {b.pending === 'undonoshow' ? <Spinner size={16} /> : <RotateCcw size={17} aria-hidden="true" />}
                            Undo no-show
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
