/**
 * Owner portal — server-side data fetching layer.
 *
 * All functions accept a Supabase server client created from the owner's
 * session cookie.  Row-Level Security on every table restricts results to
 * the owner's own tenant automatically — no explicit tenant_id filter
 * required in most queries (though we add it for clarity & index usage).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { getRetentionDataset } from '@/lib/retention/queries';
import { REPORT_TIME_ZONE, buildRevenueTrend, type TrendPoint } from '@/lib/reports/dateRange';
import { zonedWallTimeToUtc } from '@/lib/assistant/zonedTime';
import { addIsoDays, formatDateInTimeZone } from '@/lib/marketing/metrics';
import { buildRetentionReport, lastCompletedMonth } from '@/lib/retention/engine';
import {
  computeCancellationDropOff,
  type CancellationDropOffBucket,
  type CancellationDropOffData,
  type CancelledMembershipTenureRow,
} from '@/lib/retention/dropOff';
export type { CancellationDropOffBucket, CancellationDropOffData };
import {
  getPaymentAdjustments,
  type PaymentAdjustmentItem,
  type PeriodAdjustmentTotals,
} from '@/lib/billing/adjustments';
export type { PaymentAdjustmentItem, PeriodAdjustmentTotals };
import {
  buildMemberTimeline,
  type BookingStatus,
  type PaymentStatus,
  type TimelineEvent,
  type TimelineEventCategory,
  type TimelineEventKind,
  type TimelineEventStatus,
  type MemberTimelineCrmThreadEvent,
} from '@/lib/owner/member-timeline';
import {
  AT_RISK_NO_SESSION_DAYS,
  FAILED_PAYMENT_WINDOW_DAYS,
  evaluateMemberRisk,
  isAtRiskMembership,
} from '@/lib/owner/riskDetails';
import { formatShortTxId } from '@/lib/transactionsTableUtils';

export type {
  BookingStatus,
  PaymentStatus,
  TimelineEvent,
  TimelineEventCategory,
  TimelineEventKind,
  TimelineEventStatus,
};

// ─── Helpers ────────────────────────────────────────────────────────────────

function daysSince(ts: string | null): number {
  if (!ts) return 9999;
  return Math.floor((Date.now() - new Date(ts).getTime()) / 86_400_000);
}

function relativeTime(ts: string | null): string {
  if (!ts) return 'Never';
  const d = daysSince(ts);
  if (d === 0) return 'Today';
  if (d === 1) return '1d ago';
  return `${d}d ago`;
}

// ─── Shared member definitions ──────────────────────────────────────────────

export { AT_RISK_NO_SESSION_DAYS, FAILED_PAYMENT_WINDOW_DAYS, isAtRiskMembership };

/** The one cancelled-member rule: a membership whose status is cancelled. */
export const CANCELLED_MEMBERSHIP_STATUS = 'cancelled';

async function pagedRows<T>(
  build: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<{ rows: T[]; error: boolean }> {
  const rows: T[] = [];
  for (let offset = 0; offset < 50_000; offset += 1000) {
    const { data, error } = await build(offset, offset + 999);
    if (error) return { rows, error: true };
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < 1000) break;
  }
  return { rows, error: false };
}

/**
 * Evidence for isAtRiskMembership, read the same way for every caller:
 * kids with a completed session inside the window and memberships with a
 * failed payment inside the window. Both reads are bounded by date and paged.
 */
export async function loadAtRiskSignals(
  supabase: SupabaseClient,
  tenantId: string,
  now = Date.now(),
): Promise<{ recentSessionKids: Set<string>; failedMembershipIds: Set<string>; error: boolean }> {
  // daysSince() floors, so "more than 21 days" means at least 22 whole days ago.
  const sessionCutoff = new Date(now - (AT_RISK_NO_SESSION_DAYS + 1) * 86_400_000).toISOString();
  const failedCutoff = new Date(now - FAILED_PAYMENT_WINDOW_DAYS * 86_400_000).toISOString();
  const [sessions, failed] = await Promise.all([
    pagedRows<{ kid_id: string | null }>((from, to) => supabase
      .from('bookings')
      .select('kid_id')
      .eq('tenant_id', tenantId)
      .eq('status', 'completed')
      .gt('scheduled_start', sessionCutoff)
      .lte('scheduled_start', new Date(now).toISOString())
      .order('id')
      .range(from, to)),
    pagedRows<{ membership_id: string | null }>((from, to) => supabase
      .from('payment_events')
      .select('membership_id')
      .eq('tenant_id', tenantId)
      .eq('status', 'failed')
      .gte('created_at', failedCutoff)
      .order('id')
      .range(from, to)),
  ]);
  return {
    recentSessionKids: new Set(sessions.rows.map(r => r.kid_id).filter((id): id is string => Boolean(id))),
    failedMembershipIds: new Set(failed.rows.map(r => r.membership_id).filter((id): id is string => Boolean(id))),
    error: sessions.error || failed.error,
  };
}

function nextChargeLabel(anchorDay: number | null, status: string): string {
  if (status === 'pending_enrollment') return 'Pending payment';
  if (status !== 'active' || !anchorDay) return '—';
  const now = new Date();
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  let month = now.getMonth();
  if (now.getDate() >= anchorDay) {
    month += 1;
    if (month > 11) { month = 0; }
  }
  return `${months[month]} ${anchorDay}`;
}

function formatJoinDate(ts: string): string {
  const d = new Date(ts);
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return `${months[d.getMonth()]} ${d.getFullYear()}`;
}

// ─── Types ──────────────────────────────────────────────────────────────────

export type OwnerMember = {
  id: string;
  kidId: string;
  name: string;
  age: string;
  parent: string;
  parentLastName?: string | null;
  parentEmail: string;
  parentPhone: string | null;
  program: string;
  planType: 'eft' | 'otc';
  status: 'active' | 'at-risk' | 'paused' | 'cancelled' | 'payment_overdue' | 'pending_enrollment';
  engagementScore: number;
  churnRisk: 'low' | 'medium' | 'high';
  lastSession: string;
  /** Whole days since the last completed session; null when there is none. Set by getOwnerMembers. */
  daysSinceLastSession?: number | null;
  nextCharge: string;
  mrr: number;
  lifetime: number;
  joinedDate: string;
  riskReason?: string;
  riskReasons?: string[];
  /** isAtRiskMembership: the rule behind the overview count and retention follow-up. */
  atRisk?: boolean;
  cardLast4: string | null;
  cardBrand: string | null;
  cardExpMonth: number | null;
  cardExpYear: number | null;
  expiresAt?: string | null;
  sessionsRemaining?: number | null;
  sessionsTotal?: number | null;
  pauseStart?: string | null;
  pauseEnd?: string | null;
  cancelRequestedAt?: string | null;
  cancelEffectiveAt?: string | null;
  competitionLevel?: 'Rec' | 'Travel' | 'Both' | null;
  sportType?: string | null;
  noReeval?: boolean;
  daysSinceReeval?: number | null;
  lastReevalDate?: string | null;
  lastActive: string;
};

export type OwnerCoach = {
  id: string;
  userId: string | null;
  name: string;
  specialty: string;
  students: number;
  utilization: number;
  retention: number;
  retentionByAge: Array<{ ageGroup: string; retained: number; total: number; pct: number }>;
  avgRating: number | null;
  ratedCount?: number;
  eligibleCount?: number;
  revenue: number;
  weeklyHours: number;
  joinedDate: string;
  preset: "instructor" | "staff";
};

export type FailedPayment = {
  id: string;
  kidId?: string | null;
  membershipId: string | null;
  member: string;
  parent: string;
  parentEmail?: string | null;
  amount: number;
  package: string;
  failedDate: string;
  failedAt: string;     // ISO timestamp used for stable chronological sorting
  reason: string;
  attempts: number;
  nextAttempt: string;
  source: 'membership' | 'store_order';
  failureCount: number;
  isPaused: boolean;
};

export type RevenueMonth = {
  /** Short month name for chart axes, e.g. "Dec". */
  month: string;
  year: number;
  /** Sortable month key, e.g. "2026-12". */
  key: string;
  /** Month with year, e.g. "Dec 2026". */
  label: string;
  eft: number;
  otc: number;
  total: number;
};

export type MembershipPackage = {
  name: string;
  planType: string;
  price: number;
  activeCount: number;
  /** Monthly recurring revenue. Only recurring (EFT) plans have MRR; one-time (OTC) plans are 0. */
  mrr: number;
  /** All-time collected revenue for the plan (paid payment events). */
  collected: number;
  pctRevenue: number;
  ltv: number;
};

export type OwnerKPIs = {
  mrr: number;
  activeMembers: number;
  totalMembers: number;
  /** Failed payment attempts in the last FAILED_PAYMENT_WINDOW_DAYS days (not all-time). */
  failedPaymentsCount: number;
  failedPaymentsWindow?: string;
  /** Memberships matching isAtRiskMembership. */
  atRiskCount: number;
  collectedMtd: number;
  autoPayRate: number;
  pastDue: number;
  retentionRate: number | null;
  retentionPeriod?: string;
  sessionsToday: number;
  utilizationPct: number;
  paidToday: number;
  paidTodayCount: number;
  newSignupsMtd: number;
  newSignupsDelta: number;
  churnedMtd: number;
  churnedMrrImpact: number;
};

export type PointsProduct = {
  id: string;
  name: string;
  category: string;
  cost: number;
  dollarPriceCents?: number | null;
  sku?: string | null;
  isPurchasable?: boolean;
  isRedeemable?: boolean;
  isActive?: boolean;
  inventory: number | null;
  fulfilled: number;
  pending: number;
  image_url?: string | null;
};

export type OwnerDashboardData = {
  kpis: OwnerKPIs;
  members: OwnerMember[];
  revenueMonthly: RevenueMonth[];
  packages: MembershipPackage[];
  location: { name: string };
};

// ─── KPIs ───────────────────────────────────────────────────────────────────

export async function getOwnerKPIs(supabase: SupabaseClient, tenantId: string, strict = false): Promise<OwnerKPIs> {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const dayStart = new Date(now); dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(now); dayEnd.setHours(23, 59, 59, 999);

  const atRiskSignalsPromise = loadAtRiskSignals(supabase, tenantId);
  const [membershipsRes, failedRes, eventsRes, bookingsTodayRes, newSignupsRes, churnedMtdRes, atRiskEligibleRes] = await Promise.all([
    pagedRows<{id:string; status:string; amount_cents:number; kid_id:string; billing_anchor_day:number|null; plan_type:string}>((from,to) => supabase
      .from('memberships').select('id, status, amount_cents, kid_id, billing_anchor_day, plan_type')
      .eq('tenant_id', tenantId).order('id').range(from,to)),
    supabase
      .from('payment_events')
      .select('id, amount_cents, membership_id')
      .eq('tenant_id', tenantId)
      .eq('status', 'failed')
      .gte('created_at', new Date(Date.now() - FAILED_PAYMENT_WINDOW_DAYS * 86_400_000).toISOString()),
    supabase
      .from('payment_events')
      .select('amount_cents, status, created_at')
      .eq('tenant_id', tenantId)
      .in('status', ['paid', 'failed'])
      .gte('created_at', monthStart.toISOString()),
    supabase
      .from('bookings')
      .select('id')
      .eq('tenant_id', tenantId)
      .gte('scheduled_start', dayStart.toISOString())
      .lte('scheduled_start', dayEnd.toISOString()),
    supabase
      .from('memberships')
      .select('id, started_at')
      .eq('tenant_id', tenantId)
      .neq('status', 'pending_enrollment')
      .gte('started_at', prevMonthStart.toISOString()),
    supabase
      .from('memberships')
      .select('id, amount_cents')
      .eq('tenant_id', tenantId)
      .eq('status', 'cancelled')
      .gte('cancelled_at', monthStart.toISOString()),
    // Same row set as the member list (kid and family must exist), so the
    // overview count and the retention follow-up list cannot drift apart.
    supabase
      .from('memberships')
      .select('id, status, kid_id, started_at, kids!inner(id), families!inner(id)')
      .eq('tenant_id', tenantId)
      .in('status', ['active', 'paused']),
  ]);

  const atRiskSignals = await atRiskSignalsPromise;
  // Home must not present unavailable source data as a verified zero.
  if (strict && ([membershipsRes, failedRes, eventsRes, bookingsTodayRes, newSignupsRes, churnedMtdRes, atRiskEligibleRes].some(result => result.error) || atRiskSignals.error)) {
    throw new Error('Dashboard figures are unavailable. Please retry.');
  }
  const memberships = membershipsRes.rows;
  const active = memberships.filter(m => m.status === 'active');
  // Recurring only, matching getMembershipPackages: one-time (OTC) plans carry no MRR.
  const mrr = active.filter(m => m.plan_type !== 'otc').reduce((s, m) => s + (m.amount_cents ?? 0), 0) / 100;
  const activeMembers = countActiveAthletes(active);
  const totalMembers = new Set(memberships.map(m => m.kid_id)).size;

  const retentionData = await getRetentionDataset(supabase, { kind: 'owner', tenantId });
  const retentionPeriod = retentionData.locations.length
    ? retentionData.locations.map(l => lastCompletedMonth(now, l.timezone)).sort()[0]
    : lastCompletedMonth(now);
  const retentionRate = buildRetentionReport(retentionData, {
    startMonth: retentionPeriod, endMonth: retentionPeriod,
  }).retentionRate;

  const events = eventsRes.data ?? [];
  const collectedMtd = events
    .filter(e => e.status === 'paid' && new Date(e.created_at) >= monthStart)
    .reduce((s, e) => s + (e.amount_cents ?? 0), 0) / 100;
  const failedMtd = events
    .filter(e => e.status === 'failed' && new Date(e.created_at) >= monthStart)
    .reduce((s, e) => s + (e.amount_cents ?? 0), 0) / 100;

  const totalMtd = collectedMtd + failedMtd;
  const autoPayRate = totalMtd > 0 ? Math.round((collectedMtd / totalMtd) * 1000) / 10 : 100;

  // Sessions today & utilization
  const sessionsToday = bookingsTodayRes.data?.length ?? 0;
  const TOTAL_SLOTS = 8 * 14; // 8 cages × 14 hours (9 AM–10 PM)
  const utilizationPct = Math.round((sessionsToday / TOTAL_SLOTS) * 1000) / 10;

  // Paid today
  const paidTodayEvents = events.filter(e => {
    if (e.status !== 'paid') return false;
    const ts = new Date(e.created_at);
    return ts >= dayStart && ts <= dayEnd;
  });
  const paidToday = paidTodayEvents.reduce((s, e) => s + (e.amount_cents ?? 0), 0) / 100;
  const paidTodayCount = paidTodayEvents.length;

  // New signups MTD vs prev month
  const recentSignups = newSignupsRes.data ?? [];
  const newSignupsMtd = recentSignups.filter(m => new Date(m.started_at) >= monthStart).length;
  const newSignupsPrevMonth = recentSignups.filter(m => {
    const d = new Date(m.started_at);
    return d >= prevMonthStart && d < monthStart;
  }).length;
  const newSignupsDelta = newSignupsMtd - newSignupsPrevMonth;

  // Churned MTD: memberships whose cancelled_at falls within the current calendar month
  const churnedRows = churnedMtdRes.data ?? [];
  const churnedMtd = churnedRows.length;
  const churnedMrrImpact = churnedRows.reduce((s, m) => s + (m.amount_cents ?? 0), 0) / 100;

  const atRiskCount = ((atRiskEligibleRes.data ?? []) as { id: string; status: string; kid_id: string; started_at?: string | null }[])
    .filter(m => isAtRiskMembership({
      status: m.status,
      hasRecentSession: atRiskSignals.recentSessionKids.has(m.kid_id),
      hasRecentFailedPayment: atRiskSignals.failedMembershipIds.has(m.id),
      startedAt: m.started_at ?? null,
    })).length;

  return {
    mrr,
    activeMembers,
    totalMembers,
    failedPaymentsCount: failedRes.data?.length ?? 0,
    failedPaymentsWindow: `last ${FAILED_PAYMENT_WINDOW_DAYS} days`,
    atRiskCount,
    collectedMtd,
    autoPayRate,
    pastDue: failedMtd,
    retentionRate,
    retentionPeriod,
    sessionsToday,
    utilizationPct,
    paidToday,
    paidTodayCount,
    newSignupsMtd,
    newSignupsDelta,
    churnedMtd,
    churnedMrrImpact,
  };
}

// ─── Members ────────────────────────────────────────────────────────────────

// Keep the risk/sort projection complete past PostgREST's default row cap.
async function directoryRows<T>(query:{range:(from:number,to:number)=>PromiseLike<{data:T[]|null;error:unknown}>}) {
  const rows:T[]=[];
  for(let offset=0;;offset+=500){
    const {data,error}=await query.range(offset,offset+499);
    if(error || !data) throw Error('Member follow-up data is unavailable. Please retry.');
    rows.push(...data);
    if(data.length<500) return {data:rows,error:null};
  }
}

