import { createHash, createHmac, randomBytes } from 'node:crypto';
import { assertUUID, literal, localSQL, previewReady } from './local';
import { localSigner } from './provider';
import type { CRMContext } from './http';
import { BookingClosedError, bookingSigningKey, livePublicBooking, publicBookingEnabled, throttlePublicBooking, type PublicBookingClient } from './public-booking';

const noStore = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
function enabled() {
  if (!previewReady()) throw new Error('Online booking is not open yet.');
}
function setupError(error: { code?: string; message?: string } | null): Error | null {
  if (!error) return null;
  const code = error.code || '';
  const message = error.message || '';
  if (code === 'PGRST202' || message.includes('PGRST202') || /could not find the function/i.test(message)) {
    return new Error('Lead calendars are not set up yet.');
  }
  return new Error(message || 'Calendar request failed');
}
function plainCalendarMessage(raw: string): string {
  const extracted = raw.includes('ERROR:') ? raw.split('ERROR:')[1].split('\n')[0].trim()
    : raw.startsWith('Command failed:') ? 'Calendar storage is unavailable. Please retry.' : raw.trim();
  if (/not set up yet/i.test(extracted)) return 'Lead calendars are not set up yet.';
  if (/online booking is not open yet/i.test(extracted)) return 'Online booking is not open yet.';
  if (/location not authorized|permission denied/i.test(extracted)) return 'You do not have access to calendars at this location.';
  if (/manager permission/i.test(extracted)) return 'You do not have permission to change calendars at this location.';
  if (/sqlstate|syntax error|relation |column |null value|duplicate key|pgrst|violates|schema cache|could not find the function/i.test(extracted)
    || extracted.includes('\n') || extracted.length > 180) {
    return 'Calendar request failed. Please retry.';
  }
  return extracted.slice(0, 240);
}
function errorResponse(error: unknown) {
  const raw = error instanceof Error ? error.message : 'Calendar request failed';
  const message = plainCalendarMessage(raw);
  // Do not expose SQL text, tokens, request bodies or internal PostgreSQL detail.
  return Response.json({ error: message }, {
    status: /authorized|permission|sign-in|do not have access/i.test(message) ? 403 : 409, headers: noStore,
  });
}
async function body(request: Request) {
  if (!request.headers.get('content-type')?.includes('application/json')) throw new Error('JSON required');
  if (Number(request.headers.get('content-length') || 0) > 32000) throw new Error('Request too large');
  const text = await request.text();
  if (text.length > 32000) throw new Error('Request too large');
  return JSON.parse(text);
}
async function liveSnapshot(ctx: CRMContext, loc: string, request: Request, write: boolean) {
  if (!ctx.client) throw new Error('Calendar storage is unavailable. Please retry.');
  let name = 'crm_calendar_snapshot';
  let args: Record<string, unknown> = { p_location: loc };
  if (write) {
    const { command } = await body(request);
    if (command?.kind === 'save') {
      name = 'crm_calendar_save';
      args = { p_location: loc, p_data: command.calendar };
    } else if (command?.kind === 'reschedule') {
      name = 'crm_calendar_reschedule';
      args = { p_location: loc, p_id: assertUUID(command.id), p_start: command.starts_at, p_key: assertUUID(command.key) };
    } else if (command?.kind === 'cancel' || command?.kind === 'outcome') {
      name = 'crm_calendar_outcome';
      args = { p_location: loc, p_id: assertUUID(command.id), p_status: command.kind === 'cancel' ? 'cancelled' : command.status };
    } else if (command?.kind === 'cancel_booking') {
      // thread.booking.id is a booking ID, not appointment ID; look up appointment first.
      const bookingId = assertUUID(command.booking_id);
      const { data: apptRow, error: apptErr } = await ctx.client
        .from('crm_lead_appointments').select('id').eq('booking_id', bookingId).maybeSingle();
      if (apptErr) throw new Error(apptErr.message || 'Appointment lookup failed.');
      if (!apptRow) throw new Error('Appointment not found for this booking.');
      name = 'crm_calendar_outcome';
      args = { p_location: loc, p_id: apptRow.id as string, p_status: 'cancelled' };
    } else if (command?.kind === 'save_appointment_note') {
      const bookingId = assertUUID(command.booking_id);
      const note = typeof command.note === 'string' ? command.note.slice(0, 2000) : '';
      const { error: noteErr } = await ctx.client.from('crm_lead_appointments')
        .update({ note }).eq('booking_id', bookingId);
      if (noteErr) throw new Error(noteErr.message || 'Note save failed.');
      return await ctx.client.rpc('crm_calendar_snapshot', { p_location: loc })
        .then(r => { const s = setupError(r.error); if (s) throw s; return r.data; });
    } else throw new Error('Unknown calendar action');
  }
  const { data, error } = await ctx.client.rpc(name, args);
  const setup = setupError(error);
  if (setup) throw setup;
  return data;
}

