'use client';

import { visiblePoll } from '@/lib/visiblePoll';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { StaffPage, StaffPageHeader } from '@/components/staff/StaffUI';
import { useNavigationSearch, usePortalNavigate } from '@/components/navigation/useNavigationSearch';
import { fetchCheckInInstructors } from '@/app/admin/check-in/actions';
import { fetchScheduleRange } from '@/app/owner/schedule/actions';
import { labelsForPreset } from '@/lib/labels';
import type { ScheduleBooking } from '@/lib/supabase/ownerQueries';
import {
  MEMBER_CALENDAR_ID, appointmentToEvent, bookingToEvent, calendarHue, eventMatches,
  formatDay, mergeStaff, parseDay, visibleRange, wallDate, type CalendarSpan, type GridEvent, type StaffChoice, type UpcomingList,
} from '@/lib/calendar/grid';
import type { CalendarSnapshot, LeadCalendar } from '@/lib/crm/calendar-types';
import CRMLeadCalendars from '@/components/crm/CRMLeadCalendars';
import CRMCalendarConnections from '@/components/crm/CRMCalendarConnections';
import { AppointmentPanel, type BookableCalendar } from './AppointmentPanel';
import { BookedDay } from './BookedDay';
import { CalendarGrid } from './CalendarGrid';
import { UpcomingPanel } from './UpcomingPanel';
import './calendar-grid.css';
import '@/components/crm/crm.css';
import '@/components/crm/experience.css';

const VIEWS = [
  { id: 'calendar', label: 'Calendar' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'calendars', label: 'Calendar Settings' },
  { id: 'connections', label: 'Connections' },
] as const;
const LISTS: UpcomingList[] = ['today', 'next7', 'needs-outcome', 'cancelled'];
const MEMORY = 'ballpark.calendarHub';
const labels = labelsForPreset('generic');

type Sheet =
  | { mode: 'create'; start: Date }
  | { mode: 'detail'; event: GridEvent };