export async function getOwnerMembers(supabase: SupabaseClient, tenantId: string, strict = false, directoryIndex = false, selectedIds?: string[]): Promise<OwnerMember[]> {
  const memberships = () => supabase
    .from('memberships')
    .select(`
      id,
      plan_name,
      plan_type,
      status,
      amount_cents,
      billing_anchor_day,
      started_at,
      kid_id,
      family_id,
      expires_at,
      sessions_remaining,
      sessions_total,
      pause_start,
      pause_end,
      cancel_requested_at,
      cancel_effective_at,
      kids!inner(first_name, last_name, age_group, competition_level, sport_type),
      families!inner(parent_first_name, parent_last_name, parent_email, parent_phone, card_last4, card_brand, card_exp_month, card_exp_year, last_active_at)
    `)
    .eq('tenant_id', tenantId)
    .order('started_at', { ascending: false }).order('id');

  if (selectedIds?.length === 0) return [];
  const query = selectedIds ? memberships().in('id',selectedIds) : memberships();
  const {data:rows,error} = directoryIndex ? await directoryRows(query) : await query;
  if (error || !rows) {
    if (strict) throw new Error('Member follow-up data is unavailable. Please retry.');
    console.error('[getOwnerMembers] query error:', error?.message, '| tenantId:', tenantId);
    return [];
  }

  const kidIds = [...new Set(rows.map(r => r.kid_id))];
  const membershipIds = rows.map(r => r.id);

  if (!rows.length) return [];
  // The database returns at most 1000 rows per response. Read every page so a busy tenant's
  // last-session dates and lifetime totals are not silently cut off.
  const allPages = async <T,>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>) => {
    const res = await pagedRows<T>(build);
    return { data: res.rows, error: res.error ? { message: 'Could not read every page.' } : null };
  };
  // Keep URL filters short. Each child/plan belongs to a single batch so
  // most-recent-first evidence ordering is preserved within every group.
  async function evidence<T>(ids:string[], build:(batch:string[])=>PromiseLike<{data:T[]|null;error:unknown}> & {
    range:(from:number,to:number)=>PromiseLike<{data:T[]|null;error:unknown}>
  }) {
    if (!directoryIndex) return allPages<T>((from, to) => build(ids).range(from, to));
    const data:T[]=[];
    for(let i=0;i<ids.length;i+=120){
      const page=await directoryRows(build(ids.slice(i,i+120)));
      data.push(...page.data);
    }
    return {data,error:null};
  }
  const [memberReads, globalRisk] = await Promise.all([Promise.all([
    evidence(kidIds,ids=>supabase
      .from('bookings')
      .select('kid_id, scheduled_start')
      .eq('tenant_id', tenantId)
      .eq('status', 'completed')
      .in('kid_id', ids)
      .order('scheduled_start', { ascending: false }).order('id')),
    directoryIndex ? {data:[],error:null} : allPages<{ membership_id: string | null; amount_cents: number; status: string }>((from, to) => supabase
      .from('payment_events')
      .select('membership_id, amount_cents, status')
      .eq('tenant_id', tenantId)
      .eq('status', 'paid')
      .order('id')
      .range(from, to)),
    evidence(membershipIds,ids=>supabase
      .from('payment_events')
      .select('membership_id, error_code')
      .eq('tenant_id', tenantId)
      .eq('status', 'failed')
      .in('membership_id', ids)
      .gte('created_at', new Date(Date.now() - 30 * 86_400_000).toISOString())
      .order('created_at', { ascending: false }).order('id')),
    evidence(kidIds,ids=>supabase
      .from('coaching_measurements')
      .select('kid_id, recorded_on')
      .eq('tenant_id', tenantId)
      .in('kid_id', ids)
      .order('recorded_on', { ascending: false }).order('id')),
    evidence(kidIds,ids=>supabase
      .from('kid_review_tracking')
      .select('kid_id, review_left')
      .eq('tenant_id', tenantId)
      .in('kid_id', ids).order('kid_id')),
  ]), directoryIndex ? null : loadAtRiskSignals(supabase, tenantId)]);
  // Directory evidence is fully paged for the selected plans. Avoid a second
  // tenant-wide scan for the same completed sessions and failed payments.
  const now = Date.now();
  const atRiskSignals = globalRisk ?? {
    error:false, failedMembershipIds:new Set<string>(),
    recentSessionKids:new Set((memberReads[0].data ?? []).filter(b=>{
      const time = Date.parse(b.scheduled_start);
      return time <= now && time > now - (AT_RISK_NO_SESSION_DAYS+1)*86_400_000;
    }).map(b=>b.kid_id)),
  };
  if (strict && (memberReads.some(result => result.error) || atRiskSignals.error)) throw new Error('Member follow-up data is unavailable. Please retry.');
  const [{ data: bookings }, { data: payments }, { data: recentFailed }, { data: recentMeasurements }, { data: reviewData }] = memberReads;

  const lastBookingByKid: Record<string, string> = {};
  for (const b of (bookings ?? [])) {
    if (!lastBookingByKid[b.kid_id]) lastBookingByKid[b.kid_id] = b.scheduled_start;
  }
  const lifetimeByMembership: Record<string, number> = {};
  for (const p of (payments ?? [])) {
    if (p.membership_id) {
      lifetimeByMembership[p.membership_id] = (lifetimeByMembership[p.membership_id] ?? 0) + p.amount_cents;
    }
  }
  // Map membership_id → error_code of most-recent failure (array is already DESC ordered)
  const failedByMembership = new Map<string, string | null>();
  for (const f of (recentFailed ?? []) as { membership_id: string | null; error_code: string | null }[]) {
    if (f.membership_id && !failedByMembership.has(f.membership_id)) {
      failedByMembership.set(f.membership_id, f.error_code ?? null);
    }
  }
  const failedMembershipSet = new Set(failedByMembership.keys());

  const lastReevalByKid: Record<string, string> = {};
  for (const m of (recentMeasurements ?? []) as { kid_id: string; recorded_on: string }[]) {
    if (!lastReevalByKid[m.kid_id]) lastReevalByKid[m.kid_id] = m.recorded_on;
  }

  const reviewLeftByKid: Record<string, boolean> = {};
  for (const rv of (reviewData ?? []) as { kid_id: string; review_left: boolean }[]) {
    reviewLeftByKid[rv.kid_id] = rv.review_left;
  }

  return rows.map(r => {
    const kid = r.kids as unknown as { first_name: string; last_name: string | null; age_group: string | null; competition_level: string | null; sport_type: string | null };
    const fam = r.families as unknown as {
      parent_first_name: string;
      parent_last_name: string | null;
      parent_email: string;
      parent_phone: string | null;
      card_last4: string | null;
      card_brand: string | null;
      card_exp_month: number | null;
      card_exp_year: number | null;
      last_active_at: string | null;
    };
    const lastTs = lastBookingByKid[r.kid_id] ?? null;
    const days = daysSince(lastTs);
    const hasRecentSession = atRiskSignals.recentSessionKids.has(r.kid_id);
    const hasFailedPayment = atRiskSignals.failedMembershipIds.has(r.id) || failedMembershipSet.has(r.id);
    const lastReevalDate = lastReevalByKid[r.kid_id] ?? null;
    const reviewLeft = reviewLeftByKid[r.kid_id] ?? false;

    const isPendingEnrollment = r.status === 'pending_enrollment';
    const riskEval = evaluateMemberRisk({
      rawStatus: r.status,
      lastSessionAt: lastTs,
      hasFailedPayment,
      failedPaymentCode: failedByMembership.get(r.id) ?? null,
      lastReevalDate,
      reviewLeft,
      lastActiveAt: fam.last_active_at,
      startedAt: r.started_at ?? null,
      hasRecentSession,
    });

    const planType = r.plan_type as 'eft' | 'otc';
    const isInactiveStatus = isPendingEnrollment || r.status === 'cancelled' || r.status === 'paused';
    const nextChargeRaw = nextChargeLabel(r.billing_anchor_day, r.status);
    return {
      id: r.id,
      kidId: r.kid_id,
      name: [kid.first_name, kid.last_name].filter(Boolean).join(' '),
      age: kid.age_group ?? '—',
      parent: [fam.parent_first_name, fam.parent_last_name].filter(Boolean).join(' '),
      parentLastName: fam.parent_last_name ?? null,
      parentEmail: fam.parent_email ?? '',
      parentPhone: fam.parent_phone ?? null,
      program: r.plan_name,
      planType,
      status: riskEval.memberStatus,
      engagementScore: riskEval.engagementScore,
      churnRisk: riskEval.churnRisk,
      lastSession: lastTs ? relativeTime(lastTs) : 'None yet',
      daysSinceLastSession: lastTs ? days : null,
      nextCharge: nextChargeRaw === '—' ? 'Not scheduled' : nextChargeRaw,
      mrr: isInactiveStatus || planType === 'otc' ? 0 : r.amount_cents / 100,
      lifetime: (lifetimeByMembership[r.id] ?? 0) / 100,
      joinedDate: formatJoinDate(r.started_at),
      riskReason: riskEval.riskReason,
      riskReasons: riskEval.riskReasons,
      atRisk: riskEval.atRisk,
      cardLast4: fam.card_last4 ?? null,
      cardBrand: fam.card_brand ?? null,
      cardExpMonth: fam.card_exp_month ?? null,
      cardExpYear: fam.card_exp_year ?? null,
      expiresAt: (r as unknown as { expires_at?: string | null }).expires_at ?? null,
      sessionsRemaining: (r as unknown as { sessions_remaining?: number | null }).sessions_remaining ?? null,
      sessionsTotal: (r as unknown as { sessions_total?: number | null }).sessions_total ?? null,
      pauseStart: (r as unknown as { pause_start?: string | null }).pause_start ?? null,
      pauseEnd: (r as unknown as { pause_end?: string | null }).pause_end ?? null,
      competitionLevel: (kid.competition_level as 'Rec' | 'Travel' | 'Both' | null) ?? null,
      sportType: kid.sport_type ?? null,
      cancelRequestedAt: (r as unknown as { cancel_requested_at?: string | null }).cancel_requested_at ?? null,
      cancelEffectiveAt: (r as unknown as { cancel_effective_at?: string | null }).cancel_effective_at ?? null,
      noReeval: riskEval.noReeval,
      daysSinceReeval: riskEval.daysSinceReeval,
      lastReevalDate,
      lastActive: fam.last_active_at ? relativeTime(fam.last_active_at) : 'Never',
    };
  });
}

// ─── Coaches ────────────────────────────────────────────────────────────────

export async function getOwnerCoaches(supabase: SupabaseClient, tenantId: string, limit?: LimitCoachHours): Promise<OwnerCoach[]> {
  const { data: coaches, error } = await supabase
    .from('coaches')
    .select('id, user_id, first_name, last_name, specialty, is_active, created_at, capabilities')
    .eq('tenant_id', tenantId)
    .eq('is_active', true);

  if (error || !coaches) return [];

  const coachIds = coaches.map(c => c.id);
  const ninetyDaysAgo = new Date(Date.now() - 90 * 86_400_000).toISOString();

  const [bookingsRes, lessonReport] = await Promise.all([
    supabase
      .from('bookings')
      .select('actual_coach_id, kid_id, status, scheduled_start, session_types(base_price_cents)')
      .eq('tenant_id', tenantId)
      .in('actual_coach_id', coachIds)
      .gte('scheduled_start', ninetyDaysAgo),
    getCoachHours(supabase, tenantId, ninetyDaysAgo.slice(0,10), new Date().toISOString().slice(0,10), limit),
  ]);
  if (bookingsRes.error || lessonReport === null) throw new Error('Coach lesson performance is unavailable. Please retry.');

  type BookingRow = {
    actual_coach_id: string;
    kid_id: string;
    status: string;
    scheduled_start: string;
    session_types: { base_price_cents: number } | null;
  };

  const sessionsByCoach: Record<string, Set<string>> = {};
  const studentsByCoach: Record<string, Set<string>> = {};
  const revenueByCoach: Record<string, number> = {};
  for (const b of (bookingsRes.data ?? []) as unknown as BookingRow[]) {
    if (!sessionsByCoach[b.actual_coach_id]) sessionsByCoach[b.actual_coach_id] = new Set();
    sessionsByCoach[b.actual_coach_id].add(b.scheduled_start);
    if (!studentsByCoach[b.actual_coach_id]) studentsByCoach[b.actual_coach_id] = new Set();
    studentsByCoach[b.actual_coach_id].add(b.kid_id);
    if (b.status === 'completed' && b.session_types) {
      revenueByCoach[b.actual_coach_id] = (revenueByCoach[b.actual_coach_id] ?? 0) + b.session_types.base_price_cents;
    }
  }

  // Collect all kid_ids that trained with any coach in the last 90 days.
  const allKidIds = Array.from(new Set((bookingsRes.data ?? []).map((b: unknown) => (b as BookingRow).kid_id)));

  // Look up current membership status + age group for retention calculation.
  const [membershipStatusRes, kidsRes] = allKidIds.length > 0 ? await Promise.all([
    supabase
      .from('memberships')
      .select('kid_id, status')
      .eq('tenant_id', tenantId)
      .in('kid_id', allKidIds)
      .order('started_at', { ascending: false }),
    supabase
      .from('kids')
      .select('id, age_group')
      .eq('tenant_id', tenantId)
      .in('id', allKidIds),
  ]) : [{ data: [], error: null }, { data: [], error: null }];

  // Keep the most recent membership status per kid.
  const statusByKid: Record<string, string> = {};
  for (const m of (membershipStatusRes.data ?? []) as Array<{ kid_id: string; status: string }>) {
    if (!statusByKid[m.kid_id]) statusByKid[m.kid_id] = m.status;
  }

  const ageGroupByKid: Record<string, string> = {};
  for (const k of (kidsRes.data ?? []) as Array<{ id: string; age_group: string | null }>) {
    ageGroupByKid[k.id] = k.age_group ?? 'Unknown';
  }

  // Active = membership status 'active' or 'paused' (still enrolled).
  const isRetained = (kidId: string) => ['active', 'paused'].includes(statusByKid[kidId] ?? '');

  const ageGroupsOrder = ['8U', '10U', '12U', '14U', 'HS', 'College'];

  return coaches.map(c => {
    const raw = c as unknown as { user_id: string | null; specialty?: string | null; capabilities?: { preset?: string } };
    const sessions = sessionsByCoach[c.id]?.size ?? 0;
    const students = studentsByCoach[c.id]?.size ?? 0;
    const weeklyHours = Math.round((sessions / 13) * 1.5);
    const utilization = Math.min(100, Math.round((sessions / Math.max(sessions + 5, 40)) * 100));

    const performance = lessonReport.find(row => row.coach_id === c.id);
    const avgRating = performance?.avg_rating ?? null;

    const revenue = Math.round((revenueByCoach[c.id] ?? 0) / 100);
    const specialty = raw.specialty?.trim() || 'Hitting Instructor';
    const preset = raw.capabilities?.preset === 'staff' ? 'staff' : 'instructor';

    // Compute per-coach retention: how many of this coach's 90d students are still active.
    const myKids = Array.from(studentsByCoach[c.id] ?? []);
    const retainedCount = myKids.filter(isRetained).length;
    const retention = myKids.length > 0 ? Math.round((retainedCount / myKids.length) * 100) : 0;

    // Per-coach retention by age group.
    const coachAgeMap: Record<string, { retained: number; total: number }> = {};
    for (const kidId of myKids) {
      const ag = ageGroupByKid[kidId] ?? 'Unknown';
      if (!coachAgeMap[ag]) coachAgeMap[ag] = { retained: 0, total: 0 };
      coachAgeMap[ag].total += 1;
      if (isRetained(kidId)) coachAgeMap[ag].retained += 1;
    }
    const retentionByAge = ageGroupsOrder
      .filter(ag => coachAgeMap[ag]?.total > 0)
      .map(ag => ({
        ageGroup: ag,
        retained: coachAgeMap[ag].retained,
        total: coachAgeMap[ag].total,
        pct: Math.round((coachAgeMap[ag].retained / coachAgeMap[ag].total) * 100),
      }));

    return {
      id: c.id,
      userId: raw.user_id ?? null,
      name: `${c.first_name} ${c.last_name}`,
      specialty,
      students,
      utilization,
      retention,
      retentionByAge,
      avgRating,
      ratedCount: performance?.rated_count ?? 0,
      eligibleCount: performance?.eligible_count ?? 0,
      revenue,
      weeklyHours,
      joinedDate: formatJoinDate(c.created_at ?? new Date().toISOString()),
      preset: preset as 'instructor' | 'staff',
    };
  });
}

// ─── Staff Family Directory (contact-only, no financial fields) ─────────────

/**
 * Contact fields that staff coaches are permitted to see.
 * Deliberately excludes all financial / billing data:
 *   card_last4, card_brand, card_exp_*, stripe_customer_id,
 *   amount_cents, payment_events, memberships (plan / billing columns).
 */
export type StaffFamilyContact = {
  familyId: string;
  parentFirstName: string;
  parentLastName: string;
  parentPhone: string | null;
  parentEmail: string;
  kids: Array<{ id: string; firstName: string; lastName: string; ageGroup: string | null }>;
  lastSessionDate: string | null;
};

export async function getStaffFamilyDirectory(
  supabase: SupabaseClient,
  tenantId: string,
  locationIds?:string[],
): Promise<StaffFamilyContact[]> {
  if(locationIds&&!locationIds.length)return [];
  const directory = supabase
    .from('families')
    .select('id, parent_first_name, parent_last_name, parent_phone, parent_email')
    .eq('tenant_id', tenantId)
    .order('parent_last_name');
  const {data:families,error}=await (locationIds?directory.in('primary_location_id',locationIds):directory);
  if(error&&locationIds)throw new Error('Member search unavailable.');
  if (error || !families) return [];

  const familyIds = families.map(f => f.id);

  const { data: kids } = await supabase
    .from('kids')
    .select('id, family_id, first_name, last_name, age_group')
    .in('family_id', familyIds)
    .order('first_name');

  const { data: recentBookings } = await supabase
    .from('bookings')
    .select('kid_id, scheduled_start, kids!inner(family_id)')
    .eq('tenant_id', tenantId)
    .eq('status', 'completed')
    .order('scheduled_start', { ascending: false })
    .limit(500);

  const lastSessionByFamily: Record<string, string> = {};
  for (const b of (recentBookings ?? []) as unknown as { kid_id: string; scheduled_start: string; kids: { family_id: string } }[]) {
    const fid = b.kids?.family_id;
    if (fid && !lastSessionByFamily[fid]) {
      lastSessionByFamily[fid] = b.scheduled_start;
    }
  }

  const kidsByFamily: Record<string, StaffFamilyContact['kids']> = {};
  for (const k of (kids ?? []) as unknown as { id: string; family_id: string; first_name: string; last_name: string | null; age_group: string | null }[]) {
    if (!kidsByFamily[k.family_id]) kidsByFamily[k.family_id] = [];
    kidsByFamily[k.family_id].push({
      id: k.id,
      firstName: k.first_name,
      lastName: k.last_name ?? '',
      ageGroup: k.age_group,
    });
  }

  return families.map(f => ({
    familyId: f.id,
    parentFirstName: f.parent_first_name,
    parentLastName: f.parent_last_name,
    parentPhone: f.parent_phone ?? null,
    parentEmail: f.parent_email,
    kids: kidsByFamily[f.id] ?? [],
    lastSessionDate: lastSessionByFamily[f.id] ?? null,
  }));
}

// ─── Failed Payments ────────────────────────────────────────────────────────

