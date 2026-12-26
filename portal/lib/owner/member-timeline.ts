import { formatDisputeBadgeLabel } from '@/lib/billing/adjustments';

export type BookingStatus = 'completed' | 'cancelled' | 'confirmed' | 'pending' | 'no_show';
export type PaymentStatus = 'paid' | 'failed' | 'refunded';

export type TimelineEventKind = 'booking' | 'payment' | 'membership' | 'crm';

export type TimelineEventCategory =
  | 'booking'
  | 'payment'
  | 'membership'
  | 'communication'
  | 'call'
  | 'appointment'
  | 'stage'
  | 'workflow';

export type TimelineEventStatus =
  | BookingStatus
  | PaymentStatus
  | 'disputed'
  | 'dispute_review'
  | 'dispute_won'
  | 'active'
  | 'paused'
  | 'resumed'
  | 'enrolled'
  | 'cancel_requested'
  | 'exited'
  | 'held'
  | 'missed'
  | 'info';

export type TimelineEvent = {
  id: string;
  kind: TimelineEventKind;
  category?: TimelineEventCategory;
  dateIso: string;
  dateLabel: string;
  title: string;
  subtitle: string;
  status: TimelineEventStatus;
  amount?: number;
};

export type MemberTimelineMembershipInput = {
  id: string;
  planName: string;
  status: string;
  startedAt?: string | null;
  pausedAt?: string | null;
  pauseEnd?: string | null;
  cancelRequestedAt?: string | null;
  cancelEffectiveAt?: string | null;
  cancelledAt?: string | null;
};

export type MemberTimelineAdminEventInput = {
  id: string;
  eventType: string;
  note: string | null;
  createdBy: string;
  createdAt: string;
};

export type MemberTimelineBookingInput = {
  id: string;
  scheduledStart: string;
  status: string;
  sessionTypeName?: string | null;
  coachName?: string | null;
};

export type MemberTimelineAdjustmentInput = {
  id: string;
  kind: 'refund' | 'dispute';
  amountCents: number;
  state: string;
  reason: string;
  createdAt: string;
  updatedAt?: string | null;
};

export type MemberTimelinePaymentInput = {
  id: string;
  amountCents: number;
  paymentMethod?: string | null;
  status: string;
  createdAt: string;
  adjustments?: MemberTimelineAdjustmentInput[];
};

export type MemberTimelineCrmThreadEvent = {
  id?: string;
  kind?: string;
  author?: string;
  body?: string;
  status?: string;
  at?: string;
};

export type MemberTimelineCrmThreadInput = {
  id: string;
  stage?: string | null;
  events?: MemberTimelineCrmThreadEvent[] | null;
};

export type MemberTimelineWorkflowRunInput = {
  id: string;
  workflowName?: string | null;
  status?: string | null;
  reason?: string | null;
  enteredAt?: string | null;
  createdAt: string;
  updatedAt?: string | null;
};

export type MemberTimelineCrmActivityInput = {
  id: string;
  kind: string;
  status?: string | null;
  summary?: string | null;
  createdAt: string;
};

export type BuildMemberTimelineInput = {
  membership: MemberTimelineMembershipInput;
  adminEvents?: MemberTimelineAdminEventInput[];
  bookings?: MemberTimelineBookingInput[];
  payments?: MemberTimelinePaymentInput[];
  crmThreads?: MemberTimelineCrmThreadInput[];
  crmWorkflowRuns?: MemberTimelineWorkflowRunInput[];
  crmActivity?: MemberTimelineCrmActivityInput[];
  limit?: number;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const KNOWN_BOOKING_STATUSES = new Set<BookingStatus>(['completed', 'cancelled', 'confirmed', 'pending', 'no_show']);
const KNOWN_PAYMENT_STATUSES = new Set<PaymentStatus>(['paid', 'failed', 'refunded']);

export function formatTimelineDateLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

function isValidIso(value?: string | null): value is string {
  return Boolean(value && !Number.isNaN(Date.parse(value)));
}

function truncateText(text: string, max = 110): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= max) return cleaned;
  return `${cleaned.slice(0, max - 1)}…`;
}

function withinMinutes(a: string, b: string, minutes: number): boolean {
  const diff = Math.abs(Date.parse(a) - Date.parse(b));
  return !Number.isNaN(diff) && diff <= minutes * 60_000;
}

