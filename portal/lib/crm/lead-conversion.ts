/**
 * Lead Conversion analytics engine.
 *
 * Pure, deterministic calculations for:
 *  - 5-stage conversion funnel (Leads -> Contacted -> Scheduled -> Showed Up -> Converted)
 *  - Speed to Lead (median/avg first call, < 5 min rate, business-hours filtering, speed buckets)
 *  - Calling analysis (called %, never called, connect rate, avg attempts, connected duration, calls to book)
 *  - Source and staff performance breakdowns, velocity (time to book / convert), and loss reasons
 */

export interface LeadConversionThreadInput {
  id: string;
  created_at: string | null;
  family_id: string | null;
  kid_id: string | null;
  phone: string | null;
  data: Record<string, unknown> | null;
}

export interface LeadConversionOpportunityInput {
  thread_id: string;
  source: string | null;
  stage: string | null;
  owner: string | null;
  loss_reason: string | null;
}

export interface LeadConversionCallInput {
  id: string;
  thread_id: string | null;
  actor_id: string | null;
  method: string | null;
  phase: string | null;
  customer_status: string | null;
  customer_joined: boolean | null;
  created_at: string;
  ended_at: string | null;
}

export interface LeadConversionAppointmentInput {
  id: string;
  thread_id: string | null;
  kid_id: string | null;
  status: string;
  created_at: string | null;
  scheduled_start: string | null;
  coach_id: string | null;
}

export interface LeadConversionMembershipInput {
  id: string;
  family_id: string | null;
  kid_id: string | null;
  status: string;
  started_at: string | null;
  created_at: string | null;
}

export type ContactedMode = 'call_and_sms' | 'call_only';

export interface LeadConversionOptions {
  timezone: string;
  dateFrom: string;
  dateTo: string;
  sourceFilter?: string | null;
  businessHoursStart?: number; // default 9 (9 AM local)
  businessHoursEnd?: number;   // default 18 (6 PM local)
  businessHoursOnly?: boolean;
  contactedMode?: ContactedMode;
  staffNames?: Record<string, string>;
  dataNotes?: string[];
}

export interface LeadDrillItem {
  thread_id: string;
  name: string;
  phone: string;
  source: string;
  stage: string;
  owner: string;
  created_at: string;
  in_business_hours: boolean;
  first_call_seconds: number | null;
  first_human_touch_seconds: number | null;
  call_attempts: number;
  connected_calls: number;
  appointment_status: 'none' | 'confirmed' | 'completed' | 'no_show' | 'cancelled';
  converted: boolean;
  loss_reason: string | null;
}

export interface SpeedBucket {
  key: 'under_5m' | '5_to_15m' | '15_to_60m' | '1_to_24h' | 'over_24h' | 'never_called';
  label: string;
  leads: number;
  share: number | null;
  booked: number;
  booking_rate: number | null;
  converted: number;
  conversion_rate: number | null;
  thread_ids: string[];
}

export interface SourceBreakdownRow {
  source: string;
  leads: number;
  called: number;
  called_rate: number | null;
  under_5m: number;
  under_5m_rate: number | null;
  booked: number;
  booking_rate: number | null;
  showed: number;
  show_rate: number | null;
  converted: number;
  close_rate: number | null;
  overall_rate: number | null;
}

export interface StaffBreakdownRow {
  staff_id: string;
  name: string;
  leads_handled: number;
  calls_made: number;
  connected_calls: number;
  connect_rate: number | null;
  avg_connected_duration_seconds: number | null;
  median_speed_seconds: number | null;
  under_5m_rate: number | null;
  booked: number;
  booking_rate: number | null;
  converted: number;
  close_rate: number | null;
}

export interface LossReasonRow {
  reason: string;
  count: number;
  share: number | null;
}

