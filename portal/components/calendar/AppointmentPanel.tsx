'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import CRMAppointmentReschedule from '@/components/crm/CRMAppointmentReschedule';
import { getSchedulingOptions, searchSchedulingAthletes } from '@/app/owner/schedule/actions';
import { applyAppointmentOutcome } from '@/components/calendar/outcome';
import { fetchCheckInInstructors } from '@/app/admin/check-in/actions';
import { MemberEntitlementMeta, MemberStatusBadge } from '@/components/calendar/MemberStatusBadge';
import {
  formatPortalBookingError,
  getAthleteBookingBlockReason,
  type AthleteMembershipSummary,
  type SchedulingAthlete,
} from '@/lib/bookingEntitlement';
import { zonedWallTimeToUtc } from '@/lib/assistant/zonedTime';
import { canUndoNoShow, displayStaff, formatDay, MEMBER_CALENDAR_ID, statusLabel, type GridEvent, type StaffChoice } from '@/lib/calendar/grid';
import type { CalendarAppointment, CalendarSnapshot, PublicCalendar } from '@/lib/crm/calendar-types';

export interface BookableCalendar {
  id: string;
  name: string;
  kind: 'member' | 'lead';
  slug: string;
  mode: 'Personal' | 'Shared pool';
  hosts: StaffChoice[];
}

export interface AppointmentFixtures {
  types?: { id: string; name: string; type_category: string; duration_minutes: number }[];
  capacityReady?: boolean;
  contacts?: { id: string; name: string; email?: string; phone?: string; membership?: AthleteMembershipSummary }[];
  slots?: { starts_at: string; ends_at: string }[];
}