export function CalendarHub({
  roleBase, tenantId, locationId, memberBookingPath, initialBookings, timeZone, instructors,
}: {
  roleBase: '/owner' | '/admin';
  tenantId: string;
  locationId: string;
  memberBookingPath: string | null;
  initialBookings: ScheduleBooking[];
  /** The selected location's zone. Times are always shown on the gym's clock. */
  timeZone: string;
  instructors?: ReturnType<typeof fetchCheckInInstructors>;
}) {
  const pathname = usePathname();
  const search = useNavigationSearch();
  const navigate = usePortalNavigate();
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const view = VIEWS.some(item => item.id === params.get('view')) ? params.get('view')! : 'calendar';
  const focusId = view === 'calendar' ? params.get('booking') : null;
  const list = LISTS.includes(params.get('list') as UpcomingList) ? params.get('list') as UpcomingList : 'today';
  const allMembers = view === 'calendar' && roleBase === '/owner' && params.get('members') !== 'current';
  const spanParam = params.get('span');
  const span: CalendarSpan = spanParam === 'day' || spanParam === 'month' ? spanParam : 'week';
  // On first open the address gains `view`. A server action started before
  // that never returns and blocks the ones after it, so wait.
  const addressReady = params.has('view');
  const gymToday = wallDate(new Date(), timeZone);
  const dateKey = params.get('date') || formatDay(gymToday);
  const cursor = useMemo(() => parseDay(dateKey), [dateKey]);
  const [bookings, setBookings] = useState(initialBookings);
  // Tagged with its location so a switch never shows the previous one's calendars.
  const [loadedCalendars, setLoadedCalendars] = useState<{ locationId: string; snapshot: CalendarSnapshot } | null>(null);
  const snapshot = loadedCalendars?.locationId === locationId ? loadedCalendars.snapshot : null;
  const setSnapshot = (next: CalendarSnapshot) => setLoadedCalendars({ locationId, snapshot: next });
  const [locationStaff, setLocationStaff] = useState<StaffChoice[]>([]);
  const [scheduleError, setScheduleError] = useState('');
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [sheetLocation, setSheetLocation] = useState(locationId);
  if (sheetLocation !== locationId) {
    setSheetLocation(locationId);
    setSheet(null);
  }
  const restored = useRef(false);

  useEffect(() => {
    if (!locationId) { setLocationStaff([]); return; }
    if (!addressReady) return;
    let active = true;
    // A promise streamed from the server is only a thenable: its `then` returns
    // nothing, so adopt it before chaining.
    Promise.resolve(instructors ?? fetchCheckInInstructors(locationId)).then(rows => {
      if (!active) return;
      setLocationStaff(rows.map(row => ({ id: row.id, name: [row.first_name, row.last_name].filter(Boolean).join(' ') })));
    }).catch(() => { if (active) setLocationStaff([]); });
    return () => { active = false; };
  }, [locationId, addressReady, instructors]);

  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    const current = new URLSearchParams(window.location.search);
    const hadView = current.has('view');
    let stored: URLSearchParams | null = null;
    try { stored = new URLSearchParams(window.localStorage.getItem(MEMORY) || ''); } catch { stored = null; }
    if (!hadView) {
      for (const key of ['staff', 'cals', 'span', 'date', 'members']) {
        if (!current.get(key) && stored?.get(key)) current.set(key, stored.get(key)!);
      }
      current.set('view', stored?.get('view') || 'calendar');
      navigate(`${pathname}?${current.toString()}`);
    }
  }, [pathname, navigate]);

  function update(patch: Record<string, string | null>) {
    const next = new URLSearchParams(window.location.search);
    if (focusId) {
      for (const key of ['booking', 'location', 'staff', 'cals', 'status']) next.delete(key);
      setSheet(null);
    }
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!next.get('view')) next.set('view', 'calendar');
    try { window.localStorage.setItem(MEMORY, next.toString()); } catch { /* private mode */ }
    navigate(`${pathname}?${next.toString()}`);
  }

  const quietRefresh = useRef(false);

  useEffect(() => {
    const refresh = () => setRevision(value => value + 1);
    window.addEventListener('assistant:booking-changed', refresh);
    return () => window.removeEventListener('assistant:booking-changed', refresh);
  }, []);

  useEffect(() => {
    if (!addressReady || focusId || view === 'calendars' || view === 'connections') return;
    let cancelled = false;
    const range = view === 'upcoming' ? upcomingWindow(list, wallDate(new Date(), timeZone)) : visibleRange(span, cursor);
    // The gym's day can start hours before or after this device's day.
    range.start.setDate(range.start.getDate() - 1);
    range.end.setDate(range.end.getDate() + 1);
    // A background refresh keeps the current events on screen.
    if (!quietRefresh.current) setLoading(true);
    quietRefresh.current = false;
    setScheduleError('');
    fetchScheduleRange(range.start.toISOString(), range.end.toISOString(), allMembers ? undefined : locationId || undefined).then(result => {
      if (!cancelled) setBookings(result.bookings);
    }).catch(() => {
      if (!cancelled) setScheduleError('Appointments could not be loaded. No bookings changed. Refresh to retry.');
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // `search`: ask again if the address changes while a request is in flight.
  }, [view, span, cursor, locationId, list, revision, tenantId, focusId, allMembers, search, timeZone, addressReady]);

  useEffect(() => {
    // Picks up check-ins, cancellations and coach changes made on the phone.
    if (view !== 'calendar' && !(view === 'upcoming' && list === 'today')) return;
    const triggerRefresh = () => {
      if (document.visibilityState === 'visible') {
        quietRefresh.current = true;
        setRevision(value => value + 1);
      }
    };
    return visiblePoll(triggerRefresh, 30_000, true);
  }, [view, list]);

  useEffect(() => {
    if (!locationId) { setLoadedCalendars(null); return; }
    let cancelled = false;
    fetch(`/api/crm/calendars?${new URLSearchParams({ location_id: locationId })}`, { cache: 'no-store' }).then(async response => {
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || 'Calendars could not be loaded.');
      if (!cancelled) setLoadedCalendars({ locationId, snapshot: body?.snapshot as CalendarSnapshot });
    }).catch(() => { if (!cancelled) setLoadedCalendars(null); });
    return () => { cancelled = true; };
  }, [locationId, revision]);

  const staff = useMemo(
    () => mergeStaff(snapshot?.hosts ?? [], locationStaff),
    [snapshot?.hosts, locationStaff],
  );
  const bookable = useMemo(() => bookableCalendars(snapshot?.calendars ?? [], staff), [snapshot?.calendars, staff]);
  const selectedIds = calendarSelection(params.get('cals'), bookable.map(item => item.id));
  const staffName = params.get('staff') || 'all';
  const range = view === 'upcoming' ? upcomingWindow(list, gymToday) : visibleRange(span, cursor);
  const rangeKey = `${range.start.getTime()}:${range.end.getTime()}`;
  const calendarKey = selectedIds.join(',');
  const events = useMemo(() => {
    const [start, end] = rangeKey.split(':').map(Number);
    // CRM calendars and their management actions belong to the sidebar site.
    const rows = bookings.filter(b => !locationId || b.locationId === locationId ||
      (allMembers && !b.isLead && !b.leadAppointmentId)).map(booking => {
      // The schedule row does not say which calendar took a lead booking; the appointment does.
      const appointment = booking.leadAppointmentId
        ? snapshot?.appointments?.find(item => item.id === booking.leadAppointmentId) : undefined;
      return bookingToEvent(appointment
        ? { ...booking, calendarId: appointment.calendar_id, calendarName: appointment.calendar_name } : booking);
    });
    const known = new Set(rows.map(row => row.leadAppointmentId).filter(Boolean));
    for (const appointment of snapshot?.appointments ?? []) {
      if (known.has(appointment.id)) continue;
      rows.push(appointmentToEvent({ ...appointment, host: appointment.host ?? '' }, roleBase, timeZone));
    }
    const inRange = rows.filter(event => {
      const when = new Date(event.start).getTime();
      return when >= start && when <= end;
    });
    return inRange.filter(event => eventMatches(event, calendarKey ? calendarKey.split(',') : [], staffName));
  }, [bookings, snapshot?.appointments, rangeKey, roleBase, calendarKey, staffName, locationId, allMembers, timeZone]);
  const legend = bookable.filter(item => selectedIds.length === 0 || selectedIds.includes(item.id));

  return (
    <StaffPage>
      <StaffPageHeader
        eyebrow="Front Desk"
        title="Calendar"
        description={`Appointments across your calendars and staff. ${allMembers ? 'Each time is the gym’s local time.' : `Times are in ${zoneName(timeZone)}.`}`}
        actions={view === 'calendar' && !focusId ? (
          <>
            <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" onClick={() => setSheet({ mode: 'create', start: gymToday })}>+ New appointment</button>
            {memberBookingPath ? <a className="ui-btn ui-btn--secondary ui-btn--sm" href={memberBookingPath}>Member booking page</a> : null}
          </>
        ) : undefined}
      />
      <div role="tablist" aria-label="Calendar sections" className="cal-hub-tabs">
        {VIEWS.map(item => (
          <button key={item.id} type="button" role="tab" aria-selected={view === item.id} className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => update({ view: item.id })}>{item.label}</button>
        ))}
      </div>
      {!focusId && view !== 'calendars' && (
        <div className="cal-hub-filters">
          <CalendarMultiSelect
            options={bookable}
            selected={selectedIds}
            onChange={ids => update({ cals: ids.length === 0 ? null : ids.join(',') })}
          />
          <HubSelect label="Staff" value={staffName} onChange={value => update({ staff: value === 'all' ? null : value })}>
            <option value="all">All staff</option>
            {staff.map(person => <option key={person.id} value={person.name}>{person.name}</option>)}
          </HubSelect>
          {view === 'calendar' && roleBase === '/owner' && locationId && (
            <HubSelect label="Member sessions" value={allMembers ? 'all' : 'current'} onChange={value => {
              setSheet(null);
              update({ members: value, staff: null });
            }}>
              <option value="all">All authorized locations</option>
              <option value="current">Current location only</option>
            </HubSelect>
          )}
          {view === 'upcoming' && (
            <HubSelect label="Status" value={params.get('status') || 'all'} onChange={value => update({ status: value === 'all' ? null : value })}>
              <option value="all">All statuses</option>
              <option value="confirmed">Confirmed</option>
              <option value="pending">Pending</option>
              <option value="showed">Checked in / Showed</option>
              <option value="cancelled">Cancelled</option>
              <option value="no_show">No-show</option>
            </HubSelect>
          )}
        </div>
      )}
      {!focusId && scheduleError && <p role="alert">{scheduleError} <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => setRevision(value => value + 1)}>Retry</button></p>}

      {focusId && <BookedDay key={`${tenantId}:${locationId}:${search}`} location={params.get('location') || ''}
        day={dateKey} booking={focusId} onExit={() => update({ view: 'calendar' })} />}
      {!focusId && view === 'calendar' && (
        <div className={sheet ? 'cal-stage cal-stage--open' : 'cal-stage'}>
          <CalendarGrid
            events={events}
            span={span}
            cursor={cursor}
            legend={legend}
            loading={loading}
            today={gymToday}
            onSpan={next => update({ span: next === 'week' ? null : next })}
            onCursor={next => update({ date: formatDay(next) })}
            onOpenDay={next => update({ date: formatDay(next), span: 'day' })}
            onSelectEvent={item => setSheet({ mode: 'detail', event: item })}
            onSelectSlot={start => setSheet({ mode: 'create', start })}
          />
          {sheet && (
            <AppointmentPanel
              mode={sheet.mode}
              locationId={sheet.mode === 'detail' ? sheet.event.locationId ?? locationId : locationId}
              event={sheet.mode === 'detail' ? sheet.event : null}
              start={sheet.mode === 'create' ? sheet.start : null}
              calendars={bookable}
              staff={staff}
              snapshot={snapshot}
              timeZone={timeZone}
              onClose={() => setSheet(null)}
              onSaved={() => setRevision(value => value + 1)}
              onSnapshot={setSnapshot}
            />
          )}
        </div>
      )}

      {view === 'upcoming' && (
        <UpcomingPanel
          locationId={locationId}
          list={list}
          events={events}
          calendars={bookable}
          staff={staff}
          snapshot={snapshot}
          status={params.get('status') || 'all'}
          timeZone={timeZone}
          onList={next => update({ view: 'upcoming', list: next })}
          onSaved={() => setRevision(value => value + 1)}
          onSnapshot={setSnapshot}
        />
      )}

      {view === 'calendars' && (
        <div className="clubhouse-crm crm-integrated calendar-hub-calendars">
          {locationId ? (
            <CRMLeadCalendars
              embedded
              labels={labels}
              live
              locationId={locationId}
              memberBookingPath={memberBookingPath}
              staffHref={`${roleBase}/coaches`}
              onOpenThread={id => navigate(`${roleBase}/crm?view=inbox&thread=${encodeURIComponent(id)}`)}
              onSaved={() => setRevision(value => value + 1)}
            />
          ) : (
            <div className="cal-hub-toolbar">
              <p className="ui-helper">Choose a location from the sidebar to load calendars.</p>
            </div>
          )}
        </div>
      )}

      {view === 'connections' && (
        <div className="clubhouse-crm crm-integrated calendar-hub-calendars">
          {locationId ? (
            <CRMCalendarConnections locationId={locationId} />
          ) : (
            <div className="cal-hub-toolbar">
              <p className="ui-helper">Choose a location from the sidebar to manage calendar connections.</p>
            </div>
          )}
        </div>
      )}
    </StaffPage>
  );
}