export interface LeadConversionReport {
  window: {
    from: string;
    to: string;
    timezone: string;
    source: string | null;
    business_hours_only: boolean;
    business_hours_start: number;
    business_hours_end: number;
    contacted_mode: ContactedMode;
  };
  funnel: {
    leads_in: number;
    contacted: number;
    called: number;
    scheduled: number;
    showed_up: number;
    no_show: number;
    cancelled: number;
    converted: number;
    contact_rate: number | null;
    called_rate: number | null;
    booking_rate: number | null;
    show_rate: number | null;
    no_show_rate: number | null;
    cancel_rate: number | null;
    close_rate: number | null;
    overall_conversion_rate: number | null;
  };
  speed_to_lead: {
    evaluated_leads: number;
    business_hours_leads: number;
    after_hours_leads: number;
    called_under_5m_count: number;
    called_under_5m_rate: number | null;
    median_first_call_seconds: number | null;
    avg_first_call_seconds: number | null;
    median_first_human_touch_seconds: number | null;
    median_first_auto_sms_seconds: number | null;
    buckets: SpeedBucket[];
  };
  calling: {
    leads_called: number;
    leads_never_called: number;
    called_rate: number | null;
    total_calls: number;
    connected_calls: number;
    connect_rate: number | null;
    avg_attempts_per_lead: number | null;
    avg_attempts_unbooked: number | null;
    avg_connected_duration_seconds: number | null;
    avg_calls_to_book: number | null;
  };
  velocity: {
    median_hours_to_book: number | null;
    median_days_to_convert: number | null;
  };
  by_source: SourceBreakdownRow[];
  by_staff: StaffBreakdownRow[];
  loss_reasons: LossReasonRow[];
  available_sources: string[];
  drilldowns: {
    leads_in: string[];
    never_called: string[];
    contacted: string[];
    scheduled: string[];
    showed_up: string[];
    no_show: string[];
    showed_not_converted: string[];
    converted: string[];
  };
  leads: LeadDrillItem[];
  data_notes: string[];
  generated_at: string;
}

function ratio(num: number, den: number): number | null {
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0) return null;
  return num / den;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function localDateAndHour(iso: string, timeZone: string): { date: string; hour: number } | null {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hour12: false,
    }).formatToParts(dt);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    const hRaw = parts.find((p) => p.type === 'hour')?.value;
    if (!y || !m || !d || hRaw === undefined) return null;
    const hour = Number(hRaw) % 24;
    return { date: `${y}-${m}-${d}`, hour };
  } catch {
    return { date: dt.toISOString().slice(0, 10), hour: dt.getUTCHours() };
  }
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isCallConnected(call: LeadConversionCallInput): boolean {
  if (call.customer_joined === true) return true;
  const status = (call.customer_status || '').toLowerCase();
  if (status === 'in-progress' || status === 'answered' || status === 'completed') {
    if (call.ended_at && call.created_at) {
      const dur = (Date.parse(call.ended_at) - Date.parse(call.created_at)) / 1000;
      if (Number.isFinite(dur) && dur >= 15) return true;
    }
    return status === 'answered' || status === 'in-progress';
  }
  return false;
}

function callDurationSeconds(call: LeadConversionCallInput): number | null {
  if (!call.ended_at || !call.created_at) return null;
  const start = Date.parse(call.created_at);
  const end = Date.parse(call.ended_at);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return (end - start) / 1000;
}

interface ThreadEventsSummary {
  firstManualSmsAt: number | null;
  firstAutoSmsAt: number | null;
  lossReason: string | null;
}