export async function getFailedPayments(supabase: SupabaseClient, tenantId: string): Promise<FailedPayment[]> {
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  // ── Membership payment failures (recurring billing) ───────────────────────
  // Service client bypasses RLS; tenant_id on payment_events is sufficient isolation.
  const { data: membershipFailures, error: membershipError } = await supabase
    .from('payment_events')
    .select(`
      id, amount_cents, error_code, created_at,
      membership_id,
      memberships!inner(plan_name, status, kid_id, family_id,
        kids!inner(first_name, last_name),
        families!inner(parent_first_name, parent_last_name, parent_email)
      )
    `)
    .eq('tenant_id', tenantId)
    .eq('status', 'failed')
    .order('created_at', { ascending: false });

  const membershipRows: FailedPayment[] = (membershipFailures ?? []).map((row, i) => {
    const mem = row.memberships as unknown as {
      kid_id: string | null;
      plan_name: string;
      payment_failure_count?: number;
      payment_paused_reason?: string | null;
      status?: string;
      kids: { first_name: string; last_name: string | null };
      families: { parent_first_name: string; parent_last_name: string | null; parent_email?: string | null };
    };
    const kid = mem.kids;
    const fam = mem.families;
    const failedDate = new Date(row.created_at);
    const nextAttempt = new Date(failedDate.getTime() + 7 * 86_400_000);
    const failureCount = mem.payment_failure_count ?? 0;
    const isPaused = mem.status === 'paused' && mem.payment_paused_reason === 'payment_overdue';

    return {
      id: row.id,
      kidId: mem.kid_id,
      membershipId: row.membership_id ?? null,
      member: [kid.first_name, kid.last_name].filter(Boolean).join(' '),
      parent: [fam.parent_first_name, fam.parent_last_name].filter(Boolean).join(' '),
      parentEmail: fam.parent_email ?? null,
      amount: row.amount_cents / 100,
      package: mem.plan_name,
      failedDate: `${months[failedDate.getMonth()]} ${failedDate.getDate()}`,
      failedAt: row.created_at,
      reason: row.error_code ?? 'Card declined',
      attempts: i + 1,
      nextAttempt: `${months[nextAttempt.getMonth()]} ${nextAttempt.getDate()}`,
      source: 'membership' as const,
      failureCount,
      isPaused,
    };
  });

  // ── Store order card payment failures ─────────────────────────────────────
  const { data: orderFailures, error: ordersError } = await supabase
    .from('orders')
    .select(`
      id, amount_paid_cents, created_at,
      kid_id,
      kids!inner(first_name, last_name),
      families!inner(parent_first_name, parent_last_name, parent_email),
      products!inner(name)
    `)
    .eq('tenant_id', tenantId)
    .eq('payment_method', 'card')
    .eq('status', 'payment_failed')
    .order('created_at', { ascending: false });

  if (membershipError) throw new Error('Unable to load failed payment history. Please retry.');
  if (ordersError) throw new Error('Store payment history could not be loaded. Nothing changed. Retry the request.');
  const orderRows: FailedPayment[] = (orderFailures ?? []).map((row) => {
    const kid = row.kids as unknown as { first_name: string; last_name: string | null };
    const fam = row.families as unknown as { parent_first_name: string; parent_last_name: string | null; parent_email?: string | null };
    const product = row.products as unknown as { name: string };
    const failedDate = new Date(row.created_at);
    const nextAttempt = new Date(failedDate.getTime() + 3 * 86_400_000);

    return {
      id: row.id,
      kidId: row.kid_id,
      membershipId: null,
      member: [kid.first_name, kid.last_name].filter(Boolean).join(' '),
      parent: [fam.parent_first_name, fam.parent_last_name].filter(Boolean).join(' '),
      parentEmail: fam.parent_email ?? null,
      amount: (row.amount_paid_cents ?? 0) / 100,
      package: product.name,
      failedDate: `${months[failedDate.getMonth()]} ${failedDate.getDate()}`,
      failedAt: row.created_at,
      reason: 'Card declined',
      attempts: 1,
      nextAttempt: `${months[nextAttempt.getMonth()]} ${nextAttempt.getDate()}`,
      source: 'store_order' as const,
      failureCount: 0,
      isPaused: false,
    };
  });

  // Merge and sort by raw ISO timestamp (stable, year-aware, locale-independent)
  return [...membershipRows, ...orderRows].sort(
    (a, b) => new Date(b.failedAt).getTime() - new Date(a.failedAt).getTime(),
  );
}

// ─── Payment-Paused Count (for sidebar badge) ────────────────────────────────

export async function getPaymentPausedCount(supabase: SupabaseClient, tenantId: string): Promise<number> {
  const { count, error } = await supabase
    .from('memberships')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId)
    .eq('status', 'paused')
    .eq('payment_paused_reason', 'payment_overdue');

  if (error) return 0;
  return count ?? 0;
}

// ─── Monthly Revenue ─────────────────────────────────────────────────────────

export async function getMonthlyRevenue(supabase: SupabaseClient, tenantId: string, strict = false): Promise<RevenueMonth[]> {
  // Read every page: one response is capped at 1000 rows, which would drop the newest payments.
  const { data, error } = await readAllRows<{ amount_cents: number; created_at: string; memberships: unknown }>((from, to) => supabase
    .from('payment_events')
    .select('amount_cents, status, created_at, memberships(plan_type)')
    .eq('tenant_id', tenantId)
    .eq('status', 'paid')
    .gte('created_at', new Date(Date.now() - 365 * 86_400_000).toISOString())
    .order('created_at')
    .order('id')
    .range(from, to));

  if (error || !data) {
    if (strict) throw new Error('Revenue history is unavailable. Please retry.');
    return [];
  }

  const byMonth: Record<string, RevenueMonth> = {};
  const monthLabels = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  for (const e of data) {
    // Month buckets follow the facility's Central calendar, not the server's clock.
    const day = formatDateInTimeZone(new Date(e.created_at), REPORT_TIME_ZONE) ?? e.created_at.slice(0, 10);
    const [year, monthNumber] = day.split('-').map(Number);
    const key = `${year}-${String(monthNumber).padStart(2,'0')}`;
    if (!byMonth[key]) {
      byMonth[key] = {
        month: monthLabels[monthNumber - 1],
        year,
        key,
        label: `${monthLabels[monthNumber - 1]} ${year}`,
        eft: 0, otc: 0, total: 0,
      };
    }
    const cents = e.amount_cents / 100;
    const mem = e.memberships as unknown as { plan_type: string } | null;
    const planType = mem?.plan_type ?? 'otc';
    if (planType === 'eft') byMonth[key].eft += cents;
    else byMonth[key].otc += cents;
    byMonth[key].total += cents;
  }

  return Object.entries(byMonth)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, v]) => v);
}

// ─── Membership Packages ─────────────────────────────────────────────────────

export async function getMembershipPackages(supabase: SupabaseClient, tenantId: string, strict = false): Promise<MembershipPackage[]> {
  const [membershipsRes, paymentsRes] = await Promise.all([
    supabase
      .from('memberships')
      .select('id, plan_name, plan_type, amount_cents, status, started_at')
      .eq('tenant_id', tenantId),
    readAllRows<{ membership_id: string | null; amount_cents: number }>((from, to) => supabase
      .from('payment_events')
      .select('membership_id, amount_cents')
      .eq('tenant_id', tenantId)
      .eq('status', 'paid')
      .order('id')
      .range(from, to)),
  ]);

  if (strict && (membershipsRes.error || paymentsRes.error || !membershipsRes.data)) throw new Error('Program revenue is unavailable. Please retry.');
  if (membershipsRes.error || !membershipsRes.data) return [];

  const memberships = membershipsRes.data;
  const payments = paymentsRes.data ?? [];

  // Actual collected revenue per membership (from real payment_events rows)
  const collectedByMembership: Record<string, number> = {};
  for (const p of payments) {
    if (p.membership_id) {
      collectedByMembership[p.membership_id] = (collectedByMembership[p.membership_id] ?? 0) + p.amount_cents;
    }
  }

  const byPlan: Record<string, { planType: string; price: number; activeCount: number; collectedCents: number }> = {};

  for (const m of memberships) {
    if (!byPlan[m.plan_name]) {
      byPlan[m.plan_name] = { planType: m.plan_type, price: m.amount_cents / 100, activeCount: 0, collectedCents: 0 };
    }
    if (m.status === 'active') byPlan[m.plan_name].activeCount += 1;
    byPlan[m.plan_name].collectedCents += collectedByMembership[m.id] ?? 0;
  }

  const totalCollected = Object.values(byPlan).reduce((s, p) => s + p.collectedCents, 0);

  return Object.entries(byPlan).map(([name, p]) => {
    // MRR is recurring only: active count × monthly price for EFT plans.
    // One-time (OTC) plans such as Cage Rental have no MRR; their collected
    // revenue is reported separately in `collected`.
    const mrr = p.planType === 'eft' ? p.price * p.activeCount : 0;
    const pctRevenue = totalCollected > 0 ? Math.round((p.collectedCents / totalCollected) * 1000) / 10 : 0;
    const avgTenureMonths = 6;
    return {
      name,
      planType: p.planType,
      price: p.price,
      activeCount: p.activeCount,
      mrr,
      collected: p.collectedCents / 100,
      pctRevenue,
      ltv: Math.round(p.price * avgTenureMonths),
    };
  });
}

// ─── At-Risk Members ─────────────────────────────────────────────────────────

export async function getAtRiskMembers(supabase: SupabaseClient, tenantId: string, strict = false): Promise<OwnerMember[]> {
  const members = await getOwnerMembers(supabase, tenantId, strict);
  // Same rule as the overview atRiskCount; cancelled and pending members never qualify.
  return members.filter(m => m.atRisk === true);
}

// ─── Missing in Action ───────────────────────────────────────────────────────

export type MiaGroups = {
  sevenDay: OwnerMember[];
  fourteenDay: OwnerMember[];
  thirtyDay: OwnerMember[];
};

export async function getMissingInAction(supabase: SupabaseClient, tenantId: string, strict = false): Promise<MiaGroups> {
  const members = await getOwnerMembers(supabase, tenantId, strict);
  const active = members.filter(m => m.status === 'active' || m.status === 'at-risk');

  const parse = (rel: string): number => {
    if (rel === 'Today') return 0;
    const m = rel.match(/^(\d+)d ago$/);
    return m ? parseInt(m[1]) : (rel === 'Never' || rel === 'None yet' ? 9999 : 0);
  };

  return {
    sevenDay: active.filter(m => parse(m.lastSession) >= 7 && parse(m.lastSession) < 14),
    fourteenDay: active.filter(m => parse(m.lastSession) >= 14 && parse(m.lastSession) < 30),
    thirtyDay: active.filter(m => parse(m.lastSession) >= 30),
  };
}

// ─── Billing Data ────────────────────────────────────────────────────────────

export type RecentTransaction = {
  id: string;
  kidId?: string | null;
  membershipId?: string | null;
  posOrderId?: string | null;
  revenueCategory?: string;
  date: string;
  createdAt?: string;
  member: string;
  package: string;
  amount: number;
  method: string;
  cardBrand?: string | null;
  cardLast4?: string | null;
  parentEmail?: string | null;
  stripePaymentIntentId?: string | null;
  status: 'paid' | 'failed' | 'refunded' | 'waived';
  refundedAmount?: number;
  disputeState?: string | null;
  disputedAmount?: number;
};

export type BillingData = {
  kpis: OwnerKPIs;
  mtdAdjustments: {
    collected: number;
    refunded: number;
    disputed: number;
    net: number;
  };
  packages: MembershipPackage[];
  recentTransactions: RecentTransaction[];
  /** Paid and failed recurring EFT membership attempts in the last FAILED_PAYMENT_WINDOW_DAYS days. */
  autoCollectAttempts: RecentTransaction[];
  /** Paid recurring EFT attempts across `countsScope` (last FAILED_PAYMENT_WINDOW_DAYS days). */
  paidCount: number;
  /** Failed recurring EFT attempts across `countsScope` (last FAILED_PAYMENT_WINDOW_DAYS days). */
  failedCount: number;
  countsScope: string;
  fetchedAt: string;
};

/**
 * Fetches billing KPIs and package breakdown from the database.
 *
 * NOTE — MRR sourcing: this function computes MRR from DB payment_events/memberships
 * (historical, not real-time). The billing page server component overrides the mrr KPI
 * with live Stripe subscription data via `fetchLocationMrr` when Stripe is configured.
 * If you reuse this function elsewhere and need authoritative live MRR, supplement it
 * with `fetchLocationMrr` from `@/lib/stripe/mrrUtils` and override kpis.mrr there too.
 */
export async function getBillingData(supabase: SupabaseClient, tenantId: string): Promise<BillingData> {
  const now = new Date();
  const autoCollectCutoffMs = now.getTime() - FAILED_PAYMENT_WINDOW_DAYS * 86_400_000;
  const autoCollectCutoffIso = new Date(autoCollectCutoffMs).toISOString();

  const fetchRecentEvents = async () => {
    let res = await supabase
      .from('payment_events')
      .select(`
        id, amount_cents, payment_method, status, created_at, stripe_payment_intent_id,
        revenue_category, description, customer_name, pos_order_id,
        pos_orders(tenant_id, receipt_email, customer_email, card_brand, card_last4, pos_order_items(category)),
        memberships(id, kid_id, tenant_id, plan_name, kids(first_name, last_name, families!inner(tenant_id, card_brand, card_last4, parent_email)))
      `)
      .eq('tenant_id', tenantId)
      .eq('memberships.tenant_id', tenantId)
      .eq('memberships.kids.families.tenant_id', tenantId)
      .order('created_at', { ascending: false })
      .limit(500);

    if (res.error && res.error.message.includes('revenue_category')) {
      res = await supabase
        .from('payment_events')
        .select(`
          id, amount_cents, payment_method, status, created_at, stripe_payment_intent_id,
          memberships(id, kid_id, tenant_id, plan_name, kids(first_name, last_name, families!inner(tenant_id, card_brand, card_last4, parent_email)))
        `)
        .eq('tenant_id', tenantId)
        .eq('memberships.tenant_id', tenantId)
        .eq('memberships.kids.families.tenant_id', tenantId)
        .order('created_at', { ascending: false })
        .limit(500) as typeof res;
    }
    return res;
  };

  const fetchAutoCollectEvents = async (withCategoryCols: boolean) => {
    const selectCols = withCategoryCols
      ? `
        id, amount_cents, payment_method, status, created_at, stripe_payment_intent_id,
        revenue_category, description, customer_name, pos_order_id,
        memberships!inner(id, kid_id, tenant_id, plan_name, plan_type, kids(first_name, last_name, families!inner(tenant_id, card_brand, card_last4, parent_email)))
      `
      : `
        id, amount_cents, payment_method, status, created_at, stripe_payment_intent_id,
        memberships!inner(id, kid_id, tenant_id, plan_name, plan_type, kids(first_name, last_name, families!inner(tenant_id, card_brand, card_last4, parent_email)))
      `;
    const rows: unknown[] = [];
    for (let offset = 0; offset < 50_000; offset += 1000) {
      const { data, error } = await supabase
        .from('payment_events')
        .select(selectCols)
        .eq('tenant_id', tenantId)
        .in('status', ['paid', 'failed'])
        .gte('created_at', autoCollectCutoffIso)
        .eq('memberships.tenant_id', tenantId)
        .eq('memberships.plan_type', 'eft')
        .eq('memberships.kids.families.tenant_id', tenantId)
        .order('created_at', { ascending: false })
        .range(offset, offset + 999);
      if (error) return { rows, error };
      const page = (data ?? []) as unknown[];
      rows.push(...page);
      if (page.length < 1000) break;
    }
    return { rows, error: null as { message: string } | null };
  };

  const [kpis, packages, eventsRes, initialAutoCollectRes] = await Promise.all([
    getOwnerKPIs(supabase, tenantId),
    getMembershipPackages(supabase, tenantId),
    fetchRecentEvents(),
    fetchAutoCollectEvents(true),
  ]);

  const autoCollectRes = initialAutoCollectRes.error && initialAutoCollectRes.error.message.includes('revenue_category')
    ? await fetchAutoCollectEvents(false)
    : initialAutoCollectRes;

  const { data: events, error: eventsError } = eventsRes;
  if (eventsError || autoCollectRes.error) throw new Error('Unable to load billing history. Please retry.');

  type PaymentEventRow = {
    id: string;
    amount_cents: number;
    payment_method: string | null;
    status: string;
    created_at: string;
    stripe_payment_intent_id?: string | null;
    revenue_category?: string | null;
    description?: string | null;
    customer_name?: string | null;
    pos_order_id?: string | null;
    pos_orders?: { tenant_id: string; receipt_email: string | null; customer_email: string | null; card_brand: string | null; card_last4: string | null; pos_order_items: { category: string }[] } | null;
    memberships: {
      id: string;
      kid_id: string;
      tenant_id: string;
      plan_name: string;
      plan_type?: string | null;
      kids: {
        first_name: string;
        last_name: string | null;
        families?: { card_brand?: string | null; card_last4?: string | null; parent_email?: string | null } | Array<{ card_brand?: string | null; card_last4?: string | null; parent_email?: string | null }> | null;
      } | Array<{
        first_name: string;
        last_name: string | null;
        families?: { card_brand?: string | null; card_last4?: string | null; parent_email?: string | null } | Array<{ card_brand?: string | null; card_last4?: string | null; parent_email?: string | null }> | null;
      }> | null;
    } | null;
  };

  // Defensive client-side guard matching the SQL scope so recurring EFT attempts
  // are strictly paid/failed EFT membership charges within the last 30 days.
  const autoCollectRaw = (autoCollectRes.rows as PaymentEventRow[]).filter((row) => {
    if (row.status !== 'paid' && row.status !== 'failed') return false;
    const createdMs = new Date(row.created_at).getTime();
    if (Number.isNaN(createdMs) || createdMs < autoCollectCutoffMs) return false;
    if (row.pos_order_id) return false;
    if (row.revenue_category != null && row.revenue_category !== 'membership') return false;
    const mem = row.memberships;
    if (!mem || mem.tenant_id !== tenantId || mem.plan_type !== 'eft') return false;
    return true;
  });

  const monthStartIso = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const eventIds = Array.from(new Set([
    ...(events ?? []).map(e => (e as { id: string }).id),
    ...autoCollectRaw.map(e => e.id),
  ]));
  const [txAdjustments, mtdAdjRes] = await Promise.all([
    getPaymentAdjustments(supabase, tenantId, { paymentEventIds: eventIds }),
    getPaymentAdjustments(supabase, tenantId, { startIso: monthStartIso }),
  ]);

  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  const mapEventToTransaction = (e: unknown): RecentTransaction => {
    const row = e as PaymentEventRow;
    const mem = row.memberships;
    // kids may be returned as an array (when the join is one-to-many) or as an
    // object (when selected via memberships→kids as a nested relation). Guard for both.
    const kidsObj = Array.isArray(mem?.kids) ? (mem.kids.length === 1 ? mem.kids[0] : null) : mem?.kids ?? null;
    const famObj = Array.isArray(kidsObj?.families) ? (kidsObj.families[0] ?? null) : kidsObj?.families ?? null;
    const d = new Date(row.created_at);
    const pos = row.pos_orders?.tenant_id === tenantId ? row.pos_orders : null;
    const category = pos?.pos_order_items?.length && pos.pos_order_items.every(i => i.category === 'other') ? 'other' : row.revenue_category;
    const isNonMembership = Boolean(row.pos_order_id) || (row.revenue_category != null && row.revenue_category !== 'membership');
    const memberName = kidsObj
      ? [kidsObj.first_name, kidsObj.last_name].filter(Boolean).join(' ')
      : row.customer_name?.trim() || (isNonMembership ? 'Walk-in Customer' : '—');
    const packageLabel = mem?.plan_name ?? row.description?.trim() ?? (isNonMembership ? 'Retail Sale' : '—');
    const adj = txAdjustments.byPaymentId.get(row.id);
    return {
      id: row.id,
      membershipId: mem?.tenant_id === tenantId ? mem.id : null,
      kidId: kidsObj && mem?.tenant_id === tenantId ? mem.kid_id : null,
      posOrderId: row.pos_order_id ?? null,
      revenueCategory: category ?? 'membership',
      date: `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`,
      createdAt: row.created_at,
      member: memberName,
      package: packageLabel,
      amount: row.amount_cents / 100,
      method: (row.payment_method ?? 'Unavailable').toUpperCase(),
      cardBrand: pos?.card_brand ?? famObj?.card_brand ?? null,
      cardLast4: pos?.card_last4 ?? famObj?.card_last4 ?? null,
      parentEmail: pos?.customer_email ?? pos?.receipt_email ?? famObj?.parent_email ?? null,
      stripePaymentIntentId: row.stripe_payment_intent_id ?? null,
      status: row.status as 'paid' | 'failed' | 'refunded' | 'waived',
      refundedAmount: adj?.refundedDollars ?? 0,
      disputeState: adj?.disputeState ?? null,
      disputedAmount: adj?.disputedDollars ?? 0,
    };
  };

  const recentTransactions: RecentTransaction[] = (events ?? []).map(mapEventToTransaction);
  const autoCollectAttempts: RecentTransaction[] = autoCollectRaw.map(mapEventToTransaction);

  const paidCount = autoCollectAttempts.filter(e => e.status === 'paid').length;
  const failedCount = autoCollectAttempts.filter(e => e.status === 'failed').length;

  const collectedMtd = kpis.collectedMtd;
  const refundedMtd = mtdAdjRes.totals.refundedDollars;
  const disputedMtd = mtdAdjRes.totals.disputedDollars;
  const netMtd = Math.round((collectedMtd - refundedMtd - disputedMtd) * 100) / 100;

  return {
    kpis,
    mtdAdjustments: {
      collected: collectedMtd,
      refunded: refundedMtd,
      disputed: disputedMtd,
      net: netMtd,
    },
    packages,
    recentTransactions,
    autoCollectAttempts,
    paidCount,
    failedCount,
    countsScope: `recurring EFT attempts, last ${FAILED_PAYMENT_WINDOW_DAYS} days`,
    fetchedAt: new Date().toISOString(),
  };
}

