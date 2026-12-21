/** Location-local calendar day bounds. Device timezone is never used. */

export function locationDayKey(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function zonedParts(date: Date, timeZone: string): Record<string, string> {
  const bag: Record<string, string> = {};
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  for (const part of parts) {
    if (part.type !== 'literal') bag[part.type] = part.value;
  }
  return bag;
}

/** Convert a location wall time to a UTC Date. */
export function zonedWallTimeToUtc(day: string, time: string, timeZone: string): Date {
  const [year, month, date] = day.split('-').map((value) => Number(value));
  const [hour, minute] = time.split(':').map((value) => Number(value));
  let utc = Date.UTC(year, month - 1, date, hour, minute, 0);
  for (let i = 0; i < 3; i += 1) {
    const parts = zonedParts(new Date(utc), timeZone);
    const asUtc = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
    const wanted = Date.UTC(year, month - 1, date, hour, minute, 0);
    utc += wanted - asUtc;
  }
  return new Date(utc);
}

export function locationDayBounds(timeZone: string, now = new Date()): { day: string; start: Date; end: Date; label: string } {
  const day = locationDayKey(now, timeZone);
  const start = zonedWallTimeToUtc(day, '00:00', timeZone);
  const next = new Date(`${day}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const end = zonedWallTimeToUtc(next.toISOString().slice(0, 10), '00:00', timeZone);
  const label = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone,
  }).format(now);
  return { day, start, end, label };
}

export function digitsOnly(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}
