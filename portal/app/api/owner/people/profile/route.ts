import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';

import { deriveMemberStatus } from '@/lib/memberDirectoryUtils';
import { loadPlayerRecord, membershipPanels } from '@/lib/owner/mobileMemberRecord';
import { phoneStaff } from '@/lib/phoneStaff';
import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';
import { getMemberDetail, type MemberDetail } from '@/lib/supabase/ownerQueries';
import { getScopedPlayer } from '@/lib/supabase/playerProfile';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type TimelineKind = 'message' | 'call' | 'visit' | 'payment' | 'drill' | 'note' | 'video';

interface TimelineEvent {
  id: string;
  kind: TimelineKind;
  title: string;
  detail: string;
  atLabel: string;
  atMs: number;
}

function whenLabel(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date);
}

function event(id: string, kind: TimelineKind, title: string, detail: string, iso: string | null | undefined): TimelineEvent {
  const atMs = iso ? new Date(iso).getTime() : 0;
  return { id, kind, title, detail, atLabel: whenLabel(iso), atMs: Number.isNaN(atMs) ? 0 : atMs };
}

function monthsAgo(joinedDate: string | null | undefined): number {
  if (!joinedDate) return 0;
  const parts = joinedDate.split(' ');
  if (parts.length < 2) return 0;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mon = months.indexOf(parts[0]);
  const yr = parseInt(parts[1], 10);
  if (mon < 0 || Number.isNaN(yr)) return 0;
  const now = new Date();
  return Math.max(1, (now.getFullYear() - yr) * 12 + (now.getMonth() - mon));
}

function computeReEvalSummary(measurements: MemberDetail['measurements']) {
  const bestPeakEv = measurements.reduce<number | null>((best, m) => {
    if (m.peakEv == null) return best;
    const mph = m.unit === 'km/h' ? Math.round((m.peakEv / 1.60934) * 10) / 10 : m.peakEv;
    return best == null || mph > best ? mph : best;
  }, null);
  const bestDistanceFt = measurements.reduce<number | null>((best, m) => {
    if (m.avgDistanceFt == null) return best;
    return best == null || m.avgDistanceFt > best ? m.avgDistanceFt : best;
  }, null);
  return { bestPeakEv, bestDistanceFt };
}

/**
 * GET /api/owner/people/profile?location_id=&id=&membership_id=&payments_page=&sessions_page=
 * One athlete or lead profile. Leads get a combined timeline. Members get full
 * web-parity detail (status, subscription lifecycle, the web Activity Timeline,
 * payment history, KPIs, and re-evaluations).
 */
