import type { SupabaseClient } from '@supabase/supabase-js';

import { getPaymentAdjustments } from '@/lib/billing/adjustments';
import { currentPause, pauseHistory } from '@/lib/owner/pauseDetails';
import { getRiskDetails } from '@/lib/owner/riskDetails';
import { formatShortTxId } from '@/lib/transactionsTableUtils';
import { deriveMemberStatus } from '@/lib/memberDirectoryUtils';
import { getPlayerCoachingHistory, type MemberDetail } from '@/lib/supabase/ownerQueries';
import type { getScopedPlayer } from '@/lib/supabase/playerProfile';

/**
 * Everything the web player page shows around one membership, for the phone.
 * The queries mirror app/owner/players/[id]/page.tsx.
 */
const PAGE_SIZE = 50;

type Player = NonNullable<Awaited<ReturnType<typeof getScopedPlayer>>>;

const dayLabel = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export async function loadWaiver(db: SupabaseClient, tenantId: string, familyId: string) {
  let waiverStatus: 'signed' | 'unsigned' | 'outdated' | null = null;
  let waiverSignedAt: string | null = null;
  const active = await db.from('waivers').select('id').eq('tenant_id', tenantId).eq('is_active', true).maybeSingle();
  if (active.error) throw new Error('Unable to load waiver status.');
  if (active.data) {
    const signed = await db.from('family_waivers').select('signed_at')
      .eq('family_id', familyId).eq('waiver_id', active.data.id).maybeSingle();
    if (signed.error) throw new Error('Unable to load waiver status.');
    waiverSignedAt = signed.data?.signed_at ?? null;
    const previous = signed.data ? null : await db.from('family_waivers').select('id')
      .eq('family_id', familyId).limit(1).maybeSingle();
    if (previous?.error) throw new Error('Unable to load waiver status.');
    waiverStatus = signed.data ? 'signed' : previous?.data ? 'outdated' : 'unsigned';
  }
  return { waiverStatus, waiverSignedAt };
}

async function loadPayments(db: SupabaseClient, tenantId: string, player: Player, page: number) {
  const ids = player.memberships.map((m) => m.id);
  if (!ids.length) return { rows: [], page, pageSize: PAGE_SIZE, total: 0 };
  const res = await db.from('payment_events')
    .select('id, membership_id, created_at, amount_cents, payment_method, status, stripe_payment_intent_id', { count: 'exact' })
    .eq('tenant_id', tenantId).in('membership_id', ids)
    .order('created_at', { ascending: false }).order('id')
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (res.error) throw new Error('Unable to load payment history.');
  const adjustments = await getPaymentAdjustments(db, tenantId, { paymentEventIds: (res.data ?? []).map((p) => p.id as string) });
  return {
    page,
    pageSize: PAGE_SIZE,
    total: res.count ?? 0,
    rows: (res.data ?? []).map((p) => ({
      id: p.id as string,
      reference: formatShortTxId(p.id as string, p.stripe_payment_intent_id as string | null),
      date: dayLabel(p.created_at as string),
      amount: (p.amount_cents as number) / 100,
      status: p.status as string,
      method: ((p.payment_method as string | null) ?? 'Unavailable').toUpperCase(),
      packageName: player.memberships.find((m) => m.id === p.membership_id)?.plan_name ?? 'Unavailable',
      adjustments: (adjustments.byPaymentId.get(p.id as string)?.items ?? []).map((a) => ({
        id: a.id,
        kind: a.kind,
        amount: a.amount,
        state: a.state,
        reason: a.reason,
        date: dayLabel(a.updatedAt || a.createdAt),
        createdAt: a.createdAt,
      })),
    })),
  };
}

