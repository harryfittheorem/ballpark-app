import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from '@/lib/crm/context';
import { assertUUID, localSQL } from '@/lib/crm/local';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import {
  calculateLeadConversion,
  type ContactedMode,
  type LeadConversionAppointmentInput,
  type LeadConversionCallInput,
  type LeadConversionMembershipInput,
  type LeadConversionOpportunityInput,
  type LeadConversionThreadInput,
} from '@/lib/crm/lead-conversion';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

function validIsoDate(value: string | null): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return '';
  return value.trim();
}

function defaultDateRange(timeZone: string): { from: string; to: string } {
  const now = new Date();
  const fmt = (d: Date) => {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(d);
      const y = parts.find((p) => p.type === 'year')?.value;
      const m = parts.find((p) => p.type === 'month')?.value;
      const day = parts.find((p) => p.type === 'day')?.value;
      if (y && m && day) return `${y}-${m}-${day}`;
    } catch { /* fallback */ }
    return d.toISOString().slice(0, 10);
  };
  const to = fmt(now);
  const fromDate = new Date(now.getTime() - 29 * 86_400_000);
  const from = fmt(fromDate);
  return { from, to };
}

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

async function onGET(request: Request) {
  try {
    const ctx = await crmContext(request);
    const url = new URL(request.url);
    const locationId = url.searchParams.get('location_id') || ctx.locations[0]?.id;
    if (!locationId || !ctx.locations.some((l) => l.id === locationId)) {
      return Response.json({ error: 'Location not authorized' }, { status: 403, headers: NO_STORE });
    }

    const sourceFilter = url.searchParams.get('source')?.trim() || null;
    const businessHoursOnly = url.searchParams.get('business_hours_only') === '1';
    const contactedMode: ContactedMode =
      url.searchParams.get('contacted_mode') === 'call_only' ? 'call_only' : 'call_and_sms';
    const wantCsv = url.searchParams.get('export') === 'csv';

    let timezone = 'America/Chicago';
    let threads: LeadConversionThreadInput[] = [];
    let opportunities: LeadConversionOpportunityInput[] = [];
    let calls: LeadConversionCallInput[] = [];
    let appointments: LeadConversionAppointmentInput[] = [];
    let memberships: LeadConversionMembershipInput[] = [];
    const staffNames: Record<string, string> = {};
    const dataNotes: string[] = [];

    if (ctx.preview) {
      const locUuid = assertUUID(locationId);
      const tzRes = (await localSQL(
        `SELECT COALESCE((SELECT timezone FROM crm_locations WHERE location_id='${locUuid}'), 'America/Chicago') AS tz;`,
        ctx
      )) as string | { tz?: string } | null;
      if (typeof tzRes === 'string' && tzRes) timezone = tzRes;
      else if (tzRes && typeof tzRes === 'object' && tzRes.tz) timezone = tzRes.tz;

      const raw = (await localSQL(
        `SELECT jsonb_build_object(
          'threads', COALESCE((SELECT jsonb_agg(jsonb_build_object('id',t.id,'created_at',t.created_at,'family_id',t.family_id,'kid_id',t.kid_id,'phone',t.phone,'data',t.data)) FROM crm_threads t WHERE t.location_id='${locUuid}'), '[]'::jsonb),
          'opportunities', COALESCE((SELECT jsonb_agg(jsonb_build_object('thread_id',r.external_key,'source',r.data->>'source','stage',r.data->>'stage','owner',r.data->>'owner','loss_reason',r.data->>'loss_reason')) FROM crm_suite_records r WHERE r.location_id='${locUuid}' AND r.kind='opportunity'), '[]'::jsonb),
          'appointments', COALESCE((SELECT jsonb_agg(jsonb_build_object('id',b.id,'thread_id',b.crm_prospect_id,'kid_id',b.kid_id,'status',b.status,'created_at',b.created_at,'scheduled_start',b.scheduled_start,'coach_id',b.coach_id)) FROM bookings b WHERE b.location_id='${locUuid}'), '[]'::jsonb),
          'memberships', COALESCE((SELECT jsonb_agg(jsonb_build_object('id',m.id,'family_id',m.family_id,'kid_id',m.kid_id,'status',m.status,'started_at',m.started_at,'created_at',m.created_at)) FROM memberships m WHERE m.tenant_id='${assertUUID(ctx.tenantId)}'), '[]'::jsonb)
        );`,
        ctx
      )) as Record<string, unknown> | null;

      threads = Array.isArray(raw?.threads) ? (raw.threads as LeadConversionThreadInput[]) : [];
      opportunities = Array.isArray(raw?.opportunities) ? (raw.opportunities as LeadConversionOpportunityInput[]) : [];
      appointments = Array.isArray(raw?.appointments) ? (raw.appointments as LeadConversionAppointmentInput[]) : [];
      memberships = Array.isArray(raw?.memberships) ? (raw.memberships as LeadConversionMembershipInput[]) : [];

      try {
        const callRaw = (await localSQL(
          `SELECT COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.id,'thread_id',c.thread_id,'actor_id',c.actor_id,'method',c.method,'phase',c.phase,'customer_status',c.customer_status,'customer_joined',c.customer_joined,'created_at',c.created_at,'ended_at',c.ended_at)) FROM crm_voice_calls c WHERE c.location_id='${locUuid}'), '[]'::jsonb);`,
          ctx
        )) as unknown;
        if (Array.isArray(callRaw)) calls = callRaw as LeadConversionCallInput[];
      } catch {
        dataNotes.push('Voice calling logs are not enabled in this rehearsal database.');
      }
    } else {
      const service = createServiceClient();

      const [locRes, threadsRes, oppsRes, bookingsRes, callsRes] = await Promise.all([
        service
          .from('locations')
          .select('timezone')
          .eq('id', locationId)
          .eq('tenant_id', ctx.tenantId)
          .maybeSingle(),
        service
          .from('crm_threads')
          .select('id, created_at, family_id, kid_id, phone, data')
          .eq('location_id', locationId)
          .eq('tenant_id', ctx.tenantId)
          .limit(5000),
        service
          .from('crm_suite_records')
          .select('external_key, data')
          .eq('location_id', locationId)
          .eq('kind', 'opportunity')
          .limit(5000),
        service
          .from('bookings')
          .select('id, crm_prospect_id, kid_id, status, created_at, scheduled_start, coach_id')
          .eq('location_id', locationId)
          .eq('tenant_id', ctx.tenantId)
          .limit(5000),
        service
          .from('crm_voice_calls')
          .select('id, thread_id, actor_id, method, phase, customer_status, customer_joined, created_at, ended_at')
          .eq('location_id', locationId)
          .eq('tenant_id', ctx.tenantId)
          .limit(5000),
      ]);

      if (locRes.data?.timezone) timezone = String(locRes.data.timezone);
      if (threadsRes.error) throw new Error(threadsRes.error.message);

      threads = (threadsRes.data ?? []) as LeadConversionThreadInput[];
      opportunities = ((oppsRes.data ?? []) as Array<{ external_key: string | null; data: Record<string, unknown> | null }>)
        .filter((r) => Boolean(r.external_key))
        .map((r) => ({
          thread_id: String(r.external_key),
          source: typeof r.data?.source === 'string' ? r.data.source : null,
          stage: typeof r.data?.stage === 'string' ? r.data.stage : null,
          owner: typeof r.data?.owner === 'string' ? r.data.owner : null,
          loss_reason: typeof r.data?.loss_reason === 'string' ? r.data.loss_reason : null,
        }));

      appointments = ((bookingsRes.data ?? []) as Array<Record<string, unknown>>).map((b) => ({
        id: String(b.id),
        thread_id: typeof b.crm_prospect_id === 'string' ? b.crm_prospect_id : null,
        kid_id: typeof b.kid_id === 'string' ? b.kid_id : null,
        status: String(b.status || 'confirmed'),
        created_at: typeof b.created_at === 'string' ? b.created_at : null,
        scheduled_start: typeof b.scheduled_start === 'string' ? b.scheduled_start : null,
        coach_id: typeof b.coach_id === 'string' ? b.coach_id : null,
      }));

      if (callsRes.error) {
        dataNotes.push('CRM voice calling records were unavailable; calling stats show 0 until CRM calling is active.');
      } else {
        calls = (callsRes.data ?? []) as LeadConversionCallInput[];
      }

      // Fetch memberships for linked families/kids in this cohort
      const familyIds = Array.from(new Set(threads.map((t) => t.family_id).filter((v): v is string => Boolean(v))));
      const kidIds = Array.from(new Set(threads.map((t) => t.kid_id).filter((v): v is string => Boolean(v))));
      const memQueries: PromiseLike<{ data: unknown[] | null }>[] = [];
      if (familyIds.length > 0) {
        memQueries.push(
          service
            .from('memberships')
            .select('id, family_id, kid_id, status, started_at, created_at')
            .eq('tenant_id', ctx.tenantId)
            .in('family_id', familyIds.slice(0, 1000))
        );
      }
      if (kidIds.length > 0) {
        memQueries.push(
          service
            .from('memberships')
            .select('id, family_id, kid_id, status, started_at, created_at')
            .eq('tenant_id', ctx.tenantId)
            .in('kid_id', kidIds.slice(0, 1000))
        );
      }
      if (memQueries.length > 0) {
        const memResults = await Promise.all(memQueries);
        const deduped = new Map<string, LeadConversionMembershipInput>();
        for (const res of memResults) {
          for (const row of (res.data ?? []) as LeadConversionMembershipInput[]) {
            deduped.set(row.id, row);
          }
        }
        memberships = Array.from(deduped.values());
      }

      // Resolve display names for staff who placed calls or own leads (coaches + owners/admins)
      const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const actorIds = Array.from(
        new Set([
          ...calls.map((c) => c.actor_id).filter((v): v is string => Boolean(v && uuidRe.test(v))),
          ...opportunities.map((o) => o.owner).filter((v): v is string => Boolean(v && uuidRe.test(v))),
        ])
      );
      if (actorIds.length > 0) {
        const { data: coaches } = await service
          .from('coaches')
          .select('user_id, first_name, last_name')
          .eq('tenant_id', ctx.tenantId)
          .in('user_id', actorIds);
        for (const c of coaches ?? []) {
          if (c.user_id) {
            const full = `${c.first_name || ''} ${c.last_name || ''}`.trim();
            if (full) staffNames[String(c.user_id)] = full;
          }
        }
        const unresolved = actorIds.filter((id) => !staffNames[id]).slice(0, 25);
        await Promise.all(
          unresolved.map(async (id) => {
            try {
              const { data: authRes } = await service.auth.admin.getUserById(id);
              const u = authRes?.user;
              if (!u) return;
              const meta = (u.user_metadata ?? {}) as Record<string, unknown>;
              const full =
                (typeof meta.full_name === 'string' && meta.full_name.trim()) ||
                (typeof meta.name === 'string' && meta.name.trim()) ||
                `${typeof meta.first_name === 'string' ? meta.first_name : ''} ${typeof meta.last_name === 'string' ? meta.last_name : ''}`.trim() ||
                (u.email ? u.email.split('@')[0] : '');
              if (full) staffNames[id] = full;
            } catch {
              /* ignore lookup failure */
            }
          })
        );
      }
    }

    const defaults = defaultDateRange(timezone);
    const dateFrom = validIsoDate(url.searchParams.get('date_from')) || defaults.from;
    const dateTo = validIsoDate(url.searchParams.get('date_to')) || defaults.to;

    const report = calculateLeadConversion(
      { threads, opportunities, calls, appointments, memberships },
      {
        timezone,
        dateFrom,
        dateTo,
        sourceFilter,
        businessHoursOnly,
        contactedMode,
        staffNames,
        dataNotes,
      }
    );

    if (wantCsv) {
      const header = [
        'Lead Name',
        'Phone',
        'Source',
        'Stage',
        'Captured At',
        'Business Hours',
        'First Call (sec)',
        'Call Attempts',
        'Connected Calls',
        'Appointment Status',
        'Converted',
        'Loss Reason',
      ];
      const rows = report.leads.map((l) =>
        [
          l.name,
          l.phone,
          l.source,
          l.stage,
          l.created_at,
          l.in_business_hours ? 'Yes' : 'No',
          l.first_call_seconds !== null ? Math.round(l.first_call_seconds) : '',
          l.call_attempts,
          l.connected_calls,
          l.appointment_status,
          l.converted ? 'Yes' : 'No',
          l.loss_reason ?? '',
        ]
          .map(csvCell)
          .join(',')
      );
      const csv = [header.map(csvCell).join(','), ...rows].join('\n');
      return new Response(csv, {
        status: 200,
        headers: {
          ...NO_STORE,
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="lead-conversion-${dateFrom}-to-${dateTo}.csv"`,
        },
      });
    }

    return Response.json(report, { headers: NO_STORE });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Lead conversion report could not be loaded';
    const status = /sign-in|authorized|denied/i.test(message) ? 403 : 500;
    return Response.json({ error: message }, { status, headers: NO_STORE });
  }
}

export const GET = ownerRoute(onGET, { crm: true });
