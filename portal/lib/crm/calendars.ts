import { createHash, createHmac } from 'node:crypto';
import { assertUUID, literal, localSQL, previewReady } from './local';
import { localSigner } from './provider';
import type { CRMContext } from './http';

const noStore = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
function enabled() {
  if (!previewReady()) throw new Error('Lead calendars are available only in isolated development staging.');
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
          } else throw new Error('Unknown calendar action');
        }
        const snapshot = await localSQL(`SELECT ${query};`, ctx);
        return Response.json({ snapshot: { ...snapshot, viewer_id: ctx.userId } }, { headers: noStore });
      }
      const snapshot = await liveSnapshot(ctx, loc, request, write);
      return Response.json({ snapshot: { ...(snapshot ?? {}), viewer_id: ctx.userId } }, { headers: noStore });
    } catch (error) { return errorResponse(error); }
  }
  return { GET: (r: Request) => handle(r, false), POST: (r: Request) => handle(r, true) };
}

// Transport flood guard, not a scheduling policy. Restart resets this bounded
// process-local guard; no claim of distributed public production protection.
const attempts = new Map<string, { count: number; until: number }>();
function throttle(request: Request) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0] || 'unknown';
  const hash = createHash('sha256').update(ip).digest('hex');
  const now = Date.now();
  for (const [key, value] of attempts) if (value.until < now) attempts.delete(key);
  const previous = attempts.get(hash);
  if ((previous?.count || 0) >= 90 || attempts.size > 5000) throw new Error('Too many requests. Try again in a minute.');
  attempts.set(hash, { count: (previous?.count || 0) + 1, until: previous?.until || now + 60000 });
}
export async function publicCalendar(request: Request) {
  try {
    enabled(); throttle(request);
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
  } catch (error) { return errorResponse(error); }
}
