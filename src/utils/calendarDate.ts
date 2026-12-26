export const WEEKDAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export function formatIsoDate(year: number, monthIndex: number, day: number): string {
  const y = String(year).padStart(4, '0');
  const m = String(monthIndex + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayIsoDate(now: Date = new Date()): string {
  return formatIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
}

export function parseIsoDate(iso: string): { year: number; monthIndex: number; day: number } | null {
  const trimmed = iso.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const [y, m, d] = trimmed.split('-').map((part) => Number.parseInt(part, 10));
  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    return null;
  }
  return { year: y, monthIndex: m - 1, day: d };
}

export function addDaysIso(baseIso: string, deltaDays: number): string {
  const parsed = parseIsoDate(baseIso);
  if (!parsed) return baseIso;
  const dt = new Date(Date.UTC(parsed.year, parsed.monthIndex, parsed.day + deltaDays));
  return formatIsoDate(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
}

export function formatDisplayDate(iso: string): string | null {
  const parsed = parseIsoDate(iso);
  if (!parsed) return null;
  const dt = new Date(Date.UTC(parsed.year, parsed.monthIndex, parsed.day));
  const weekday = SHORT_WEEKDAYS[dt.getUTCDay()];
  const month = SHORT_MONTHS[parsed.monthIndex];
  return `${weekday}, ${month} ${parsed.day}, ${parsed.year}`;
}

export interface CalendarCell {
  iso: string | null;
  day: number | null;
}

/**
 * Returns 6 rows of 7 cells (or 5 rows when month fits cleanly) for the given
 * year + 0-based monthIndex, starting on Sunday.
 */
export function buildMonthGrid(year: number, monthIndex: number): CalendarCell[] {
  const firstWeekday = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const cells: CalendarCell[] = [];

  for (let i = 0; i < firstWeekday; i++) {
    cells.push({ iso: null, day: null });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({ iso: formatIsoDate(year, monthIndex, day), day });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ iso: null, day: null });
  }
  return cells;
}