function localInput(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function threadIdFrom(href: string | null): string {
  if (!href) return '';
  try { return new URL(href, 'http://local').searchParams.get('thread') ?? ''; }
  catch { return ''; }
}

function toAppointment(event: GridEvent): CalendarAppointment {
  return {
    id: event.leadAppointmentId || event.id,
    calendar_id: event.calendarId,
    calendar_name: event.calendarName,
    kind: 'Custom',
    thread_id: threadIdFrom(event.conversationHref),
    parent: event.title,
    athlete: '',
    starts_at: event.startsAt,
    ends_at: event.endsAt,
    host: event.staff,
    status: event.status,
  };
}

export function AppointmentPanel({
  mode, locationId, event, start, calendars, staff, snapshot, timeZone, fixtures, onClose, onSaved, onSnapshot,
}: {
  mode: 'create' | 'detail';
  locationId: string;
  event: GridEvent | null;
  start: Date | null;
  calendars: BookableCalendar[];
  staff: StaffChoice[];
  snapshot: CalendarSnapshot | null;
  /** The location's zone: typed and clicked times are gym time. */
  timeZone?: string;
  fixtures?: AppointmentFixtures;
  onClose: () => void;
  onSaved: () => void;
  onSnapshot: (snapshot: CalendarSnapshot) => void;
}) {
  if (mode === 'detail' && event) {
    return (
      <Detail
        key={`${locationId}:${event.id}:${event.status}`}
        event={event}
        locationId={locationId}
        timeZone={timeZone}
        onClose={onClose}
        onSaved={onSaved}
        onSnapshot={onSnapshot}
      />
    );
  }
  return (
    <Create
      locationId={locationId}
      start={start ?? new Date()}
      calendars={calendars}
      staff={staff}
      snapshot={snapshot}
      timeZone={timeZone}
      fixtures={fixtures}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

function Detail({ event, locationId, timeZone, onClose, onSaved, onSnapshot }: {
  event: GridEvent;
  locationId: string;
  timeZone?: string;
  onClose: () => void;
  onSaved: () => void;
  onSnapshot: (snapshot: CalendarSnapshot) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [credit, setCredit] = useState('');
  const [askWho, setAskWho] = useState(false);
  const [status, setStatus] = useState(event.status);
  const open = status === 'confirmed' || status === 'pending';
  const appointment = toAppointment({ ...event, status });
  const timeFormat: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  const when = new Date(event.start).toLocaleString(undefined, timeFormat);
  const lead = !!event.leadAppointmentId;
  // Member check-in opens 24 hours ahead; lead outcomes are recorded from the start time.
  const leadTime = lead ? 0 : 86_400_000;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const early = nowMs < Date.parse(event.startsAt) - leadTime;
  const [instructorId, setInstructorId] = useState('');
  const [instructorRefused, setInstructorRefused] = useState(false);
  const [instructors, setInstructors] = useState<{ id: string; first_name: string; last_name: string | null }[]>([]);
  const needsInstructor = !lead && (instructorRefused || (!event.coachId && event.sessionTypeCategory !== 'cage'));
  const chooseInstructor = open && !early && needsInstructor;

  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [open]);

  useEffect(() => {
    if (!chooseInstructor) return;
    let active = true;
    fetchCheckInInstructors(locationId)
      .then(rows => { if (active) setInstructors(rows); })
      .catch(() => { if (active) setError('Instructors could not be loaded.'); });
    return () => { active = false; };
  }, [chooseInstructor, locationId]);

  async function outcome(next: 'completed' | 'no_show' | 'cancelled' | 'undo_no_show', cancelledBy?: 'gym' | 'member') {
    setBusy(true);
    setError('');
    setCredit('');
    setAskWho(false);
    try {
      const result = await applyAppointmentOutcome({
        cancelledBy,
        locationId,
        leadAppointmentId: event.leadAppointmentId,
        bookingId: event.bookingId,
        status: next,
        actualCoachId: needsInstructor ? instructorId || undefined : event.coachId ?? undefined,
      });
      setStatus(next === 'undo_no_show' ? 'confirmed' : next);
      if (result) setCredit(result.creditRestored ? '1 session credit was returned.' : 'No session credit was returned.');
      onSaved();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'The appointment was not updated.';
      if (/instructor/i.test(message)) setInstructorRefused(true);
      setError(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="cal-sheet" aria-label="Appointment">
      <div className="cal-sheet-head">
        <h2>{event.title}</h2>
        <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={onClose}>Close</button>
      </div>
      {event.attending && <p className="ui-helper">{event.attending}</p>}
      <dl className="st-facts">
        <div><dt>Contact</dt><dd>{event.title}</dd></div>
        {event.locationName && <div><dt>Location</dt><dd>{event.locationName}</dd></div>}
        <div><dt>Calendar</dt><dd>{event.calendarName}</dd></div>
        <div><dt>Staff</dt><dd>{displayStaff(event.staff)}</dd></div>
        <div><dt>Time</dt><dd>{when}</dd></div>
        <div><dt>Status</dt><dd>{statusLabel(status, lead || !!event.isLead)}</dd></div>
      </dl>
      <p className="ui-helper">{event.phone || 'No phone'} · {event.email || 'No email'}</p>
      {error && <p role="alert">{error}</p>}
      {credit && <p className="ui-helper" role="status">{credit}</p>}
      {open && early && (
        <p className="ui-helper" role="status">
          {lead ? 'Check In and No-show open' : 'Check-in opens'} {new Date(Date.parse(event.start) - leadTime).toLocaleString(undefined, timeFormat)}.
        </p>
      )}
      {chooseInstructor && (
        <label className="ui-field">
          <span className="ui-label">Who taught this lesson?</span>
          <select className="ui-input" aria-label="Who taught this lesson?" value={instructorId} disabled={busy} onChange={change => setInstructorId(change.target.value)}>
            <option value="">Choose instructor</option>
            {instructors.map(person => <option key={person.id} value={person.id}>{[person.first_name, person.last_name].filter(Boolean).join(' ')}</option>)}
          </select>
        </label>
      )}
      <div className="cal-sheet-actions">
        {event.conversationHref && <a className="ui-btn ui-btn--secondary ui-btn--sm" href={event.conversationHref}>Open conversation</a>}
        {canUndoNoShow({ ...event, status }, nowMs, timeZone) && <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={busy} onClick={() => void outcome('undo_no_show')}>Undo no-show</button>}
        {askWho && <p className="ui-helper">Gym cancelled returns the session credit. Member asked follows the cancellation cut-off.</p>}
        {open && <>
          {!early && <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" disabled={busy || (needsInstructor && !instructorId)} onClick={() => void outcome('completed')}>Check In</button>}
          {!(early && lead) && <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={busy} onClick={() => void outcome('no_show')}>No-show</button>}
          {askWho ? <>
            <button type="button" className="ui-btn ui-btn--danger ui-btn--sm" disabled={busy} onClick={() => void outcome('cancelled', 'gym')}>Gym cancelled</button>
            <button type="button" className="ui-btn ui-btn--danger ui-btn--sm" disabled={busy} onClick={() => void outcome('cancelled', 'member')}>Member asked</button>
            <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => setAskWho(false)}>Keep booking</button>
          </> : <button type="button" className="ui-btn ui-btn--danger ui-btn--sm" disabled={busy} onClick={() => lead || event.isLead || event.leadAppointmentId ? void outcome('cancelled') : setAskWho(true)}>Cancel</button>}
        </>}
      </div>
      {event.leadAppointmentId && locationId && (
        <CRMAppointmentReschedule
          appointment={appointment}
          locationId={locationId}
          live
          onSaved={next => { onSnapshot(next); onSaved(); }}
        />
      )}
    </aside>
  );
}

function Create({ locationId, start, calendars, staff, snapshot, timeZone, fixtures, onClose, onSaved }: {
  locationId: string;
  start: Date;
  calendars: BookableCalendar[];
  staff: StaffChoice[];
  snapshot: CalendarSnapshot | null;
  timeZone?: string;
  fixtures?: AppointmentFixtures;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [calendarId, setCalendarId] = useState(calendars[0]?.id ?? MEMBER_CALENDAR_ID);
  const [query, setQuery] = useState('');
  const [memberHits, setMemberHits] = useState<SchedulingAthlete[]>(fixtures?.contacts ?? []);
  const [member, setMember] = useState<SchedulingAthlete | null>(null);
  const [leadHits, setLeadHits] = useState<{ id: string; name: string; email: string; phone: string }[]>([]);
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [age, setAge] = useState('');
  const [staffId, setStaffId] = useState('');
  const [when, setWhen] = useState(localInput(start));
  const [day, setDay] = useState(formatDay(start));
  const [slot, setSlot] = useState('');
  const [slots, setSlots] = useState<PublicCalendar['slots']>(fixtures?.slots ?? []);
  const [types, setTypes] = useState(fixtures?.types ?? []);
  const [typeId, setTypeId] = useState(fixtures?.types?.find(type => type.type_category === 'private')?.id ?? fixtures?.types?.[0]?.id ?? '');
  const [capacityReady, setCapacityReady] = useState(fixtures?.capacityReady ?? false);
  const [loadingOptions, setLoadingOptions] = useState(!fixtures);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const receipt = useRef({ intent: '', key: '' });
  const calendar = calendars.find(item => item.id === calendarId) ?? calendars[0];
  const lead = calendar?.kind === 'lead';
  const selectedType = types.find(type => type.id === typeId);

  useEffect(() => {
    if (fixtures || !locationId) { setLoadingOptions(false); return; }
    let active = true;
    getSchedulingOptions().then(result => {
      if (!active) return;
      const nextTypes = (result.types ?? []).filter(type => type.type_category === 'private');
      setTypes(nextTypes);
      setTypeId(current => current || nextTypes[0]?.id || '');
      const capacity = result.capacities?.find(item => item.location_id === locationId);
      setCapacityReady(capacity?.capacity_source === 'manual' && !!capacity.approved_at && capacity.lesson_capacity != null);
    }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Booking options could not be loaded.'); })
      .finally(() => { if (active) setLoadingOptions(false); });
    return () => { active = false; };
  }, [fixtures, locationId]);

  useEffect(() => {
    if (lead || !locationId || query.trim().length < 2 || member) { setMemberHits(fixtures?.contacts ?? []); return; }
    if (fixtures?.contacts) {
      const term = query.trim().toLowerCase();
      setMemberHits(fixtures.contacts.filter(item => item.name.toLowerCase().includes(term)));
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      searchSchedulingAthletes(locationId, query).then(rows => { if (active) setMemberHits(rows); })
        .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Contact search failed.'); });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [lead, locationId, query, member, fixtures]);

  useEffect(() => {
    if (!lead || !locationId) return;
    if (fixtures?.contacts) {
      setLeadHits(fixtures.contacts.map(item => ({ id: item.id, name: item.name, email: item.email ?? '', phone: item.phone ?? '' })));
      return;
    }
    let active = true;
    fetch(`/api/crm/contacts?${new URLSearchParams({ location_id: locationId })}`, { cache: 'no-store' })
      .then(async response => {
        const body = await response.json().catch(() => null);
        if (!response.ok) return [];
        const rows = body?.data?.contacts;
        if (!Array.isArray(rows)) return [];
        return rows.flatMap((row: { id?: string; name?: string; email?: string; phone?: string }) => (
          row?.id && row.name ? [{ id: row.id, name: row.name, email: row.email ?? '', phone: row.phone ?? '' }] : []
        ));
      })
      .then(rows => { if (active) setLeadHits(rows); })
      .catch(() => { if (active) setLeadHits([]); });
    return () => { active = false; };
  }, [lead, locationId, fixtures]);

  useEffect(() => {
    if (!lead || !calendar?.slug || !day) { setSlots(fixtures?.slots ?? []); return; }
    if (fixtures?.slots) { setSlots(fixtures.slots); return; }
    let active = true;
    setSlot('');
    fetch(`/api/crm/lead-booking?${new URLSearchParams({ slug: calendar.slug, date: day })}`)
      .then(async response => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || 'Times could not be loaded.');
        return (body?.calendar?.slots ?? []) as PublicCalendar['slots'];
      })
      .then(next => { if (active) setSlots(next); })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Times could not be loaded.'); });
    return () => { active = false; };
  }, [lead, calendar?.slug, day, fixtures]);

  const visibleLeads = useMemo(() => {
    const term = contactName.trim().toLowerCase();
    if (term.length < 2) return [];
    return leadHits.filter(item => item.name.toLowerCase().includes(term)).slice(0, 8);
  }, [leadHits, contactName]);

  const zone = snapshot?.calendars.find(item => item.id === calendarId)?.timezone || timeZone;
  /** The typed gym time as an instant; null while incomplete. */
  const typedInstant = () => {
    const [date, time] = when.split('T');
    if (!date || !time) return null;
    const instant = timeZone ? zonedWallTimeToUtc(date, time, timeZone) : new Date(when);
    return Number.isFinite(instant.getTime()) ? instant : null;
  };
  const memberBlockReason = !lead
    ? getAthleteBookingBlockReason(
        member?.membership,
        typedInstant() ? [typedInstant()!.toISOString()] : [],
      )
    : null;

  async function saveMember(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !member || !selectedType || !locationId || memberBlockReason) return;
    const startAt = typedInstant();
    if (!startAt || startAt <= new Date()) { setError('Choose a future date and time.'); return; }
    const payload = {
      kid_id: member.id,
      location_id: locationId,
      session_type_id: selectedType.id,
      scheduled_start: startAt.toISOString(),
      scheduled_end: new Date(startAt.getTime() + selectedType.duration_minutes * 60000).toISOString(),
      cage_number: null,
      coach_id: staffId || null,
      notes: null,
    };
    const serialized = JSON.stringify(payload);
    if (receipt.current.intent !== serialized) receipt.current = { intent: serialized, key: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/owner/bookings/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, request_id: receipt.current.key }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok || !result.booking?.id) {
        throw new Error(formatPortalBookingError(result.error, { expiresAt: member.membership?.expiresAt }));
      }
      onSaved();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The appointment was not saved.');
    } finally {
      setBusy(false);
    }
  }

  async function saveLead(event: React.FormEvent) {
    event.preventDefault();
    const slug = calendar?.slug;
    if (busy || !slug || !slot) return;
    const guest = {
      adult_name: contactName.trim(),
      email: email.trim(),
      phone: phone.trim(),
      athlete_name: contactName.trim(),
      age: age.trim(),
    };
    if (!guest.adult_name) { setError('Enter the contact name.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guest.email)) { setError('Enter a valid email address.'); return; }
    if (!/^\+[1-9][0-9]{7,14}$/.test(guest.phone)) { setError('Enter the phone in international format, for example +12125550123.'); return; }
    if (!/^\d+$/.test(guest.age) || Number(guest.age) < 1 || Number(guest.age) > 120) { setError('Enter a valid age.'); return; }
    const intent = JSON.stringify([slug, slot, guest]);
    if (receipt.current.intent !== intent) receipt.current = { intent, key: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/crm/lead-booking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, kind: 'book', key: receipt.current.key, starts_at: slot, ...guest, company_website: '' }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.appointment?.id) throw new Error(body?.error || 'The appointment was not saved.');
      onSaved();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The appointment was not saved.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="cal-sheet" aria-label="New appointment">
      <div className="cal-sheet-head">
        <h2>New appointment</h2>
        <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={onClose}>Close</button>
      </div>
      <p className="ui-helper">{lead ? 'One contact. Choose the calendar and time. The calendar automatically assigns available staff.' : 'One contact. Choose the calendar, staff, and time.'}</p>
      {!locationId && <p role="status">Choose a location first.</p>}
      {error && <p role="alert">{error}</p>}
      <form onSubmit={lead ? saveLead : saveMember}>
        <label className="ui-field">
          <span className="ui-label">Calendar</span>
          <select className="ui-input" aria-label="Calendar" value={calendar?.id ?? ''} onChange={change => { setCalendarId(change.target.value); setMember(null); setSlot(''); }}>
            {calendars.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        {lead ? (
          <label className="ui-field">
            <span className="ui-label">Contact</span>
            <input className="ui-input" aria-label="Contact" value={contactName} onChange={change => setContactName(change.target.value)} placeholder="Search or enter a contact" />
          </label>
        ) : (
          <label className="ui-field">
            <span className="ui-label">Contact</span>
            <input className="ui-input" aria-label="Contact" value={member ? member.name : query} onChange={change => { setQuery(change.target.value); setMember(null); }} placeholder="Search contacts" />
          </label>
        )}
        {lead && visibleLeads.length > 0 && (
          <div className="cal-results">
            {visibleLeads.map(item => (
              <button key={item.id} type="button" onClick={() => { setContactName(item.name); setEmail(item.email); setPhone(item.phone); }}>{item.name}</button>
            ))}
          </div>
        )}
        {!lead && !member && query.trim().length >= 2 && memberHits.length > 0 && (
          <div className="cal-results">
            {memberHits.map(item => (
              <button key={item.id} type="button" onClick={() => { setMember(item); setQuery(item.name); }}>
                <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ fontWeight: 600 }}>{item.name}</span>
                  {item.membership && <MemberStatusBadge status={item.membership.status} />}
                </span>
                {item.membership && <MemberEntitlementMeta membership={item.membership} />}
              </button>
            ))}
          </div>
        )}
        {!lead && member && member.membership && (
          <div
            role="status"
            style={{
              margin: '0 0 10px',
              padding: '8px 10px',
              borderRadius: 10,
              border: `1px solid ${memberBlockReason ? 'var(--ui-danger, #ef4444)' : 'var(--ui-line)'}`,
              background: 'var(--ui-raised)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontWeight: 600, fontSize: 13 }}>{member.name}</span>
              <MemberStatusBadge status={member.membership.status} />
            </div>
            <MemberEntitlementMeta membership={member.membership} />
            {memberBlockReason && (
              <p role="alert" style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--ui-danger-text, #ef4444)' }}>
                {memberBlockReason}
              </p>
            )}
          </div>
        )}
        {lead && <>
          <label className="ui-field"><span className="ui-label">Email</span><input className="ui-input" type="email" aria-label="Email" value={email} onChange={change => setEmail(change.target.value)} /></label>
          <label className="ui-field"><span className="ui-label">Phone</span><input className="ui-input" aria-label="Phone" value={phone} onChange={change => setPhone(change.target.value)} placeholder="+12125550123" /></label>
          <label className="ui-field"><span className="ui-label">Age</span><input className="ui-input" aria-label="Age" inputMode="numeric" value={age} onChange={change => setAge(change.target.value)} /></label>
        </>}
        {!lead && <label className="ui-field">
          <span className="ui-label">Staff</span>
          <select className="ui-input" aria-label="Staff" value={staffId} onChange={change => setStaffId(change.target.value)}>
            <option value="">Select staff</option>
            {staff.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        </label>}
        {!lead && types.length > 0 && (
          <label className="ui-field">
            <span className="ui-label">Appointment type</span>
            <select className="ui-input" aria-label="Appointment type" value={typeId} onChange={change => setTypeId(change.target.value)}>
              {types.map(type => <option key={type.id} value={type.id}>{type.name} ({type.duration_minutes} min)</option>)}
            </select>
          </label>
        )}
        {lead ? <>
          <label className="ui-field"><span className="ui-label">Date</span><input className="ui-input" type="date" aria-label="Date" value={day} onChange={change => setDay(change.target.value)} /></label>
          <label className="ui-field">
            <span className="ui-label">Time</span>
            <select className="ui-input" aria-label="Time" value={slot} onChange={change => setSlot(change.target.value)}>
              <option value="">Select a time</option>
              {slots.map(item => (
                <option key={item.starts_at} value={item.starts_at}>
                  {new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', ...(zone ? { timeZone: zone } : {}) }).format(new Date(item.starts_at))}
                </option>
              ))}
            </select>
          </label>
          {day && !slots.length && <p className="ui-helper">No open times on this date.</p>}
        </> : (
          <label className="ui-field"><span className="ui-label">Time</span><input className="ui-input" type="datetime-local" aria-label="Time" value={when} onChange={change => setWhen(change.target.value)} /></label>
        )}
        {!lead && !loadingOptions && locationId && !capacityReady && <p className="ui-helper" role="status">Set capacity in Settings before saving this appointment.</p>}
        <div className="cal-sheet-actions">
          <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm" disabled={busy || !locationId || (!lead && (!member || !!memberBlockReason || !typeId || !capacityReady || (staff.length > 0 && !staffId))) || (lead && !slot)}>
            {busy ? 'Saving…' : 'Save appointment'}
          </button>
        </div>
      </form>
    </aside>
  );
}