// ─── Revenue Reports ─────────────────────────────────────────────────────────

export type RevenueReportsData = {
  eftVsOtc: {
    eftTotal: number;
    otcTotal: number;
    eftCount: number;
    otcCount: number;
    retailTotal?: number;
    retailCount?: number;
    eftMomPct: number | null;
    otcMomPct: number | null;
  };
  monthly: RevenueMonth[];
  packages: MembershipPackage[];
  programBreakdown: Array<{ name: string; count: number }>;
  cohortRetention: Array<{ cohort: string; size: number; retention: number[] }>;
  /** Present only when a date range was requested. */
  trend?: TrendPoint[];
};

/** Instants bounding whole report-time-zone days: `gte` from, `lt` to. */
function reportWindow(from: string, to: string) {
  return {
    gte: zonedWallTimeToUtc(from, '00:00', REPORT_TIME_ZONE).toISOString(),
    lt: zonedWallTimeToUtc(addIsoDays(to, 1), '00:00', REPORT_TIME_ZONE).toISOString(),
  };
}

const REPORT_PAGE_SIZE = 1000;

/** The database caps each response, so long ranges are read page by page. */
async function readAllRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += REPORT_PAGE_SIZE) {
    const { data, error } = await page(offset, offset + REPORT_PAGE_SIZE - 1);
    if (error) return { data: [], error };
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < REPORT_PAGE_SIZE) return { data: rows, error: null };
  }
}

type RangePayment = {
  amount_cents: number;
  created_at: string;
  revenue_category?: string | null;
  pos_order_id?: string | null;
  memberships: { plan_type: string; plan_name: string } | null;
};

/** Totals, trend and per-plan collections for paid payments inside the range. */
async function getRangeRevenue(supabase: SupabaseClient, tenantId: string, range: { from: string; to: string }) {
  const { gte, lt } = reportWindow(range.from, range.to);
  const read = (columns: string) => readAllRows<RangePayment>((first, last) => supabase
    .from('payment_events')
    .select(columns)
    .eq('tenant_id', tenantId)
    .eq('status', 'paid')
    .gte('created_at', gte)
    .lt('created_at', lt)
    .order('created_at')
    .order('id')
    .range(first, last));

  let res = await read('amount_cents, created_at, revenue_category, pos_order_id, memberships(plan_type, plan_name)');
  if (res.error?.message.includes('revenue_category')) {
    res = await read('amount_cents, created_at, memberships(plan_type, plan_name)');
  }
  if (res.error) {
    console.error('[getRangeRevenue]', res.error.message);
    throw new Error('Revenue history is unavailable. Please retry.');
  }

  let eftTotal = 0, otcTotal = 0, retailTotal = 0, retailCount = 0;
  const collectedByPlan: Record<string, number> = {};
  const events = res.data.map(row => {
    const amount = row.amount_cents / 100;
    const planType = row.memberships?.plan_type ?? 'otc';
    if (planType === 'eft') eftTotal += amount;
    else otcTotal += amount;
    if (row.pos_order_id || (row.revenue_category && row.revenue_category !== 'membership')) {
      retailTotal += amount;
      retailCount += 1;
    }
    const plan = row.memberships?.plan_name;
    if (plan) collectedByPlan[plan] = (collectedByPlan[plan] ?? 0) + amount;
    return { day: formatDateInTimeZone(new Date(row.created_at), REPORT_TIME_ZONE) ?? '', amount, planType };
  });

  return { eftTotal, otcTotal, retailTotal, retailCount, collectedByPlan, trend: buildRevenueTrend(events, range.from, range.to) };
}

export async function getRevenueReportsData(
  supabase: SupabaseClient,
  tenantId: string,
  range?: { from: string; to: string },
): Promise<RevenueReportsData> {
  const TYPE_LABEL: Record<string, string> = {
    private: 'Private Lessons',
    group:   'Group Classes',
    cage:    'Cage Rental',
  };

  const now = new Date();
  const currentMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const prevMonthStart    = new Date(now.getFullYear(), now.getMonth() - 1, 1);

  const [monthly, packages, bookingsRes, membershipsRes, momRes, retailRes] = await Promise.all([
    getMonthlyRevenue(supabase, tenantId),
    getMembershipPackages(supabase, tenantId),
    supabase
      .from('bookings')
      .select('session_types(type_category)')
      .eq('tenant_id', tenantId)
      .gte('scheduled_start', new Date(Date.now() - 365 * 86_400_000).toISOString()),
    supabase
      .from('memberships')
      .select('started_at, status')
      .eq('tenant_id', tenantId)
      .order('started_at'),
    supabase
      .from('payment_events')
      .select('amount_cents, created_at, memberships(plan_type)')
      .eq('tenant_id', tenantId)
      .eq('status', 'paid')
      .gte('created_at', prevMonthStart.toISOString()),
    supabase
      .from('payment_events')
      .select('amount_cents, revenue_category, pos_order_id')
      .eq('tenant_id', tenantId)
      .eq('status', 'paid')
      .gte('created_at', new Date(Date.now() - 365 * 86_400_000).toISOString()),
  ]);

  let retailTotal = 0;
  let retailCount = 0;
  if (!retailRes.error) {
    for (const r of (retailRes.data ?? []) as Array<{ amount_cents: number; revenue_category?: string | null; pos_order_id?: string | null }>) {
      if (r.pos_order_id || (r.revenue_category && r.revenue_category !== 'membership')) {
        retailTotal += (r.amount_cents ?? 0) / 100;
        retailCount += 1;
      }
    }
  }

  // Compute month-over-month deltas for EFT and OTC
  let eftCurrent = 0, otcCurrent = 0, eftPrior = 0, otcPrior = 0;
  for (const e of (momRes.data ?? [])) {
    const d = new Date(e.created_at);
    const planType = (e.memberships as unknown as { plan_type: string } | null)?.plan_type ?? 'otc';
    const dollars = e.amount_cents / 100;
    if (d >= currentMonthStart) {
      if (planType === 'eft') eftCurrent += dollars;
      else otcCurrent += dollars;
    } else {
      if (planType === 'eft') eftPrior += dollars;
      else otcPrior += dollars;
    }
  }
  const eftMomPct = eftPrior > 0
    ? Math.round(((eftCurrent - eftPrior) / eftPrior) * 1000) / 10
    : null;
  const otcMomPct = otcPrior > 0
    ? Math.round(((otcCurrent - otcPrior) / otcPrior) * 1000) / 10
    : null;

  const eftTotal = monthly.reduce((s, m) => s + m.eft, 0);
  const otcTotal = monthly.reduce((s, m) => s + m.otc, 0);
  const eftCount = packages.filter(p => p.planType === 'eft').reduce((s, p) => s + p.activeCount, 0);
  const otcCount = packages.filter(p => p.planType === 'otc').reduce((s, p) => s + p.activeCount, 0);

  const countByType: Record<string, number> = {};
  for (const b of ((bookingsRes.data ?? []) as unknown as Array<{ session_types: { type_category: string | null } | null }>)) {
    const category = b.session_types?.type_category ?? null;
    const label = (category && TYPE_LABEL[category]) || category || 'Other';
    countByType[label] = (countByType[label] ?? 0) + 1;
  }
  const programBreakdown = Object.entries(countByType)
    .sort(([, a], [, b]) => b - a)
    .map(([name, count]) => ({ name, count }));

  const cohortMap: Record<string, { total: number; active: number }> = {};
  const monthLabels = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  for (const m of (membershipsRes.data ?? [])) {
    const d = new Date(m.started_at);
    const key = `${monthLabels[d.getMonth()]} ${d.getFullYear()}`;
    if (!cohortMap[key]) cohortMap[key] = { total: 0, active: 0 };
    cohortMap[key].total += 1;
    if (m.status === 'active') cohortMap[key].active += 1;
  }

  const cohortRetention = Object.entries(cohortMap).map(([cohort, { total, active }]) => ({
    cohort,
    size: total,
    retention: [100, Math.round((active / total) * 100)],
  }));

  const result: RevenueReportsData = {
    eftVsOtc: { eftTotal, otcTotal, eftCount, otcCount, retailTotal, retailCount, eftMomPct, otcMomPct },
    monthly,
    packages,
    programBreakdown,
    cohortRetention,
  };
  if (!range) return result;

  const inRange = await getRangeRevenue(supabase, tenantId, range);
  const planTotal = Object.values(inRange.collectedByPlan).reduce((s, v) => s + v, 0);
  return {
    ...result,
    eftVsOtc: {
      ...result.eftVsOtc,
      eftTotal: inRange.eftTotal,
      otcTotal: inRange.otcTotal,
      retailTotal: inRange.retailTotal,
      retailCount: inRange.retailCount,
    },
    packages: packages.map(p => {
      const collected = inRange.collectedByPlan[p.name] ?? 0;
      return { ...p, collected, pctRevenue: planTotal > 0 ? Math.round((collected / planTotal) * 1000) / 10 : 0 };
    }),
    trend: inRange.trend,
  };
}

// ─── Points & Rewards ───────────────────────────────────────────────────────

export type HittraxLeaderboardEntry = {
  kidId: string;
  name: string;
  ageGroup: string;
  sport: string;
  bestEv: number | null;
  maxDistance: number | null;
};

export type PointsRule = {
  id: string;
  ruleKey: string | null;
  action: string;
  points: number;
  active: boolean;
};

export type PointsRewardsData = {
  products: PointsProduct[];
  rules: PointsRule[];
  totalPointsIssued: number;
  topEarners: Array<{ name: string; kidId: string | null; points: number }>;
  hittraxLeaderboard: HittraxLeaderboardEntry[];
};

export async function getPointsRewardsData(supabase: SupabaseClient, tenantId: string): Promise<PointsRewardsData> {
  let productsRes = await supabase
    .from('products')
    .select('id, name, sku, category, points_cost, dollar_price_cents, is_redeemable, is_purchasable, inventory_count, is_active, image_url')
    .eq('tenant_id', tenantId)
    .order('sort_order');

  if (productsRes.error && productsRes.error.message.includes('sku')) {
    productsRes = await supabase
      .from('products')
      .select('id, name, category, points_cost, dollar_price_cents, is_redeemable, is_purchasable, inventory_count, is_active, image_url')
      .eq('tenant_id', tenantId)
      .order('sort_order') as typeof productsRes;
  }
  const products = productsRes.data;

  const { data: orders } = await supabase
    .from('orders')
    .select('product_id, status')
    .eq('tenant_id', tenantId)
    .eq('payment_method', 'points');

  const fulfilledByProduct: Record<string, number> = {};
  const pendingByProduct: Record<string, number> = {};
  for (const o of (orders ?? [])) {
    if (o.status === 'fulfilled') {
      fulfilledByProduct[o.product_id] = (fulfilledByProduct[o.product_id] ?? 0) + 1;
    } else if (o.status === 'ordered') {
      pendingByProduct[o.product_id] = (pendingByProduct[o.product_id] ?? 0) + 1;
    }
  }

  const { data: ledger } = await supabase
    .from('points_ledger')
    .select('delta, kid_id, kids(first_name, last_name)')
    .eq('tenant_id', tenantId)
    .gt('delta', 0);

  const totalPointsIssued = (ledger ?? []).reduce((s, l) => s + (l.delta ?? 0), 0);

  const earnerMap: Record<string, { name: string; points: number }> = {};
  for (const l of (ledger ?? [])) {
    const k = l.kids as unknown as { first_name: string; last_name: string | null } | null;
    const name = k ? [k.first_name, k.last_name].filter(Boolean).join(' ') : 'Unknown';
    const kidId = l.kid_id as string | null;
    const key = kidId ?? name;
    if (!earnerMap[key]) earnerMap[key] = { name, points: 0 };
    earnerMap[key].points += (l.delta ?? 0);
  }
  const topEarners = Object.entries(earnerMap)
    .sort(([, a], [, b]) => b.points - a.points)
    .map(([key, { name, points }]) => ({ name, kidId: key.length === 36 ? key : null, points }));

  // HitTrax leaderboard: best ev + max distance per kid, ordered by ev.
  const { data: hittraxSessions } = await supabase
    .from('sessions')
    .select('kid_id, best_exit_velocity_mph, max_distance_ft, kids(first_name, last_name, age_group, sport_type)')
    .eq('tenant_id', tenantId)
    .not('best_exit_velocity_mph', 'is', null)
    .order('best_exit_velocity_mph', { ascending: false });

  type HittraxRow = { kid_id: string; best_exit_velocity_mph: number | null; max_distance_ft: number | null; kids: { first_name: string; last_name: string | null; age_group: string | null; sport_type: string | null } | null };
  const evByKid: Record<string, { bestEv: number; maxDist: number; name: string; ageGroup: string; sport: string }> = {};
  for (const row of (hittraxSessions ?? []) as unknown as HittraxRow[]) {
    if (!row.kid_id || row.best_exit_velocity_mph == null) continue;
    const existing = evByKid[row.kid_id];
    const ev = row.best_exit_velocity_mph;
    const dist = row.max_distance_ft ?? 0;
    const kid = row.kids;
    const name = kid ? [kid.first_name, kid.last_name].filter(Boolean).join(' ') : 'Unknown';
    const ageGroup = kid?.age_group ?? 'Unknown';
    const sport = kid?.sport_type === 'softball' ? 'Softball' : 'Baseball';
    if (!existing || ev > existing.bestEv) {
      evByKid[row.kid_id] = { bestEv: ev, maxDist: Math.max(existing?.maxDist ?? 0, dist), name, ageGroup, sport };
    } else if (dist > existing.maxDist) {
      evByKid[row.kid_id].maxDist = dist;
    }
  }
  const hittraxLeaderboard: HittraxLeaderboardEntry[] = Object.entries(evByKid)
    .sort(([, a], [, b]) => b.bestEv - a.bestEv)
    .map(([kidId, { bestEv, maxDist, name, ageGroup, sport }]) => ({
      kidId, name, ageGroup, sport,
      bestEv,
      maxDistance: maxDist || null,
    }));

  const { data: rulesRows } = await supabase
    .from('points_rules')
    .select('id, rule_key, action, points, is_active')
    .eq('tenant_id', tenantId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });

  const rules: PointsRule[] = ((rulesRows ?? []) as Array<{
    id: string;
    rule_key: string | null;
    action: string;
    points: number;
    is_active: boolean;
  }>).map((r) => ({
    id: r.id,
    ruleKey: r.rule_key,
    action: r.action,
    points: r.points,
    active: r.is_active,
  }));

  return {
    rules,
    products: (products ?? []).map(p => {
      const row = p as unknown as {
        id: string;
        name: string;
        sku?: string | null;
        category?: string | null;
        points_cost?: number | null;
        dollar_price_cents?: number | null;
        is_redeemable?: boolean;
        is_purchasable?: boolean;
        inventory_count: number | null;
        is_active?: boolean;
        image_url?: string | null;
      };
      return {
        id: row.id,
        name: row.name,
        sku: row.sku ?? null,
        category: row.category ?? 'misc',
        cost: row.points_cost ?? 0,
        dollarPriceCents: row.dollar_price_cents ?? null,
        isRedeemable: row.is_redeemable ?? true,
        isPurchasable: row.is_purchasable ?? false,
        isActive: row.is_active ?? true,
        inventory: row.inventory_count,
        fulfilled: fulfilledByProduct[row.id] ?? 0,
        pending: pendingByProduct[row.id] ?? 0,
        image_url: row.image_url ?? null,
      };
    }),
    totalPointsIssued,
    topEarners,
    hittraxLeaderboard,
  };
}

// ─── Retention ───────────────────────────────────────────────────────────────

/** Compatibility export: all retention consumers use the same evidence contract. */
export { getRetentionDataset } from '@/lib/retention/queries';

// ─── Schedule ───────────────────────────────────────────────────────────────

export type ScheduleBooking = {
  locationName?: string;
  locationId?: string;
  timeZone?: string;
  seriesId?: string;
  occurrenceNumber?: number;
  isCampBooking?: boolean;
  id: string;
  /** Contact name. The person who booked, not a separate athlete title. */
  kidName: string;
  attending?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  conversationHref?: string | null;
  contactHref?: string | null;
  isLead?: boolean;
  calendarId?: string | null;
  calendarName?: string | null;
  leadAppointmentId?: string | null;
  coachId?: string | null;
  coachName: string;
  actualCoachId?: string | null;
  actualCoachName?: string | null;
  attendedAt?: string | null;
  sessionTypeCategory?: string | null;
  scheduledStart: string;
  scheduledEnd: string;
  cage: string | null;
  sessionType: string;
  status: string;
};

export type OwnerScheduleData = {
  bookings: ScheduleBooking[];
  totalToday: number;
  occupancyPct: number;
  openSlots: number;
};

