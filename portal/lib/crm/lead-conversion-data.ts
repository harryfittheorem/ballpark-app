import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  LeadConversionAppointmentInput,
  LeadConversionCallInput,
  LeadConversionMembershipInput,
  LeadConversionOpportunityInput,
  LeadConversionThreadInput,
} from '@/lib/crm/lead-conversion';

const PAGE = 1000;
/** Ids per membership lookup. A single request with ~1000 ids is rejected (HTTP 400), so keep each URL small. */
const ID_CHUNK = 100;

export interface LeadConversionInputs {
  timezone: string | null;
  threads: LeadConversionThreadInput[];
  opportunities: LeadConversionOpportunityInput[];
  appointments: LeadConversionAppointmentInput[];
  calls: LeadConversionCallInput[];
  memberships: LeadConversionMembershipInput[];
  notes: string[];
}

type PageResult = PromiseLike<{ data: unknown; error: { message: string } | null }>;

/** One database response returns at most 1000 rows whatever .limit() says, so read page by page. */
async function readPages<T>(build: (from: number, to: number) => PageResult, what: string): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; offset < 200_000; offset += PAGE) {
    const { data, error } = await build(offset, offset + PAGE - 1);
    if (error) throw new Error(`${what}: ${error.message}`);
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
}

/**
 * Everything the Lead Conversion report needs for one location. A failed read throws instead of
 * returning an empty list, because an empty list would show as "0 conversions" rather than an error.
 */
export async function loadLeadConversionInputs(
  service: SupabaseClient,
  tenantId: string,
  locationId: string,
): Promise<LeadConversionInputs> {
  const notes: string[] = [];
  const location = await service.from('locations').select('timezone').eq('id', locationId).eq('tenant_id', tenantId).maybeSingle();

  const [threads, oppRows, bookingRows] = await Promise.all([
    readPages<LeadConversionThreadInput>((from, to) => service
      .from('crm_threads')
      .select('id, created_at, family_id, kid_id, phone, data')
      .eq('location_id', locationId).eq('tenant_id', tenantId)
      .order('id').range(from, to), 'Lead threads'),
    readPages<{ external_key: string | null; data: Record<string, unknown> | null }>((from, to) => service
      .from('crm_suite_records')
      .select('external_key, data')
      .eq('location_id', locationId).eq('tenant_id', tenantId).eq('kind', 'opportunity')
      .order('id').range(from, to), 'Lead opportunities'),
    readPages<Record<string, unknown>>((from, to) => service
      .from('bookings')
      .select('id, crm_prospect_id, kid_id, status, created_at, scheduled_start, coach_id')
      .eq('location_id', locationId).eq('tenant_id', tenantId)
      .order('id').range(from, to), 'Evaluations'),
  ]);

  let calls: LeadConversionCallInput[] = [];
  try {
    calls = await readPages<LeadConversionCallInput>((from, to) => service
      .from('crm_voice_calls')
      .select('id, thread_id, actor_id, method, phase, customer_status, customer_joined, created_at, ended_at')
      .eq('location_id', locationId).eq('tenant_id', tenantId)
      .order('id').range(from, to), 'Calls');
  } catch {
    notes.push('CRM voice calling records were unavailable; calling stats show 0 until CRM calling is active.');
  }

  const opportunities = oppRows
    .filter((r) => Boolean(r.external_key))
    .map((r) => ({
      thread_id: String(r.external_key),
      source: typeof r.data?.source === 'string' ? r.data.source : null,
      stage: typeof r.data?.stage === 'string' ? r.data.stage : null,
      owner: typeof r.data?.owner === 'string' ? r.data.owner : null,
      loss_reason: typeof r.data?.loss_reason === 'string' ? r.data.loss_reason : null,
    }));

  const appointments = bookingRows.map((b) => ({
    id: String(b.id),
    thread_id: typeof b.crm_prospect_id === 'string' ? b.crm_prospect_id : null,
    kid_id: typeof b.kid_id === 'string' ? b.kid_id : null,
    status: String(b.status || 'confirmed'),
    created_at: typeof b.created_at === 'string' ? b.created_at : null,
    scheduled_start: typeof b.scheduled_start === 'string' ? b.scheduled_start : null,
    coach_id: typeof b.coach_id === 'string' ? b.coach_id : null,
  }));

  // Memberships for every family and athlete linked to a lead, looked up in small id batches.
  const deduped = new Map<string, LeadConversionMembershipInput>();
  for (const [column, ids] of [
    ['family_id', Array.from(new Set(threads.map((t) => t.family_id).filter((v): v is string => Boolean(v))))],
    ['kid_id', Array.from(new Set(threads.map((t) => t.kid_id).filter((v): v is string => Boolean(v))))],
  ] as const) {
    for (let i = 0; i < ids.length; i += ID_CHUNK) {
      const chunk = ids.slice(i, i + ID_CHUNK);
      const rows = await readPages<LeadConversionMembershipInput>((from, to) => service
        .from('memberships')
        .select('id, family_id, kid_id, status, started_at, created_at')
        .eq('tenant_id', tenantId).in(column, chunk)
        .order('id').range(from, to), 'Memberships');
      for (const row of rows) deduped.set(row.id, row);
    }
  }

  return {
    timezone: location.data?.timezone ? String(location.data.timezone) : null,
    threads, opportunities, appointments, calls,
    memberships: Array.from(deduped.values()),
    notes,
  };
}
