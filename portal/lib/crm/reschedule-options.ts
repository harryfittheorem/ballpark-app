import { assertUUID, localSQL } from './local';
import { zonedWallTimeToUtc } from '../assistant/zonedTime';
import type { CalendarSnapshot, LeadCalendar, RescheduleOptions } from './calendar-types';
import type { CRMContext } from './http';

/**
 * Every start the calendar's hours could produce on a date. This is deliberately
 * a superset (all weekly and dated windows); `crm_calendar_hosts` decides which
 * are really free.
 */
export function candidateStarts(calendar: LeadCalendar, date: string): string[] {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const windows = [
    ...calendar.weekly.filter(day => Number(day.day) === weekday),
    ...calendar.exceptions.filter(day => day.date === date),
  ].flatMap(day => day.windows);
  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
  const pad = (value: number) => String(value).padStart(2, '0');
  const starts = new Set<string>();
  const duration = Number(calendar.duration);
  if (!(duration > 0)) return [];
  for (const window of windows) {
    for (let at = minutes(window.start); at + duration <= minutes(window.end); at += duration) {
      starts.add(zonedWallTimeToUtc(date, `${pad(Math.floor(at / 60))}:${pad(at % 60)}`, calendar.timezone).toISOString());
    }
  }
  return [...starts].sort();
}

/**
 * Times an existing appointment can move to. The reschedule save asks
 * `crm_calendar_hosts` with the appointment's own booking excluded, so this does
 * too; the public lookup cannot, because it counts that booking as a conflict.
 */
export async function rescheduleOptions(
  ctx: CRMContext, location: string, appointmentId: string, date: string,
): Promise<RescheduleOptions> {
  const id = assertUUID(appointmentId);
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Choose a valid date.');

  // The snapshot enforces the same location access the save does.
  let snapshot: CalendarSnapshot;
  if (ctx.preview) {
    snapshot = await localSQL(`SELECT crm_calendar_snapshot('${location}');`, ctx) as CalendarSnapshot;
  } else {
    if (!ctx.client) throw new Error('Calendar storage is unavailable. Please retry.');
    const { data, error } = await ctx.client.rpc('crm_calendar_snapshot', { p_location: location });
    if (error) throw new Error(error.message);
    snapshot = data as CalendarSnapshot;
  }
  const appointment = snapshot.appointments.find(item => item.id === id);
  const calendar = appointment && snapshot.calendars.find(item => item.id === appointment.calendar_id);
  if (!appointment || !calendar) throw new Error('This appointment was not found at this location.');

  const options: RescheduleOptions = { timezone: calendar.timezone, calendar_name: calendar.name, slots: [] };
  if (!date) return options;
  if (appointment.status !== 'confirmed' || Date.parse(appointment.starts_at) <= Date.now()) {
    throw new Error('Only upcoming confirmed appointments can change');
  }
  if (!calendar.active) throw new Error('This calendar is turned off. Turn it on to move its appointments.');

  const candidates = candidateStarts(calendar, date)
    .filter(start => Date.parse(start) !== Date.parse(appointment.starts_at));
  if (!candidates.length) return options;

  let free: string[] = [];
  if (ctx.preview) {
    const booking = assertUUID(await localSQL(`SELECT to_json(booking_id) FROM crm_lead_appointments WHERE id='${id}';`) as string);
    const list = candidates.map(start => `'${start}'::timestamptz`).join(',');
    const open = await localSQL(`SELECT COALESCE(jsonb_agg(extract(epoch FROM s)*1000 ORDER BY s),'[]')
      FROM unnest(ARRAY[${list}]) s
      WHERE EXISTS(SELECT 1 FROM crm_calendar_hosts('${assertUUID(calendar.id)}',s,'${booking}'));`) as number[];
    free = open.map(ms => new Date(Number(ms)).toISOString());
  } else {
    const { createServiceClient } = await import('../supabase/serviceClient');
    const service = createServiceClient();
    const { data: own, error: ownError } = await service.from('crm_lead_appointments')
      .select('booking_id').eq('id', id).eq('calendar_id', calendar.id).maybeSingle();
    if (ownError || !own?.booking_id) throw new Error('Could not load times. Please retry.');
    for (let from = 0; from < candidates.length; from += 12) {
      const batch = candidates.slice(from, from + 12);
      const results = await Promise.all(batch.map(start => service.rpc('crm_calendar_hosts', {
        p_calendar: calendar.id, p_start: start, p_exclude: own.booking_id,
      })));
      results.forEach((result, index) => {
        // A failed check must not read as a taken time.
        if (result.error) throw new Error('Could not load times. Please retry.');
        if (Array.isArray(result.data) && result.data.length) free.push(batch[index]);
      });
    }
  }
  options.slots = free.map(start => ({
    starts_at: start,
    ends_at: new Date(Date.parse(start) + calendar.duration * 60000).toISOString(),
  }));
  return options;
}
