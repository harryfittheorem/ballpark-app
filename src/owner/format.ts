const CHICAGO = 'America/Chicago';

export function formatClock(iso: string, timeZone: string = CHICAGO): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone,
  }).format(date);
}

export function formatWeekdayDate(iso: string, timeZone: string = CHICAGO): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone,
  }).format(date);
}

export function greetingForHour(hour: number): string {
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function hourInZone(iso: string, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    hourCycle: 'h23',
    timeZone,
  }).formatToParts(new Date(iso));
  const hour = parts.find((part) => part.type === 'hour')?.value;
  return hour ? Number(hour) : 0;
}

export function initials(name: string): string {
  const bits = name.trim().split(/\s+/).filter(Boolean);
  const letters = bits.slice(0, 2).map((bit) => bit[0]?.toUpperCase() ?? '');
  return letters.join('') || '?';
}

export function creditDetail(packName: string, credits: number | null): string {
  if (credits == null) return packName;
  const noun = credits === 1 ? 'credit' : 'credits';
  return `${packName} · ${credits} ${noun} left`;
}

export function money(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

export function countLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