function extractThreadEvents(data: Record<string, unknown> | null, createdMs: number): ThreadEventsSummary {
  let firstManualSmsAt: number | null = null;
  let firstAutoSmsAt: number | null = null;
  let lossReason: string | null = null;

  if (!data) return { firstManualSmsAt, firstAutoSmsAt, lossReason };

  const directReason = str(data.loss_reason) || str(data.lost_reason) || str(data.close_reason);
  if (directReason) lossReason = directReason;

  const events = Array.isArray(data.events) ? data.events : [];
  for (const raw of events) {
    if (!raw || typeof raw !== 'object') continue;
    const ev = raw as Record<string, unknown>;
    const kind = str(ev.kind).toLowerCase();
    const author = str(ev.author).toLowerCase();
    const atMs = typeof ev.at === 'string' ? Date.parse(ev.at) : NaN;

    if (!lossReason && (kind.includes('lost') || str(ev.stage).toLowerCase() === 'lost')) {
      const r = str(ev.reason) || str(ev.note);
      if (r) lossReason = r;
    }

    if (!Number.isFinite(atMs) || atMs < createdMs) continue;

    const isOutboundSms =
      kind === 'parent sms' ||
      kind === 'sms_sent' ||
      kind === 'outbound_sms' ||
      (kind.includes('sms') && !kind.includes('inbound') && !kind.includes('reply'));

    if (isOutboundSms) {
      if (author === 'staff' || author === 'human' || author === 'operator') {
        if (firstManualSmsAt === null || atMs < firstManualSmsAt) firstManualSmsAt = atMs;
      } else if (author === 'workflow' || author === 'automation' || author === 'system' || author === 'assistant') {
        if (firstAutoSmsAt === null || atMs < firstAutoSmsAt) firstAutoSmsAt = atMs;
      }
    }
  }

  return { firstManualSmsAt, firstAutoSmsAt, lossReason };
}

