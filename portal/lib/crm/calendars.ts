import { createHash, createHmac, randomBytes } from 'node:crypto';
import { assertUUID, literal, localSQL, previewReady } from './local';
import { localSigner } from './provider';
import { rescheduleOptions } from './reschedule-options';
import type { CRMContext } from './http';
import type { BookingAppointmentDetail } from './calendar-types';
import { BookingClosedError, bookingSigningKey, livePublicBooking, publicBookingEnabled, throttlePublicBooking, type PublicBookingClient } from './public-booking';

const noStore = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
const BOOKING_OUTCOMES = new Set(['confirmed', 'completed', 'no_show', 'cancelled']);

function authorizedLocationIds(ctx: CRMContext): string[] {
  return [...new Set(ctx.locations.map(l => assertUUID(l.id)))];
}

function buildStaffBookCommand(command: Record<string, unknown>) {
  const slug = String(command.slug || '');
  if (!/^[a-z0-9][a-z0-9-]{2,99}$/.test(slug)) throw new Error('Calendar slug required');
  const key = assertUUID(typeof command.key === 'string' ? command.key : '');
  const threadId = command.thread_id != null && command.thread_id !== ''
    ? assertUUID(typeof command.thread_id === 'string' ? command.thread_id : '')
    : undefined;
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  const cmd = {
    kind: 'book',
    key,
    starts_at: command.starts_at,
    adult_name: command.adult_name,
    athlete_name: command.athlete_name,
    age: command.age,
    phone: command.phone,
    email: command.email,
    ...(threadId ? { thread_id: threadId } : {}),
  };
  return { slug, hash, cmd };
}

function durationFromRange(startsAt: string | null | undefined, endsAt: string | null | undefined): number | null {
  if (!startsAt || !endsAt) return null;
  const ms = Date.parse(endsAt) - Date.parse(startsAt);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return Math.max(1, Math.round(ms / 60000));
}

function trimOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function positiveIntOrNull(value: unknown): number | null {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
}

async function fetchPreviewBookingDetail(ctx: CRMContext, bookingId: string): Promise<BookingAppointmentDetail | null> {
  const tenantId = assertUUID(ctx.tenantId);
  const locIds = authorizedLocationIds(ctx);
  if (!locIds.length) return null;
  const locArray = locIds.map(id => `'${id}'::uuid`).join(',');
  const detail = await localSQL(`
    SELECT jsonb_build_object(
      'booking_id', b.id,
      'appointment_id', a.id,
      'calendar_id', cal.id,
      'calendar_name', COALESCE(NULLIF(btrim(cal.data->>'name'), ''), NULLIF(btrim(a.calendar_snapshot->>'name'), '')),
      'calendar_kind', COALESCE(NULLIF(btrim(cal.data->>'kind'), ''), NULLIF(btrim(a.calendar_snapshot->>'kind'), '')),
      'service_name', NULLIF(btrim(st.name), ''),
      'host_name', NULLIF(btrim(COALESCE(co.first_name, '') || ' ' || COALESCE(co.last_name, '')), ''),
      'starts_at', b.scheduled_start,
      'ends_at', b.scheduled_end,
      'duration_minutes', COALESCE(
        NULLIF((cal.data->>'duration')::int, 0),
        NULLIF((a.calendar_snapshot->>'duration')::int, 0),
        CASE WHEN b.scheduled_start IS NOT NULL AND b.scheduled_end IS NOT NULL
          THEN GREATEST(1, ROUND(EXTRACT(EPOCH FROM (b.scheduled_end - b.scheduled_start)) / 60.0)::int)
          ELSE NULL END,
        st.duration_minutes
      ),
      'cage', COALESCE(NULLIF(btrim(b.cage_number), ''), NULLIF(btrim(cal.data->>'cage'), ''), NULLIF(btrim(a.calendar_snapshot->>'cage'), '')),
      'location_name', NULLIF(btrim(l.name), ''),
      'status', b.status,
      'note', COALESCE(NULLIF(to_jsonb(a)->>'note', ''), b.notes, '')
    )
    FROM bookings b
    LEFT JOIN crm_lead_appointments a ON a.booking_id = b.id
    LEFT JOIN crm_lead_calendars cal ON cal.id = a.calendar_id AND cal.tenant_id = b.tenant_id
    LEFT JOIN coaches co ON co.id = b.coach_id AND co.tenant_id = b.tenant_id
    LEFT JOIN session_types st ON st.id = b.session_type_id AND st.tenant_id = b.tenant_id
    LEFT JOIN locations l ON l.id = b.location_id AND l.tenant_id = b.tenant_id
    WHERE b.id = '${bookingId}'::uuid
      AND b.tenant_id = '${tenantId}'::uuid
      AND b.location_id = ANY(ARRAY[${locArray}])
    LIMIT 1;
  `);
  return (detail as BookingAppointmentDetail | null) ?? null;
}

