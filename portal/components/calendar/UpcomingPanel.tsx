'use client';

import { useState } from 'react';
import { AppointmentPanel, type BookableCalendar } from './AppointmentPanel';
import { applyAppointmentOutcome } from './outcome';
import {
  displayStaff, inUpcomingList, statusLabel, statusMatches,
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
  locationId, list, status, events, calendars, staff, snapshot, onList, onSaved, onSnapshot,
}: {
  locationId: string;
  list: UpcomingList;
  status: string;
  events: GridEvent[];
  calendars: BookableCalendar[];
  staff: StaffChoice[];
  snapshot: CalendarSnapshot | null;
  onList: (list: UpcomingList) => void;
  onSaved: () => void;
  onSnapshot: (snapshot: CalendarSnapshot) => void;
}) {
  const [selected, setSelected] = useState<GridEvent | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const now = new Date();
  const visible = events
    .filter(event => inUpcomingList(list, event.status, event.start, now) && statusMatches(event.status, status))
    .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());

  async function outcome(event: GridEvent, next: 'completed' | 'no_show') {
    setBusy(event.id);
    setError('');
    try {
      await applyAppointmentOutcome({
        locationId,
        leadAppointmentId: event.leadAppointmentId,
        bookingId: event.bookingId,
        status: next,
      });
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The appointment was not updated.');
    } finally {
      setBusy('');
    }
  }

  return (
    <section aria-label="Upcoming appointments">
      <div role="group" aria-label="Lists" className="cal-hub-tabs">
        {LISTS.map(item => (
          <button key={item.id} type="button" aria-pressed={list === item.id} className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => onList(item.id)}>{item.label}</button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className={selected ? 'cal-stage cal-stage--open' : 'cal-stage'}>
        <div className="gx-table-wrap">
          <table className="gx-table">
            <thead><tr><th>Time</th><th>Contact</th><th>Calendar</th><th>Staff</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {visible.map(event => (
                <tr key={event.id}>
                  <td>{new Date(event.start).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
                  <td>
                    <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => setSelected(event)}>{event.title}</button>
                    {event.phone && <small style={{ display: 'block' }}>{event.phone}</small>}
                  </td>
                  <td>{event.calendarName}</td>
                  <td>{displayStaff(event.staff)}</td>
                  <td>{statusLabel(event.status)}</td>
                  <td>
                    {(event.status === 'confirmed' || event.status === 'pending') && <>
                      <button type="button" disabled={busy === event.id} onClick={() => void outcome(event, 'completed')}>Showed</button>
                      <button type="button" disabled={busy === event.id} onClick={() => void outcome(event, 'no_show')}>No-show</button>
                    </>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!visible.length && <p>Nothing in this list.</p>}
        </div>
        {selected && (
          <AppointmentPanel
            mode="detail"
            locationId={locationId}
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
