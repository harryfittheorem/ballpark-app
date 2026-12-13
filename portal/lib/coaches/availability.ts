export const AVAILABILITY_DAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export type AvailabilityWindow = {
  day_of_week: number;
  start_time: string;
  end_time: string;
};

export type DaySchedule = {
  day: number;
  windows: Array<{ start: string; end: string }>;
};

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/;

export function normalizeHHMM(value: string): string {
  const match = value.trim().match(TIME_RE);
  if (!match) return '';
  return `${match[1]}:${match[2]}`;
}

export function rowsToDaySchedules(rows: AvailabilityWindow[]): DaySchedule[] {
  const byDay = new Map<number, Array<{ start: string; end: string }>>();
  for (let day = 0; day < 7; day++) byDay.set(day, []);
  for (const row of rows) {
    if (!Number.isInteger(row.day_of_week) || row.day_of_week < 0 || row.day_of_week > 6) continue;
    const start = normalizeHHMM(row.start_time);
    const end = normalizeHHMM(row.end_time);
    if (!start || !end) continue;
    byDay.get(row.day_of_week)!.push({ start, end });
  }
  return Array.from({ length: 7 }, (_, day) => ({
    day,
    windows: (byDay.get(day) ?? []).sort((a, b) => a.start.localeCompare(b.start)),
  }));
}

export function daySchedulesToWindows(days: DaySchedule[]): AvailabilityWindow[] {
  const out: AvailabilityWindow[] = [];
  for (const d of days) {
    for (const w of d.windows) {
      out.push({
        day_of_week: d.day,
        start_time: `${normalizeHHMM(w.start)}:00`,
        end_time: `${normalizeHHMM(w.end)}:00`,
      });
    }
  }
  return out;
}

export function validateAvailabilityWindows(windows: AvailabilityWindow[]): string | null {
  const byDay = new Map<number, Array<{ start: string; end: string }>>();
  for (const row of windows) {
    if (!Number.isInteger(row.day_of_week) || row.day_of_week < 0 || row.day_of_week > 6) {
      return 'Invalid day of week.';
    }
    const start = normalizeHHMM(row.start_time);
    const end = normalizeHHMM(row.end_time);
    if (!start || !end) {
      return `${AVAILABILITY_DAYS[row.day_of_week]}: enter valid start and end times.`;
    }
    if (end <= start) {
      return `${AVAILABILITY_DAYS[row.day_of_week]}: end time must be after start time.`;
    }
    const list = byDay.get(row.day_of_week) ?? [];
    list.push({ start, end });
    byDay.set(row.day_of_week, list);
  }
  for (const [day, list] of byDay.entries()) {
    list.sort((a, b) => a.start.localeCompare(b.start));
    for (let i = 1; i < list.length; i++) {
      if (list[i].start < list[i - 1].end) {
        return `${AVAILABILITY_DAYS[day]}: time windows cannot overlap.`;
      }
    }
  }
  return null;
}