export async function getOwnerScheduleData(
  supabase: SupabaseClient,
  tenantId: string,
  date: Date = new Date(),
): Promise<OwnerScheduleData> {
  const dayStart = new Date(date);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(date);
  dayEnd.setHours(23, 59, 59, 999);

  const { data: raw, error: bookingError } = await supabase
    .from('bookings')
    .select(`
      id, scheduled_start, scheduled_end, cage_number, status,
      session_types(name),
      kids(first_name, last_name),
      coaches(first_name, last_name)
    `)
    .eq('tenant_id', tenantId)
    .gte('scheduled_start', dayStart.toISOString())
    .lte('scheduled_start', dayEnd.toISOString())
    .order('scheduled_start');

  if (bookingError) {
    console.error('[getOwnerScheduleData] bookings query failed:', bookingError.message);
  }

  const bookings: ScheduleBooking[] = (raw ?? []).map(b => {
    const kid = b.kids as unknown as { first_name: string; last_name: string | null } | null;
    const coach = b.coaches as unknown as { first_name: string; last_name: string | null } | null;
    const st = b.session_types as unknown as { name: string } | null;
    return {
      id: b.id,
      kidName: kid ? [kid.first_name, kid.last_name].filter(Boolean).join(' ') : 'Unknown',
      coachName: coach ? [coach.first_name, coach.last_name].filter(Boolean).join(' ') : '—',
      scheduledStart: b.scheduled_start,
      scheduledEnd: b.scheduled_end ?? b.scheduled_start,
      cage: b.cage_number ? `Cage ${b.cage_number}` : null,
      sessionType: st?.name ?? 'Private',
      status: b.status,
    };
  });

  const TOTAL_SLOTS = 8 * 14; // 8 cages × 14 hours (9 AM–10 PM)
  const occupancyPct = Math.round((bookings.length / TOTAL_SLOTS) * 1000) / 10;

  return {
    bookings,
    totalToday: bookings.length,
    occupancyPct,
    openSlots: TOTAL_SLOTS - bookings.length,
  };
}

// ─── Member Detail ───────────────────────────────────────────────────────────

export type RecentPaymentAdjustment = {
  id: string;
  kind: 'refund' | 'dispute';
  amount: number;
  state: string;
  reason: string;
  date: string;
  createdAt: string;
};

export type RecentPaymentEvent = {
  id: string;
  date: string;
  createdAt?: string;
  amount: number;
  status: 'paid' | 'failed' | 'refunded';
  method: string;
  plan?: string;
  reference?: string;
  errorCode?: string | null;
  refundedAmount?: number;
  disputeState?: string | null;
  disputedAmount?: number;
  adjustments?: RecentPaymentAdjustment[];
};

export type ScheduledChargeRow = {
  id: string;
  amount_cents: number;
  charge_date: string;
  status: 'pending' | 'processing' | 'paid' | 'failed' | 'cancelled';
  failure_reason: string | null;
};

export type BookingFormCoach = { id: string; name: string };
export type BookingFormSessionType = { id: string; name: string; category: string; durationMinutes?: number };
export type BookingFormLocation = { id: string; name: string };

export type BookingFormOptions = {
  coaches: BookingFormCoach[];
  sessionTypes: BookingFormSessionType[];
  locations: BookingFormLocation[];
};

export async function getBookingFormOptions(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<BookingFormOptions> {
  const [coachesRes, sessionTypesRes, locationsRes] = await Promise.all([
    supabase
      .from('coaches')
      .select('id, first_name, last_name')
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
      .order('first_name'),
    supabase
      .from('session_types')
      .select('id, name, type_category, duration_minutes')
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
      .order('name'),
    supabase
      .from('locations')
      .select('id, name')
      .eq('tenant_id', tenantId)
      .order('name'),
  ]);

  const coaches: BookingFormCoach[] = (coachesRes.data ?? []).map(c => ({
    id: c.id as string,
    name: [c.first_name, c.last_name].filter(Boolean).join(' '),
  }));
  const sessionTypes: BookingFormSessionType[] = (sessionTypesRes.data ?? []).map(s => ({
    id: s.id as string,
    name: s.name as string,
    category: s.type_category as string,
    durationMinutes: s.duration_minutes as number,
  }));
  const locations: BookingFormLocation[] = (locationsRes.data ?? []).map(l => ({
    id: l.id as string,
    name: l.name as string,
  }));

  return { coaches, sessionTypes, locations };
}

export type MemberMessageRecord = {
  id: string;
  channel: 'email' | 'sms';
  date: string;
  dateIso: string;
  subject?: string;
  body: string;
  sender: string;
  direction: 'in' | 'out';
};

export type MemberSibling = {
  kidId: string;
  name: string;
  ageGroup: string | null;
};

export type MemberDetail = OwnerMember & {
  familyId: string;
  kidFirstName?: string;
  kidLastName?: string | null;
  siblings?: MemberSibling[];
  parentFirstName: string;
  parentLastName: string | null;
  bookingCount: number;
  hittraxSessionCount: number;
  pointsBalance: number;
  timeline: TimelineEvent[];
  recentPayments: RecentPaymentEvent[];
  paymentHistory?: RecentPaymentEvent[];
  rawStatus?: string;
  stripeSubscriptionId: string | null;
  subscriptionStatus: 'active' | 'past_due' | 'payment_overdue' | 'cancelled' | 'paused' | 'none';
  nextBillingAt: string | null;
  /** ISO timestamp when a cancel_at_period_end subscription will terminate. Null if not pending cancellation. */
  cancelAt: string | null;
  /** ISO date (YYYY-MM-DD) when the pause started. Null if not paused. */
  pauseStart: string | null;
  /** ISO date (YYYY-MM-DD) when the pause ends / membership auto-resumes. Null if not paused. */
  pauseEnd: string | null;
  /** Timestamp when the pause was initiated. Null if not paused. */
  pausedAt: string | null;
  /** ISO timestamp when the parent submitted a cancellation request. Null if no pending cancellation. */
  cancelRequestedAt?: string | null;
  /** ISO timestamp when the membership access will actually end. Null if no pending cancellation. */
  cancelEffectiveAt?: string | null;
  /** OTC pack members only. Null for EFT memberships. */
  sessionsRemaining: number | null;
  /** OTC pack members only. Null for EFT memberships. */
  sessionsTotal: number | null;
  /** EFT limited: credits used in the current weekly period. Null for OTC or unlimited EFT. */
  weeklySessionsUsed: number | null;
  /** EFT limited: sessions_per_week allowance for the plan. Null for OTC or unlimited EFT. */
  weeklyTotal: number | null;
  /** EFT limited: Monday (YYYY-MM-DD) that starts the current weekly period. Null otherwise. */
  weeklyPeriodStart: string | null;
  /** Day of month (1–28) used as the billing anchor. Null for OTC memberships. */
  billingAnchorDay: number | null;
  /** Scheduled balance payments for split OTC enrollments. Empty array if none. */
  scheduledCharges: ScheduledChargeRow[];
  reviewAsked: boolean;
  reviewLeft: boolean;
  referralAsked: boolean;
  referralGiven: boolean;
  pauseHistoryUnavailable?: boolean;
  adminEvents: Array<{ id: string; eventType: string; note: string | null; createdBy: string; createdAt: string }>;
  exitInterviewRequested: boolean;
  waiverAuthorized: boolean;
  birthday: string | null;
  sportType: string | null;
  measurements: Array<{
    id: string;
    recordedOn: string;
    averageEv: number | null;
    peakEv: number | null;
    avgDistanceFt: number | null;
    unit: string;
    source: string;
  }>;
  measurementCount: number;
  daysSinceLastMeasurement: number | null;
  bestVeloMph?: number | null;
  homeworkCompleted?: number;
  homeworkTotal?: number;
  messageHistory?: MemberMessageRecord[];
};

function toPaymentEvent(
  e: { id: string; amount_cents: number; payment_method: string | null; status: string; created_at: string; error_code?: string | null; stripe_payment_intent_id?: string | null },
  adjSummary: Awaited<ReturnType<typeof getPaymentAdjustments>>['byPaymentId'] extends Map<string, infer V> ? V | undefined : never,
  dateLabel: (iso: string) => string,
  planName: string,
): RecentPaymentEvent {
  return {
    id: e.id,
    date: dateLabel(e.created_at),
    createdAt: e.created_at,
    amount: e.amount_cents / 100,
    plan: planName,
    reference: formatShortTxId(e.id, e.stripe_payment_intent_id ?? null),
    status: e.status as 'paid' | 'failed' | 'refunded',
    method: (e.payment_method ?? 'eft').toUpperCase(),
    errorCode: e.error_code ?? null,
    refundedAmount: adjSummary?.refundedDollars ?? 0,
    disputeState: adjSummary?.disputeState ?? null,
    disputedAmount: adjSummary?.disputedDollars ?? 0,
    adjustments: (adjSummary?.items ?? []).map(item => ({
      id: item.id,
      kind: item.kind,
      amount: item.amount,
      state: item.state,
      reason: item.reason,
      date: dateLabel(item.updatedAt || item.createdAt),
      createdAt: item.createdAt,
    })),
  };
}

export async function getMemberDetail(
  supabase: SupabaseClient,
  tenantId: string,
  membershipId: string,
  includePauseHistory = false,
): Promise<MemberDetail | null> {
  if (!tenantId || !/^[0-9a-f-]{36}$/i.test(membershipId)) return null;
  const { data: mem, error: memErr } = await supabase
    .from('memberships')
    .select(`
      id,
      plan_name,
      plan_type,
      status,
      amount_cents,
      billing_anchor_day,
      started_at,
      kid_id,
      family_id,
      stripe_subscription_id,
      next_billing_at,
      cancel_at,
      cancel_requested_at,
      cancel_effective_at,
      cancelled_at,
      pause_start,
      pause_end,
      paused_at,
      expires_at,
      sessions_total,
      sessions_remaining,
      sessions_per_week,
      weekly_sessions_used,
      weekly_period_start,
      exit_interview_requested,
      waiver_authorized,
      kids!inner(id, first_name, last_name, age_group, points_balance, birthday, sport_type, competition_level),
      families!inner(parent_first_name, parent_last_name, parent_email, parent_phone, card_last4, card_brand, card_exp_month, card_exp_year, last_active_at)
    `)
    .eq('tenant_id', tenantId)
    .eq('id', membershipId)
    .eq('families.tenant_id', tenantId)
    .single();

  if (memErr || !mem) return null;

  const kid = mem.kids as unknown as {
    id: string;
    first_name: string;
    last_name: string | null;
    age_group: string | null;
    points_balance: number;
    birthday: string | null;
    sport_type: string | null;
    competition_level: string | null;
  };
  const fam = mem.families as unknown as {
    parent_first_name: string;
    parent_last_name: string | null;
    parent_email: string;
    parent_phone: string | null;
    card_last4: string | null;
    card_brand: string | null;
    card_exp_month: number | null;
    card_exp_year: number | null;
    last_active_at: string | null;
  };

  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  const dateLabel = (iso: string) => {
    const d = new Date(iso);
    return `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
  };

  const [bookingCountRes, sessionsRes, recentBookingsRes, paymentsRes, lastBookingRes, reviewRes, referralRes, adminEventsRes, measurementsRes, crmThreadsRes, assignmentsRes, siblingsRes] = await Promise.all([
    // Exact completed-booking count — no row limit so all completed bookings are counted
    supabase
      .from('bookings')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId)
      .eq('kid_id', kid.id)
      .eq('status', 'completed'),
    // HitTrax / manual performance sessions (velocity + distance + total count)
    supabase
      .from('sessions')
      .select('id, started_at, avg_exit_velocity_mph, best_exit_velocity_mph, max_distance_ft, capture_source', { count: 'exact' })
      .eq('tenant_id', tenantId)
      .eq('kid_id', kid.id)
      .order('started_at', { ascending: false })
      .limit(20),
    // Recent bookings for the unified timeline (up to 50)
    supabase
      .from('bookings')
      .select('id, scheduled_start, status, session_types(name), coaches(first_name, last_name)')
      .eq('tenant_id', tenantId)
      .eq('kid_id', kid.id)
      .order('scheduled_start', { ascending: false })
      .limit(50),
    // Payment events — up to 50 for timeline + last 3 for billing card
    supabase
      .from('payment_events')
      .select('id, amount_cents, payment_method, status, created_at, error_code, stripe_payment_intent_id')
      .eq('tenant_id', tenantId)
      .eq('membership_id', membershipId)
      .order('created_at', { ascending: false })
      .limit(50),
    // Last completed booking for churn-risk / engagement scoring
    supabase
      .from('bookings')
      .select('scheduled_start')
      .eq('tenant_id', tenantId)
      .eq('kid_id', kid.id)
      .eq('status', 'completed')
      .order('scheduled_start', { ascending: false })
      .limit(1),
    supabase
      .from('kid_review_tracking')
      .select('review_asked, review_left')
      .eq('tenant_id', tenantId)
      .eq('kid_id', kid.id)
      .maybeSingle(),
    supabase
      .from('kid_referral_tracking')
      .select('referral_asked, referral_given')
      .eq('tenant_id', tenantId)
      .eq('kid_id', kid.id)
      .maybeSingle(),
    supabase
      .from('membership_admin_events')
      .select('id, event_type, note, created_by, created_at')
      .eq('tenant_id', tenantId)
      .eq('membership_id', membershipId)
      .order('created_at', { ascending: false }).order('id')
      .limit(50),
    supabase
      .from('coaching_measurements')
      .select('id, recorded_on, average_ev, peak_ev, unit, source')
      .eq('kid_id', kid.id)
      .is('replaces_id', null)
      .order('recorded_on', { ascending: false })
      .limit(20),
    // Linked CRM threads (soft-fail if CRM tables are absent or inaccessible)
    supabase
      .from('crm_threads')
      .select('id, data')
      .eq('tenant_id', tenantId)
      .or(`kid_id.eq.${kid.id},family_id.eq.${mem.family_id}`)
      .limit(10),
    // Homework / drill assignments (soft-fail if unavailable)
    supabase
      .from('assignments')
      .select('status')
      .eq('tenant_id', tenantId)
      .eq('kid_id', kid.id),
    // Sibling athletes in the same family (soft-fail if unavailable)
    supabase
      .from('kids')
      .select('id, first_name, last_name, age_group')
      .eq('family_id', mem.family_id)
      .neq('id', kid.id)
      .order('first_name', { ascending: true }),
  ]);

  const bookingCount = bookingCountRes.count ?? 0;
  const hittraxSessionCount = sessionsRes.count ?? 0;
  const reviewRow = reviewRes.data as { review_asked: boolean; review_left: boolean } | null;
  const referralRow = referralRes.data as { referral_asked: boolean; referral_given: boolean } | null;
  type AdminEventRow = { id: string; event_type: string; note: string | null; created_by: string; created_at: string };
  const adminRows = (adminEventsRes.data ?? []) as AdminEventRow[];
  // Keep older pauses visible even after 50 unrelated admin actions. Only the
  // owner profile requests extended history, never the assistant.
  let pauseHistoryUnavailable = !!adminEventsRes.error;
  if (includePauseHistory && adminRows.length === 50) {
    const seen = new Set(adminRows.map(row => row.id));
    for (let offset = 0; ; offset += 200) {
      const { data, error } = await supabase.from('membership_admin_events')
        .select('id, event_type, note, created_by, created_at')
        .eq('tenant_id', tenantId).eq('membership_id', membershipId)
        .in('event_type', ['pause', 'resume'])
        .order('created_at', { ascending: false }).order('id').range(offset, offset + 199);
      if (error) { pauseHistoryUnavailable = true; break; }
      for (const row of data ?? []) if (!seen.has(row.id)) adminRows.push(row);
      if (!data || data.length < 200) break;
    }
  }
  const adminEvents = adminRows
    .filter(e => e.event_type !== 'message_email')
    .map(e => ({
      id: e.id,
      eventType: e.event_type,
      note: e.note,
      createdBy: e.created_by,
      createdAt: e.created_at,
    }));

  type MeasurementRow = { id: string; recorded_on: string; average_ev: number | null; peak_ev: number | null; unit: string; source: string };
  type SessionPerfRow = {
    id: string;
    started_at: string;
    avg_exit_velocity_mph: number | null;
    best_exit_velocity_mph: number | null;
    max_distance_ft: number | null;
    capture_source: string | null;
  };
  const coachingMeasurements = ((measurementsRes.data ?? []) as MeasurementRow[]).map(m => ({
    id: m.id,
    recordedOn: m.recorded_on,
    averageEv: m.average_ev != null ? Number(m.average_ev) : null,
    peakEv: m.peak_ev != null ? Number(m.peak_ev) : null,
    // coaching_measurements records exit velocity only; distance comes from sessions.
    avgDistanceFt: null as number | null,
    unit: m.unit ?? 'mph',
    source: m.source ?? 'manual',
  }));
  const sessionMeasurements = ((sessionsRes.data ?? []) as SessionPerfRow[])
    .filter(s => s.avg_exit_velocity_mph != null || s.best_exit_velocity_mph != null || s.max_distance_ft != null)
    .map(s => ({
      id: `session:${s.id}`,
      recordedOn: s.started_at,
      averageEv: s.avg_exit_velocity_mph != null ? Number(s.avg_exit_velocity_mph) : null,
      peakEv: s.best_exit_velocity_mph != null ? Number(s.best_exit_velocity_mph) : null,
      avgDistanceFt: s.max_distance_ft != null ? Number(s.max_distance_ft) : null,
      unit: 'mph',
      source: s.capture_source === 'hittrax' ? 'hittrax' : 'manual',
    }));
  const measurements = [...coachingMeasurements, ...sessionMeasurements].sort(
    (a, b) => new Date(b.recordedOn).getTime() - new Date(a.recordedOn).getTime(),
  );
  const measurementCount = measurements.length;
  const lastMeasurementOn = measurements[0]?.recordedOn ?? null;
  const daysSinceLastMeasurement = lastMeasurementOn
    ? Math.floor((Date.now() - new Date(lastMeasurementOn).getTime()) / 86_400_000)
    : null;

  const bestVeloMph = measurements.reduce<number | null>((best, row) => {
    const candidate = row.peakEv ?? row.averageEv;
    if (candidate == null || Number.isNaN(candidate)) return best;
    const mph = row.unit === 'km/h' ? Math.round((candidate / 1.60934) * 10) / 10 : candidate;
    return best == null || mph > best ? mph : best;
  }, null);

  const assignmentRows = (!assignmentsRes.error ? (assignmentsRes.data ?? []) : []) as Array<{ status?: string }>;
  const homeworkTotal = assignmentRows.length;
  const homeworkCompleted = assignmentRows.filter(
    a => a.status === 'submitted' || a.status === 'reviewed',
  ).length;

  if (bookingCountRes.error) console.error('[getMemberDetail] bookingCount:', bookingCountRes.error.message);
  if (sessionsRes.error) console.error('[getMemberDetail] sessions:', sessionsRes.error.message);
  if (recentBookingsRes.error) console.error('[getMemberDetail] recentBookings:', recentBookingsRes.error.message);
  if (paymentsRes.error) console.error('[getMemberDetail] payments:', paymentsRes.error.message);
  if (lastBookingRes.error) console.error('[getMemberDetail] lastBooking:', lastBookingRes.error.message);
  if (measurementsRes.error) console.error('[getMemberDetail] measurements:', measurementsRes.error.message);
  if ([bookingCountRes, sessionsRes, recentBookingsRes, paymentsRes, lastBookingRes].some(r => r.error)) {
    throw new Error('Unable to load complete player history. Please retry.');
  }

  // Soft-load linked CRM workflow runs & activity for the member's threads
  type CrmThreadRow = { id: string; data: { stage?: string; events?: MemberTimelineCrmThreadEvent[] } | null };
  const crmThreads = (!crmThreadsRes.error ? (crmThreadsRes.data ?? []) : []) as CrmThreadRow[];
  const crmThreadIds = crmThreads.map(t => t.id);

  let crmWorkflowRuns: Array<{
    id: string;
    workflowName?: string | null;
    status?: string | null;
    reason?: string | null;
    enteredAt?: string | null;
    createdAt: string;
    updatedAt?: string | null;
  }> = [];
  let crmActivityRows: Array<{
    id: string;
    kind: string;
    status?: string | null;
    summary?: string | null;
    createdAt: string;
  }> = [];

  if (crmThreadIds.length > 0) {
    const [wfRes, actRes] = await Promise.all([
      supabase
        .from('crm_suite_records')
        .select('id, data, created_at, updated_at')
        .eq('tenant_id', tenantId)
        .eq('kind', 'run')
        .in('data->>thread_id', crmThreadIds)
        .order('created_at', { ascending: false })
        .limit(30),
      supabase
        .from('crm_activity')
        .select('id, kind, evidence, created_at')
        .eq('tenant_id', tenantId)
        .in('thread_id', crmThreadIds)
        .order('created_at', { ascending: false })
        .limit(40),
    ]);

    if (!wfRes.error && wfRes.data) {
      type WfRow = {
        id: string;
        data: { status?: string; reason?: string; entered_at?: string; snapshot?: { name?: string } } | null;
        created_at: string;
        updated_at: string | null;
      };
      crmWorkflowRuns = (wfRes.data as WfRow[]).map(r => ({
        id: r.id,
        workflowName: r.data?.snapshot?.name ?? null,
        status: r.data?.status ?? null,
        reason: r.data?.reason ?? null,
        enteredAt: r.data?.entered_at ?? null,
        createdAt: r.created_at,
        updatedAt: r.updated_at ?? null,
      }));
    }

    if (!actRes.error && actRes.data) {
      type ActRow = {
        id: string;
        kind: string;
        evidence: { status?: string; summary?: string; reason?: string } | null;
        created_at: string;
      };
      crmActivityRows = (actRes.data as ActRow[]).map(a => ({
        id: a.id,
        kind: a.kind,
        status: a.evidence?.status ?? null,
        summary: a.evidence?.summary ?? a.evidence?.reason ?? null,
        createdAt: a.created_at,
      }));
    }
  }

  // Build persisted Message History (Email & SMS) from sent portal emails + CRM thread communications
  const messageHistory: MemberMessageRecord[] = [];
  for (const row of adminRows) {
    if (row.event_type !== 'message_email') continue;
    let subject = 'Message to parent';
    let body = row.note ?? '';
    try {
      const parsed = JSON.parse(row.note ?? '{}') as { subject?: string; body?: string };
      if (parsed.subject) subject = parsed.subject;
      if (typeof parsed.body === 'string') body = parsed.body;
    } catch {
      // Plain text note fallback
    }
    messageHistory.push({
      id: `admin:${row.id}`,
      channel: 'email',
      date: dateLabel(row.created_at),
      dateIso: row.created_at,
      subject,
      body,
      sender: row.created_by || 'Staff',
      direction: 'out',
    });
  }
  for (const thread of crmThreads) {
    for (let idx = 0; idx < (thread.data?.events ?? []).length; idx++) {
      const ev = thread.data?.events?.[idx];
      if (!ev?.at) continue;
      const kindLower = (ev.kind || '').toLowerCase();
      const body = (ev.body || '').trim();
      if (!body || /^(Provider status|Message status)$/i.test(body)) continue;
      if (kindLower.includes('email')) {
        messageHistory.push({
          id: `crm:${thread.id}:${ev.id || idx}`,
          channel: 'email',
          date: dateLabel(ev.at),
          dateIso: ev.at,
          subject: ev.author === 'parent' ? 'Email from parent' : 'CRM Email',
          body,
          sender: ev.author === 'parent' ? 'Parent' : 'Staff',
          direction: ev.author === 'parent' ? 'in' : 'out',
        });
      } else if (kindLower.includes('sms')) {
        messageHistory.push({
          id: `crm:${thread.id}:${ev.id || idx}`,
          channel: 'sms',
          date: dateLabel(ev.at),
          dateIso: ev.at,
          body,
          sender: ev.author === 'parent' ? 'Parent' : 'Staff',
          direction: ev.author === 'parent' ? 'in' : 'out',
        });
      }
    }
  }
  messageHistory.sort((a, b) => Date.parse(b.dateIso) - Date.parse(a.dateIso));

  // Load refund & chargeback adjustments for this member's payments via the shared query layer
  const memberPaymentIds = (paymentsRes.data ?? []).map(e => e.id as string);
  const memberAdjustments = await getPaymentAdjustments(supabase, tenantId, {
    paymentEventIds: memberPaymentIds,
  });

  // Build unified timeline: membership lifecycle + bookings + payments + linked CRM activity
  const timeline: TimelineEvent[] = buildMemberTimeline({
    limit: includePauseHistory ? 0 : undefined,
    membership: {
      id: mem.id as string,
      planName: (mem.plan_name as string) ?? 'Membership',
      status: (mem.status as string) ?? 'active',
      startedAt: (mem.started_at as string | null) ?? null,
      pausedAt: (mem.paused_at as string | null) ?? null,
      pauseEnd: (mem.pause_end as string | null) ?? null,
      cancelRequestedAt: (mem.cancel_requested_at as string | null) ?? null,
      cancelEffectiveAt: (mem.cancel_effective_at as string | null) ?? null,
      cancelledAt: (mem.cancelled_at as string | null) ?? null,
    },
    adminEvents,
    bookings: (recentBookingsRes.data ?? []).map(b => {
      const coach = b.coaches as unknown as { first_name: string; last_name: string | null } | null;
      const st = b.session_types as unknown as { name: string } | null;
      return {
        id: b.id as string,
        scheduledStart: b.scheduled_start as string,
        status: b.status as string,
        sessionTypeName: st?.name ?? null,
        coachName: coach ? [coach.first_name, coach.last_name].filter(Boolean).join(' ') : null,
      };
    }),
    payments: (paymentsRes.data ?? []).map(e => {
      const adjSummary = memberAdjustments.byPaymentId.get(e.id as string);
      return {
        id: e.id as string,
        amountCents: e.amount_cents as number,
        paymentMethod: (e.payment_method as string | null) ?? null,
        status: e.status as string,
        createdAt: e.created_at as string,
        adjustments: (adjSummary?.items ?? []).map(item => ({
          id: item.id,
          kind: item.kind,
          amountCents: item.amountCents,
          state: item.state,
          reason: item.reason,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
        })),
      };
    }),
    crmThreads: crmThreads.map(t => ({
      id: t.id,
      stage: t.data?.stage ?? null,
      events: t.data?.events ?? [],
    })),
    crmWorkflowRuns,
    crmActivity: crmActivityRows,
  });

  const allPayments = (paymentsRes.data ?? []).map(e => toPaymentEvent(e, memberAdjustments.byPaymentId.get(e.id as string), dateLabel, (mem.plan_name as string | null) ?? 'Membership'));
  const recentPayments: RecentPaymentEvent[] = allPayments.slice(0, 3);


  const now = Date.now();
  const lastBookingTs = lastBookingRes.data?.[0]?.scheduled_start ?? null;
  const planType = mem.plan_type as 'eft' | 'otc';
  const rawStatus = mem.status as string;
  const isDetailPendingEnrollment = rawStatus === 'pending_enrollment';
  const failedCutoffMs = now - FAILED_PAYMENT_WINDOW_DAYS * 86_400_000;
  type DetailPaymentRow = { status: string; created_at: string; error_code?: string | null };
  const recentFailedPayment = ((paymentsRes.data ?? []) as DetailPaymentRow[]).find(
    e => e.status === 'failed' && new Date(e.created_at).getTime() >= failedCutoffMs,
  );
  const hasFailedPayment = Boolean(recentFailedPayment);
  const sessionCutoffMs = now - (AT_RISK_NO_SESSION_DAYS + 1) * 86_400_000;
  const lastBookingMs = lastBookingTs ? new Date(lastBookingTs).getTime() : NaN;
  const hasRecentSession = !Number.isNaN(lastBookingMs) && lastBookingMs > sessionCutoffMs && lastBookingMs <= now;
  const riskEval = evaluateMemberRisk({
    rawStatus,
    lastSessionAt: lastBookingTs,
    hasFailedPayment,
    failedPaymentCode: recentFailedPayment?.error_code ?? null,
    lastReevalDate: lastMeasurementOn,
    reviewLeft: reviewRow?.review_left ?? false,
    lastActiveAt: fam.last_active_at,
    startedAt: (mem.started_at as string | null) ?? null,
    hasRecentSession,
    now,
  });

  // Subscription billing fields (Phase 3 + Task #240 pause)
  const stripeSubscriptionId = (mem.stripe_subscription_id as string | null) ?? null;
  const nextBillingAt = (mem.next_billing_at as string | null) ?? null;
  const pauseStart = (mem.pause_start as string | null) ?? null;
  const pauseEnd   = (mem.pause_end   as string | null) ?? null;
  const pausedAt   = (mem.paused_at   as string | null) ?? null;
  let subscriptionStatus: MemberDetail['subscriptionStatus'] = 'none';
  if (rawStatus === 'cancelled') {
    subscriptionStatus = 'cancelled';
  } else if (rawStatus === 'paused') {
    subscriptionStatus = 'paused';
  } else if (stripeSubscriptionId) {
    if (rawStatus === 'active') subscriptionStatus = 'active';
    else if (rawStatus === 'payment_overdue') subscriptionStatus = 'payment_overdue';
    else subscriptionStatus = 'active';
  }

  const [lifetimeRes, scheduledChargesRes] = await Promise.all([
    supabase
      .from('payment_events')
      .select('amount_cents')
      .eq('tenant_id', tenantId)
      .eq('membership_id', membershipId)
      .eq('status', 'paid'),
    supabase
      .from('scheduled_charges')
      .select('id, amount_cents, charge_date, status, failure_reason')
      .eq('membership_id', membershipId)
      .order('charge_date', { ascending: true }),
  ]);
  const lifetime = (lifetimeRes.data ?? []).reduce((s, e) => s + (e.amount_cents ?? 0), 0) / 100;
  const scheduledCharges: ScheduledChargeRow[] = (scheduledChargesRes.data ?? []).map(r => ({
    id: r.id as string,
    amount_cents: r.amount_cents as number,
    charge_date: r.charge_date as string,
    status: r.status as 'pending' | 'paid' | 'failed' | 'cancelled',
    failure_reason: (r.failure_reason as string | null) ?? null,
  }));

  const resolvedNextCharge = (() => {
    if (mem.plan_type === 'eft' && mem.status === 'active' && nextBillingAt) {
      const d = new Date(nextBillingAt);
      if (!isNaN(d.getTime())) {
        return `${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
      }
    }
    return nextChargeLabel(mem.billing_anchor_day, mem.status);
  })();

  const siblings: MemberSibling[] = (!siblingsRes.error ? (siblingsRes.data ?? []) : [])
    .map((s: { id: string; first_name: string | null; last_name: string | null; age_group: string | null }) => ({
      kidId: s.id,
      name: [s.first_name, s.last_name].filter(Boolean).join(' ') || 'Sibling',
      ageGroup: s.age_group ?? null,
    }));

  return {
    id: mem.id,
    kidId: kid.id,
    kidFirstName: kid.first_name,
    kidLastName: kid.last_name ?? null,
    siblings,
    familyId: mem.family_id as string,
    parentFirstName: fam.parent_first_name,
    parentLastName: fam.parent_last_name ?? null,
    name: [kid.first_name, kid.last_name].filter(Boolean).join(' '),
    age: kid.age_group ?? '—',
    parent: [fam.parent_first_name, fam.parent_last_name].filter(Boolean).join(' '),
    parentEmail: fam.parent_email ?? '',
    parentPhone: fam.parent_phone ?? null,
    program: mem.plan_name,
    planType,
    status: riskEval.memberStatus,
    engagementScore: riskEval.engagementScore,
    churnRisk: riskEval.churnRisk,
    lastSession: lastBookingTs ? relativeTime(lastBookingTs) : 'None yet',
    nextCharge: resolvedNextCharge,
    mrr: isDetailPendingEnrollment || planType === 'otc' ? 0 : mem.amount_cents / 100,
    lifetime,
    joinedDate: formatJoinDate(mem.started_at),
    riskReason: riskEval.riskReason,
    riskReasons: riskEval.riskReasons,
    atRisk: riskEval.atRisk,
    noReeval: riskEval.noReeval,
    daysSinceReeval: riskEval.daysSinceReeval,
    lastReevalDate: lastMeasurementOn,
    bookingCount,
    hittraxSessionCount,
    pointsBalance: kid.points_balance,
    timeline,
    recentPayments,
    paymentHistory: allPayments,
    rawStatus,
    stripeSubscriptionId,
    subscriptionStatus,
    nextBillingAt,
    cancelAt: (mem.cancel_at as string | null) ?? null,
    cancelRequestedAt: (mem.cancel_requested_at as string | null) ?? null,
    cancelEffectiveAt: (mem.cancel_effective_at as string | null) ?? null,
    pauseStart,
    pauseEnd,
    pausedAt,
    expiresAt: (mem.expires_at as string | null) ?? null,
    cardLast4: fam.card_last4 ?? null,
    cardBrand: fam.card_brand ?? null,
    cardExpMonth: fam.card_exp_month ?? null,
    cardExpYear: fam.card_exp_year ?? null,
    sessionsRemaining:   (mem.sessions_remaining   as number | null) ?? null,
    sessionsTotal:       (mem.sessions_total        as number | null) ?? null,
    weeklySessionsUsed:  mem.plan_type === 'eft' && (mem.sessions_per_week as number | null)
      ? ((mem.weekly_sessions_used as number | null) ?? 0)
      : null,
    weeklyTotal:         (mem.sessions_per_week as number | null) ?? null,
    weeklyPeriodStart:   mem.plan_type === 'eft'
      ? ((mem.weekly_period_start as string | null) ?? null)
      : null,
    billingAnchorDay:    (mem.billing_anchor_day as number | null) ?? null,
    scheduledCharges,
    reviewAsked:    reviewRow?.review_asked ?? false,
    reviewLeft:     reviewRow?.review_left ?? false,
    referralAsked:  referralRow?.referral_asked ?? false,
    referralGiven:  referralRow?.referral_given ?? false,
    adminEvents,
    pauseHistoryUnavailable,
    exitInterviewRequested: (mem.exit_interview_requested as boolean | null) ?? false,
    waiverAuthorized: (mem.waiver_authorized as boolean | null) ?? false,
    birthday: kid.birthday ?? null,
    sportType: kid.sport_type ?? null,
    competitionLevel: (kid.competition_level as 'Rec' | 'Travel' | 'Both' | null) ?? null,
    measurements,
    measurementCount,
    daysSinceLastMeasurement,
    bestVeloMph,
    homeworkCompleted,
    homeworkTotal,
    messageHistory,
    lastActive: fam.last_active_at ? relativeTime(fam.last_active_at) : 'Never',
  };
}