async function onGET(req: Request, _ctx?: unknown, lookup?: UserLookup) {
  const auth = await requireOwnerAdmin(req, lookup);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const url = new URL(req.url);
  const locationId = url.searchParams.get('location_id') ?? '';
  const id = url.searchParams.get('id') ?? '';
  if (!locationId || !id) return NextResponse.json({ error: 'location_id and id are required.' }, { status: 400 });

  const service = createServiceClient();
  const location = await service.from('locations').select('id').eq('id', locationId).eq('tenant_id', auth.tenantId).maybeSingle();
  if (!location.data) return NextResponse.json({ error: 'Location not found.' }, { status: 404 });

  if (id.startsWith('lead:')) {
    const timeline: TimelineEvent[] = [];
    const threadId = id.slice(5);
    const thread = await service.from('crm_threads').select('id, phone, data, family_id').eq('id', threadId).eq('tenant_id', auth.tenantId).eq('location_id', locationId).maybeSingle();
    if (!thread.data) return NextResponse.json({ error: 'That lead is not on this location’s list.' }, { status: 404 });
    const data = (thread.data.data ?? {}) as Record<string, unknown>;
    const activity = await service.from('crm_activity').select('id, kind, evidence, created_at').eq('thread_id', threadId).order('created_at', { ascending: false }).limit(40);
    for (const row of activity.data ?? []) {
      const evidence = (row.evidence ?? {}) as Record<string, unknown>;
      const body = typeof evidence.body === 'string' ? evidence.body : typeof evidence.text === 'string' ? evidence.text : row.kind;
      const kind: TimelineKind = /call/i.test(row.kind) ? 'call' : 'message';
      timeline.push(event(row.id, kind, kind === 'call' ? 'Call' : 'Message', body, row.created_at));
    }
    timeline.sort((a, b) => b.atMs - a.atMs);
    return NextResponse.json({
      ok: true,
      profile: {
        id,
        contact_kind: 'lead',
        name: typeof data.parent === 'string' ? data.parent : 'Lead',
        phone: thread.data.phone,
        email: typeof data.email === 'string' ? data.email : null,
        timeline,
      },
    });
  }

  const kid = await service
    .from('kids')
    .select('id, family_id, first_name, last_name, age_group, points_balance, birthday, sport_type')
    .eq('id', id)
    .maybeSingle();
  if (!kid.data) return NextResponse.json({ error: 'That member is not on this location’s list.' }, { status: 404 });
  const family = await service
    .from('families')
    .select('id, tenant_id, primary_location_id, parent_first_name, parent_last_name, parent_phone, parent_email, card_brand, card_last4, card_exp_month, card_exp_year')
    .eq('id', kid.data.family_id)
    .maybeSingle();
  if (!family.data || family.data.tenant_id !== auth.tenantId || family.data.primary_location_id !== locationId) {
    return NextResponse.json({ error: 'That member is not on this location’s list.' }, { status: 404 });
  }

  const player = await getScopedPlayer(service, auth.tenantId, kid.data.id);
  if (!player) return NextResponse.json({ error: 'That member is not on this location’s list.' }, { status: 404 });

  const requestedId = url.searchParams.get('membership_id');
  const selected = requestedId
    ? player.memberships.find((row) => row.id === requestedId)
    : player.memberships.find((row) => row.status !== 'cancelled') ?? player.memberships[0];
  if (requestedId && !selected) return NextResponse.json({ error: 'That membership is not on this player.' }, { status: 404 });

  const page = (name: string) => {
    const value = Number(url.searchParams.get(name) ?? 1);
    return Number.isSafeInteger(value) && value > 0 && value <= 100000 ? value : 1;
  };
  let webDetail: MemberDetail | null = null;
  let record;
  try {
    const { client } = await phoneStaff(req);
    [webDetail, record] = await Promise.all([
      selected ? getMemberDetail(service, auth.tenantId, selected.id, true) : Promise.resolve(null),
      loadPlayerRecord({
        db: service, userClient: client, tenantId: auth.tenantId, player,
        paymentsPage: page('payments_page'), sessionsPage: page('sessions_page'),
      }),
    ]);
    if (selected && !webDetail) throw new Error('Membership detail was empty.');
  } catch (err) {
    console.error('[owner/people/profile] member record error:', err instanceof Error ? err.message : String(err));
    return NextResponse.json({ error: 'Unable to load this member. Please retry.' }, { status: 500 });
  }

  let detailPayload: Record<string, unknown> | null = null;
  if (webDetail) {
    const paymentHistory = webDetail.paymentHistory ?? webDetail.recentPayments;
    const rawStatus = webDetail.rawStatus ?? webDetail.status;
    const derivedStatus = deriveMemberStatus({
      status: webDetail.status,
      atRisk: webDetail.atRisk,
    });
    const pauseScheduled = Boolean(
      webDetail.pauseStart && (rawStatus === 'active' || webDetail.status === 'active' || webDetail.status === 'at-risk'),
    );
    const latestPayment = paymentHistory[0] ?? null;
    const latestFailed = paymentHistory.find((p) => p.status === 'failed') ?? null;
    const hasDeclinedPayment =
      rawStatus === 'payment_overdue'
      || webDetail.subscriptionStatus === 'payment_overdue'
      || (rawStatus !== 'cancelled' && latestPayment?.status === 'failed');
    const { bestPeakEv, bestDistanceFt } = computeReEvalSummary(webDetail.measurements);

    detailPayload = {
      membershipId: webDetail.id,
      kidId: webDetail.kidId,
      familyId: webDetail.familyId,
      kidFirstName: webDetail.kidFirstName ?? kid.data.first_name ?? '',
      kidLastName: webDetail.kidLastName ?? kid.data.last_name ?? null,
      parentFirstName: webDetail.parentFirstName,
      parentLastName: webDetail.parentLastName,
      parentEmail: webDetail.parentEmail,
      parentPhone: webDetail.parentPhone,
      birthday: webDetail.birthday,
      sportType: webDetail.sportType,
      ageGroup: webDetail.age === '—' ? null : webDetail.age,
      pointsBalance: webDetail.pointsBalance,
      waiverStatus: record.waiverStatus,
      waiverSignedAt: record.waiverSignedAt,
      ...membershipPanels(webDetail),
      rawStatus,
      status: webDetail.status,
      derivedStatus,
      subscriptionStatus: webDetail.subscriptionStatus,
      stripeSubscriptionId: webDetail.stripeSubscriptionId,
      program: webDetail.program,
      planType: webDetail.planType,
      mrr: webDetail.mrr,
      lifetime: webDetail.lifetime,
      joinedDate: webDetail.joinedDate,
      tenureMonths: monthsAgo(webDetail.joinedDate),
      nextCharge: webDetail.nextCharge,
      nextBillingAt: webDetail.nextBillingAt,
      expiresAt: webDetail.expiresAt ?? null,
      sessionsRemaining: webDetail.sessionsRemaining,
      sessionsTotal: webDetail.sessionsTotal,
      weeklySessionsUsed: webDetail.weeklySessionsUsed,
      weeklyTotal: webDetail.weeklyTotal,
      weeklyPeriodStart: webDetail.weeklyPeriodStart,
      pauseStart: webDetail.pauseStart,
      pauseEnd: webDetail.pauseEnd,
      pausedAt: webDetail.pausedAt,
      pauseScheduled,
      cancelAt: webDetail.cancelAt,
      cancelRequestedAt: webDetail.cancelRequestedAt ?? null,
      cancelEffectiveAt: webDetail.cancelEffectiveAt ?? null,
      atRisk: webDetail.atRisk ?? false,
      churnRisk: webDetail.churnRisk,
      riskReason: webDetail.riskReason ?? null,
      riskReasons: webDetail.riskReasons ?? [],
      cardBrand: webDetail.cardBrand,
      cardLast4: webDetail.cardLast4,
      cardExpMonth: webDetail.cardExpMonth,
      cardExpYear: webDetail.cardExpYear,
      hasDeclinedPayment,
      latestFailedPayment: latestFailed
        ? {
            id: latestFailed.id,
            amount: latestFailed.amount,
            date: latestFailed.date,
            method: latestFailed.method,
            errorCode: latestFailed.errorCode ?? null,
          }
        : null,
      paymentHistory,
      bookingCount: webDetail.bookingCount,
      engagementScore: webDetail.engagementScore,
      bestVeloMph: webDetail.bestVeloMph ?? null,
      lastSession: webDetail.lastSession,
      measurements: webDetail.measurements,
      measurementCount: webDetail.measurementCount,
      daysSinceLastMeasurement: webDetail.daysSinceLastMeasurement,
      bestPeakEv,
      bestDistanceFt,
    };
  }

  return NextResponse.json({
    ok: true,
    profile: {
      id: kid.data.id,
      kid_id: kid.data.id,
      family_id: family.data.id,
      contact_kind: 'member',
      name: [kid.data.first_name, kid.data.last_name].filter(Boolean).join(' '),
      parent_name: [family.data.parent_first_name, family.data.parent_last_name].filter(Boolean).join(' '),
      phone: family.data.parent_phone,
      email: family.data.parent_email,
      detail: detailPayload,
      record,
    },
  });
}

export const GET = ownerRoute(onGET, { refs: ({ query }) => (query.has('id') ? query.getAll('id') : ['']).map((id) => id.startsWith('lead:') ? { kind: 'thread', id: id.slice(5) } : { kind: 'kid', id }) });
