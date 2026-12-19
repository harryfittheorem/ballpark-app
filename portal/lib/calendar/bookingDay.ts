import { zonedWallTimeToUtc } from '../assistant/zonedTime';

export function locationDay(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

export function bookingTime(start: string, end: string, timeZone: string): string {
  const date = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone, month: 'short', day: 'numeric', year: 'numeric' });
  const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  return `${date(start)}, ${clock(start)} – ${date(start) === date(end) ? '' : date(end) + ', '}${clock(end)}`;
}

/** Inclusive schedule bounds; consecutive local midnights can be 23 or 25 hours apart. */
export function bookingDayRange(day: string, timeZone: string) {
  const next = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(+next) || next.toISOString().slice(0, 10) !== day) throw new Error('Invalid calendar date.');
  next.setUTCDate(next.getUTCDate() + 1);
  return {
    start: zonedWallTimeToUtc(day, '00:00', timeZone).toISOString(),
    end: new Date(+zonedWallTimeToUtc(next.toISOString().slice(0, 10), '00:00', timeZone) - 1).toISOString(),
  };
}