export function buildMemberTimeline(input: BuildMemberTimelineInput): TimelineEvent[] {
  const events: TimelineEvent[] = [];
  const { membership } = input;
  const planName = membership.planName || 'Membership';
  const adminEvents = input.adminEvents ?? [];

  // 1. Membership lifecycle events
  if (isValidIso(membership.startedAt)) {
    events.push({
      id: `mem:enrolled:${membership.id}`,
      kind: 'membership',
      category: 'membership',
      dateIso: membership.startedAt,
      dateLabel: formatTimelineDateLabel(membership.startedAt),
      title: 'Membership enrolled',
      subtitle: planName,
      status: 'enrolled',
    });
  }

  for (const ae of adminEvents) {
    if (!isValidIso(ae.createdAt)) continue;
    let title = ae.eventType.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());
    let status: TimelineEventStatus = 'info';

    if (ae.eventType === 'pause') {
      title = 'Membership paused';
      status = 'paused';
    } else if (ae.eventType === 'resume') {
      title = 'Membership resumed';
      status = 'resumed';
    } else if (ae.eventType === 'reinstate') {
      title = 'Membership reinstated';
      status = 'resumed';
    } else if (ae.eventType === 'membership_renewed' || ae.eventType === 'renew') {
      title = 'Membership renewed';
      status = 'active';
    } else if (ae.eventType === 'retry_payment') {
      title = 'Payment retry succeeded';
      status = 'paid';
    } else if (ae.eventType === 'cancel') {
      title = 'Membership cancelled';
      status = 'cancelled';
    } else if (ae.eventType === 'reset_failure_count') {
      title = 'Payment failure count reset';
      status = 'info';
    } else if (ae.eventType === 'eft_future_first_charge') {
      title = 'First EFT charge scheduled';
      status = 'info';
    }

    events.push({
      id: `mem:admin:${ae.id}`,
      kind: 'membership',
      category: 'membership',
      dateIso: ae.createdAt,
      dateLabel: formatTimelineDateLabel(ae.createdAt),
      title,
      subtitle: ae.note ? truncateText(ae.note) : planName,
      status,
    });
  }

  if (isValidIso(membership.pausedAt)) {
    const hasPauseAdmin = adminEvents.some(
      ae => ae.eventType === 'pause' && isValidIso(ae.createdAt) && withinMinutes(ae.createdAt, membership.pausedAt!, 15),
    );
    if (!hasPauseAdmin) {
      const pauseEndLabel = isValidIso(membership.pauseEnd)
        ? ` · Resumes ${formatTimelineDateLabel(membership.pauseEnd)}`
        : '';
      events.push({
        id: `mem:paused:${membership.id}`,
        kind: 'membership',
        category: 'membership',
        dateIso: membership.pausedAt,
        dateLabel: formatTimelineDateLabel(membership.pausedAt),
        title: 'Membership paused',
        subtitle: `${planName}${pauseEndLabel}`,
        status: 'paused',
      });
    }
  }

  if (isValidIso(membership.cancelRequestedAt)) {
    const effNote = isValidIso(membership.cancelEffectiveAt)
      ? ` · Effective ${formatTimelineDateLabel(membership.cancelEffectiveAt)}`
      : '';
    events.push({
      id: `mem:cancel_requested:${membership.id}`,
      kind: 'membership',
      category: 'membership',
      dateIso: membership.cancelRequestedAt,
      dateLabel: formatTimelineDateLabel(membership.cancelRequestedAt),
      title: 'Cancellation requested',
      subtitle: `${planName}${effNote}`,
      status: 'cancel_requested',
    });
  }

  const cancelledTimestamp = membership.cancelledAt || (membership.status === 'cancelled' ? membership.cancelEffectiveAt : null);
  if (isValidIso(cancelledTimestamp)) {
    const hasCancelAdmin = adminEvents.some(
      ae => ae.eventType === 'cancel' && isValidIso(ae.createdAt) && withinMinutes(ae.createdAt, cancelledTimestamp, 15),
    );
    if (!hasCancelAdmin) {
      events.push({
        id: `mem:cancelled:${membership.id}`,
        kind: 'membership',
        category: 'membership',
        dateIso: cancelledTimestamp,
        dateLabel: formatTimelineDateLabel(cancelledTimestamp),
        title: 'Membership cancelled',
        subtitle: planName,
        status: 'cancelled',
      });
    }
  }

  // 2. Bookings / check-ins
  for (const b of input.bookings ?? []) {
    if (!isValidIso(b.scheduledStart)) continue;
    const status: BookingStatus = KNOWN_BOOKING_STATUSES.has(b.status as BookingStatus)
      ? (b.status as BookingStatus)
      : 'pending';
    events.push({
      id: `booking:${b.id}`,
      kind: 'booking',
      category: 'booking',
      dateIso: b.scheduledStart,
      dateLabel: formatTimelineDateLabel(b.scheduledStart),
      title: b.sessionTypeName || 'Private Session',
      subtitle: b.coachName ? `Coach ${b.coachName}` : 'Session',
      status,
    });
  }

  // 3. Payments / refunds / chargebacks
  for (const p of input.payments ?? []) {
    if (!isValidIso(p.createdAt)) continue;
    const status: PaymentStatus = KNOWN_PAYMENT_STATUSES.has(p.status as PaymentStatus)
      ? (p.status as PaymentStatus)
      : 'paid';
    events.push({
      id: `payment:${p.id}`,
      kind: 'payment',
      category: 'payment',
      dateIso: p.createdAt,
      dateLabel: formatTimelineDateLabel(p.createdAt),
      title: status === 'paid' ? 'Payment received' : status === 'failed' ? 'Payment failed' : 'Payment refunded',
      subtitle: `$${(p.amountCents / 100).toFixed(2)} · ${(p.paymentMethod ?? 'eft').toUpperCase()}`,
      status,
      amount: p.amountCents / 100,
    });

    for (const adj of p.adjustments ?? []) {
      const adjTs = isValidIso(adj.updatedAt) ? adj.updatedAt : adj.createdAt;
      if (!isValidIso(adjTs)) continue;
      const amtLabel = `$${(adj.amountCents / 100).toFixed(2)}`;
      const reasonText = adj.reason ? truncateText(adj.reason, 90) : (adj.kind === 'dispute' ? 'Stripe dispute' : 'Refund recorded from Stripe');
      if (adj.kind === 'refund') {
        const isPartial = p.amountCents > 0 && adj.amountCents < p.amountCents;
        events.push({
          id: `adjustment:${adj.id}`,
          kind: 'payment',
          category: 'payment',
          dateIso: adjTs,
          dateLabel: formatTimelineDateLabel(adjTs),
          title: isPartial ? 'Partial refund recorded' : 'Refund recorded',
          subtitle: `${amtLabel} · ${reasonText} · Original payment ${formatTimelineDateLabel(p.createdAt)}`,
          status: 'refunded',
          amount: adj.amountCents / 100,
        });
      } else if (adj.kind === 'dispute') {
        const disputeStatus: TimelineEventStatus =
          adj.state === 'won' || adj.state === 'warning_closed'
            ? 'dispute_won'
            : adj.state === 'under_review' || adj.state === 'warning_under_review'
            ? 'dispute_review'
            : 'disputed';
        events.push({
          id: `adjustment:${adj.id}`,
          kind: 'payment',
          category: 'payment',
          dateIso: adjTs,
          dateLabel: formatTimelineDateLabel(adjTs),
          title: formatDisputeBadgeLabel(adj.state),
          subtitle: `${amtLabel} · ${reasonText} · Original payment ${formatTimelineDateLabel(p.createdAt)}`,
          status: disputeStatus,
          amount: adj.amountCents / 100,
        });
      }
    }
  }

  // 4. Linked CRM thread events (messages, calls, appointments, stage moves)
  for (const thread of input.crmThreads ?? []) {
    for (let idx = 0; idx < (thread.events ?? []).length; idx++) {
      const ev = thread.events![idx];
      if (!ev || !isValidIso(ev.at)) continue;
      const body = (ev.body || '').trim();
      if (/^(Provider status|Message status)$/i.test(body)) continue;
      const kindLower = (ev.kind || '').toLowerCase();
      if (kindLower.includes('enrollment')) continue; // Already captured by membership enrolled
      if (kindLower.includes('private note') || kindLower === 'note') continue;

      let category: TimelineEventCategory = 'communication';
      let title = 'CRM message';
      let status: TimelineEventStatus = 'info';

      if (kindLower.includes('stage')) {
        category = 'stage';
        title = 'Pipeline stage updated';
        status = 'info';
      } else if (kindLower.includes('book') || kindLower.includes('appointment')) {
        category = 'appointment';
        const evStatus = (ev.status || '').toLowerCase();
        title = evStatus === 'cancelled' ? 'CRM appointment cancelled'
          : evStatus === 'completed' ? 'CRM appointment showed'
          : evStatus === 'no_show' ? 'CRM appointment no-show'
          : 'CRM appointment booked';
        status = KNOWN_BOOKING_STATUSES.has(evStatus as BookingStatus) ? (evStatus as BookingStatus) : 'confirmed';
      } else if (kindLower.includes('call') && !kindLower.includes('callback')) {
        category = 'call';
        const lower = `${ev.status || ''} ${body}`.toLowerCase();
        const missed = /missed|no[- ]answer|failed|busy/.test(lower);
        title = missed ? 'Missed call' : 'Call logged';
        status = missed ? 'missed' : 'completed';
      } else if (kindLower.includes('email')) {
        category = 'communication';
        title = ev.author === 'parent' ? 'Email received' : 'Email sent';
        status = 'info';
      } else if (kindLower.includes('sms')) {
        category = 'communication';
        title = ev.author === 'parent' ? 'SMS received' : 'SMS sent';
        status = 'info';
      } else {
        continue;
      }

      events.push({
        id: `crm:event:${thread.id}:${ev.id || idx}`,
        kind: 'crm',
        category,
        dateIso: ev.at,
        dateLabel: formatTimelineDateLabel(ev.at),
        title,
        subtitle: body ? truncateText(body) : (ev.status || 'CRM activity'),
        status,
      });
    }
  }

  // 5. Linked CRM workflow runs
  for (const run of input.crmWorkflowRuns ?? []) {
    const name = run.workflowName?.trim() || 'Workflow';
    const enterTs = run.enteredAt || run.createdAt;
    if (isValidIso(enterTs)) {
      events.push({
        id: `crm:wf_enter:${run.id}`,
        kind: 'crm',
        category: 'workflow',
        dateIso: enterTs,
        dateLabel: formatTimelineDateLabel(enterTs),
        title: `Enrolled in workflow`,
        subtitle: name,
        status: 'enrolled',
      });
    }
    if ((run.status === 'exited' || run.status === 'held') && isValidIso(run.updatedAt || run.createdAt)) {
      const exitTs = run.updatedAt || run.createdAt;
      events.push({
        id: `crm:wf_exit:${run.id}`,
        kind: 'crm',
        category: 'workflow',
        dateIso: exitTs,
        dateLabel: formatTimelineDateLabel(exitTs),
        title: run.status === 'exited' ? 'Exited workflow' : 'Workflow held',
        subtitle: run.reason ? `${name} · ${truncateText(run.reason, 80)}` : name,
        status: run.status,
      });
    }
  }

  // 6. Linked CRM audit activity (calls, stage moves, etc.)
  for (const act of input.crmActivity ?? []) {
    if (!isValidIso(act.createdAt)) continue;
    const kindLower = (act.kind || '').toLowerCase();
    let category: TimelineEventCategory | null = null;
    let title = '';
    let status: TimelineEventStatus = 'info';

    if (kindLower.includes('stage')) {
      category = 'stage';
      title = 'Pipeline stage updated';
    } else if (kindLower.includes('call') && !kindLower.includes('callback')) {
      category = 'call';
      const lower = `${act.status || ''} ${act.summary || ''}`.toLowerCase();
      const missed = /missed|no[- ]answer|failed|busy/.test(lower);
      title = missed ? 'Missed call' : 'Completed call';
      status = missed ? 'missed' : 'completed';
    } else if (kindLower.includes('workflow')) {
      category = 'workflow';
      title = 'Workflow update';
    }

    if (!category) continue;
    events.push({
      id: `crm:audit:${act.id}`,
      kind: 'crm',
      category,
      dateIso: act.createdAt,
      dateLabel: formatTimelineDateLabel(act.createdAt),
      title,
      subtitle: act.summary ? truncateText(act.summary) : (act.status || 'CRM activity'),
      status,
    });
  }

  // Deduplicate by id and sort descending by timestamp
  const deduped = new Map<string, TimelineEvent>();
  for (const evt of events) {
    if (!deduped.has(evt.id)) {
      deduped.set(evt.id, evt);
    }
  }

  const sorted = [...deduped.values()].sort((a, b) => {
    const diff = Date.parse(b.dateIso) - Date.parse(a.dateIso);
    if (diff !== 0 && !Number.isNaN(diff)) return diff;
    return b.id.localeCompare(a.id);
  });

  const maxItems = input.limit ?? 100;
  return maxItems > 0 ? sorted.slice(0, maxItems) : sorted;
}
