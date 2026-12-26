'use client';

import { useEffect, useRef, useState } from 'react';
import { fetchBookedDay } from '@/app/owner/schedule/actions';
import { setPortalLocation } from '@/app/location/actions';
import { bookingTime } from '@/lib/calendar/bookingDay';
import { statusLabel } from '@/lib/calendar/grid';

type Result = Awaited<ReturnType<typeof fetchBookedDay>>;

/** Read-only location-day agenda. Keep actual instants, including across browser day boundaries. */
export function BookedDay({ location, day, booking, onExit }: {
  location: string; day: string; booking: string; onExit: () => void;
}) {
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [switching, setSwitching] = useState(false);
  const target = useRef<HTMLLIElement>(null);
  useEffect(() => {
    let current = true;
    setResult(null);
    setError('');
    fetchBookedDay(location, day, booking).then(value => {
      if (current) setResult(value);
    }).catch(() => {
      if (current) setError('Cannot open this booking. Check your location access or try again.');
    });
    return () => { current = false; };
  }, [location, day, booking, revision]);
  useEffect(() => {
    const refresh = () => setRevision(value => value + 1);
    window.addEventListener('portal-navigation', refresh);
    return () => window.removeEventListener('portal-navigation', refresh);
  }, []);
  useEffect(() => {
    if (result?.kind === 'ready') {
      target.current?.focus({ preventScroll: true });
      target.current?.scrollIntoView({ block: 'center' });
    }
  }, [result]);

  async function switchLocation() {
    setSwitching(true);
    try {
      await setPortalLocation(location);
      window.location.reload();
    } catch {
      setSwitching(false);
      setError('Unable to switch locations. Check your access and try again.');
    }
  }

  return (
    <section className="cal-board" aria-label="Booked day">
      <div className="cal-toolbar">
        <h2 className="cal-toolbar-title">Member booking · {day}</h2>
        <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={onExit}>Back to calendar grid</button>
      </div>
      {error ? <p role="alert">{error}</p> : !result ? <p role="status">Loading booking…</p> :
        result.kind === 'missing' ? <p role="alert">Booking unavailable on this day. It may have moved or you may no longer have access.</p> :
        result.kind === 'switch' ? <div className="cal-toolbar">
          <p>This booking is at a different location.</p>
          <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" disabled={switching} onClick={switchLocation}>Switch to {result.location.name}</button>
        </div> : (
          <>
            <p className="ui-helper">{result.location.name} · {result.zone} · Schedule filters off</p>
            <ol className="cal-booked-day">
              {result.bookings.map(row => {
                const selected = row.id === result.target.id;
                return (
                  <li key={row.id} ref={selected ? target : undefined} aria-current={selected || undefined} tabIndex={selected ? -1 : undefined}>
                    <strong>{selected && 'Selected booking · '}{row.kidName} · {statusLabel(row.status, false)}</strong>
                    <span>{bookingTime(row.scheduledStart, row.scheduledEnd, result.zone)} · {result.location.name}</span>
                    <span>{row.sessionType} · {row.coachName === '—' ? 'No instructor assigned' : row.coachName}{row.cage && ` · ${row.cage}`}</span>
                    {row.attending && <span>{row.attending}</span>}
                  </li>
                );
              })}
            </ol>
          </>
        )}
      {(error || result?.kind === 'missing') && <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => setRevision(value => value + 1)}>Retry</button>}
    </section>
  );
}
