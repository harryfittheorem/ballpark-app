import { createHash, createHmac } from 'node:crypto';
import { assertUUID, literal, localSQL, previewReady } from './local';
import { localSigner } from './provider';
import type { CRMContext } from './http';
import { livePublicBooking, throttlePublicBooking, type PublicBookingClient } from './public-booking';

const noStore = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
function enabled() {
  if (!previewReady()) throw new Error('Lead calendars are available only in isolated development staging.');
}
function errorResponse(error: unknown) {
  const raw = error instanceof Error ? error.message : 'Calendar request failed';
  const message = raw.includes('ERROR:') ? raw.split('ERROR:')[1].split('\n')[0].trim()
    : raw.startsWith('Command failed:') ? 'Calendar storage is unavailable. Please retry.' : raw;
  // Do not expose SQL text, tokens, request bodies or internal PostgreSQL detail.
  return Response.json({ error: message.slice(0, 240) }, {
    status: /authorized|permission|sign-in/i.test(message) ? 403 : 409, headers: noStore,
  });
}
async function body(request: Request) {
  if (!request.headers.get('content-type')?.includes('application/json')) throw new Error('JSON required');
  if (Number(request.headers.get('content-length') || 0) > 32000) throw new Error('Request too large');
  const text = await request.text();
  if (text.length > 32000) throw new Error('Request too large');
  return JSON.parse(text);
}
export function calendarHandlers(resolve: (r: Request) => Promise<CRMContext>) {
  async function handle(request: Request, write: boolean) {
    try {
      enabled();
      const ctx = await resolve(request);
      if (!ctx.preview) throw new Error('Use isolated staging for lead calendars.');
      const location = new URL(request.url).searchParams.get('location_id') || ctx.locations[0]?.id;
      if (!ctx.locations.some(l => l.id === location)) throw new Error('Location not authorized');
      const loc = assertUUID(location);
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
        } else throw new Error('Unknown calendar action');
      }
      const snapshot = await localSQL(`SELECT ${query};`, ctx);
      return Response.json({ snapshot: { ...snapshot, viewer_id: ctx.userId } }, { headers: noStore });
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

/** Rehearsal keeps the local socket. Everywhere else uses Supabase and fails closed. */
export async function publicCalendar(request: Request) {
  try {
    if (previewReady()) return await publicCalendarRehearsal(request);
    const { createServiceClient } = await import('../supabase/serviceClient');
    const supabase = createServiceClient();
    const client: PublicBookingClient = {
      async rpc(name, args) {
        const result = await supabase.rpc(name, args);
        return { data: result.data, error: result.error ? { message: result.error.message, code: result.error.code } : null };
      },
    };
    return await livePublicBooking(request, client);
  } catch (error) { return errorResponse(error); }
}