function bookableCalendars(calendars: LeadCalendar[], staff: StaffChoice[]): BookableCalendar[] {
  const byId = new Map(staff.map(person => [person.id, person]));
  return [
    { id: MEMBER_CALENDAR_ID, name: 'Member sessions', kind: 'member', slug: '', mode: 'Shared pool', hosts: staff },
    // Virtual calendar for CRM direct-booked evaluations (no lead calendar link).
    { id: 'leads', name: 'CRM evaluations', kind: 'lead' as const, slug: '', mode: 'Shared pool', hosts: staff },
    ...calendars.map(calendar => ({
      id: calendar.id,
      name: calendar.name,
      kind: 'lead' as const,
      slug: calendar.slug,
      mode: calendar.mode === 'Personal' ? ('Personal' as const) : ('Shared pool' as const),
      hosts: calendar.hosts.flatMap(id => {
        const person = byId.get(id);
        return person ? [person] : [];
      }),
    })),
  ];
}

function calendarSelection(raw: string | null, ids: string[]): string[] {
  if (!raw || raw === 'all') return [];
  const picked = raw.split(',').filter(id => ids.includes(id) || id === MEMBER_CALENDAR_ID);
  return picked;
}

function zoneName(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'long' })
      .formatToParts(new Date()).find(part => part.type === 'timeZoneName')?.value ?? timeZone;
  } catch {
    return timeZone;
  }
}