export function calculateLeadConversion(
  inputs: {
    threads: LeadConversionThreadInput[];
    opportunities: LeadConversionOpportunityInput[];
    calls: LeadConversionCallInput[];
    appointments: LeadConversionAppointmentInput[];
    memberships: LeadConversionMembershipInput[];
  },
  options: LeadConversionOptions
): LeadConversionReport {
  const tz = options.timezone || 'America/Chicago';
  const bhStart = options.businessHoursStart ?? 9;
  const bhEnd = options.businessHoursEnd ?? 18;
  const bhOnly = Boolean(options.businessHoursOnly);
  const contactedMode: ContactedMode = options.contactedMode ?? 'call_and_sms';
  const staffNames = options.staffNames ?? {};
  const sourceFilter = options.sourceFilter?.trim() || null;

  const oppByThread = new Map<string, LeadConversionOpportunityInput>();
  for (const opp of inputs.opportunities) {
    if (opp.thread_id) oppByThread.set(opp.thread_id, opp);
  }

  // Filter threads by creation date in location timezone
  const inDateThreads: Array<{
    thread: LeadConversionThreadInput;
    createdMs: number;
    inBusinessHours: boolean;
    source: string;
    opp: LeadConversionOpportunityInput | undefined;
  }> = [];

  const availableSourcesSet = new Set<string>();

  for (const thread of inputs.threads) {
    if (!thread.created_at) continue;
    const local = localDateAndHour(thread.created_at, tz);
    if (!local) continue;
    if (options.dateFrom && local.date < options.dateFrom) continue;
    if (options.dateTo && local.date > options.dateTo) continue;

    const opp = oppByThread.get(thread.id);
    const dataSource = str(thread.data?.source);
    const source = str(opp?.source) || dataSource || 'Direct / Unknown';
    availableSourcesSet.add(source);

    if (sourceFilter && source !== sourceFilter) continue;

    const createdMs = Date.parse(thread.created_at);
    if (!Number.isFinite(createdMs)) continue;

    const inBusinessHours = local.hour >= bhStart && local.hour < bhEnd;
    inDateThreads.push({ thread, createdMs, inBusinessHours, source, opp });
  }

  // Index calls by thread_id
  const callsByThread = new Map<string, LeadConversionCallInput[]>();
  for (const call of inputs.calls) {
    if (!call.thread_id) continue;
    const list = callsByThread.get(call.thread_id) ?? [];
    list.push(call);
    callsByThread.set(call.thread_id, list);
  }

  // Index appointments by thread_id and kid_id
  const apptsByThread = new Map<string, LeadConversionAppointmentInput[]>();
  const apptsByKid = new Map<string, LeadConversionAppointmentInput[]>();
  for (const appt of inputs.appointments) {
    if (appt.thread_id) {
      const list = apptsByThread.get(appt.thread_id) ?? [];
      list.push(appt);
      apptsByThread.set(appt.thread_id, list);
    }
    if (appt.kid_id) {
      const list = apptsByKid.get(appt.kid_id) ?? [];
      list.push(appt);
      apptsByKid.set(appt.kid_id, list);
    }
  }

  // Index qualifying memberships by family_id and kid_id (exclude pending_enrollment / failed)
  const validMemStatuses = new Set(['active', 'paused', 'past_due', 'payment_overdue', 'cancelled']);
  const memsByFamily = new Map<string, LeadConversionMembershipInput[]>();
  const memsByKid = new Map<string, LeadConversionMembershipInput[]>();
  for (const mem of inputs.memberships) {
    if (!validMemStatuses.has((mem.status || '').toLowerCase())) continue;
    if (mem.family_id) {
      const list = memsByFamily.get(mem.family_id) ?? [];
      list.push(mem);
      memsByFamily.set(mem.family_id, list);
    }
    if (mem.kid_id) {
      const list = memsByKid.get(mem.kid_id) ?? [];
      list.push(mem);
      memsByKid.set(mem.kid_id, list);
    }
  }

  // Per-lead evaluation
  const leadItems: LeadDrillItem[] = [];
  const drilldowns = {
    leads_in: [] as string[],
    never_called: [] as string[],
    contacted: [] as string[],
    scheduled: [] as string[],
    showed_up: [] as string[],
    no_show: [] as string[],
    showed_not_converted: [] as string[],
    converted: [] as string[],
  };

  let contactedCount = 0;
  let calledCount = 0;
  let scheduledCount = 0;
  let showedCount = 0;
  let noShowCount = 0;
  let cancelledCount = 0;
  let convertedCount = 0;

  let businessHoursLeads = 0;
  let afterHoursLeads = 0;
  const speedCallSeconds: number[] = [];
  const speedHumanSeconds: number[] = [];
  const speedAutoSmsSeconds: number[] = [];
  let under5mCount = 0;
  let evaluatedSpeedLeads = 0;

  let totalCalls = 0;
  let connectedCalls = 0;
  const connectedDurations: number[] = [];
  const unbookedAttempts: number[] = [];
  const callsToBookList: number[] = [];
  const hoursToBookList: number[] = [];
  const daysToConvertList: number[] = [];

  const bucketDefs: Array<{ key: SpeedBucket['key']; label: string }> = [
    { key: 'under_5m', label: '< 5 min' },
    { key: '5_to_15m', label: '5–15 min' },
    { key: '15_to_60m', label: '15–60 min' },
    { key: '1_to_24h', label: '1–24 hrs' },
    { key: 'over_24h', label: '> 24 hrs' },
    { key: 'never_called', label: 'Never called' },
  ];
  const bucketAcc = new Map<
    SpeedBucket['key'],
    { leads: number; booked: number; converted: number; thread_ids: string[] }
  >();
  for (const def of bucketDefs) {
    bucketAcc.set(def.key, { leads: 0, booked: 0, converted: 0, thread_ids: [] });
  }

  const sourceAcc = new Map<
    string,
    { leads: number; called: number; under_5m: number; booked: number; showed: number; converted: number }
  >();
  const staffAcc = new Map<
    string,
    {
      name: string;
      threads: Set<string>;
      calls: number;
      connected: number;
      connectedDurations: number[];
      speeds: number[];
      under5m: number;
      bookedThreads: Set<string>;
      convertedThreads: Set<string>;
    }
  >();
  const lossAcc = new Map<string, number>();

  const ensureStaff = (staffId: string) => {
    let entry = staffAcc.get(staffId);
    if (!entry) {
      entry = {
        name: staffNames[staffId] || (staffId.includes('-') && staffId.length >= 32 ? 'Staff member' : staffId),
        threads: new Set<string>(),
        calls: 0,
        connected: 0,
        connectedDurations: [],
        speeds: [],
        under5m: 0,
        bookedThreads: new Set<string>(),
        convertedThreads: new Set<string>(),
      };
      staffAcc.set(staffId, entry);
    }
    return entry;
  };

  for (const { thread, createdMs, inBusinessHours, source, opp } of inDateThreads) {
    if (inBusinessHours) businessHoursLeads += 1;
    else afterHoursLeads += 1;

    const data = thread.data ?? {};
    const parentName = str(data.parent) || str(data.contact_name) || str(data.name) || 'Unknown lead';
    const stage = str(opp?.stage) || str(data.stage) || 'New inquiry';
    const owner = str(opp?.owner) || str(data.owner) || '';

    const evSummary = extractThreadEvents(data, createdMs);
    const lossReason = str(opp?.loss_reason) || evSummary.lossReason || null;
    if (stage.toLowerCase() === 'lost' && lossReason) {
      lossAcc.set(lossReason, (lossAcc.get(lossReason) ?? 0) + 1);
    }

    // Calls for this thread at or after lead creation
    const threadCalls = (callsByThread.get(thread.id) ?? [])
      .filter((c) => {
        const ms = Date.parse(c.created_at);
        return Number.isFinite(ms) && ms >= createdMs;
      })
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));

    const firstCall = threadCalls[0] ?? null;
    const firstCallMs = firstCall ? Date.parse(firstCall.created_at) : null;
    const firstCallSec = firstCallMs !== null ? Math.max(0, (firstCallMs - createdMs) / 1000) : null;

    const firstHumanMsCandidates = [firstCallMs, evSummary.firstManualSmsAt].filter(
      (v): v is number => v !== null && Number.isFinite(v)
    );
    const firstHumanMs = firstHumanMsCandidates.length > 0 ? Math.min(...firstHumanMsCandidates) : null;
    const firstHumanSec = firstHumanMs !== null ? Math.max(0, (firstHumanMs - createdMs) / 1000) : null;
    const firstAutoSmsSec =
      evSummary.firstAutoSmsAt !== null ? Math.max(0, (evSummary.firstAutoSmsAt - createdMs) / 1000) : null;

    const wasCalled = threadCalls.length > 0;
    const wasContacted =
      contactedMode === 'call_only' ? wasCalled : wasCalled || evSummary.firstManualSmsAt !== null;

    let leadConnectedCalls = 0;
    for (const call of threadCalls) {
      totalCalls += 1;
      const connected = isCallConnected(call);
      const dur = connected ? callDurationSeconds(call) : null;
      if (connected) {
        connectedCalls += 1;
        leadConnectedCalls += 1;
        if (dur !== null) connectedDurations.push(dur);
      }
      if (call.actor_id) {
        const st = ensureStaff(call.actor_id);
        st.threads.add(thread.id);
        st.calls += 1;
        if (connected) {
          st.connected += 1;
          if (dur !== null) st.connectedDurations.push(dur);
        }
      }
    }

    // Appointments (dedupe by id across thread + kid)
    const apptMap = new Map<string, LeadConversionAppointmentInput>();
    for (const a of apptsByThread.get(thread.id) ?? []) apptMap.set(a.id, a);
    if (thread.kid_id) {
      for (const a of apptsByKid.get(thread.kid_id) ?? []) {
        const aMs = a.created_at ? Date.parse(a.created_at) : a.scheduled_start ? Date.parse(a.scheduled_start) : NaN;
        if (!Number.isFinite(aMs) || aMs >= createdMs - 86_400_000) {
          apptMap.set(a.id, a);
        }
      }
    }
    const leadAppts = Array.from(apptMap.values());
    const bookingJson = data.booking && typeof data.booking === 'object' ? (data.booking as Record<string, unknown>) : null;
    const jsonBookingStatus = str(bookingJson?.status).toLowerCase();

    const hasCompleted =
      leadAppts.some((a) => a.status === 'completed') || jsonBookingStatus === 'completed';
    const hasNoShow =
      leadAppts.some((a) => a.status === 'no_show') || jsonBookingStatus === 'no_show';
    const hasConfirmed =
      leadAppts.some((a) => a.status === 'confirmed') || jsonBookingStatus === 'confirmed';
    const hasCancelled =
      leadAppts.some((a) => a.status === 'cancelled') || jsonBookingStatus === 'cancelled';

    const wasScheduled = hasCompleted || hasConfirmed || hasNoShow || hasCancelled;
    const appointmentStatus: LeadDrillItem['appointment_status'] = hasCompleted
      ? 'completed'
      : hasConfirmed
        ? 'confirmed'
        : hasNoShow
          ? 'no_show'
          : hasCancelled
            ? 'cancelled'
            : 'none';

    // Time to book & calls to book
    if (wasScheduled) {
      const apptCreatedTimes = leadAppts
        .map((a) => (a.created_at ? Date.parse(a.created_at) : NaN))
        .filter((ms) => Number.isFinite(ms) && ms >= createdMs);
      const firstBookMs = apptCreatedTimes.length > 0 ? Math.min(...apptCreatedTimes) : null;
      if (firstBookMs !== null) {
        hoursToBookList.push((firstBookMs - createdMs) / 3_600_000);
        const callsBeforeBook = threadCalls.filter((c) => Date.parse(c.created_at) <= firstBookMs).length;
        if (callsBeforeBook > 0) callsToBookList.push(callsBeforeBook);
      } else if (threadCalls.length > 0) {
        callsToBookList.push(threadCalls.length);
      }
    } else {
      unbookedAttempts.push(threadCalls.length);
    }

    // Conversion to membership (after or around lead creation)
    const candidateMems = new Map<string, LeadConversionMembershipInput>();
    if (thread.family_id) {
      for (const m of memsByFamily.get(thread.family_id) ?? []) candidateMems.set(m.id, m);
    }
    if (thread.kid_id) {
      for (const m of memsByKid.get(thread.kid_id) ?? []) candidateMems.set(m.id, m);
    }
    const postLeadMems = Array.from(candidateMems.values()).filter((m) => {
      const mIso = m.started_at || m.created_at;
      if (!mIso) return true;
      const mMs = Date.parse(mIso);
      return !Number.isFinite(mMs) || mMs >= createdMs - 86_400_000;
    });
    const isConverted = postLeadMems.length > 0;
    if (isConverted) {
      const convTimes = postLeadMems
        .map((m) => Date.parse(m.started_at || m.created_at || ''))
        .filter((ms) => Number.isFinite(ms) && ms >= createdMs);
      if (convTimes.length > 0) {
        daysToConvertList.push((Math.min(...convTimes) - createdMs) / 86_400_000);
      }
    }

    // Tally funnel
    drilldowns.leads_in.push(thread.id);
    if (wasCalled) calledCount += 1;
    else drilldowns.never_called.push(thread.id);

    if (wasContacted) {
      contactedCount += 1;
      drilldowns.contacted.push(thread.id);
    }
    if (wasScheduled) {
      scheduledCount += 1;
      drilldowns.scheduled.push(thread.id);
    }
    if (hasCompleted) {
      showedCount += 1;
      drilldowns.showed_up.push(thread.id);
      if (!isConverted) drilldowns.showed_not_converted.push(thread.id);
    }
    if (hasNoShow) {
      noShowCount += 1;
      drilldowns.no_show.push(thread.id);
    }
    if (hasCancelled && !hasCompleted && !hasConfirmed && !hasNoShow) {
      cancelledCount += 1;
    }
    if (isConverted) {
      convertedCount += 1;
      drilldowns.converted.push(thread.id);
    }

    // Speed-to-lead evaluation (respects Business Hours filter)
    const includeInSpeed = !bhOnly || inBusinessHours;
    if (includeInSpeed) {
      evaluatedSpeedLeads += 1;
      if (firstCallSec !== null) speedCallSeconds.push(firstCallSec);
      if (firstHumanSec !== null) speedHumanSeconds.push(firstHumanSec);
      if (firstAutoSmsSec !== null) speedAutoSmsSeconds.push(firstAutoSmsSec);

      let bucketKey: SpeedBucket['key'];
      if (firstCallSec === null) {
        bucketKey = 'never_called';
      } else if (firstCallSec < 300) {
        bucketKey = 'under_5m';
        under5mCount += 1;
      } else if (firstCallSec < 900) {
        bucketKey = '5_to_15m';
      } else if (firstCallSec < 3600) {
        bucketKey = '15_to_60m';
      } else if (firstCallSec < 86400) {
        bucketKey = '1_to_24h';
      } else {
        bucketKey = 'over_24h';
      }
      const b = bucketAcc.get(bucketKey)!;
      b.leads += 1;
      if (wasScheduled) b.booked += 1;
      if (isConverted) b.converted += 1;
      b.thread_ids.push(thread.id);
    }

    // Source breakdown
    const src = sourceAcc.get(source) ?? {
      leads: 0,
      called: 0,
      under_5m: 0,
      booked: 0,
      showed: 0,
      converted: 0,
    };
    src.leads += 1;
    if (wasCalled) src.called += 1;
    if (firstCallSec !== null && firstCallSec < 300) src.under_5m += 1;
    if (wasScheduled) src.booked += 1;
    if (hasCompleted) src.showed += 1;
    if (isConverted) src.converted += 1;
    sourceAcc.set(source, src);

    // Staff attribution (first caller or assigned owner)
    const primaryActor = firstCall?.actor_id || owner || null;
    if (primaryActor) {
      const st = ensureStaff(primaryActor);
      st.threads.add(thread.id);
      if (firstCall?.actor_id === primaryActor && firstCallSec !== null) {
        st.speeds.push(firstCallSec);
        if (firstCallSec < 300) st.under5m += 1;
      }
      if (wasScheduled) st.bookedThreads.add(thread.id);
      if (isConverted) st.convertedThreads.add(thread.id);
    }

    leadItems.push({
      thread_id: thread.id,
      name: parentName,
      phone: thread.phone || '',
      source,
      stage,
      owner,
      created_at: thread.created_at!,
      in_business_hours: inBusinessHours,
      first_call_seconds: firstCallSec,
      first_human_touch_seconds: firstHumanSec,
      call_attempts: threadCalls.length,
      connected_calls: leadConnectedCalls,
      appointment_status: appointmentStatus,
      converted: isConverted,
      loss_reason: lossReason,
    });
  }

  const leadsIn = inDateThreads.length;

  const buckets: SpeedBucket[] = bucketDefs.map((def) => {
    const b = bucketAcc.get(def.key)!;
    return {
      key: def.key,
      label: def.label,
      leads: b.leads,
      share: ratio(b.leads, evaluatedSpeedLeads),
      booked: b.booked,
      booking_rate: ratio(b.booked, b.leads),
      converted: b.converted,
      conversion_rate: ratio(b.converted, b.leads),
      thread_ids: b.thread_ids,
    };
  });

  const bySource: SourceBreakdownRow[] = Array.from(sourceAcc.entries())
    .map(([source, s]) => ({
      source,
      leads: s.leads,
      called: s.called,
      called_rate: ratio(s.called, s.leads),
      under_5m: s.under_5m,
      under_5m_rate: ratio(s.under_5m, s.leads),
      booked: s.booked,
      booking_rate: ratio(s.booked, s.leads),
      showed: s.showed,
      show_rate: ratio(s.showed, s.booked),
      converted: s.converted,
      close_rate: ratio(s.converted, s.showed),
      overall_rate: ratio(s.converted, s.leads),
    }))
    .sort((a, b) => b.leads - a.leads);

  const byStaff: StaffBreakdownRow[] = Array.from(staffAcc.entries())
    .map(([staffId, s]) => {
      const handled = s.threads.size;
      const booked = s.bookedThreads.size;
      const converted = s.convertedThreads.size;
      return {
        staff_id: staffId,
        name: s.name,
        leads_handled: handled,
        calls_made: s.calls,
        connected_calls: s.connected,
        connect_rate: ratio(s.connected, s.calls),
        avg_connected_duration_seconds: average(s.connectedDurations),
        median_speed_seconds: median(s.speeds),
        under_5m_rate: ratio(s.under5m, s.speeds.length),
        booked,
        booking_rate: ratio(booked, handled),
        converted,
        close_rate: ratio(converted, booked),
      };
    })
    .sort((a, b) => b.calls_made - a.calls_made || b.leads_handled - a.leads_handled);

  const totalLostWithReason = Array.from(lossAcc.values()).reduce((a, b) => a + b, 0);
  const lossReasons: LossReasonRow[] = Array.from(lossAcc.entries())
    .map(([reason, count]) => ({
      reason,
      count,
      share: ratio(count, totalLostWithReason),
    }))
    .sort((a, b) => b.count - a.count);

  return {
    window: {
      from: options.dateFrom,
      to: options.dateTo,
      timezone: tz,
      source: sourceFilter,
      business_hours_only: bhOnly,
      business_hours_start: bhStart,
      business_hours_end: bhEnd,
      contacted_mode: contactedMode,
    },
    funnel: {
      leads_in: leadsIn,
      contacted: contactedCount,
      called: calledCount,
      scheduled: scheduledCount,
      showed_up: showedCount,
      no_show: noShowCount,
      cancelled: cancelledCount,
      converted: convertedCount,
      contact_rate: ratio(contactedCount, leadsIn),
      called_rate: ratio(calledCount, leadsIn),
      booking_rate: ratio(scheduledCount, leadsIn),
      show_rate: ratio(showedCount, scheduledCount),
      no_show_rate: ratio(noShowCount, scheduledCount),
      cancel_rate: ratio(cancelledCount, scheduledCount),
      close_rate: ratio(convertedCount, showedCount),
      overall_conversion_rate: ratio(convertedCount, leadsIn),
    },
    speed_to_lead: {
      evaluated_leads: evaluatedSpeedLeads,
      business_hours_leads: businessHoursLeads,
      after_hours_leads: afterHoursLeads,
      called_under_5m_count: under5mCount,
      called_under_5m_rate: ratio(under5mCount, evaluatedSpeedLeads),
      median_first_call_seconds: median(speedCallSeconds),
      avg_first_call_seconds: average(speedCallSeconds),
      median_first_human_touch_seconds: median(speedHumanSeconds),
      median_first_auto_sms_seconds: median(speedAutoSmsSeconds),
      buckets,
    },
    calling: {
      leads_called: calledCount,
      leads_never_called: leadsIn - calledCount,
      called_rate: ratio(calledCount, leadsIn),
      total_calls: totalCalls,
      connected_calls: connectedCalls,
      connect_rate: ratio(connectedCalls, totalCalls),
      avg_attempts_per_lead: ratio(totalCalls, leadsIn),
      avg_attempts_unbooked: average(unbookedAttempts),
      avg_connected_duration_seconds: average(connectedDurations),
      avg_calls_to_book: average(callsToBookList),
    },
    velocity: {
      median_hours_to_book: median(hoursToBookList),
      median_days_to_convert: median(daysToConvertList),
    },
    by_source: bySource,
    by_staff: byStaff,
    loss_reasons: lossReasons,
    available_sources: Array.from(availableSourcesSet).sort(),
    drilldowns,
    leads: leadItems.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)),
    data_notes: options.dataNotes ?? [],
    generated_at: new Date().toISOString(),
  };
}
