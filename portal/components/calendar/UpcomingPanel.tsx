'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, RotateCcw, Search, X } from 'lucide-react';
import { AppointmentPanel, type BookableCalendar } from './AppointmentPanel';
import { applyAppointmentOutcome } from './outcome';
import {
  canUndoNoShow, displayStaff, inUpcomingList, isWithinCheckInUndoWindow, statusLabel, statusMatches,
  type GridEvent, type StaffChoice, type UpcomingList,
} from '@/lib/calendar/grid';
import type { CalendarSnapshot } from '@/lib/crm/calendar-types';

const LISTS: { id: UpcomingList; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'next7', label: 'Next 7 days' },
  { id: 'needs-outcome', label: 'Needs outcome' },
  { id: 'cancelled', label: 'Cancelled' },
];

export function UpcomingPanel({
  locationId, list, status, timeZone, events, calendars, staff, snapshot, onList, onSaved, onSnapshot,
}: {
  locationId: string;
  list: UpcomingList;
  status: string;
  timeZone?: string;
  events: GridEvent[];
  calendars: BookableCalendar[];
  staff: StaffChoice[];
  snapshot: CalendarSnapshot | null;
  onList: (list: UpcomingList) => void;
  onSaved: () => void;
  onSnapshot: (snapshot: CalendarSnapshot) => void;
}) {
  const [selected, setSelected] = useState<GridEvent | null>(null);
  const [selectedLocation, setSelectedLocation] = useState(locationId);
  if (selectedLocation !== locationId) {
    setSelectedLocation(locationId);
    setSelected(null);
  }
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [chosenCoach, setChosenCoach] = useState<Record<string, string>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const now = new Date(nowMs);
  const searchTerm = search.trim().toLowerCase();
  const visible = events
    .filter(event => {
      if (!inUpcomingList(list, event.status, event.startsAt, now) || !statusMatches(event.status, status)) {
        return false;
      }
      if (!searchTerm) return true;
      const haystack = `${event.title} ${event.attending ?? ''}`.toLowerCase();
      return haystack.includes(searchTerm);
    })
    .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());

  async function outcome(event: GridEvent, next: 'completed' | 'no_show' | 'undo' | 'undo_no_show') {
    setBusy(event.id);
    setError('');
    setNotice('');
    const actualCoachId = chosenCoach[event.id] ?? event.coachId ?? undefined;
    try {
      await applyAppointmentOutcome({
        locationId,
        leadAppointmentId: event.leadAppointmentId,
        bookingId: event.bookingId,
        status: next,
        actualCoachId: next === 'completed' ? actualCoachId : undefined,
      });
      setNotice(
        next === 'completed'
          ? `${event.title} checked in.`
          : next === 'undo'
            ? `Check-in undone for ${event.title}.`
            : next === 'undo_no_show'
              ? `No-show undone for ${event.title}.`
            : `${event.title} marked no-show.`,
      );
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The appointment was not updated.');
    } finally {
      setBusy('');
    }
  }

  return (
    <section aria-label="Upcoming appointments">
      <div className="cal-upcoming-bar">
        <div role="group" aria-label="Lists" className="cal-hub-tabs">
          {LISTS.map(item => (
            <button key={item.id} type="button" aria-pressed={list === item.id} className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => onList(item.id)}>{item.label}</button>
          ))}
        </div>
        <div className="cal-upcoming-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            className="ui-input"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search by name..."
            aria-label="Search by name"
          />
          {search && (
            <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" aria-label="Clear search" onClick={() => setSearch('')}>
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      {error && <p role="alert" className="cal-reschedule-error">{error}</p>}
      {notice && <p role="status" className="cal-checkin-notice">{notice}</p>}
      <div className={selected ? 'cal-stage cal-stage--open' : 'cal-stage'}>
        <div className="gx-table-wrap">
          <table className="gx-table">
            <thead><tr><th>Time</th><th>Contact</th><th>Calendar</th><th>Staff</th><th>Status</th><th>Check-In</th></tr></thead>
            <tbody>
              {visible.map(event => {
                const isMemberBooking = !event.leadAppointmentId && !!event.bookingId;
                const isActionable = event.status === 'confirmed' || event.status === 'pending';
                const isCheckedIn = event.status === 'completed';
                const canUndo = isCheckedIn && isMemberBooking && isWithinCheckInUndoWindow(event.attendedAt, nowMs);
                const selectedCoach = chosenCoach[event.id] ?? event.coachId ?? '';
                const showCoachSelect = isActionable && isMemberBooking && staff.length > 0 && event.sessionTypeCategory !== 'cage';

                return (
                  <tr key={event.id}>
                    <td>{new Date(event.start).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
                    <td>
                      <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => setSelected(event)}>{event.title}</button>
                      {event.attending && <small style={{ display: 'block' }}>{event.attending}</small>}
                      {event.phone && <small style={{ display: 'block' }}>{event.phone}</small>}
                    </td>
                    <td>{event.calendarName}</td>
                    <td>{displayStaff(event.actualCoachName || event.staff)}</td>
                    <td>
                      {isCheckedIn ? (
                        <span className="cal-checked-badge">
                          <CheckCircle2 size={13} aria-hidden="true" />
                          {statusLabel(event.status, !!(event.leadAppointmentId || event.isLead))}
                        </span>
                      ) : statusLabel(event.status, !!(event.leadAppointmentId || event.isLead))}
                    </td>
                    <td>
                      <div className="cal-row-actions">
                        {showCoachSelect && (
                          <select
                            className="ui-input cal-coach-select"
                            aria-label={`Actual staff for ${event.title}`}
                            value={selectedCoach}
                            disabled={busy === event.id}
                            onChange={e => setChosenCoach(prev => ({ ...prev, [event.id]: e.target.value }))}
                          >
                            <option value="">Select staff…</option>
                            {staff.map(person => (
                              <option key={person.id} value={person.id}>{person.name}</option>
                            ))}
                          </select>
                        )}
                        {isActionable && (
                          <>
                            <button
                              type="button"
                              className="ui-btn ui-btn--sm cal-checkin-btn"
                              disabled={busy === event.id}
                              onClick={() => void outcome(event, 'completed')}
                            >
                              <CheckCircle2 size={14} aria-hidden="true" />
                              {busy === event.id ? 'Saving…' : 'Check In'}
                            </button>
                            <button
                              type="button"
                              className="ui-btn ui-btn--secondary ui-btn--sm"
                              disabled={busy === event.id}
                              onClick={() => void outcome(event, 'no_show')}
                            >
                              No-Show
                            </button>
                          </>
                        )}
                        {canUndoNoShow(event, nowMs, timeZone) && (
                          <button
                            type="button"
                            className="ui-btn ui-btn--ghost ui-btn--sm"
                            disabled={busy === event.id}
                            onClick={() => void outcome(event, 'undo_no_show')}
                          >
                            <RotateCcw size={13} aria-hidden="true" />
                            Undo no-show
                          </button>
                        )}
                        {canUndo && (
                          <button
                            type="button"
                            className="ui-btn ui-btn--ghost ui-btn--sm"
                            disabled={busy === event.id}
                            onClick={() => void outcome(event, 'undo')}
                          >
                            <RotateCcw size={13} aria-hidden="true" />
                            Undo
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!visible.length && <p>{searchTerm ? `No appointments matching "${search.trim()}".` : 'Nothing in this list.'}</p>}
        </div>
        {selected && (
          <AppointmentPanel
            mode="detail"
            locationId={selected.locationId ?? locationId}
            event={selected}
            start={null}
            calendars={calendars}
            staff={staff}
            snapshot={snapshot}
            onClose={() => setSelected(null)}
            onSaved={onSaved}
            onSnapshot={onSnapshot}
          />
        )}
      </div>
    </section>
  );
}
