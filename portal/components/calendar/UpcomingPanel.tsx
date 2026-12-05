'use client';

import { useEffect, useState } from 'react';
import type { FacilityLabels } from '@/lib/labels';
import type { ScheduleBooking } from '@/lib/supabase/ownerQueries';
import { bookingOutcomeRoute, leadContact } from '@/lib/calendar/contact';
import { fetchScheduleRange } from '@/app/owner/schedule/actions';
import { fetchFollowUps, type FollowUpRow } from '@/app/owner/calendar/actions';
import { checkInBookingAction, markNoShowAction } from '@/app/admin/check-in/actions';
import type { CalendarAppointment, CalendarSnapshot } from '@/lib/crm/calendar-types';

export type UpcomingList = 'today' | 'next7' | 'needs-outcome' | 'cancelled' | 'evals-due';

interface Visit {
  key: string;
  when: string;
  contact: string;
  phone: string | null;
  email: string | null;
  attending: string | null;
  type: string;
  calendar: string;
  staff: string;
  room: string | null;
  status: string;
  leadAppointmentId: string | null;
  bookingId: string | null;
  conversationHref: string | null;
  contactHref: string | null;
}

function windowFor(list: UpcomingList, now = new Date()): { start: Date; end: Date } | null {
  if (list === 'evals-due') return null;
  const start = new Date(now);
  const end = new Date(now);
  if (list === 'today') {
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
  } else if (list === 'next7') {
    start.setHours(0, 0, 0, 0);
    end.setDate(end.getDate() + 7);
    end.setHours(23, 59, 59, 999);
  } else {
    start.setDate(start.getDate() - 30);
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
  }
  return { start, end };
}

function keep(list: UpcomingList, status: string, when: string, now: Date): boolean {
  const time = new Date(when).getTime();
  if (list === 'cancelled') return status === 'cancelled' || status === 'no_show';
  if (status === 'cancelled') return false;
  if (list === 'needs-outcome') return time < now.getTime() && (status === 'confirmed' || status === 'pending');
  return true;
}

function fromBooking(booking: ScheduleBooking, labels: FacilityLabels): Visit {
  return {
    key: booking.leadAppointmentId || booking.id,
    when: booking.scheduledStart,
    contact: booking.kidName,
    phone: booking.contactPhone ?? null,
    email: booking.contactEmail ?? null,
    attending: booking.attending ?? null,
    type: booking.isLead ? labels.consultation : booking.sessionType,
    calendar: booking.calendarName || (booking.isLead ? labels.consultation : 'Member sessions'),
    staff: booking.coachName,
    room: booking.cage,
    status: booking.status,
    leadAppointmentId: booking.leadAppointmentId ?? null,
    bookingId: booking.id,
    conversationHref: booking.conversationHref ?? null,
    contactHref: booking.contactHref ?? null,
  };
}

function fromAppointment(appointment: CalendarAppointment, roleBase: string, labels: FacilityLabels): Visit {
  const contact = leadContact({
    parent: appointment.parent,
    athlete: appointment.athlete,
    threadId: appointment.thread_id,
    roleBase,
  });
  return {
    key: appointment.id,
    when: appointment.starts_at,
    contact: contact.title,
    phone: contact.phone,
    email: contact.email,
    attending: contact.attending,
    type: labels.consultation,
    calendar: appointment.calendar_name || labels.consultation,
    staff: appointment.host,
    room: null,
    status: appointment.status,
    leadAppointmentId: appointment.id,
    bookingId: null,
    conversationHref: contact.conversationHref,
    contactHref: contact.contactHref,
  };
}