export function calendarHandlers(resolve: (r: Request) => Promise<CRMContext>) {
  async function handle(request: Request, write: boolean) {
    try {
      const ctx = await resolve(request);
      const location = new URL(request.url).searchParams.get('location_id') || ctx.locations[0]?.id;
      if (!ctx.locations.some(l => l.id === location)) throw new Error('Location not authorized');
      const loc = assertUUID(location);
      const url = new URL(request.url);
      const slugParam = url.searchParams.get('slug') || '';
      const dateParam = url.searchParams.get('date') || '';
      const bookingIdParam = url.searchParams.get('booking_id') || '';
      if (!write && bookingIdParam) {
        const bookingId = assertUUID(bookingIdParam);
        if (ctx.preview) {
          enabled();
          const appt = await localSQL(`SELECT note FROM crm_lead_appointments WHERE booking_id = '${bookingId}'::uuid LIMIT 1;`, ctx);
          return Response.json({ note: (appt as { note?: string } | null)?.note ?? '' }, { headers: noStore });
        }
        if (!ctx.client) throw new Error('Calendar storage is unavailable. Please retry.');
        const { data: appt, error: apptErr } = await ctx.client
          .from('crm_lead_appointments').select('note').eq('booking_id', bookingId).maybeSingle();
        if (apptErr) throw new Error(apptErr.message || 'Appointment note lookup failed.');
        return Response.json({ note: (appt as { note?: string } | null)?.note ?? '' }, { headers: noStore });
      }
      if (!write && slugParam && dateParam) {
        if (!/^[a-z0-9][a-z0-9-]{2,99}$/.test(slugParam) || !/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
          throw new Error('Calendar slug and date required');
        }
        if (ctx.preview) {
          enabled();
          const calendar = await localSQL(`SELECT crm_calendar_public(${literal(slugParam)}#>>'{}',(${literal(dateParam)}#>>'{}')::date);`);
          return Response.json({ calendar }, { headers: noStore });
        }
        const { createServiceClient } = await import('../supabase/serviceClient');
        const { data, error } = await createServiceClient().rpc('crm_calendar_public', { p_slug: slugParam, p_date: dateParam });
        const setup = setupError(error);
        if (setup) throw setup;
        return Response.json({ calendar: data }, { headers: noStore });
      }
      if (ctx.preview) {
        enabled();
        let query = `crm_calendar_snapshot('${loc}')`;
        if (write) {
          const { command } = await body(request);
          if (command?.kind === 'save') query = `crm_calendar_save('${loc}',${literal(command.calendar)})`;
          else if (command?.kind === 'reschedule') {
            query = `crm_calendar_reschedule('${loc}','${assertUUID(command.id)}',
              (${literal(command.starts_at)}#>>'{}')::timestamptz,'${assertUUID(command.key)}')`;
          }
          else if (['cancel', 'outcome'].includes(command?.kind)) {
            const id = assertUUID(command.id);
            query = `crm_calendar_outcome('${loc}','${id}',${literal(command.kind === 'cancel' ? 'cancelled' : command.status)}#>>'{}')`;
          } else if (command?.kind === 'cancel_booking') {
            const bookingId = assertUUID(command.booking_id);
            const apptRow = await localSQL(`SELECT id FROM crm_lead_appointments WHERE booking_id = '${bookingId}'::uuid LIMIT 1;`, ctx);
            if (!apptRow?.id) throw new Error('Appointment not found for this booking.');
            query = `crm_calendar_outcome('${loc}','${apptRow.id as string}',${literal('cancelled')}#>>'{}')`;
          } else if (command?.kind === 'save_appointment_note') {
            const bookingId = assertUUID(command.booking_id);
            const note = typeof command.note === 'string' ? command.note.slice(0, 2000) : '';
            await localSQL(`UPDATE crm_lead_appointments SET note = ${literal(note)}#>>'{}'  WHERE booking_id = '${bookingId}'::uuid;`, ctx);
          } else if (command?.kind === 'book') {
            const slug = String(command.slug || '');
            if (!/^[a-z0-9][a-z0-9-]{2,99}$/.test(slug)) throw new Error('Calendar slug required');
            const key = assertUUID(command.key);
            const token = randomBytes(32).toString('base64url');
            const hash = createHash('sha256').update(token).digest('hex');
            const cmd = { kind: 'book', key, starts_at: command.starts_at, adult_name: command.adult_name, athlete_name: command.athlete_name, age: command.age, phone: command.phone, email: command.email };
            const appointment = await localSQL(`SELECT crm_lead_execute(${literal(slug)}#>>'{}',${literal(cmd)},'${hash}');`);
            return Response.json({ appointment }, { headers: noStore });
          } else throw new Error('Unknown calendar action');
        }
        const snapshot = await localSQL(`SELECT ${query};`, ctx);
        return Response.json({ snapshot: { ...snapshot, viewer_id: ctx.userId } }, { headers: noStore });
      }
      if (write) {
        const cloned = request.clone();
        const payload = await body(cloned);
        if (payload?.command?.kind === 'book') {
          const command = payload.command;
          const slug = String(command.slug || '');
          if (!/^[a-z0-9][a-z0-9-]{2,99}$/.test(slug)) throw new Error('Calendar slug required');
          const key = assertUUID(command.key);
          const token = randomBytes(32).toString('base64url');
          const hash = createHash('sha256').update(token).digest('hex');
          const cmd = { kind: 'book', key, starts_at: command.starts_at, adult_name: command.adult_name, athlete_name: command.athlete_name, age: command.age, phone: command.phone, email: command.email };
          const { createServiceClient } = await import('../supabase/serviceClient');
          const { data, error } = await createServiceClient().rpc('crm_lead_execute', { p_slug: slug, p_cmd: cmd, p_hash: hash });
          const setup = setupError(error);
          if (setup) throw setup;
          return Response.json({ appointment: data }, { headers: noStore });
        }
      }
      const snapshot = await liveSnapshot(ctx, loc, request, write);
      return Response.json({ snapshot: { ...(snapshot ?? {}), viewer_id: ctx.userId } }, { headers: noStore });
    } catch (error) { return errorResponse(error); }
  }
  return { GET: (r: Request) => handle(r, false), POST: (r: Request) => handle(r, true) };
}

