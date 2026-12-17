'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { calendarKindLabel, type BookingAppointmentDetail } from '@/lib/crm/calendar-types';

export type AppointmentStatusValue = 'confirmed' | 'completed' | 'no_show' | 'cancelled';

const STATUS_OPTIONS: Array<{ value: AppointmentStatusValue; label: string }> = [
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'completed', label: 'Showed' },
  { value: 'no_show', label: 'No-show' },
  { value: 'cancelled', label: 'Cancelled' },
];

export function statusDisplayLabel(status: string | null | undefined): string {
  if (status === 'completed') return 'Showed';
  if (status === 'no_show') return 'No-show';
  if (status === 'cancelled') return 'Cancelled';
  if (status === 'confirmed') return 'Confirmed';
  return status || 'Unknown';
}

function formatWhen(
  startsAt: string | null | undefined,
  endsAt: string | null | undefined,
  durationMinutes: number | null | undefined,
  timezone: string,
): string {
  if (!startsAt) return 'Time not set';
  const startDate = new Date(startsAt);
  if (Number.isNaN(startDate.getTime())) return startsAt;
  let startText: string;
  try {
    startText = new Intl.DateTimeFormat(undefined, {
      month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
      timeZone: timezone || 'UTC',
    }).format(startDate);
  } catch {
    startText = startDate.toLocaleString();
  }
  let endText = '';
  if (endsAt && !Number.isNaN(Date.parse(endsAt))) {
    try {
      endText = new Intl.DateTimeFormat(undefined, {
        hour: 'numeric', minute: '2-digit',
        timeZone: timezone || 'UTC',
      }).format(new Date(endsAt));
    } catch { endText = ''; }
  }
  return `${startText}${endText ? ` – ${endText}` : ''}${durationMinutes ? ` (${durationMinutes} min)` : ''}`;
}

type Props = {
  locationId: string;
  preview?: boolean;
  threadIds: string[];
  timezone?: string;
  disabled?: boolean;
  refreshToken?: string | number;
  showNotes?: boolean;
  compact?: boolean;
  onStatusChanged?: (bookingId: string, nextStatus: AppointmentStatusValue) => void;
};

