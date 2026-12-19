import { createServiceClient } from '@/lib/supabase/serviceClient';
import {
  getAthleteBookingBlockReason,
  summarizeAthleteMembership,
  type AthleteMembershipSummary,
  type RawMembershipRow,
} from '@/lib/bookingEntitlement';

const FULL_MEMBERSHIP_SELECT =
  'id, kid_id, plan_name, plan_type, status, sessions_total, sessions_remaining, sessions_per_week, weekly_sessions_used, weekly_period_start, expires_at, pause_start, pause_end, cancel_effective_at, started_at';

const FALLBACK_MEMBERSHIP_SELECT =
  'id, kid_id, plan_name, plan_type, status, sessions_total, sessions_remaining, sessions_per_week, weekly_sessions_used, weekly_period_start, expires_at, pause_start, pause_end';

function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === 'PGRST204' || error.code === '42703') return true;
  return /Could not find the '.*' column|column .* does not exist/i.test(error.message ?? '');
}

/**
 * Loads raw membership rows for one or more athletes within a tenant,
 * gracefully falling back if optional columns (cancel_effective_at / started_at)
 * are not yet present on the target database.
 */
export async function loadTenantAthleteMemberships(
  tenantId: string,
  kidIds: string[],
): Promise<Map<string, RawMembershipRow[]>> {
  const grouped = new Map<string, RawMembershipRow[]>();
  if (kidIds.length === 0) return grouped;

  const service = createServiceClient();
  let res = await service
    .from('memberships')
    .select(FULL_MEMBERSHIP_SELECT)
    .eq('tenant_id', tenantId)
    .in('kid_id', kidIds)
    .order('started_at', { ascending: false });

  if (res.error && isMissingColumnError(res.error)) {
    res = await service
      .from('memberships')
      .select(FALLBACK_MEMBERSHIP_SELECT)
      .eq('tenant_id', tenantId)
      .in('kid_id', kidIds) as typeof res;
  }

  for (const row of (res.data ?? []) as unknown as RawMembershipRow[]) {
    if (!row.kid_id) continue;
    const list = grouped.get(row.kid_id) ?? [];
    list.push({
      ...row,
      cancel_effective_at: row.cancel_effective_at ?? null,
      started_at: row.started_at ?? null,
    });
    grouped.set(row.kid_id, list);
  }
  return grouped;
}

/**
 * Server-side guard enforcing paused-membership booking restrictions across all
 * portal booking APIs (`/api/owner/bookings/create` and `/api/owner/bookings/series`),
 * even if the live database has not yet applied the latest DB entitlement migration.
 */
export async function checkPausedMembershipBookingBlock(
  tenantId: string,
  kidId: string,
  targetIsoDates: string[],
): Promise<
  | { blocked: false; summary: AthleteMembershipSummary }
  | { blocked: true; code: 'membership_paused'; error: string; summary: AthleteMembershipSummary }
> {
  const grouped = await loadTenantAthleteMemberships(tenantId, [kidId]);
  const rows = grouped.get(kidId) ?? [];
  const summary = summarizeAthleteMembership(rows);

  if (summary.status === 'paused' && !summary.eligible) {
    return {
      blocked: true,
      code: 'membership_paused',
      error: summary.blockReason ?? 'Cannot book: this membership is currently paused.',
      summary,
    };
  }

  const blockReason = getAthleteBookingBlockReason(summary, targetIsoDates);
  if (blockReason && /paused/i.test(blockReason)) {
    return {
      blocked: true,
      code: 'membership_paused',
      error: blockReason,
      summary,
    };
  }

  return { blocked: false, summary };
}
