'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { StaffPage, StaffPageHeader } from '@/components/staff/StaffUI';
import { useNavigationSearch, usePortalNavigate } from '@/components/navigation/useNavigationSearch';
import type { FacilityLabels } from '@/lib/labels';
import type { ScheduleBooking } from '@/lib/supabase/ownerQueries';
import { ScheduleContent } from '@/app/owner/schedule/ScheduleContent';
import { getSchedulingOptions } from '@/app/owner/schedule/actions';
import CRMLeadCalendars from '@/components/crm/CRMLeadCalendars';
import { UpcomingPanel, type UpcomingList } from './UpcomingPanel';
import '@/components/crm/crm.css';
import '@/components/crm/experience.css';

const VIEWS = [
  { id: 'calendar', label: 'Calendar' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'calendars', label: 'Calendars' },
] as const;

const LISTS: UpcomingList[] = ['today', 'next7', 'needs-outcome', 'cancelled', 'evals-due'];
const MEMORY = 'ballpark.calendarHub';

export function CalendarHub({
  roleBase, tenantId, labels, memberBookingPath, followUpsAllowed, initialBookings,
}: {
  roleBase: '/owner' | '/admin';
  tenantId: string;
  labels: FacilityLabels;
  memberBookingPath: string | null;
  followUpsAllowed: boolean;
  initialBookings: ScheduleBooking[];
}) {
  const pathname = usePathname();
  const search = useNavigationSearch();
  const navigate = usePortalNavigate();
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const view = VIEWS.some(item => item.id === params.get('view')) ? params.get('view')! : 'calendar';
  const list = LISTS.includes(params.get('list') as UpcomingList) ? params.get('list') as UpcomingList : 'today';
  const typeFilter = params.get('type') === 'lead' || params.get('type') === 'member' ? params.get('type') as 'lead' | 'member' : 'all';
  const columnMode = params.get('columns') === 'staff' ? 'staff' : 'room';
  const [locations, setLocations] = useState<{ id: string; name: string }[]>([]);
  const [locationId, setLocationId] = useState(params.get('location') || '');
  const [copiedLink, setCopiedLink] = useState(false);
  const restored = useRef(false);

  useEffect(() => {
    let active = true;
    getSchedulingOptions().then(result => {
      if (!active) return;
      setLocations(result.locations);
      setLocationId(current => current || new URLSearchParams(window.location.search).get('location') || result.locations[0]?.id || '');
    }).catch(() => undefined);
    return () => { active = false; };
  }, [tenantId]);

  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    const current = new URLSearchParams(window.location.search);
    const hadView = current.has('view');
    let stored: URLSearchParams | null = null;
    try { stored = new URLSearchParams(window.localStorage.getItem(MEMORY) || ''); } catch { stored = null; }
    if (!hadView) {
      for (const key of ['location', 'staff', 'room', 'columns', 'cal']) {
        if (!current.get(key) && stored?.get(key)) current.set(key, stored.get(key)!);
      }
      current.set('view', stored?.get('view') || 'calendar');
      navigate(`${pathname}?${current.toString()}`);
    }
  }, [pathname, navigate]);

  function update(patch: Record<string, string | null>) {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!next.get('view')) next.set('view', 'calendar');
    try { window.localStorage.setItem(MEMORY, next.toString()); } catch { /* private mode */ }
    navigate(`${pathname}?${next.toString()}`);
  }

  const staff = params.get('staff') || 'all';
  const room = params.get('room') || 'all';
  const kind = params.get('cal') === 'members' ? 'member' : params.get('cal') && params.get('cal') !== 'all' ? 'lead' : 'all';

  async function copyMemberLink() {
    if (!memberBookingPath) return;
    const url = memberBookingPath.startsWith('http') ? memberBookingPath : `${window.location.origin}${memberBookingPath}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      window.prompt('Copy this booking page link', url);
    }
  }

  return (
    <StaffPage>
      <StaffPageHeader
        eyebrow="Front Desk"
        title="Calendar"
        description={`${labels.presetName} · ${labels.staff}, ${labels.room}, ${labels.consultation}`}
        actions={view !== 'calendars' && memberBookingPath ? <a className="ui-btn ui-btn--secondary ui-btn--sm" href={memberBookingPath}>Member booking page</a> : undefined}
      />
      <div role="tablist" aria-label="Calendar sections" className="cal-hub-tabs">
        {VIEWS.map(item => (
          <button key={item.id} type="button" role="tab" aria-selected={view === item.id} className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => update({ view: item.id })}>{item.label}</button>
        ))}
      </div>
      <div className="cal-hub-filters">
        <HubSelect label="Location" value={locationId} onChange={value => { setLocationId(value); update({ location: value }); }}>
          {locations.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}
        </HubSelect>
        {view === 'calendar' && <>
          <HubSelect label={labels.staff} value={staff} onChange={value => update({ staff: value === 'all' ? null : value })}>
            <option value="all">All</option>
            {[...new Set(initialBookings.map(booking => booking.coachName).filter(name => name && name !== '—'))].map(name => <option key={name}>{name}</option>)}
          </HubSelect>
          <HubSelect label={labels.room} value={room} onChange={value => update({ room: value === 'all' ? null : value })}>
            <option value="all">All</option>
            <option value="Unassigned">Unassigned</option>
            {[...new Set(initialBookings.map(booking => booking.cage).filter((cage): cage is string => !!cage))].map(cage => <option key={cage}>{cage}</option>)}
          </HubSelect>
          <HubSelect label="Calendar" value={params.get('cal') || 'all'} onChange={value => update({ cal: value === 'all' ? null : value })}>
            <option value="all">All</option>
            <option value="members">Member sessions</option>
            <option value="leads">Lead visits</option>
          </HubSelect>
        </>}
        {view === 'upcoming' && (
          <HubSelect label="Type" value={typeFilter} onChange={value => update({ type: value === 'all' ? null : value })}>
            <option value="all">All</option>
            <option value="member">Member</option>
            <option value="lead">Lead</option>
          </HubSelect>
        )}
      </div>

      {view === 'calendar' && (
        <ScheduleContent
          embedded
          labels={labels}
          data={{ bookings: initialBookings, totalToday: initialBookings.length, occupancyPct: 0, openSlots: 0 }}
          tenantId={tenantId}
          basePath={`${roleBase}/schedule`}
          locationId={locationId || undefined}
          staffFilter={staff}
          roomFilter={room}
          kindFilter={kind}
          columnMode={columnMode}
          onColumnMode={mode => update({ columns: mode === 'room' ? null : mode })}
        />
      )}

      {view === 'upcoming' && (
        <>
          <div role="group" aria-label="Lists" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
            {LISTS.filter(item => item !== 'evals-due' || followUpsAllowed).map(item => (
              <button key={item} type="button" aria-pressed={list === item} className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => update({ view: 'upcoming', list: item })}>
                {item === 'today' ? 'Today' : item === 'next7' ? 'Next 7 days' : item === 'needs-outcome' ? 'Needs outcome' : item === 'cancelled' ? 'Cancelled / no-shows' : labels.followUpsDue}
              </button>
            ))}
          </div>
          <UpcomingPanel roleBase={roleBase} labels={labels} locationId={locationId} list={list} typeFilter={typeFilter} followUpsAllowed={followUpsAllowed} />
        </>
      )}

      {view === 'calendars' && (
        <div className="clubhouse-crm crm-integrated calendar-hub-calendars">
          <section className="ui-card ui-card--solid ui-card-pad-md cal-hub-booking" aria-label="Member booking page">
            <div>
              <h2 className="ui-section-label">Member booking page</h2>
              <p className="ui-helper">Scheduling settings — capacity, {labels.rooms.toLowerCase()}, and dated limits — stay on the Calendar tab.</p>
            </div>
            {memberBookingPath ? (
              <div className="st-link-box">
                <code>{memberBookingPath}</code>
                <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => void copyMemberLink()}>{copiedLink ? 'Copied' : 'Copy'}</button>
                <a className="ui-btn ui-btn--ghost ui-btn--sm" href={memberBookingPath} target="_blank" rel="noopener noreferrer">Open</a>
              </div>
            ) : <p className="ui-helper">No public member link is configured for this account.</p>}
          </section>
          {locationId ? <CRMLeadCalendars embedded labels={labels} live locationId={locationId} onOpenThread={id => navigate(`${roleBase}/crm?view=inbox&thread=${encodeURIComponent(id)}`)} /> : <p className="ui-helper">Choose a location to load calendars.</p>}
        </div>
      )}
    </StaffPage>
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