export function ContactAppointmentsPanel({
  locationId,
  preview = false,
  threadIds,
  timezone = 'America/Chicago',
  disabled = false,
  refreshToken = 0,
  showNotes = false,
  compact = false,
  onStatusChanged,
}: Props) {
  const threadKey = [...new Set(threadIds.filter(Boolean))].join(',');
  const [appointments, setAppointments] = useState<BookingAppointmentDetail[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [noteSavingId, setNoteSavingId] = useState('');
  const [noteNoticeId, setNoteNoticeId] = useState('');

  const load = useCallback(async () => {
    if (!locationId || !threadKey) {
      setAppointments([]);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const q = `location_id=${encodeURIComponent(locationId)}${preview ? '&preview=1' : ''}&thread_ids=${encodeURIComponent(threadKey)}`;
      const res = await fetch(`/api/crm/calendars?${q}`, { credentials: 'include', cache: 'no-store' });
      const data = await res.json().catch(() => null) as { appointments?: BookingAppointmentDetail[]; error?: string } | null;
      if (!res.ok) throw new Error(data?.error || 'Could not load appointments.');
      const list = Array.isArray(data?.appointments) ? data.appointments : [];
      setAppointments(list);
      setNotesById(prev => {
        const next = { ...prev };
        for (const item of list) {
          if (!(item.booking_id in next)) next[item.booking_id] = item.note || '';
        }
        return next;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load appointments.');
    } finally {
      setLoading(false);
    }
  }, [locationId, preview, threadKey]);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  const updateStatus = async (bookingId: string, nextStatus: AppointmentStatusValue) => {
    if (disabled || busyKey) return;
    setBusyKey(`${bookingId}:${nextStatus}`);
    setError('');
    try {
      const q = `location_id=${encodeURIComponent(locationId)}${preview ? '&preview=1' : ''}`;
      const res = await fetch(`/api/crm/calendars?${q}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: { kind: 'booking_outcome', booking_id: bookingId, status: nextStatus } }),
      });
      const data = await res.json().catch(() => null) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error || 'Appointment status update failed.');
      setAppointments(prev => prev.map(item => item.booking_id === bookingId ? { ...item, status: nextStatus } : item));
      onStatusChanged?.(bookingId, nextStatus);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Appointment status update failed.');
    } finally {
      setBusyKey('');
    }
  };

  const saveNote = async (bookingId: string) => {
    if (disabled || noteSavingId) return;
    setNoteSavingId(bookingId);
    setNoteNoticeId('');
    setError('');
    try {
      const q = `location_id=${encodeURIComponent(locationId)}${preview ? '&preview=1' : ''}`;
      const note = notesById[bookingId] ?? '';
      const res = await fetch(`/api/crm/calendars?${q}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: { kind: 'save_appointment_note', booking_id: bookingId, note } }),
      });
      const data = await res.json().catch(() => null) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error || 'Could not save appointment note.');
      setAppointments(prev => prev.map(item => item.booking_id === bookingId ? { ...item, note } : item));
      setNoteNoticeId(bookingId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save appointment note.');
    } finally {
      setNoteSavingId('');
    }
  };

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {!compact && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <CalendarDays size={14} style={{ color: 'var(--ui-accent)' }} />
            <h3 style={{ margin: 0, fontSize: 13, fontWeight: 700 }}>
              Appointments {appointments.length ? `(${appointments.length})` : ''}
            </h3>
          </div>
          <span style={{ fontSize: 12, color: 'var(--ui-text-2)' }}>Click any status to switch</span>
        </div>
      )}

      {error && (
        <div role="alert" style={{
          padding: '8px 10px', borderRadius: 8,
          border: '1px solid var(--ui-danger)', background: 'var(--ui-surface-2)',
          color: 'var(--ui-danger-text)', fontSize: 12,
        }}>
          {error}
        </div>
      )}

      {loading && !appointments.length ? (
        <p style={{ margin: 0, fontSize: 12, color: 'var(--ui-text-2)' }}>Loading appointments…</p>
      ) : !appointments.length ? (
        <p style={{ margin: 0, fontSize: 12, color: 'var(--ui-text-2)' }}>No appointments booked for this contact yet.</p>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          {appointments.map((appt, index) => {
            const currentStatus = appt.status || 'confirmed';
            const title = appt.calendar_name || appt.service_name || 'Appointment';
            const kindText = appt.calendar_kind ? calendarKindLabel(appt.calendar_kind) : '';
            const showServiceRow = Boolean(appt.calendar_name && appt.service_name && appt.service_name !== appt.calendar_name);
            return (
              <div
                key={appt.booking_id}
                className="cx-appt-card"
                style={{
                  padding: 12, borderRadius: 10,
                  border: '1px solid var(--ui-border)',
                  background: 'var(--ui-surface-2)',
                  display: 'grid', gap: 8,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ui-text)' }}>{title}</div>
                    {kindText && <div style={{ fontSize: 12, color: 'var(--ui-text-2)' }}>{kindText}{index === 0 && appointments.length > 1 ? ' · Latest' : ''}</div>}
                  </div>
                  <span className={`cx-appt-status cx-appt-status--${currentStatus}`}>
                    {statusDisplayLabel(currentStatus)}
                  </span>
                </div>

                <dl className="cx-appt-meta" style={{ margin: 0, display: 'grid', gap: 4, fontSize: 12 }}>
                  <div style={{ display: 'flex', gap: 8 }}><dt style={{ color: 'var(--ui-text-2)', minWidth: 62 }}>Time</dt><dd style={{ margin: 0 }}>{formatWhen(appt.starts_at, appt.ends_at, appt.duration_minutes, timezone)}</dd></div>
                  {appt.host_name && <div style={{ display: 'flex', gap: 8 }}><dt style={{ color: 'var(--ui-text-2)', minWidth: 62 }}>Host</dt><dd style={{ margin: 0 }}>{appt.host_name}</dd></div>}
                  {appt.cage && <div style={{ display: 'flex', gap: 8 }}><dt style={{ color: 'var(--ui-text-2)', minWidth: 62 }}>Resource</dt><dd style={{ margin: 0 }}>{appt.cage}</dd></div>}
                  {appt.location_name && <div style={{ display: 'flex', gap: 8 }}><dt style={{ color: 'var(--ui-text-2)', minWidth: 62 }}>Location</dt><dd style={{ margin: 0 }}>{appt.location_name}</dd></div>}
                  {showServiceRow && <div style={{ display: 'flex', gap: 8 }}><dt style={{ color: 'var(--ui-text-2)', minWidth: 62 }}>Service</dt><dd style={{ margin: 0 }}>{appt.service_name}</dd></div>}
                </dl>

                <div
                  role="group"
                  aria-label={`Status for ${title}`}
                  style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6, marginTop: 2 }}
                >
                  {STATUS_OPTIONS.map(opt => {
                    const isActive = currentStatus === opt.value;
                    const isSaving = busyKey === `${appt.booking_id}:${opt.value}`;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={isActive}
                        disabled={disabled || !!busyKey || isActive}
                        onClick={() => void updateStatus(appt.booking_id, opt.value)}
                        style={{
                          minHeight: 32, padding: '4px 6px', borderRadius: 7,
                          fontSize: 12, fontWeight: 700, cursor: isActive ? 'default' : 'pointer',
                          border: `1px solid ${isActive ? 'var(--ui-accent)' : 'var(--ui-border)'}`,
                          background: isActive ? 'var(--ui-accent)' : 'var(--ui-surface-1)',
                          color: isActive ? 'var(--ui-on-accent)' : 'var(--ui-text)',
                          opacity: !isActive && busyKey ? 0.55 : 1,
                        }}
                      >
                        {isSaving ? '…' : opt.label}
                      </button>
                    );
                  })}
                </div>

                {showNotes && index === 0 && (
                  <div style={{ marginTop: 4, display: 'grid', gap: 6 }}>
                    <label style={{ display: 'grid', gap: 4, fontSize: 12, color: 'var(--ui-text-2)' }}>
                      Appointment note
                      <textarea
                        className="cx-textarea"
                        rows={2}
                        placeholder="Notes specific to this appointment…"
                        value={notesById[appt.booking_id] ?? ''}
                        disabled={disabled || noteSavingId === appt.booking_id}
                        onChange={e => {
                          setNoteNoticeId('');
                          setNotesById(prev => ({ ...prev, [appt.booking_id]: e.target.value }));
                        }}
                      />
                    </label>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <button
                        type="button"
                        className="cx-btn"
                        disabled={disabled || noteSavingId === appt.booking_id}
                        onClick={() => void saveNote(appt.booking_id)}
                      >
                        {noteSavingId === appt.booking_id ? 'Saving…' : 'Save note'}
                      </button>
                      {noteNoticeId === appt.booking_id && (
                        <span style={{ fontSize: 12, color: 'var(--ui-accent)' }}>Saved</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