async function publicCalendarRehearsal(request: Request) {
  enabled();
  throttlePublicBooking(request);
  if (request.method === 'GET') {
      const url = new URL(request.url), slug = url.searchParams.get('slug') || '', date = url.searchParams.get('date') || '';
      if (!/^[a-z0-9][a-z0-9-]{2,99}$/.test(slug) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Calendar slug and date required');
      const calendar = await localSQL(`SELECT crm_calendar_public(${literal(slug)}#>>'{}',(${literal(date)}#>>'{}')::date);`);
      return Response.json({ calendar }, { headers: noStore });
    }
    if (request.headers.get('origin') && request.headers.get('origin') !== new URL(request.url).origin) {
      // Proxy host may differ from Request.url; require the trusted forwarded host.
      const origin = new URL(request.headers.get('origin')!);
      if (origin.host !== request.headers.get('x-forwarded-host')) throw new Error('Cross-origin action denied');
    }
    const input = await body(request);
    if (typeof input.company_website === 'string' ? input.company_website.trim() !== '' : Boolean(input.company_website)) {
      throw new Error('Booking could not be completed.');
    }
    if (!/^[a-z0-9][a-z0-9-]{2,99}$/.test(input.slug || '')) throw new Error('Calendar slug required');
    if (!['book', 'manage', 'cancel', 'reschedule'].includes(input.kind)) throw new Error('Unknown appointment action');
    if (input.kind !== 'manage') assertUUID(input.key);
    const token = input.kind === 'book'
      ? createHmac('sha256', await localSigner()).update(`lead-booking:v1:${input.slug}:${input.key}`).digest('base64url')
      : input.token;
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('Management link invalid');
    const hash = createHash('sha256').update(token).digest('hex');
    const command = Object.fromEntries(Object.entries(input).filter(([key]) =>
      ['kind', 'key', 'starts_at', 'adult_name', 'athlete_name', 'age', 'email', 'phone'].includes(key)));
    const appointment = await localSQL(`SELECT crm_lead_execute(${literal(input.slug)}#>>'{}',${literal(command)},'${hash}');`);
    return Response.json({ appointment, ...(input.kind === 'book' ? { token } : {}) }, { headers: noStore });
}

/** Rehearsal keeps the local socket. Live booking links use Supabase whenever enabled. */
export async function publicCalendar(request: Request) {
  try {
    const forcePreview = new URL(request.url).searchParams.get('preview') === '1';
    if (previewReady() && (forcePreview || !publicBookingEnabled())) {
      return await publicCalendarRehearsal(request);
    }
    // Fail closed before constructing a service client, so a missing flag or
    // signing key never requires live credentials.
    if (!publicBookingEnabled()) throw new BookingClosedError('Online booking is not open yet.');
    bookingSigningKey();
    const { createServiceClient } = await import('../supabase/serviceClient');
    const supabase = createServiceClient();
    const client: PublicBookingClient = {
      async rpc(name, args) {
        const result = await supabase.rpc(name, args);
        return { data: result.data, error: result.error ? { message: result.error.message, code: result.error.code } : null };
      },
    };
    return await livePublicBooking(request, client);
  } catch (error) {
    if (error instanceof BookingClosedError) {
      return Response.json({ error: error.message.slice(0, 240) }, { status: 503, headers: noStore });
    }
    return errorResponse(error);
  }
}