function upcomingWindow(list: UpcomingList, today: Date): { start: Date; end: Date } {
  const start = new Date(today);
  const end = new Date(today);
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

function CalendarMultiSelect({ options, selected, onChange }: {
  options: { id: string; name: string }[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const all = selected.length === 0;
  const label = all ? 'All calendars' : selected.length === 1
    ? options.find(option => option.id === selected[0])?.name ?? '1 calendar'
    : `${selected.length} calendars`;
  function toggle(id: string) {
    const current = all ? options.map(option => option.id) : selected;
    const next = current.includes(id) ? current.filter(item => item !== id) : [...current, id];
    onChange(next.length === 0 || next.length === options.length ? [] : next);
  }
  return (
    <details className="cal-multi">
      <summary className="ui-input" aria-label="Calendars">{label}</summary>
      <div className="cal-multi-menu">
        <label className="cal-multi-row"><input type="checkbox" checked={all} onChange={() => onChange([])} /> All calendars</label>
        {options.map(option => (
          <label key={option.id} className="cal-multi-row">
            <input type="checkbox" checked={all || selected.includes(option.id)} onChange={() => toggle(option.id)} />
            <i style={{ ['--cal-h' as string]: String(calendarHue(option.id)) }} />
            {option.name}
          </label>
        ))}
      </div>
    </details>
  );
}

function HubSelect({ label, value, onChange, children }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <label className="ui-field">
      <span className="ui-label">{label}</span>
      <select className="ui-input" aria-label={label} value={value} onChange={event => onChange(event.target.value)}>
        {children}
      </select>
    </label>
  );
}