// ─── Owner Notifications (A5) ─────────────────────────────────────────────────

export type OwnerNotification = {
  id: string;
  kind: string;
  title: string;
  body: string;
  ctaLabel: string | null;
  ctaHref: string | null;
  severity: 'info' | 'warning' | 'critical';
  createdAt: string;
};

export async function getOwnerNotifications(supabase: SupabaseClient, tenantId: string): Promise<OwnerNotification[]> {
  try {
    const { data, error } = await supabase
      .from('owner_notifications')
      .select('id, kind, title, body, cta_label, cta_href, severity, created_at')
      .eq('tenant_id', tenantId)
      .eq('dismissed', false)
      .or('expires_at.is.null,expires_at.gt.' + new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(10);
    if (error) return [];
    return (data ?? []).map(n => ({
      id: n.id as string,
      kind: n.kind as string,
      title: n.title as string,
      body: n.body as string,
      ctaLabel: (n.cta_label as string | null) ?? null,
      ctaHref: (n.cta_href as string | null) ?? null,
      severity: (n.severity as 'info' | 'warning' | 'critical') ?? 'info',
      createdAt: n.created_at as string,
    }));
  } catch {
    return [];
  }
}

// ─── LTV ─────────────────────────────────────────────────────────────────────

export type LTVData = {
  activeMemberCount: number;
  avgMrrCents: number;
  avgTenureMonths: number | null;
  ltv: number | null;
  /** Memberships with status cancelled (CANCELLED_MEMBERSHIP_STATUS), all-time; same rows as the Cancellations list. */
  cancelledMemberCount: number;
  cancelledMemberCountScope: 'all-time';
  /** Cancelled memberships with a start and end date, used for the tenure average. */
  tenureSampleCount: number;
  ltvSource: 'actual' | 'formula';
};

export function countActiveAthletes(active: { kid_id: string | null }[]) {
  return new Set(active.map(row => row.kid_id).filter(Boolean)).size;
}

export async function getLTVData(supabase: SupabaseClient, tenantId: string): Promise<LTVData> {
  const [activeRes, cancelledRes, paymentsRes] = await Promise.all([
    pagedRows<{ amount_cents: number; kid_id: string | null; plan_type?: string | null }>((from, to) => supabase
      .from('memberships')
      .select('amount_cents, kid_id, plan_type')
      .eq('tenant_id', tenantId)
      .eq('status', 'active')
      .order('id')
      .range(from, to)),
    // Same definition and row set as getCancelledMemberships (the Cancellations
    // list): status cancelled, with the athlete and family still on file.
    // Dates are not required to be counted; they only feed the tenure average.
    pagedRows<{ id: string; started_at: string | null; cancel_effective_at: string | null; cancelled_at: string | null }>((from, to) => supabase
      .from('memberships')
      .select('id, started_at, cancel_effective_at, cancelled_at, kids!inner(id), families!inner(id)')
      .eq('tenant_id', tenantId)
      .eq('status', CANCELLED_MEMBERSHIP_STATUS)
      .order('id')
      .range(from, to)),
    pagedRows<{ membership_id: string | null; amount_cents: number }>((from, to) => supabase
      .from('payment_events')
      .select('membership_id, amount_cents')
      .eq('tenant_id', tenantId)
      .eq('status', 'paid')
      .order('id')
      .range(from, to)),
  ]);
  // Never present unavailable data as a verified zero.
  if (activeRes.error || cancelledRes.error || paymentsRes.error) {
    throw new Error('Lifetime value data is unavailable. Please retry.');
  }

  const activeRows = activeRes.rows;
  const cancelledRows = cancelledRes.rows;
  const paymentRows = paymentsRes.rows;

  const activeMemberCount = countActiveAthletes(activeRows);
  // Average MONTHLY revenue: recurring plans only. A one-time pack is not a monthly charge.
  const recurringRows = activeRows.filter(r => r.plan_type !== 'otc');
  const recurringCount = countActiveAthletes(recurringRows);
  const avgMrrCents = recurringCount > 0
    ? Math.round(recurringRows.reduce((s, r) => s + (r.amount_cents ?? 0), 0) / recurringCount)
    : 0;

  const tenures = cancelledRows
    .map(r => {
      const ended = r.cancel_effective_at ?? r.cancelled_at;
      if (!r.started_at || !ended) return null;
      const ms = new Date(ended).getTime() - new Date(r.started_at).getTime();
      return ms > 0 ? ms / (30.44 * 86_400_000) : null;
    })
    .filter((v): v is number => v !== null);

  const avgTenureMonths = tenures.length > 0
    ? Math.round((tenures.reduce((a, b) => a + b, 0) / tenures.length) * 10) / 10
    : null;

  // Try to compute LTV from actual collected payment sums on cancelled memberships
  const cancelledIds = new Set(cancelledRows.map(r => r.id));
  const lifetimeByCancelledMembership: Record<string, number> = {};
  for (const p of paymentRows) {
    if (p.membership_id && cancelledIds.has(p.membership_id)) {
      lifetimeByCancelledMembership[p.membership_id] = (lifetimeByCancelledMembership[p.membership_id] ?? 0) + p.amount_cents;
    }
  }
  const actualLifetimes = Object.values(lifetimeByCancelledMembership);
  const actualLtv = actualLifetimes.length > 0
    ? Math.round(actualLifetimes.reduce((s, v) => s + v, 0) / actualLifetimes.length / 100)
    : null;

  const formulaLtv = avgTenureMonths != null && avgMrrCents > 0
    ? Math.round((avgTenureMonths * avgMrrCents) / 100)
    : null;

  const ltv = actualLtv ?? formulaLtv;
  const ltvSource: 'actual' | 'formula' = actualLtv != null ? 'actual' : 'formula';

  return {
    activeMemberCount, avgMrrCents, avgTenureMonths, ltv,
    cancelledMemberCount: cancelledRows.length,
    cancelledMemberCountScope: 'all-time',
    tenureSampleCount: tenures.length,
    ltvSource,
  };
}

// ─── Coach Hours ─────────────────────────────────────────────────────────────

export type CoachHoursRow = {
  coach_id: string;
  coach_name: string;
  completed_count: number;
  no_show_count: number;
  cancelled_count: number;
  total_hours: number;
  avg_rating: number | null;
  rated_count: number;
  eligible_count: number;
  original_hire_date: string | null;
  first_anniversary: string | null;
  lessons: CoachLessonDetail[];
};

export type LimitCoachHours = (rows: CoachHoursRow[]) => Promise<CoachHoursRow[] | null>;

export type CoachLessonDetail = {
  id: string; kid_name: string; scheduled_start: string; scheduled_end: string;
  actual_coach_name: string | null; scheduled_coach_name?: string | null;
  type_name: string; status: string; rating: number | null;
};

export async function getPlayerCoachingHistory(supabase: SupabaseClient, kidId: string, page: number) {
  const { data, error } = await supabase.rpc('get_player_coaching_history', { p_kid: kidId, p_page: page });
  if (error || !data) throw new Error('Unable to load lesson history. Please retry.');
  const result = data as { rows: CoachLessonDetail[]; total: number };
  const missingIds = (result.rows ?? [])
    .filter(row => !row.actual_coach_name && !row.scheduled_coach_name && row.id)
    .map(row => row.id);
  if (missingIds.length > 0 && typeof supabase.from === 'function') {
    const { data: scheduledRows } = await supabase
      .from('bookings')
      .select('id, coaches(first_name, last_name)')
      .in('id', missingIds);
    if (Array.isArray(scheduledRows) && scheduledRows.length > 0) {
      const scheduledMap = new Map<string, string>();
      for (const row of scheduledRows as Array<{
        id: string;
        coaches:
          | { first_name?: string | null; last_name?: string | null }
          | Array<{ first_name?: string | null; last_name?: string | null }>
          | null;
      }>) {
        const coach = Array.isArray(row.coaches) ? row.coaches[0] : row.coaches;
        const name = [coach?.first_name, coach?.last_name].filter(Boolean).join(' ').trim();
        if (name) scheduledMap.set(row.id, name);
      }
      return {
        total: result.total,
        rows: result.rows.map(row =>
          row.actual_coach_name || row.scheduled_coach_name
            ? row
            : { ...row, scheduled_coach_name: scheduledMap.get(row.id) ?? null },
        ),
      };
    }
  }
  return result;
}
export async function getCoachHours(
  supabase: SupabaseClient,
  tenantId: string,
  startDate: string,
  endDate: string,
  /** Limits the report to the caller's locations. See lib/owner/scopedCoaching. */
  limit?: LimitCoachHours,
): Promise<CoachHoursRow[] | null> {
  const { data, error } = await supabase
    .rpc('get_coaching_report', {
      p_start: startDate,
      p_end: endDate,
    });

  if (error) {
    console.error('[getCoachHours]', error.message);
    return null;
  }

  const rows: CoachHoursRow[] = (data ?? []).map((r: Record<string, unknown>) => ({
    coach_id:        r.coach_id as string,
    coach_name:      r.coach_name as string,
    completed_count: Number(r.completed_count ?? 0),
    no_show_count:   Number(r.no_show_count ?? 0),
    cancelled_count: Number(r.cancelled_count ?? 0),
    total_hours:     Number(r.total_hours ?? 0),
    avg_rating: r.avg_rating == null ? null : Number(r.avg_rating),
    rated_count: Number(r.rated_count ?? 0),
    eligible_count: Number(r.eligible_count ?? 0),
    original_hire_date: r.original_hire_date as string | null,
    first_anniversary: r.first_anniversary as string | null,
    lessons: (r.lessons ?? []) as CoachLessonDetail[],
  }));
  return limit ? limit(rows) : rows;
}

// ─── Revenue Transactions (real payment_events for the report page) ───────────

export type RevenueTransaction = {
  id: string;
  kidId?: string | null;
  membershipId?: string | null;
  date: string;
  createdAt?: string;
  memberName: string;
  planName: string;
  planType: string;
  amountDollars: number;
  paymentMethod: string;
  cardBrand?: string | null;
  cardLast4?: string | null;
  parentEmail?: string | null;
  stripePaymentIntentId?: string | null;
  status: 'paid' | 'failed' | 'refunded' | 'waived';
  refundedAmount?: number;
  disputeState?: string | null;
  disputedAmount?: number;
};

export async function getRevenueTransactions(
  supabase: SupabaseClient,
  tenantId: string,
  startDate: string,
  endDate: string,
): Promise<RevenueTransaction[]> {
  const { gte, lt } = reportWindow(startDate, endDate);
  const read = (columns: string) => readAllRows<unknown>((first, last) => supabase
    .from('payment_events')
    .select(columns)
    .eq('tenant_id', tenantId)
    .eq('memberships.tenant_id', tenantId)
    .eq('memberships.kids.families.tenant_id', tenantId)
    .gte('created_at', gte)
    .lt('created_at', lt)
    .order('created_at', { ascending: false })
    .order('id')
    .range(first, last));

  let res = await read(`
      id, amount_cents, payment_method, status, created_at, stripe_payment_intent_id,
      revenue_category, description, customer_name, pos_order_id,
      memberships(id, kid_id, tenant_id, plan_name, plan_type, kids(first_name, last_name, families!inner(tenant_id, card_brand, card_last4, parent_email)))
    `);

  if (res.error && res.error.message.includes('revenue_category')) {
    res = await read(`
        id, amount_cents, payment_method, status, created_at, stripe_payment_intent_id,
        memberships(id, kid_id, tenant_id, plan_name, plan_type, kids(first_name, last_name, families!inner(tenant_id, card_brand, card_last4, parent_email)))
      `);
  }

  const { data, error } = res;
  if (error) {
    console.error('[getRevenueTransactions]', error.message);
    throw new Error('Unable to load transaction history. Please retry.');
  }

  const revIds = (data ?? []).map(e => (e as { id: string }).id);
  const revAdjustments = await getPaymentAdjustments(supabase, tenantId, {
    paymentEventIds: revIds,
  });

  return (data ?? []).map(e => {
    const row = e as unknown as {
      id: string;
      amount_cents: number;
      payment_method: string | null;
      status: string;
      created_at: string;
      stripe_payment_intent_id?: string | null;
      revenue_category?: string | null;
      description?: string | null;
      customer_name?: string | null;
      pos_order_id?: string | null;
      pos_orders?: { tenant_id:string; receipt_email:string|null; customer_email:string|null; card_brand:string|null; card_last4:string|null; pos_order_items:{category:string}[] } | null;
      memberships: {
        id: string;
        kid_id: string;
        tenant_id: string;
        plan_name: string;
        plan_type: string;
        kids: {
          first_name: string;
          last_name: string | null;
          families?: { card_brand?: string | null; card_last4?: string | null; parent_email?: string | null } | Array<{ card_brand?: string | null; card_last4?: string | null; parent_email?: string | null }> | null;
        } | Array<{
          first_name: string;
          last_name: string | null;
          families?: { card_brand?: string | null; card_last4?: string | null; parent_email?: string | null } | Array<{ card_brand?: string | null; card_last4?: string | null; parent_email?: string | null }> | null;
        }> | null;
      } | null;
    };
    const mem = row.memberships;
    const d = new Date(row.created_at);
    const kid = Array.isArray(mem?.kids) ? (mem.kids.length === 1 ? mem.kids[0] : null) : mem?.kids;
    const fam = Array.isArray(kid?.families) ? (kid.families[0] ?? null) : kid?.families ?? null;
    const pos = row.pos_orders?.tenant_id === tenantId ? row.pos_orders : null;
    const category = pos?.pos_order_items?.length && pos.pos_order_items.every(i => i.category === 'other') ? 'other' : row.revenue_category;
    const isNonMembership = Boolean(row.pos_order_id) || (row.revenue_category != null && row.revenue_category !== 'membership');
    const memberName = kid
      ? [kid.first_name, kid.last_name].filter(Boolean).join(' ')
      : row.customer_name?.trim() || (isNonMembership ? 'Walk-in Customer' : '—');
    const planName = mem?.plan_name ?? row.description?.trim() ?? (isNonMembership ? 'Retail Sale' : '—');
    const planType = mem?.plan_type
      ? mem.plan_type.toUpperCase()
      : isNonMembership
        ? (category ?? 'retail').toUpperCase().replace('_', '-')
        : '—';
    const adj = revAdjustments.byPaymentId.get(row.id);
    return {
      id:            row.id,
      membershipId: mem?.tenant_id === tenantId ? mem.id : null,
      kidId: kid && mem?.tenant_id === tenantId ? mem.kid_id : null,
      date:          formatDateInTimeZone(d, REPORT_TIME_ZONE) ?? '',
      createdAt:     row.created_at,
      memberName,
      planName,
      planType,
      amountDollars: row.amount_cents / 100,
      paymentMethod: (row.payment_method ?? 'eft').toUpperCase(),
      cardBrand: pos?.card_brand ?? fam?.card_brand ?? null,
      cardLast4: pos?.card_last4 ?? fam?.card_last4 ?? null,
      parentEmail: pos?.customer_email ?? pos?.receipt_email ?? fam?.parent_email ?? null,
      stripePaymentIntentId: row.stripe_payment_intent_id ?? null,
      status:        row.status as 'paid' | 'failed' | 'refunded' | 'waived',
      refundedAmount: adj?.refundedDollars ?? 0,
      disputeState: adj?.disputeState ?? null,
      disputedAmount: adj?.disputedDollars ?? 0,
    };
  });
}

// ─── Tenant / Location Name ──────────────────────────────────────────────────

export async function getTenantName(supabase: SupabaseClient, tenantId: string): Promise<string> {
  const { data } = await supabase
    .from('tenants')
    .select('name')
    .eq('id', tenantId)
    .single();
  return data?.name ?? 'Your Location';
}

/**
 * Look up a tenant name by slug using a service-role client (bypasses RLS).
 * Used as a fallback when the caller's JWT lacks a `tenant_id` claim — e.g.
 * sessions issued before the custom_access_token_hook was updated for
 * owner/admin accounts.
 */
export async function getTenantNameBySlug(
  serviceSupabase: SupabaseClient,
  slug: string,
): Promise<string> {
  const { data } = await serviceSupabase
    .from('tenants')
    .select('name')
    .eq('slug', slug)
    .single();
  return data?.name ?? 'Your Location';
}

// ─── Location Stripe Status ───────────────────────────────────────────────────

export type LocationStripeStatus = {
  id: string;
  name: string;
  stripe_account_id: string | null;
  stripe_onboarding_status: 'not_connected' | 'pending' | 'connected' | 'restricted';
  stripe_account_name: string | null;
  stripe_payout_interval: string | null;
  stripe_account_controller_mode?: string | null;
  stripe_payout_alert_status?: 'none' | 'payout_failed' | 'dispute_open' | 'action_required' | null;
  stripe_payout_alert_message?: string | null;
  stripe_payout_alert_at?: string | null;
  stripe_last_payout_status?: string | null;
  stripe_last_payout_amount_cents?: number | null;
  stripe_last_payout_at?: string | null;
  stripe_open_dispute_count?: number;
};

export async function getLocationsStripeStatus(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<LocationStripeStatus[]> {
  if (!tenantId) return [];
  const fullSelect =
    'id, name, stripe_account_id, stripe_onboarding_status, stripe_account_name, stripe_payout_interval, ' +
    'stripe_account_controller_mode, stripe_payout_alert_status, stripe_payout_alert_message, ' +
    'stripe_payout_alert_at, stripe_last_payout_status, stripe_last_payout_amount_cents, ' +
    'stripe_last_payout_at, stripe_open_dispute_count';

  let res = await supabase
    .from('locations')
    .select(fullSelect)
    .eq('tenant_id', tenantId)
    .order('name');

  if (res.error) {
    // Graceful fallback if the Task #923 migration columns have not been applied yet
    res = await supabase
      .from('locations')
      .select('id, name, stripe_account_id, stripe_onboarding_status, stripe_account_name, stripe_payout_interval')
      .eq('tenant_id', tenantId)
      .order('name') as typeof res;
  }

  if (res.error) throw new Error('Unable to load payment connection status. Please retry.');
  const rows = (res.data ?? []) as unknown as Array<Record<string, unknown>>;

  return rows.map(row => ({
    id: row.id as string,
    name: row.name as string,
    stripe_account_id: (row.stripe_account_id as string | null) ?? null,
    stripe_onboarding_status: ((row.stripe_onboarding_status as string | null) ?? 'not_connected') as LocationStripeStatus['stripe_onboarding_status'],
    stripe_account_name: (row.stripe_account_name as string | null) ?? null,
    stripe_payout_interval: (row.stripe_payout_interval as string | null) ?? null,
    stripe_account_controller_mode: (row.stripe_account_controller_mode as string | null) ?? null,
    stripe_payout_alert_status: ((row.stripe_payout_alert_status as string | null) ?? null) as LocationStripeStatus['stripe_payout_alert_status'],
    stripe_payout_alert_message: (row.stripe_payout_alert_message as string | null) ?? null,
    stripe_payout_alert_at: (row.stripe_payout_alert_at as string | null) ?? null,
    stripe_last_payout_status: (row.stripe_last_payout_status as string | null) ?? null,
    stripe_last_payout_amount_cents: typeof row.stripe_last_payout_amount_cents === 'number' ? row.stripe_last_payout_amount_cents : null,
    stripe_last_payout_at: (row.stripe_last_payout_at as string | null) ?? null,
    stripe_open_dispute_count: typeof row.stripe_open_dispute_count === 'number' ? row.stripe_open_dispute_count : 0,
  }));
}

/** Convenience: returns the first location's stripe status (for dashboard banner). */
export async function getLocationStripeStatus(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<LocationStripeStatus | null> {
  const all = await getLocationsStripeStatus(supabase, tenantId);
  return all[0] ?? null;
}

// ─── Today at a Glance ───────────────────────────────────────────────────────

export type TodayBooking = {
  id: string;
  kidId?: string | null;
  kidName: string;
  coachId: string | null;
  coachName: string;
  sessionType: string;
  basePriceCents: number;
  status: string;
  attendedAt?: string | null;
  scheduledStart: string;
  scheduledEnd: string;
  cage: string | null;
};

export type UpcomingBooking = TodayBooking & {
  dateLabel: string;
};

export type TodayStats = {
  sessionsToday: number;
  revenueToday: number;
  collectedToday: number;
  collectedTodayCount: number;
  activeMembers: number;
  coachesToday: number;
};

export type TodayAtAGlanceData = {
  stats: TodayStats;
  todayBookings: TodayBooking[];
  upcomingBookings: UpcomingBooking[];
  preChargeReevalCount: number;
  anniversaryCount: number;
};

export async function getTodayAtAGlanceData(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<TodayAtAGlanceData> {
  const now = new Date();
  const todayStart = new Date(now); todayStart.setHours(0, 0, 0, 0);
  const todayEnd   = new Date(now); todayEnd.setHours(23, 59, 59, 999);
  const next48hEnd = new Date(todayEnd.getTime() + 48 * 3_600_000);

  const BOOKING_SELECT = `
    id, kid_id, scheduled_start, scheduled_end, cage_number, status, attended_at, coach_id,
    session_types(name, base_price_cents),
    kids(first_name, last_name),
    coaches(first_name, last_name)
  `;

  const [bookingsTodayRes, upcomingRes, membershipsRes, activeMembershipsRes, recentMeasurementsRes, paidTodayRes] = await Promise.all([
    supabase
      .from('bookings')
      .select(BOOKING_SELECT)
      .eq('tenant_id', tenantId)
      .gte('scheduled_start', todayStart.toISOString())
      .lte('scheduled_start', todayEnd.toISOString())
      .order('scheduled_start'),

    supabase
      .from('bookings')
      .select(BOOKING_SELECT)
      .eq('tenant_id', tenantId)
      .gt('scheduled_start', todayEnd.toISOString())
      .lte('scheduled_start', next48hEnd.toISOString())
      .order('scheduled_start'),

    supabase
      .from('memberships')
      .select('family_id')
      .eq('tenant_id', tenantId)
      .eq('status', 'active'),

    supabase
      .from('memberships')
      .select('kid_id, billing_anchor_day, started_at, plan_type')
      .eq('tenant_id', tenantId)
      .eq('status', 'active'),

    supabase
      .from('coaching_measurements')
      .select('kid_id, recorded_on')
      .eq('tenant_id', tenantId)
      .order('recorded_on', { ascending: false }),

    supabase
      .from('payment_events')
      .select('amount_cents')
      .eq('tenant_id', tenantId)
      .eq('status', 'paid')
      .gte('created_at', todayStart.toISOString())
      .lte('created_at', todayEnd.toISOString()),
  ]);

  if ([bookingsTodayRes, upcomingRes, membershipsRes].some(r => r.error)) {
    throw new Error('Unable to load today’s activity. Please retry.');
  }

  type RawBookingRow = {
    id: string;
    kid_id: string | null;
    scheduled_start: string;
    scheduled_end: string | null;
    cage_number: string | number | null;
    status: string;
    attended_at?: string | null;
    coach_id: string | null;
    session_types: unknown;
    kids: unknown;
    coaches: unknown;
  };

  function mapBooking(b: RawBookingRow): TodayBooking {
    const kid   = b.kids    as { first_name: string; last_name: string | null } | null;
    const coach = b.coaches as { first_name: string; last_name: string | null } | null;
    const st    = b.session_types as { name: string; base_price_cents: number } | null;
    return {
      id:             b.id,
      kidId:          b.kid_id,
      kidName:        kid   ? [kid.first_name,   kid.last_name  ].filter(Boolean).join(' ') : 'Unknown',
      coachId:        b.coach_id ?? null,
      coachName:      coach ? [coach.first_name, coach.last_name].filter(Boolean).join(' ') : '—',
      sessionType:    st?.name ?? 'Private',
      basePriceCents: st?.base_price_cents ?? 0,
      status:         b.status,
      attendedAt:     b.attended_at ?? null,
      scheduledStart: b.scheduled_start,
      scheduledEnd:   b.scheduled_end ?? b.scheduled_start,
      cage:           b.cage_number ? `Cage ${b.cage_number}` : null,
    };
  }

  const todayBookings = ((bookingsTodayRes.data ?? []) as RawBookingRow[]).map(mapBooking);

  const MONTH_LABELS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const DAY_LABELS   = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const tomorrow     = new Date(now); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(0, 0, 0, 0);
  const tomorrowEnd  = new Date(tomorrow); tomorrowEnd.setHours(23, 59, 59, 999);

  const upcomingBookings: UpcomingBooking[] = ((upcomingRes.data ?? []) as RawBookingRow[]).map(b => {
    const booking = mapBooking(b);
    const d = new Date(b.scheduled_start);
    const isTomorrow = d >= tomorrow && d <= tomorrowEnd;
    const dateLabel = isTomorrow
      ? `Tomorrow · ${MONTH_LABELS[d.getMonth()]} ${d.getDate()}`
      : `${DAY_LABELS[d.getDay()]} · ${MONTH_LABELS[d.getMonth()]} ${d.getDate()}`;
    return { ...booking, dateLabel };
  });

  // Count distinct families (not raw membership rows) to avoid overcounting multi-kid families
  const activeMembers = new Set((membershipsRes.data ?? []).map((m: { family_id: string }) => m.family_id)).size;

  // Revenue = sum of base_price_cents for confirmed + completed bookings today
  // (excludes cancelled/no_show so operators see billable session value)
  const revenueToday = todayBookings
    .filter(b => b.status === 'confirmed' || b.status === 'completed')
    .reduce((s, b) => s + b.basePriceCents, 0) / 100;

  // Count distinct coaches by ID (not name string) to avoid duplicate-name false negatives
  const coachesToday = new Set(todayBookings.map(b => b.coachId).filter(Boolean)).size;

  // Pre-billing re-eval alert: active EFT members with billing anchor within 10 days who lack a recent re-eval
  type ActiveMemberRow = { kid_id: string | null; billing_anchor_day: number | null; started_at: string; plan_type: string };
  type MeasurementRow = { kid_id: string; recorded_on: string };
  const lastReevalMap: Record<string, string> = {};
  for (const m of ((recentMeasurementsRes.data ?? []) as MeasurementRow[])) {
    if (!lastReevalMap[m.kid_id]) lastReevalMap[m.kid_id] = m.recorded_on;
  }
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const tenDaysFromNow = new Date(today.getTime() + 10 * 86_400_000);
  let preChargeReevalCount = 0;
  for (const mem of ((activeMembershipsRes.data ?? []) as ActiveMemberRow[])) {
    if (!mem.kid_id || mem.plan_type !== 'eft' || !mem.billing_anchor_day) continue;
    // Compute next billing date
    const anchorDay = mem.billing_anchor_day;
    const nextBilling = new Date(today.getFullYear(), today.getMonth(), anchorDay);
    if (nextBilling < today) nextBilling.setMonth(nextBilling.getMonth() + 1);
    if (nextBilling > tenDaysFromNow) continue;
    // Check if no re-eval in past 30 days
    const lastReeval = lastReevalMap[mem.kid_id] ?? null;
    const daysSinceReeval = lastReeval
      ? Math.floor((today.getTime() - new Date(lastReeval).getTime()) / 86_400_000)
      : 9999;
    if (daysSinceReeval > 30) preChargeReevalCount++;
  }

  // Anniversary count: members with started_at anniversary within 7 days
  let anniversaryCount = 0;
  for (const mem of ((activeMembershipsRes.data ?? []) as ActiveMemberRow[])) {
    if (!mem.started_at) continue;
    const start = new Date(mem.started_at);
    // Build this year's anniversary date
    const anniversary = new Date(today.getFullYear(), start.getMonth(), start.getDate());
    if (anniversary < today) anniversary.setFullYear(anniversary.getFullYear() + 1);
    const daysUntil = Math.floor((anniversary.getTime() - today.getTime()) / 86_400_000);
    if (daysUntil <= 7) anniversaryCount++;
  }

  const paidTodayRows = (paidTodayRes.data ?? []) as Array<{ amount_cents: number | null }>;
  const collectedToday = paidTodayRows.reduce((s, e) => s + (e.amount_cents ?? 0), 0) / 100;
  const collectedTodayCount = paidTodayRows.length;

  return {
    stats: {
      sessionsToday: todayBookings.length,
      revenueToday,
      collectedToday,
      collectedTodayCount,
      activeMembers,
      coachesToday,
    },
    todayBookings,
    upcomingBookings,
    preChargeReevalCount,
    anniversaryCount,
  };
}

// ─── Cancelled Memberships ───────────────────────────────────────────────────

export const CANCELLATION_REASONS = ['Schedule', 'Price', 'Distance', 'Competitor', 'Quit Sport', 'Other'] as const;
export type CancellationReason = typeof CANCELLATION_REASONS[number];

export type CancelledMembership = {
  id: string;
  kidName: string;
  parentName: string;
  parentEmail: string;
  parentPhone: string | null;
  planName: string;
  planType: 'eft' | 'otc';
  cancelledAt: string;
  cancelledAtLabel: string;
  sessionsUnused: number | null;
  amountCents: number;
  cancellationReason: CancellationReason | null;
  competitorName: string | null;
};

export async function getCancelledMemberships(
  supabase: SupabaseClient,
  tenantId: string,
  since: Date,
): Promise<CancelledMembership[]> {
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  const { data, error } = await supabase
    .from('memberships')
    .select(`
      id, plan_name, plan_type, amount_cents, cancelled_at, sessions_remaining, cancellation_reason, competitor_name,
      kids!inner(first_name, last_name, families!inner(tenant_id)),
      families!inner(parent_first_name, parent_last_name, parent_email, parent_phone)
    `)
    .eq('tenant_id', tenantId)
    .eq('kids.families.tenant_id', tenantId)
    .eq('families.tenant_id', tenantId)
    .eq('status', CANCELLED_MEMBERSHIP_STATUS)
    .gte('cancelled_at', since.toISOString())
    .order('cancelled_at', { ascending: false });

  if (error) throw new Error('Unable to load cancellation history. Please retry.');
  if (!data) return [];

  return data.map(r => {
    const kid = r.kids as unknown as { first_name: string; last_name: string | null };
    const fam = r.families as unknown as { parent_first_name: string; parent_last_name: string | null; parent_email: string; parent_phone: string | null };
    const d = r.cancelled_at ? new Date(r.cancelled_at) : new Date();
    return {
      id: r.id,
      kidName: [kid.first_name, kid.last_name].filter(Boolean).join(' '),
      parentName: [fam.parent_first_name, fam.parent_last_name].filter(Boolean).join(' '),
      parentEmail: fam.parent_email,
      parentPhone: fam.parent_phone ?? null,
      planName: r.plan_name,
      planType: r.plan_type as 'eft' | 'otc',
      cancelledAt: r.cancelled_at ?? '',
      cancelledAtLabel: `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`,
      sessionsUnused: r.plan_type === 'otc' ? (r.sessions_remaining ?? null) : null,
      amountCents: r.amount_cents ?? 0,
      cancellationReason: (r.cancellation_reason as CancellationReason | null) ?? null,
      competitorName: (r as unknown as { competitor_name?: string | null }).competitor_name ?? null,
    };
  });
}

// ─── Expiring Packs ──────────────────────────────────────────────────────────

export type ExpiringPack = {
  id: string;
  kidName: string;
  parentName: string;
  parentEmail: string;
  parentPhone: string | null;
  planName: string;
  sessionsRemaining: number | null;
  expiresAt: string;
  expiresAtLabel: string;
  isExpired: boolean;
  daysUntilExpiry: number;
  hasUnusedSessions: boolean;
};

export async function getExpiringPacks(
  supabase: SupabaseClient,
  tenantId: string,
  strict = false,
): Promise<ExpiringPack[]> {
  const now = new Date();
  const lookback  = new Date(now.getTime() - 30 * 86_400_000);
  const lookahead = new Date(now.getTime() + 60 * 86_400_000);
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  const { data, error } = await supabase
    .from('memberships')
    .select(`
      id, plan_name, sessions_remaining, expires_at, status,
      kids!inner(first_name, last_name),
      families!inner(parent_first_name, parent_last_name, parent_email, parent_phone)
    `)
    .eq('tenant_id', tenantId)
    .eq('plan_type', 'otc')
    .not('expires_at', 'is', null)
    .gte('expires_at', lookback.toISOString())
    .lte('expires_at', lookahead.toISOString())
    .order('expires_at', { ascending: true });

  if (error && strict) throw new Error("Pack follow-up could not be loaded.");
  if (error || !data) return [];

  return data.map(r => {
    const kid = r.kids as unknown as { first_name: string; last_name: string | null };
    const fam = r.families as unknown as { parent_first_name: string; parent_last_name: string | null; parent_email: string; parent_phone: string | null };
    const d = new Date(r.expires_at!);
    const msUntil = d.getTime() - now.getTime();
    const daysUntilExpiry = Math.ceil(msUntil / 86_400_000);
    const sessionsRemaining = r.sessions_remaining ?? null;
    return {
      id: r.id,
      kidName: [kid.first_name, kid.last_name].filter(Boolean).join(' '),
      parentName: [fam.parent_first_name, fam.parent_last_name].filter(Boolean).join(' '),
      parentEmail: fam.parent_email,
      parentPhone: fam.parent_phone ?? null,
      planName: r.plan_name,
      sessionsRemaining,
      expiresAt: r.expires_at!,
      expiresAtLabel: `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`,
      isExpired: daysUntilExpiry < 0,
      daysUntilExpiry,
      hasUnusedSessions: (sessionsRemaining ?? 0) > 0,
    };
  });
}

// ─── Low Balance Packs ───────────────────────────────────────────────────────

export type LowBalancePack = {
  id: string;
  kidName: string;
  parentName: string;
  parentEmail: string;
  parentPhone: string | null;
  planName: string;
  sessionsRemaining: number;
  sessionsTotal: number;
  lastSessionDate: string | null;
  lastSessionLabel: string;
};

export async function getLowBalancePacks(
  supabase: SupabaseClient,
  tenantId: string,
  strict = false,
): Promise<LowBalancePack[]> {
  const { data, error } = await supabase
    .from('memberships')
    .select(`
      id, plan_name, sessions_remaining, sessions_total, kid_id,
      kids!inner(first_name, last_name),
      families!inner(parent_first_name, parent_last_name, parent_email, parent_phone)
    `)
    .eq('tenant_id', tenantId)
    .eq('plan_type', 'otc')
    .eq('status', 'active')
    .not('sessions_remaining', 'is', null)
    .not('sessions_total', 'is', null)
    .order('sessions_remaining', { ascending: true });

  if (error && strict) throw new Error("Pack follow-up could not be loaded.");
  if (error || !data) return [];

  const lowBalance = data.filter(r => {
    const rem = r.sessions_remaining ?? 0;
    const tot = r.sessions_total ?? 1;
    const threshold = Math.max(5, Math.floor(tot * 0.2));
    return rem <= threshold;
  });

  if (lowBalance.length === 0) return [];

  const kidIds = lowBalance.map(r => r.kid_id);
  const { data: bookings } = await supabase
    .from('bookings')
    .select('kid_id, scheduled_start')
    .eq('tenant_id', tenantId)
    .eq('status', 'completed')
    .in('kid_id', kidIds)
    .order('scheduled_start', { ascending: false });

  const lastByKid: Record<string, string> = {};
  for (const b of (bookings ?? [])) {
    if (!lastByKid[b.kid_id]) lastByKid[b.kid_id] = b.scheduled_start;
  }

  return lowBalance.map(r => {
    const kid = r.kids as unknown as { first_name: string; last_name: string | null };
    const fam = r.families as unknown as { parent_first_name: string; parent_last_name: string | null; parent_email: string; parent_phone: string | null };
    const lastTs = lastByKid[r.kid_id] ?? null;
    return {
      id: r.id,
      kidName: [kid.first_name, kid.last_name].filter(Boolean).join(' '),
      parentName: [fam.parent_first_name, fam.parent_last_name].filter(Boolean).join(' '),
      parentEmail: fam.parent_email,
      parentPhone: fam.parent_phone ?? null,
      planName: r.plan_name,
      sessionsRemaining: r.sessions_remaining ?? 0,
      sessionsTotal: r.sessions_total ?? 0,
      lastSessionDate: lastTs,
      lastSessionLabel: relativeTime(lastTs),
    };
  });
}

// ── Pause Analytics ─────────────────────────────────────────────────────────

export type PauseAnalyticsRow = {
  month: string;
  newPauses: number;
  reactivated: number;
  convertedToCancel: number;
  avgDurationDays: number | null;
};

export type PauseAnalytics = {
  kpis: {
    currentlyPaused: number;
    pauseToCancelRate: number | null;
    avgPauseDurationDays: number | null;
    reactivationRate: number | null;
  };
  rows: PauseAnalyticsRow[];
};

export async function getPauseAnalytics(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<PauseAnalytics> {
  const ninetyDaysAgo = new Date(Date.now() - 90 * 86_400_000).toISOString();

  const { data: rows } = await (supabase as unknown as import('@supabase/supabase-js').SupabaseClient)
    .from('memberships')
    .select('status, paused_at, cancelled_at, pause_start, pause_end')
    .eq('tenant_id', tenantId)
    .or(`paused_at.gte.${ninetyDaysAgo},cancelled_at.gte.${ninetyDaysAgo},status.eq.paused`);

  type Row = { status: string; paused_at: string | null; cancelled_at: string | null; pause_start: string | null; pause_end: string | null };
  const all = (rows ?? []) as Row[];

  const currentlyPaused = all.filter(r => r.status === 'paused').length;

  // group pauses by calendar month
  const monthMap = new Map<string, { pauses: number; cancels: number; stillPaused: number; durations: number[] }>();
  const getOrCreate = (m: string) => {
    if (!monthMap.has(m)) monthMap.set(m, { pauses: 0, cancels: 0, stillPaused: 0, durations: [] });
    return monthMap.get(m)!;
  };

  for (const r of all) {
    if (r.paused_at && r.paused_at >= ninetyDaysAgo) {
      const month = r.paused_at.slice(0, 7); // 'YYYY-MM'
      const bucket = getOrCreate(month);
      bucket.pauses += 1;
      if (r.status === 'paused') bucket.stillPaused += 1;
      if (r.pause_start && r.pause_end) {
        const days = Math.round((new Date(r.pause_end).getTime() - new Date(r.pause_start).getTime()) / 86_400_000);
        if (days > 0) bucket.durations.push(days);
      }
    }
    if (r.cancelled_at && r.cancelled_at >= ninetyDaysAgo && r.paused_at) {
      const month = r.cancelled_at.slice(0, 7);
      getOrCreate(month).cancels += 1;
    }
  }

  const sortedMonths = [...monthMap.keys()].sort();
  const analyticsRows: PauseAnalyticsRow[] = sortedMonths.map(m => {
    const b = monthMap.get(m)!;
    const avgDuration = b.durations.length > 0
      ? Math.round(b.durations.reduce((s, d) => s + d, 0) / b.durations.length)
      : null;
    return {
      month: new Date(m + '-01').toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
      newPauses: b.pauses,
      // Back in service: paused in this month, and neither cancelled nor still paused.
      reactivated: Math.max(0, b.pauses - b.cancels - b.stillPaused),
      convertedToCancel: b.cancels,
      avgDurationDays: avgDuration,
    };
  });

  const totalPauses = analyticsRows.reduce((s, r) => s + r.newPauses, 0);
  const totalCancels = analyticsRows.reduce((s, r) => s + r.convertedToCancel, 0);
  const totalReactivated = analyticsRows.reduce((s, r) => s + r.reactivated, 0);
  const allDurations = [...monthMap.values()].flatMap(b => b.durations);
  const avgPauseDuration = allDurations.length > 0
    ? Math.round(allDurations.reduce((s, d) => s + d, 0) / allDurations.length)
    : null;

  return {
    kpis: {
      currentlyPaused,
      pauseToCancelRate: totalPauses > 0 ? Math.round((totalCancels / totalPauses) * 100) : null,
      avgPauseDurationDays: avgPauseDuration,
      reactivationRate: totalPauses > 0 ? Math.round((totalReactivated / totalPauses) * 100) : null,
    },
    rows: analyticsRows,
  };
}

export async function getCancellationDropOff(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<CancellationDropOffData> {
  const rows: CancelledMembershipTenureRow[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase
      .from('memberships')
      .select('started_at, cancel_effective_at, cancelled_at')
      .eq('tenant_id', tenantId)
      .eq('status', 'cancelled')
      .not('started_at', 'is', null)
      .order('id')
      .range(offset, offset + 999);
    if (error) throw error;
    const batch = (data ?? []) as CancelledMembershipTenureRow[];
    rows.push(...batch);
    if (batch.length < 1000) break;
  }
  return computeCancellationDropOff(rows);
}