export async function loadPlayerRecord(input: {
  db: SupabaseClient;
  /** Runs as the signed-in staff member; the session history RPC checks auth.uid(). */
  userClient: SupabaseClient;
  tenantId: string;
  player: Player;
  paymentsPage: number;
  sessionsPage: number;
}) {
  const { db, userClient, tenantId, player } = input;
  const [waiver, payments, history, siblings] = await Promise.all([
    loadWaiver(db, tenantId, player.kid.family_id),
    loadPayments(db, tenantId, player, input.paymentsPage),
    getPlayerCoachingHistory(userClient, player.kid.id, input.sessionsPage),
    db.from('kids').select('id, first_name, last_name, age_group').eq('family_id', player.kid.family_id)
      .order('first_name', { ascending: true }),
  ]);
  return {
    ...waiver,
    payments,
    sessions: {
      page: input.sessionsPage,
      pageSize: PAGE_SIZE,
      total: history.total,
      rows: history.rows.map((lesson) => ({
        id: lesson.id,
        startsAt: lesson.scheduled_start,
        instructor: lesson.actual_coach_name
          ?? (lesson.scheduled_coach_name ? `${lesson.scheduled_coach_name} (scheduled)` : 'Not recorded'),
        type: lesson.type_name || 'Not recorded',
        status: lesson.status,
        rating: lesson.rating ?? null,
      })),
    },
    memberships: player.memberships.map((m) => ({
      id: m.id as string,
      planName: m.plan_name as string,
      planType: m.plan_type as string,
      status: m.status as string,
      startedAt: (m.started_at as string | null) ?? null,
      sessionsRemaining: (m.sessions_remaining as number | null) ?? null,
      sessionsTotal: (m.sessions_total as number | null) ?? null,
    })),
    athlete: {
      firstName: (player.kid.first_name as string | null) ?? '',
      lastName: (player.kid.last_name as string | null) ?? null,
      birthday: (player.kid.birthday as string | null) ?? null,
      sportType: (player.kid.sport_type as string | null) ?? null,
      ageGroup: (player.kid.age_group as string | null) ?? null,
      competitionLevel: (player.kid.competition_level as string | null) ?? null,
    },
    parent: {
      firstName: (player.family.parent_first_name as string | null) ?? '',
      lastName: (player.family.parent_last_name as string | null) ?? null,
      email: (player.family.parent_email as string | null) ?? '',
      phone: (player.family.parent_phone as string | null) ?? null,
    },
    siblings: (siblings.data ?? []).filter((s) => s.id !== player.kid.id).map((s) => ({
      kidId: s.id as string,
      name: [s.first_name, s.last_name].filter(Boolean).join(' ') || 'Sibling',
      ageGroup: (s.age_group as string | null) ?? null,
    })),
  };
}

const TIMELINE_CATEGORY_LABELS: Record<string, string> = {
  payment: 'Payment', membership: 'Membership', communication: 'Message', call: 'Call',
  appointment: 'Appointment', stage: 'Pipeline', workflow: 'Workflow',
};

/** The web Activity Timeline rows of MemberDetailContent, including its pause-history wording. */
export function activityTimeline(detail: MemberDetail) {
  const pauses = new Map((detail.adminEvents ?? [])
    .filter((event) => event.eventType === 'pause')
    .map((event) => [`mem:admin:${event.id}`, { ...pauseHistory(event), by: event.createdBy }]));
  return (detail.timeline ?? []).map((event) => {
    const history = pauses.get(event.id);
    return {
      id: event.id,
      kind: event.kind,
      categoryLabel: TIMELINE_CATEGORY_LABELS[event.category ?? event.kind] ?? 'Session',
      title: history?.title ?? event.title,
      subtitle: history ? `${history.detail} · By ${history.by}` : event.subtitle,
      dateLabel: event.dateLabel,
      status: event.status,
    };
  });
}

/** The membership panels of MemberDetailContent that need server-side rules. */
export function membershipPanels(detail: MemberDetail) {
  const events = detail.adminEvents ?? [];
  const pause = currentPause(detail, events, detail.pauseHistoryUnavailable);
  const derived = deriveMemberStatus({
    status: detail.status,
    atRisk: detail.atRisk,
  });
  return {
    billingAnchorDay: detail.billingAnchorDay,
    pauseSummary: pause,
    pauseHistoryUnavailable: Boolean(detail.pauseHistoryUnavailable),
    riskDetails: getRiskDetails(
      {
        status: detail.status,
        churnRisk: detail.churnRisk,
        engagementScore: detail.engagementScore,
        riskReason: detail.riskReason,
        riskReasons: detail.riskReasons,
      },
      { isAtRisk: derived === 'at_risk' || detail.status === 'at-risk' },
    ),
    isFutureFirstCharge: detail.planType === 'eft'
      && Boolean(detail.nextBillingAt)
      && new Date(detail.nextBillingAt!).getTime() > Date.now()
      && !detail.recentPayments.some((p) => p.status === 'paid'),
    scheduledCharges: detail.scheduledCharges ?? [],
    statusHistory: events.map((event) => {
      const history = event.eventType === 'pause' ? pauseHistory(event) : null;
      return {
        id: event.id,
        title: history?.title ?? event.eventType.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        detail: history?.detail ?? event.note,
        date: dayLabel(event.createdAt),
        by: event.createdBy,
      };
    }),
    messageHistory: detail.messageHistory ?? [],
    activityTimeline: activityTimeline(detail),
    reviewAsked: detail.reviewAsked,
    reviewLeft: detail.reviewLeft,
    referralAsked: detail.referralAsked,
    referralGiven: detail.referralGiven,
    exitInterviewRequested: detail.exitInterviewRequested,
    waiverAuthorized: detail.waiverAuthorized,
  };
}