export function UpcomingPanel({
  roleBase, labels, locationId, list, typeFilter, followUpsAllowed,
}: {
  roleBase: string;
  labels: FacilityLabels;
  locationId: string;
  list: UpcomingList;
  typeFilter: 'all' | 'member' | 'lead';
  followUpsAllowed: boolean;
}) {
  const [visits, setVisits] = useState<Visit[]>([]);
  const [followUps, setFollowUps] = useState<FollowUpRow[]>([]);
  const [error, setError] = useState('');
  const [leadNote, setLeadNote] = useState('');
  const [busy, setBusy] = useState('');
  const [selected, setSelected] = useState<Visit | null>(null);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    let cancelled = false;
    setError('');
    setLeadNote('');
    setSelected(null);
    if (list === 'evals-due') {
      if (!followUpsAllowed) { setFollowUps([]); setVisits([]); return; }
      fetchFollowUps().then(result => { if (!cancelled) setFollowUps(result.rows); }).catch(cause => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Follow-ups could not be loaded.');
      });
      return () => { cancelled = true; };
    }
    const range = windowFor(list);
    if (!range) return;
    const now = new Date();
    Promise.all([
      fetchScheduleRange(range.start.toISOString(), range.end.toISOString(), locationId || undefined),
      locationId
        ? fetch(`/api/crm/calendars?${new URLSearchParams({ location_id: locationId })}`, { cache: 'no-store' }).then(async response => {
            const body = await response.json().catch(() => null);
            if (!response.ok) throw new Error(body?.error || 'Lead calendars could not be loaded.');
            return body?.snapshot as CalendarSnapshot;
          })
        : Promise.resolve(null),
    ]).then(([schedule, snapshot]) => {
      if (cancelled) return;
      const rows = schedule.bookings.filter(booking => keep(list, booking.status, booking.scheduledStart, now)).map(booking => fromBooking(booking, labels));
      const known = new Set(rows.map(row => row.leadAppointmentId).filter(Boolean));
      for (const appointment of snapshot?.appointments ?? []) {
        if (known.has(appointment.id)) continue;
        if (!keep(list, appointment.status, appointment.starts_at, now)) continue;
        const when = new Date(appointment.starts_at).getTime();
        if (when < range.start.getTime() || when > range.end.getTime()) continue;
        rows.push(fromAppointment(appointment, roleBase, labels));
      }
      rows.sort((a, b) => new Date(a.when).getTime() - new Date(b.when).getTime());
      setVisits(rows);
    }).catch(cause => {
      if (cancelled) return;
      const message = cause instanceof Error ? cause.message : 'Upcoming visits could not be loaded.';
      if (/not set up yet/i.test(message)) {
        setLeadNote(message);
        fetchScheduleRange(range.start.toISOString(), range.end.toISOString(), locationId || undefined).then(schedule => {
          if (!cancelled) setVisits(schedule.bookings.filter(booking => keep(list, booking.status, booking.scheduledStart, now)).map(booking => fromBooking(booking, labels)));
        }).catch(inner => { if (!cancelled) setError(inner instanceof Error ? inner.message : message); });
      } else setError(message);
    });
    return () => { cancelled = true; };
  }, [list, locationId, labels, roleBase, followUpsAllowed]);

  const visible = visits.filter(visit => typeFilter === 'all' || (typeFilter === 'lead' ? !!visit.leadAppointmentId : !visit.leadAppointmentId));

  async function outcome(visit: Visit, status: 'completed' | 'no_show' | 'cancelled') {
    setBusy(visit.key);
    setError('');
    try {
      if (bookingOutcomeRoute(visit) === 'crm_calendar_outcome') {
        if (!visit.leadAppointmentId) throw new Error('This lead visit has no appointment to update.');
        const response = await fetch(`/api/crm/calendars?${new URLSearchParams({ location_id: locationId })}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command: { kind: status === 'cancelled' ? 'cancel' : 'outcome', id: visit.leadAppointmentId, status } }),
        });
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || 'The lead visit was not updated.');
      } else if (visit.bookingId) {
        if (status === 'cancelled') {
          const response = await fetch('/api/bookings/cancel', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ booking_id: visit.bookingId, reason: 'Staff override' }),
          });
          const body = await response.json().catch(() => null);
          if (!response.ok || !body?.ok) throw new Error(body?.error || 'Cancel failed.');
        } else {
          const result = status === 'completed' ? await checkInBookingAction(visit.bookingId) : await markNoShowAction(visit.bookingId);
          if (!result.ok) throw new Error(result.message);
        }
      }
      setVisits(current => current.map(item => item.key === visit.key ? { ...item, status: status === 'completed' ? 'completed' : status } : item));
      setSelected(current => current && current.key === visit.key ? { ...current, status } : current);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The visit was not updated.');
    } finally {
      setBusy('');
    }
  }

  function offer(row: FollowUpRow) {
    const text = `Hi ${row.parent || 'there'}, we have time for a ${labels.followUp.toLowerCase()} for ${row.name}. Reply if a time this week works.`;
    setDraft(text);
    void navigator.clipboard?.writeText(text).catch(() => undefined);
  }

  if (list === 'evals-due') {
    return <section aria-label={labels.followUpsDue}>
      {!followUpsAllowed && <p className="st-sub">This list stays on the owner account.</p>}
      {error && <p role="alert">{error}</p>}
      {followUpsAllowed && <div className="gx-table-wrap">
        <table className="gx-table">
          <thead><tr><th>Contact</th><th>{labels.attendee}</th><th>Phone</th><th>Days</th><th></th></tr></thead>
          <tbody>
            {followUps.map(row => <tr key={row.id}>
              <td>{row.parent || row.name}<small style={{ display: 'block' }}>{row.email}</small></td>
              <td>{row.parent && row.name && row.parent !== row.name ? `Attending: ${row.name}` : '—'}</td>
              <td>{row.phone || '—'}</td>
              <td>{row.days ?? '—'}</td>
              <td><button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => offer(row)}>Offer a time</button></td>
            </tr>)}
          </tbody>
        </table>
        {!followUps.length && !error && <p>No {labels.followUpsDue.toLowerCase()}.</p>}
      </div>}
      {draft && <p role="status">Draft only. Nothing is sent until you send it yourself. {draft}</p>}
    </section>;
  }

  return <section aria-label="Upcoming visits">
    {leadNote && <p role="status">{leadNote} Member visits are still listed.</p>}
    {error && <p role="alert">{error}</p>}
    <div className="gx-table-wrap">
      <table className="gx-table">
        <thead><tr><th>Time</th><th>Contact</th><th>Type</th><th>Calendar</th><th>{labels.staff}</th><th>{labels.room}</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {visible.map(visit => <tr key={visit.key}>
            <td>{new Date(visit.when).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
            <td>
              <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => setSelected(visit)}>{visit.contact}</button>
              {visit.phone && <small style={{ display: 'block' }}>{visit.phone}</small>}
              {visit.attending && <small style={{ display: 'block' }}>{visit.attending}</small>}
            </td>
            <td>{visit.type}</td>
            <td>{visit.calendar}</td>
            <td>{visit.staff}</td>
            <td>{visit.room || '—'}</td>
            <td>{visit.status}</td>
            <td>
              {(visit.status === 'confirmed' || visit.status === 'pending') && <>
                <button type="button" disabled={busy === visit.key} onClick={() => void outcome(visit, 'completed')}>{visit.leadAppointmentId ? 'Complete' : 'Check in'}</button>
                <button type="button" disabled={busy === visit.key} onClick={() => void outcome(visit, 'no_show')}>No-show</button>
              </>}
            </td>
          </tr>)}
        </tbody>
      </table>
      {!visible.length && !error && <p>Nothing in this list.</p>}
    </div>
    {selected && <aside aria-label="Visit" style={{ marginTop: 16 }}>
      <h2>{selected.contact}</h2>
      {selected.attending && <p>{selected.attending}</p>}
      <p>{selected.phone || 'No phone'} · {selected.email || 'No email'}</p>
      <p>{selected.type} · {labels.staff}: {selected.staff} · {labels.room}: {selected.room || '—'}</p>
      <p>Status: {selected.status}</p>
      <p>
        {selected.conversationHref && <a href={selected.conversationHref}>Open conversation</a>}
        {' '}
        {selected.contactHref && <a href={selected.contactHref}>Open contact</a>}
      </p>
      {(selected.status === 'confirmed' || selected.status === 'pending') && <p>
        <button type="button" disabled={!!busy} onClick={() => void outcome(selected, 'completed')}>{selected.leadAppointmentId ? 'Complete' : 'Check in'}</button>
        <button type="button" disabled={!!busy} onClick={() => void outcome(selected, 'no_show')}>No-show</button>
        <button type="button" disabled={!!busy} onClick={() => void outcome(selected, 'cancelled')}>Cancel</button>
      </p>}
    </aside>}
  </section>;
}