async function fetchLiveBookingDetail(ctx: CRMContext, bookingId: string): Promise<BookingAppointmentDetail | null> {
  const tenantId = assertUUID(ctx.tenantId);
  const locIds = authorizedLocationIds(ctx);
  if (!locIds.length) return null;
  const { createServiceClient } = await import('../supabase/serviceClient');
  const service = createServiceClient();
  const { data: booking, error: bookingErr } = await service
    .from('bookings')
    .select('id, location_id, coach_id, session_type_id, scheduled_start, scheduled_end, cage_number, status, notes, lead_appointment_id')
    .eq('id', bookingId)
    .eq('tenant_id', tenantId)
    .in('location_id', locIds)
    .maybeSingle();
  if (bookingErr) throw new Error(bookingErr.message || 'Appointment lookup failed.');
  if (!booking) return null;

  const [apptRes, coachRes, serviceRes, locationRes] = await Promise.all([
    service
      .from('crm_lead_appointments')
      .select('id, calendar_id, calendar_snapshot, note')
      .eq('booking_id', bookingId)
      .maybeSingle(),
    booking.coach_id
      ? service.from('coaches').select('first_name, last_name').eq('id', booking.coach_id).eq('tenant_id', tenantId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    booking.session_type_id
      ? service.from('session_types').select('name, duration_minutes').eq('id', booking.session_type_id).eq('tenant_id', tenantId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    booking.location_id
      ? service.from('locations').select('name').eq('id', booking.location_id).eq('tenant_id', tenantId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  let appt = apptRes.data as { id: string; calendar_id: string | null; calendar_snapshot?: Record<string, unknown> | null; note?: string | null } | null;
  if (apptRes.error && /column .*note.* does not exist/i.test(apptRes.error.message || '')) {
    const fallback = await service
      .from('crm_lead_appointments')
      .select('id, calendar_id, calendar_snapshot')
      .eq('booking_id', bookingId)
      .maybeSingle();
    if (fallback.error) throw new Error(fallback.error.message || 'Appointment lookup failed.');
    appt = fallback.data as { id: string; calendar_id: string | null; calendar_snapshot?: Record<string, unknown> | null; note?: string | null } | null;
  } else if (apptRes.error) {
    throw new Error(apptRes.error.message || 'Appointment lookup failed.');
  }

  let calData: Record<string, unknown> | null = null;
  let calendarId: string | null = appt?.calendar_id ?? null;
  if (calendarId) {
    const { data: cal } = await service
      .from('crm_lead_calendars')
      .select('id, data')
      .eq('id', calendarId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (cal) {
      calendarId = cal.id as string;
      calData = (cal.data as Record<string, unknown>) || null;
    }
  }

  const snap = (appt?.calendar_snapshot && typeof appt.calendar_snapshot === 'object')
    ? appt.calendar_snapshot as Record<string, unknown>
    : null;
  const coach = coachRes.data as { first_name?: string | null; last_name?: string | null } | null;
  const hostName = trimOrNull(`${coach?.first_name || ''} ${coach?.last_name || ''}`);
  const st = serviceRes.data as { name?: string | null; duration_minutes?: number | null } | null;
  const locRow = locationRes.data as { name?: string | null } | null;

  return {
    booking_id: booking.id as string,
    appointment_id: appt?.id ?? null,
    calendar_id: calendarId,
    calendar_name: trimOrNull(calData?.name) ?? trimOrNull(snap?.name),
    calendar_kind: trimOrNull(calData?.kind) ?? trimOrNull(snap?.kind),
    service_name: trimOrNull(st?.name),
    host_name: hostName,
    starts_at: (booking.scheduled_start as string | null) ?? null,
    ends_at: (booking.scheduled_end as string | null) ?? null,
    duration_minutes:
      positiveIntOrNull(calData?.duration) ??
      positiveIntOrNull(snap?.duration) ??
      durationFromRange(booking.scheduled_start as string | null, booking.scheduled_end as string | null) ??
      positiveIntOrNull(st?.duration_minutes),
    cage: trimOrNull(booking.cage_number) ?? trimOrNull(calData?.cage) ?? trimOrNull(snap?.cage),
    location_name: trimOrNull(locRow?.name),
    status: trimOrNull(booking.status),
    note: typeof appt?.note === 'string' && appt.note ? appt.note : (typeof booking.notes === 'string' ? booking.notes : ''),
  };
}

async function fetchPreviewThreadAppointments(ctx: CRMContext, threadIds: string[]): Promise<BookingAppointmentDetail[]> {
  const tenantId = assertUUID(ctx.tenantId);
  const locIds = authorizedLocationIds(ctx);
  if (!locIds.length || !threadIds.length) return [];
  const locArray = locIds.map(id => `'${id}'::uuid`).join(',');
  const threadArray = threadIds.map(id => `'${assertUUID(id)}'::uuid`).join(',');
  const rows = await localSQL(`
    SELECT COALESCE(jsonb_agg(item ORDER BY item->>'starts_at' DESC), '[]'::jsonb)
    FROM (
      SELECT jsonb_build_object(
        'booking_id', b.id,
        'appointment_id', a.id,
        'calendar_id', cal.id,
        'calendar_name', COALESCE(NULLIF(btrim(cal.data->>'name'), ''), NULLIF(btrim(a.calendar_snapshot->>'name'), '')),
        'calendar_kind', COALESCE(NULLIF(btrim(cal.data->>'kind'), ''), NULLIF(btrim(a.calendar_snapshot->>'kind'), '')),
        'service_name', NULLIF(btrim(st.name), ''),
        'host_name', NULLIF(btrim(COALESCE(co.first_name, '') || ' ' || COALESCE(co.last_name, '')), ''),
        'starts_at', b.scheduled_start,
        'ends_at', b.scheduled_end,
        'duration_minutes', COALESCE(
          NULLIF((cal.data->>'duration')::int, 0),
          NULLIF((a.calendar_snapshot->>'duration')::int, 0),
          CASE WHEN b.scheduled_start IS NOT NULL AND b.scheduled_end IS NOT NULL
            THEN GREATEST(1, ROUND(EXTRACT(EPOCH FROM (b.scheduled_end - b.scheduled_start)) / 60.0)::int)
            ELSE NULL END,
          st.duration_minutes
        ),
        'cage', COALESCE(NULLIF(btrim(b.cage_number), ''), NULLIF(btrim(cal.data->>'cage'), ''), NULLIF(btrim(a.calendar_snapshot->>'cage'), '')),
        'location_name', NULLIF(btrim(l.name), ''),
        'status', b.status,
        'note', COALESCE(NULLIF(to_jsonb(a)->>'note', ''), b.notes, '')
      ) AS item
      FROM bookings b
      LEFT JOIN crm_lead_appointments a ON a.booking_id = b.id
      LEFT JOIN crm_lead_calendars cal ON cal.id = a.calendar_id
      LEFT JOIN coaches co ON co.id = b.coach_id
      LEFT JOIN session_types st ON st.id = b.session_type_id
      LEFT JOIN locations l ON l.id = b.location_id
      WHERE b.tenant_id = '${tenantId}'::uuid
        AND b.location_id = ANY(ARRAY[${locArray}])
        AND (b.crm_prospect_id = ANY(ARRAY[${threadArray}]) OR a.thread_id = ANY(ARRAY[${threadArray}]))
    ) sub;
  `);
  return Array.isArray(rows) ? (rows as BookingAppointmentDetail[]) : [];
}

async function fetchLiveThreadAppointments(ctx: CRMContext, threadIds: string[]): Promise<BookingAppointmentDetail[]> {
  const tenantId = assertUUID(ctx.tenantId);
  const locIds = authorizedLocationIds(ctx);
  if (!locIds.length || !threadIds.length) return [];
  const validThreads = [...new Set(threadIds.slice(0, 25).map(id => assertUUID(id)))];
  const { createServiceClient } = await import('../supabase/serviceClient');
  const service = createServiceClient();

  const [leadRes, directRes] = await Promise.all([
    service
      .from('crm_lead_appointments')
      .select('booking_id')
      .in('thread_id', validThreads),
    service
      .from('bookings')
      .select('id')
      .eq('tenant_id', tenantId)
      .in('location_id', locIds)
      .in('crm_prospect_id', validThreads),
  ]);

  const bookingIds = new Set<string>();
  for (const r of (leadRes.data ?? []) as Array<{ booking_id?: string | null }>) {
    if (r.booking_id) bookingIds.add(r.booking_id);
  }
  for (const r of (directRes.data ?? []) as Array<{ id?: string | null }>) {
    if (r.id) bookingIds.add(r.id);
  }
  if (!bookingIds.size) return [];

  const details = await Promise.all([...bookingIds].map(id => fetchLiveBookingDetail(ctx, id)));
  return details
    .filter((d): d is BookingAppointmentDetail => Boolean(d))
    .sort((a, b) => Date.parse(b.starts_at || '') - Date.parse(a.starts_at || ''));
}

function assertBookingOutcome(status: unknown): 'confirmed' | 'completed' | 'no_show' | 'cancelled' {
  if (typeof status !== 'string' || !BOOKING_OUTCOMES.has(status)) {
    throw new Error('Valid appointment status required.');
  }
  return status as 'confirmed' | 'completed' | 'no_show' | 'cancelled';
}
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
    } else if (command?.kind === 'cancel_booking' || command?.kind === 'booking_outcome') {
      const bookingId = assertUUID(command.booking_id);
      const nextStatus = command.kind === 'cancel_booking' ? 'cancelled' : assertBookingOutcome(command.status);
      const tenantId = assertUUID(ctx.tenantId);
      const locIds = authorizedLocationIds(ctx);
      const { createServiceClient } = await import('../supabase/serviceClient');
      const service = createServiceClient();
      const { data: bookingRow, error: bookingErr } = await service
        .from('bookings')
        .select('id, location_id, status, crm_prospect_id, kid_id')
        .eq('id', bookingId)
        .eq('tenant_id', tenantId)
        .in('location_id', locIds)
        .maybeSingle();
      if (bookingErr) throw new Error(bookingErr.message || 'Appointment lookup failed.');
      if (!bookingRow) throw new Error('Appointment not found for this booking.');
      const { data: apptRow, error: apptErr } = await service
        .from('crm_lead_appointments')
        .select('id, thread_id')
        .eq('booking_id', bookingId)
        .maybeSingle();
      if (apptErr) throw new Error(apptErr.message || 'Appointment lookup failed.');
      if (command.kind === 'cancel_booking' && bookingRow.kid_id && !apptRow) {
        // A member's booking holds a session credit, so it goes through the cancellation rules.
        const byGym = command.cancelled_by === 'gym';
        const { data: cancelled, error: cancelErr } = await ctx.client.rpc(byGym ? 'cancel_booking_by_gym' : 'cancel_booking',
          { p_booking_id: bookingId, ...(byGym ? {} : { p_override: true }) });
        const outcome = cancelled as { ok?: boolean; message?: string } | null;
        if (cancelErr || !outcome?.ok) throw new Error(cancelErr?.message || outcome?.message || 'Cancellation was not confirmed.');
      } else {
        const patch: Record<string, unknown> = { status: nextStatus };
        if (!bookingRow.kid_id) patch.is_guest = true;
        const { error: updateErr } = await service
          .from('bookings')
          .update(patch)
          .eq('id', bookingId)
          .eq('tenant_id', tenantId);
        if (updateErr) throw new Error(updateErr.message || 'Appointment status update failed.');
      }
      const threadId = (apptRow?.thread_id as string | null) ?? (bookingRow.crm_prospect_id as string | null) ?? null;
      if (threadId) {
        const { data: threadRow } = await service
          .from('crm_threads')
          .select('id, data')
          .eq('id', threadId)
          .eq('tenant_id', tenantId)
          .maybeSingle();
        if (threadRow?.data && typeof threadRow.data === 'object') {
          const td = threadRow.data as Record<string, unknown>;
          const tb = td.booking && typeof td.booking === 'object' ? td.booking as Record<string, unknown> : null;
          if (tb && tb.id === bookingId) {
            await service
              .from('crm_threads')
              .update({ data: { ...td, booking: { ...tb, status: nextStatus } } })
              .eq('id', threadId)
              .eq('tenant_id', tenantId);
          }
        }
        await service.from('crm_activity').insert({
          tenant_id: tenantId,
          location_id: bookingRow.location_id as string,
          thread_id: threadId,
          actor: ctx.userId ?? null,
          kind: 'appointment_outcome',
          evidence: {
            booking_id: bookingId,
            appointment_id: (apptRow?.id as string | null) ?? null,
            status: nextStatus,
          },
        }).then(() => undefined, () => undefined);
      }
      return await ctx.client.rpc('crm_calendar_snapshot', { p_location: loc })
        .then(r => { const s = setupError(r.error); if (s) throw s; return r.data; });
    } else if (command?.kind === 'save_appointment_note') {
      const bookingId = assertUUID(command.booking_id);
      const note = typeof command.note === 'string' ? command.note.slice(0, 2000) : '';
      const tenantId = assertUUID(ctx.tenantId);
      const locIds = authorizedLocationIds(ctx);
      const { createServiceClient } = await import('../supabase/serviceClient');
      const service = createServiceClient();
      const { data: bookingRow, error: bookingErr } = await service
        .from('bookings')
        .select('id')
        .eq('id', bookingId)
        .eq('tenant_id', tenantId)
        .in('location_id', locIds)
        .maybeSingle();
      if (bookingErr) throw new Error(bookingErr.message || 'Appointment lookup failed.');
      if (!bookingRow) throw new Error('Appointment not found for this booking.');
      const { data: apptRow } = await service
        .from('crm_lead_appointments')
        .select('id')
        .eq('booking_id', bookingId)
        .maybeSingle();
      if (apptRow?.id) {
        const { error: noteErr } = await service.from('crm_lead_appointments')
          .update({ note }).eq('id', apptRow.id);
        if (noteErr) throw new Error(noteErr.message || 'Note save failed.');
      } else {
        const { error: noteErr } = await service.from('bookings')
          .update({ notes: note }).eq('id', bookingId).eq('tenant_id', tenantId);
        if (noteErr) throw new Error(noteErr.message || 'Note save failed.');
      }
      return await ctx.client.rpc('crm_calendar_snapshot', { p_location: loc })
        .then(r => { const s = setupError(r.error); if (s) throw s; return r.data; });
    } else throw new Error('Unknown calendar action');
  }
  const { data, error } = await ctx.client.rpc(name, args);
  if (
    name === 'crm_calendar_save'
    && error?.message
    && /Existing public links cannot change/i.test(error.message)
    && args.p_data
    && typeof args.p_data === 'object'
  ) {
    const cal = args.p_data as { id?: unknown; slug?: unknown; revision?: unknown };
    const cid = typeof cal.id === 'string' && cal.id ? assertUUID(cal.id) : null;
    const newSlug = typeof cal.slug === 'string' ? cal.slug.trim() : '';
    if (cid && /^[a-z0-9][a-z0-9-]{2,99}$/.test(newSlug)) {
      const { createServiceClient } = await import('../supabase/serviceClient');
      const service = createServiceClient();
      const { data: existing, error: lookupErr } = await service
        .from('crm_lead_calendars')
        .select('slug, data')
        .eq('id', cid)
        .eq('location_id', loc)
        .maybeSingle();
      if (lookupErr) throw new Error('Calendar request failed. Please retry.');
      if (!existing) throw new Error('Calendar not available in this location');
      const existingData = (existing.data && typeof existing.data === 'object' ? existing.data : {}) as { revision?: unknown };
      if (Number(existingData.revision ?? 0) !== Number(cal.revision ?? 0)) {
        throw new Error('Calendar changed. Refresh before editing again.');
      }
      const { data: conflict, error: conflictErr } = await service
        .from('crm_lead_calendars')
        .select('id')
        .eq('slug', newSlug)
        .neq('id', cid)
        .maybeSingle();
      if (conflictErr) throw new Error('Calendar request failed. Please retry.');
      if (conflict) throw new Error('That custom URL is already used by another calendar. Choose a different slug.');
      const { error: slugErr } = await service
        .from('crm_lead_calendars')
        .update({ slug: newSlug })
        .eq('id', cid)
        .eq('location_id', loc);
      if (slugErr) {
        if (/duplicate key|unique/i.test(slugErr.message || '')) {
          throw new Error('That custom URL is already used by another calendar. Choose a different slug.');
        }
        throw new Error('Calendar request failed. Please retry.');
      }
      const retry = await ctx.client.rpc(name, args);
      if (retry.error) {
        await service.from('crm_lead_calendars').update({ slug: existing.slug }).eq('id', cid).eq('location_id', loc);
        const retrySetup = setupError(retry.error);
        if (retrySetup) throw retrySetup;
      }
      return retry.data;
    }
  }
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
      const threadIdsParam = url.searchParams.get('thread_ids') || url.searchParams.get('thread_id') || '';
      if (!write && threadIdsParam) {
        const ids = threadIdsParam.split(',').map(s => s.trim()).filter(Boolean);
        if (ctx.preview) {
          enabled();
          const appointments = await fetchPreviewThreadAppointments(ctx, ids);
          return Response.json({ appointments }, { headers: noStore });
        }
        if (!ctx.client) throw new Error('Calendar storage is unavailable. Please retry.');
        const appointments = await fetchLiveThreadAppointments(ctx, ids);
        return Response.json({ appointments }, { headers: noStore });
      }
      if (!write && bookingIdParam) {
        const bookingId = assertUUID(bookingIdParam);
        if (ctx.preview) {
          enabled();
          const appointment = await fetchPreviewBookingDetail(ctx, bookingId);
          return Response.json({ note: appointment?.note ?? '', appointment }, { headers: noStore });
        }
        if (!ctx.client) throw new Error('Calendar storage is unavailable. Please retry.');
        const appointment = await fetchLiveBookingDetail(ctx, bookingId);
        return Response.json({ note: appointment?.note ?? '', appointment }, { headers: noStore });
      }
      const rescheduleParam = url.searchParams.get('reschedule_id') || '';
      if (!write && rescheduleParam) {
        if (ctx.preview) enabled();
        const reschedule = await rescheduleOptions(ctx, loc, rescheduleParam, dateParam);
        return Response.json({ reschedule }, { headers: noStore });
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
          } else if (command?.kind === 'cancel_booking' || command?.kind === 'booking_outcome') {
            const bookingId = assertUUID(command.booking_id);
            const nextStatus = command.kind === 'cancel_booking' ? 'cancelled' : assertBookingOutcome(command.status);
            const tenantId = assertUUID(ctx.tenantId);
            const locArray = authorizedLocationIds(ctx).map(id => `'${id}'::uuid`).join(',');
            const row = await localSQL(`
              SELECT jsonb_build_object(
                'booking_id', b.id,
                'location_id', b.location_id,
                'status', b.status,
                'appointment_id', a.id
              )
              FROM bookings b
              LEFT JOIN crm_lead_appointments a ON a.booking_id = b.id
              WHERE b.id = '${bookingId}'::uuid
                AND b.tenant_id = '${tenantId}'::uuid
                AND b.location_id = ANY(ARRAY[${locArray}])
              LIMIT 1;
            `) as { booking_id?: string; location_id?: string; status?: string; appointment_id?: string | null } | null;
            if (!row?.booking_id || !row.location_id) throw new Error('Appointment not found for this booking.');
            await localSQL(`
              UPDATE bookings
              SET status = ${literal(nextStatus)}#>>'{}',
                  attended_at = CASE WHEN ${literal(nextStatus)}#>>'{}' = 'completed' THEN COALESCE(attended_at, now()) ELSE attended_at END,
                  cancelled_at = CASE WHEN ${literal(nextStatus)}#>>'{}' = 'cancelled' THEN COALESCE(cancelled_at, now()) ELSE cancelled_at END,
                  cancellation_reason = CASE WHEN ${literal(nextStatus)}#>>'{}' = 'cancelled' THEN COALESCE(cancellation_reason, 'Staff override') ELSE cancellation_reason END,
                  updated_at = now()
              WHERE id = '${bookingId}'::uuid
                AND tenant_id = '${tenantId}'::uuid
                AND location_id = ANY(ARRAY[${locArray}]);
              UPDATE crm_threads
              SET data = jsonb_set(data, '{booking,status}', ${literal(nextStatus)}, false)
              WHERE tenant_id = '${tenantId}'::uuid
                AND location_id = ANY(ARRAY[${locArray}])
                AND data->'booking'->>'id' = '${bookingId}';
              SELECT true;
            `);
          } else if (command?.kind === 'save_appointment_note') {
            const bookingId = assertUUID(command.booking_id);
            const note = typeof command.note === 'string' ? command.note.slice(0, 2000) : '';
            const tenantId = assertUUID(ctx.tenantId);
            const locArray = authorizedLocationIds(ctx).map(id => `'${id}'::uuid`).join(',');
            const row = await localSQL(`
              SELECT jsonb_build_object(
                'booking_id', b.id,
                'appointment_id', a.id,
                'has_note_col', EXISTS(
                  SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'crm_lead_appointments' AND column_name = 'note'
                )
              )
              FROM bookings b
              LEFT JOIN crm_lead_appointments a ON a.booking_id = b.id
              WHERE b.id = '${bookingId}'::uuid
                AND b.tenant_id = '${tenantId}'::uuid
                AND b.location_id = ANY(ARRAY[${locArray}])
              LIMIT 1;
            `) as { booking_id?: string; appointment_id?: string | null; has_note_col?: boolean } | null;
            if (!row?.booking_id) throw new Error('Appointment not found for this booking.');
            if (row.appointment_id && row.has_note_col) {
              await localSQL(`UPDATE crm_lead_appointments SET note = ${literal(note)}#>>'{}' WHERE id = '${assertUUID(row.appointment_id)}'::uuid; SELECT true;`);
            } else {
              await localSQL(`UPDATE bookings SET notes = ${literal(note)}#>>'{}', updated_at = now() WHERE id = '${bookingId}'::uuid AND tenant_id = '${tenantId}'::uuid; SELECT true;`);
            }
          } else if (command?.kind === 'book') {
            const { slug, hash, cmd } = buildStaffBookCommand(command);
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
          const { slug, hash, cmd } = buildStaffBookCommand(payload.command);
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
