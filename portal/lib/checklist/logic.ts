/**
 * Deterministic Daily GM Checklist rules.
 *
 * No database and no model calls. Generation and preview both use these
 * functions, so a rule preview is the same set of people the 6 AM run writes.
 *
 * Re-evaluation source of truth: memberships.started_at, in the location's
 * timezone. A member is due when the local day count is inside the lead
 * window before day 30, 60, or 90 and they have no future evaluation booking.
 * coaching_measurements is the portal's "no measurement in 30 days" signal and
 * does not encode this cadence. re_evaluations.next_evaluation_date is a mobile
 * coaching note, not proof a session was booked, so it does not suppress or
 * create the item. A future booking does: session type mapped in
 * crm_evaluation_services, or a session whose name is an assessment/evaluation.
 *
 * Pack renewals are non-autopay session packs only (plan_type otc, no Stripe
 * subscription). EFT / autopay memberships renew on their own and are excluded
 * even when sessions_remaining is set.
 */

export const SOURCE_KEYS = [
  'appointments_to_confirm',
  'declined_payments',
  'first_day_members',
  'reeval_due',
  'pack_renewals',
] as const;

export type SourceKey = (typeof SOURCE_KEYS)[number];
export type Priority = 'must_do' | 'nice_to_have';
export const MILESTONES = [30, 60, 90] as const;
export const MAX_ITEMS_PER_RULE = 40;
const NIL_SCOPE = '00000000-0000-0000-0000-000000000000';

export class RuleParamError extends Error {}

export interface RuleParamsMap {
  appointments_to_confirm: { horizon_hours: number };
  declined_payments: { window_days: number };
  first_day_members: { visit_numbers: number[] };
  reeval_due: { milestones: number[]; lead_days: number };
  pack_renewals: { sessions_remaining_lte: number; expiring_within_days: number };
}

export interface CatalogueEntry {
  sourceKey: SourceKey;
  label: string;
  section: string;
  priority: Priority;
  sortOrder: number;
  summary: string;
}

export const RULE_CATALOGUE: Record<SourceKey, CatalogueEntry> = {
  appointments_to_confirm: {
    sourceKey: 'appointments_to_confirm',
    label: 'Upcoming appointments to confirm',
    section: 'Confirm appointments',
    priority: 'must_do',
    sortOrder: 10,
    summary: 'Assessments and lead appointments in the next window that the family has not confirmed.',
  },
  declined_payments: {
    sourceKey: 'declined_payments',
    label: 'Payments declined this week',
    section: 'Payments',
    priority: 'must_do',
    sortOrder: 20,
    summary: 'Failed payments in the window that have not been paid or waived since.',
  },
  first_day_members: {
    sourceKey: 'first_day_members',
    label: 'First-day members to welcome',
    section: 'First day',
    priority: 'must_do',
    sortOrder: 30,
    summary: 'Athletes coming in today for a configured visit number, counted from completed bookings.',
  },
  reeval_due: {
    sourceKey: 'reeval_due',
    label: 'Re-evaluation due',
    section: 'Re-evaluations',
    priority: 'must_do',
    sortOrder: 40,
    summary: 'Active members approaching day 30, 60, or 90 since their membership started, with no future re-evaluation booked.',
  },
  pack_renewals: {
    sourceKey: 'pack_renewals',
    label: 'Non-autopay pack renewals',
    section: 'Pack renewals',
    priority: 'nice_to_have',
    sortOrder: 50,
    summary: 'One-time session packs running low or expiring soon. Autopay memberships are never included.',
  },
};

export interface StoredRule {
  id: string | null;
  tenantId: string | null;
  locationId: string | null;
  sourceKey: SourceKey;
  section: string;
  priority: Priority;
  enabled: boolean;
  locked: boolean;
  params: unknown;
  sortOrder: number;
}

export interface EffectiveRule {
  sourceKey: SourceKey;
  label: string;
  section: string;
  priority: Priority;
  enabled: boolean;
  locked: boolean;
  overridden: boolean;
  params: RuleParamsMap[SourceKey];
  sortOrder: number;
  hqRuleId: string | null;
  locationRuleId: string | null;
  summary: string;
}

export interface AppointmentRow {
  bookingId: string;
  kidId: string | null;
  familyId: string | null;
  player: string;
  sessionName: string;
  scheduledStart: string;
  leadAppointmentId: string | null;
  prospectId: string | null;
  evaluationService: boolean;
  confirmedWithFamilyAt: string | null;
  status: string;
}

export interface DeclineRow {
  paymentEventId: string;
  membershipId: string | null;
  kidId: string | null;
  familyId: string | null;
  player: string;
  planName: string;
  amountCents: number;
  failedAt: string;
  errorCode: string | null;
  resolved: boolean;
}

export interface VisitRow {
  kidId: string;
  familyId: string | null;
  player: string;
  bookingId: string;
  sessionName: string;
  scheduledStart: string;
  /** Completed bookings strictly before the location's local day. */
  priorCompleted: number;
}

export interface ReevalRow {
  membershipId: string;
  kidId: string;
  familyId: string | null;
  player: string;
  planName: string;
  /** YYYY-MM-DD in the location timezone. */
  startedOn: string;
  hasFutureReevalBooking: boolean;
}

export interface PackRow {
  membershipId: string;
  kidId: string;
  familyId: string | null;
  player: string;
  planName: string;
  planType: string;
  stripeSubscriptionId: string | null;
  status: string;
  sessionsRemaining: number | null;
  expiresAt: string | null;
}

export interface ChecklistSnapshot {
  appointments: AppointmentRow[];
  declines: DeclineRow[];
  visits: VisitRow[];
  reevals: ReevalRow[];
  packs: PackRow[];
}

export interface DesiredItem {
  sourceKey: SourceKey;
  section: string;
  priority: Priority;
  entityKey: string;
  title: string;
  detail: string;
  kidId: string | null;
  familyId: string | null;
  membershipId: string | null;
  bookingId: string | null;
  paymentEventId: string | null;
  sortOrder: number;
}

export interface ExistingItem {
  id: string;
  sourceKey: string;
  entityKey: string;
  completedAt: string | null;
  completedBy: string | null;
}

export interface ItemPlan {
  inserts: DesiredItem[];
  updates: { id: string; item: DesiredItem; completedAt: string | null; completedBy: string | null }[];
  deleteIds: string[];
  preservedIds: string[];
}

export function isSourceKey(value: string): value is SourceKey {
  return (SOURCE_KEYS as readonly string[]).includes(value);
}

export function isPriority(value: string): value is Priority {
  return value === 'must_do' || value === 'nice_to_have';
}

/** Autopay / recurring memberships. Session-pack follow-up must never use these. */
export function isAutopayMembership(row: { planType: string; stripeSubscriptionId?: string | null }): boolean {
  return row.planType === 'eft' || Boolean(row.stripeSubscriptionId);
}

export function isConfirmationAppointment(row: Pick<AppointmentRow, 'leadAppointmentId' | 'prospectId' | 'evaluationService' | 'sessionName'>): boolean {
  if (row.leadAppointmentId || row.prospectId || row.evaluationService) return true;
  return /assess|eval/i.test(row.sessionName);
}

function whole(raw: Record<string, unknown>, key: string, min: number, max: number, fallback: number): number {
  if (raw[key] === undefined || raw[key] === null) return fallback;
  const value = raw[key];
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new RuleParamError(`${key} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

function rawObject(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new RuleParamError('Rule parameters must be an object.');
  return raw as Record<string, unknown>;
}

export function parseRuleParams<K extends SourceKey>(source: K, raw: unknown): RuleParamsMap[K] {
  if (!isSourceKey(source)) throw new RuleParamError('That checklist rule is not in the catalogue.');
  const input = rawObject(raw);
  if (source === 'appointments_to_confirm') {
    return { horizon_hours: whole(input, 'horizon_hours', 1, 168, 48) } as RuleParamsMap[K];
  }
  if (source === 'declined_payments') {
    return { window_days: whole(input, 'window_days', 1, 30, 7) } as RuleParamsMap[K];
  }
  if (source === 'first_day_members') {
    const value = input.visit_numbers;
    const numbers = value === undefined ? [1] : value;
    if (!Array.isArray(numbers) || numbers.length === 0 || numbers.length > 2) {
      throw new RuleParamError('visit_numbers must list the 1st visit, the 2nd visit, or both.');
    }
    const visits = [...new Set(numbers)];
    if (visits.some(visit => visit !== 1 && visit !== 2)) {
      throw new RuleParamError('visit_numbers can only include 1 and 2.');
    }
    return { visit_numbers: visits.sort((a, b) => a - b) } as RuleParamsMap[K];
  }
  if (source === 'reeval_due') {
    const value = input.milestones;
    const picked = value === undefined ? [...MILESTONES] : value;
    if (!Array.isArray(picked) || picked.length === 0) throw new RuleParamError('milestones must include 30, 60, or 90.');
    const milestones = [...new Set(picked)];
    if (milestones.some(day => day !== 30 && day !== 60 && day !== 90)) {
      throw new RuleParamError('milestones can only include 30, 60, and 90.');
    }
    return {
      milestones: milestones.sort((a, b) => a - b),
      lead_days: whole(input, 'lead_days', 0, 14, 5),
    } as RuleParamsMap[K];
  }
  return {
    sessions_remaining_lte: whole(input, 'sessions_remaining_lte', 0, 20, 1),
    expiring_within_days: whole(input, 'expiring_within_days', 0, 60, 14),
  } as RuleParamsMap[K];
}

export function coerceParams<K extends SourceKey>(source: K, raw: unknown): RuleParamsMap[K] {
  try {
    return parseRuleParams(source, raw);
  } catch {
    return parseRuleParams(source, {});
  }
}

export function parseSection(value: unknown, fallback: string): string {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'string') throw new RuleParamError('Section must be text.');
  const section = value.trim();
  if (section.length < 1 || section.length > 40) throw new RuleParamError('Section must be 1–40 characters.');
  return section;
}

export function describeParams(source: SourceKey, params: RuleParamsMap[SourceKey]): string {
  if (source === 'appointments_to_confirm') {
    const hours = (params as RuleParamsMap['appointments_to_confirm']).horizon_hours;
    return `Next ${hours} hour${hours === 1 ? '' : 's'}`;
  }
  if (source === 'declined_payments') {
    const days = (params as RuleParamsMap['declined_payments']).window_days;
    return `Last ${days} day${days === 1 ? '' : 's'}, one row per membership`;
  }
  if (source === 'first_day_members') {
    const visits = (params as RuleParamsMap['first_day_members']).visit_numbers;
    const labels = visits.map(visit => (visit === 1 ? '1st' : '2nd'));
    return `${labels.join(' and ')} visit today`;
  }
  if (source === 'reeval_due') {
    const spec = params as RuleParamsMap['reeval_due'];
    return `${spec.lead_days}-day lead before day ${spec.milestones.join('/')}, no future re-eval booked`;
  }
  const spec = params as RuleParamsMap['pack_renewals'];
  const parts = [`${spec.sessions_remaining_lte} or fewer sessions left`];
  if (spec.expiring_within_days > 0) parts.push(`or expiring within ${spec.expiring_within_days} days`);
  return `${parts.join(' ')}. Autopay excluded.`;
}

function synthetic(source: SourceKey): StoredRule {
  const entry = RULE_CATALOGUE[source];
  return {
    id: null,
    tenantId: null,
    locationId: null,
    sourceKey: source,
    section: entry.section,
    priority: entry.priority,
    enabled: true,
    locked: false,
    params: parseRuleParams(source, {}),
    sortOrder: entry.sortOrder,
  };
}

function present(rule: StoredRule, extra: { overridden: boolean; hqRuleId: string | null; locationRuleId: string | null }): EffectiveRule {
  const entry = RULE_CATALOGUE[rule.sourceKey];
  const params = coerceParams(rule.sourceKey, rule.params);
  return {
    sourceKey: rule.sourceKey,
    label: entry.label,
    section: rule.section || entry.section,
    priority: rule.priority,
    enabled: rule.enabled,
    locked: rule.locked,
    overridden: extra.overridden,
    params,
    sortOrder: rule.sortOrder || entry.sortOrder,
    hqRuleId: extra.hqRuleId,
    locationRuleId: extra.locationRuleId,
    summary: entry.summary,
  };
}

/** HQ default, replaced by a location row unless the HQ rule is locked. */
export function effectiveRules(stored: StoredRule[], locationId: string): EffectiveRule[] {
  const hq = new Map(stored.filter(rule => rule.locationId == null && rule.tenantId == null).map(rule => [rule.sourceKey, rule]));
  const local = new Map(stored.filter(rule => rule.locationId === locationId).map(rule => [rule.sourceKey, rule]));
  return SOURCE_KEYS.map(source => {
    const base = hq.get(source) ?? synthetic(source);
    const override = local.get(source);
    if (base.locked || !override) {
      return present(base, { overridden: false, hqRuleId: hq.get(source)?.id ?? null, locationRuleId: null });
    }
    return present(
      { ...override, locked: false, sortOrder: override.sortOrder || base.sortOrder },
      { overridden: true, hqRuleId: hq.get(source)?.id ?? null, locationRuleId: override.id },
    );
  });
}

export function hqScopeId(): string {
  return NIL_SCOPE;
}

export function localClock(now: Date, timeZone: string): { date: string; hour: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
  }).formatToParts(now).map(part => [part.type, part.value]));
  const hour = Number(parts.hour);
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: hour === 24 ? 0 : hour };
}

export function localDateOf(instant: Date, timeZone: string): string {
  return localClock(instant, timeZone).date;
}

/** Generate during the 6 AM local hour, or later that day if the 6 AM run never landed. */
export function shouldGenerate(input: { hour: number; hasRun: boolean; force: boolean }): boolean {
  if (input.force) return true;
  if (input.hour < 6) return false;
  if (!input.hasRun) return true;
  return input.hour === 6;
}

export function daysBetween(startDate: string, endDate: string): number {
  const [ys, ms, ds] = startDate.split('-').map(Number);
  const [ye, me, de] = endDate.split('-').map(Number);
  return Math.round((Date.UTC(ye, me - 1, de) - Date.UTC(ys, ms - 1, ds)) / 86_400_000);
}

export function zonedDayBounds(localDate: string, timeZone: string): { start: Date; end: Date } {
  return {
    start: zonedWallTime(localDate, '00:00', timeZone),
    end: zonedWallTime(addDays(localDate, 1), '00:00', timeZone),
  };
}

function addDays(localDate: string, days: number): string {
  const [y, m, d] = localDate.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  return next.toISOString().slice(0, 10);
}

function offsetAt(instant: number, timeZone: string): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(instant)).map(part => [part.type, part.value]));
  const hour = Number(parts.hour) % 24;
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(instant / 1000) * 1000;
}

function zonedWallTime(date: string, time: string, timeZone: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  let instant = wall - offsetAt(wall, timeZone);
  instant = wall - offsetAt(instant, timeZone);
  return new Date(instant);
}

export function formatWhen(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  }).format(new Date(iso));
}

export function formatDollars(cents: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
}

function visitLabel(visit: number): string {
  return visit === 1 ? '1st' : visit === 2 ? '2nd' : `${visit}th`;
}

function itemBase(rule: EffectiveRule, sortOrder: number): Pick<DesiredItem, 'sourceKey' | 'section' | 'priority' | 'sortOrder'> {
  return { sourceKey: rule.sourceKey, section: rule.section, priority: rule.priority, sortOrder };
}

export function matchAppointments(rule: EffectiveRule, rows: AppointmentRow[], now: Date, timeZone: string): DesiredItem[] {
  const params = rule.params as RuleParamsMap['appointments_to_confirm'];
  const end = now.getTime() + params.horizon_hours * 3_600_000;
  return rows
    .filter(row => row.status === 'pending' || row.status === 'confirmed')
    .filter(row => !row.confirmedWithFamilyAt)
    .filter(row => isConfirmationAppointment(row))
    .filter(row => {
      const start = new Date(row.scheduledStart).getTime();
      return start >= now.getTime() && start < end;
    })
    .sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart))
    .slice(0, MAX_ITEMS_PER_RULE)
    .map((row, index) => ({
      ...itemBase(rule, rule.sortOrder * 100 + index),
      entityKey: `booking:${row.bookingId}`,
      title: `Confirm ${row.player} — ${row.sessionName}`,
      detail: formatWhen(row.scheduledStart, timeZone),
      kidId: row.kidId,
      familyId: row.familyId,
      membershipId: null,
      bookingId: row.bookingId,
      paymentEventId: null,
    }));
}

export function matchDeclines(rule: EffectiveRule, rows: DeclineRow[], now: Date): DesiredItem[] {
  const params = rule.params as RuleParamsMap['declined_payments'];
  const since = now.getTime() - params.window_days * 86_400_000;
  const latest = new Map<string, DeclineRow>();
  for (const row of rows) {
    if (row.resolved) continue;
    if (new Date(row.failedAt).getTime() < since) continue;
    const key = row.membershipId ? `membership:${row.membershipId}` : `payment:${row.paymentEventId}`;
    const current = latest.get(key);
    if (!current || row.failedAt > current.failedAt) latest.set(key, row);
  }
  return [...latest.values()]
    .sort((a, b) => b.failedAt.localeCompare(a.failedAt))
    .slice(0, MAX_ITEMS_PER_RULE)
    .map((row, index) => ({
      ...itemBase(rule, rule.sortOrder * 100 + index),
      entityKey: row.membershipId ? `membership:${row.membershipId}` : `payment:${row.paymentEventId}`,
      title: `Declined payment: ${row.player}`,
      detail: [row.planName, formatDollars(row.amountCents), row.errorCode || 'Card declined'].filter(Boolean).join(' · '),
      kidId: row.kidId,
      familyId: row.familyId,
      membershipId: row.membershipId,
      bookingId: null,
      paymentEventId: row.paymentEventId,
    }));
}

export function matchFirstDays(rule: EffectiveRule, rows: VisitRow[], timeZone: string): DesiredItem[] {
  const params = rule.params as RuleParamsMap['first_day_members'];
  const byKid = new Map<string, VisitRow>();
  for (const row of rows) {
    const visit = row.priorCompleted + 1;
    if (!params.visit_numbers.includes(visit)) continue;
    const current = byKid.get(row.kidId);
    if (!current || row.scheduledStart < current.scheduledStart) byKid.set(row.kidId, row);
  }
  return [...byKid.values()]
    .sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart))
    .slice(0, MAX_ITEMS_PER_RULE)
    .map((row, index) => {
      const visit = row.priorCompleted + 1;
      return {
        ...itemBase(rule, rule.sortOrder * 100 + index),
        entityKey: `kid:${row.kidId}`,
        title: `Welcome ${row.player} — ${visitLabel(visit)} visit`,
        detail: `${row.sessionName} · ${formatWhen(row.scheduledStart, timeZone)}`,
        kidId: row.kidId,
        familyId: row.familyId,
        membershipId: null,
        bookingId: row.bookingId,
        paymentEventId: null,
      };
    });
}

export function reevalMilestone(row: ReevalRow, params: RuleParamsMap['reeval_due'], localDate: string): number | null {
  if (row.hasFutureReevalBooking) return null;
  const days = daysBetween(row.startedOn, localDate);
  if (days < 0) return null;
  const due = params.milestones.find(milestone => days >= milestone - params.lead_days && days <= milestone);
  return due ?? null;
}

export function matchReevals(rule: EffectiveRule, rows: ReevalRow[], localDate: string): DesiredItem[] {
  const params = rule.params as RuleParamsMap['reeval_due'];
  return rows
    .map(row => ({ row, milestone: reevalMilestone(row, params, localDate) }))
    .filter((entry): entry is { row: ReevalRow; milestone: number } => entry.milestone != null)
    .sort((a, b) => a.milestone - b.milestone || a.row.player.localeCompare(b.row.player))
    .slice(0, MAX_ITEMS_PER_RULE)
    .map((entry, index) => {
      const days = daysBetween(entry.row.startedOn, localDate);
      return {
        ...itemBase(rule, rule.sortOrder * 100 + index),
        entityKey: `membership:${entry.row.membershipId}:${entry.milestone}`,
        title: `Re-eval due: ${entry.row.player}`,
        detail: `Day ${days} of ${entry.milestone} · ${entry.row.planName} · no future re-eval booked`,
        kidId: entry.row.kidId,
        familyId: entry.row.familyId,
        membershipId: entry.row.membershipId,
        bookingId: null,
        paymentEventId: null,
      };
    });
}

export function packNeedsRenewal(row: PackRow, params: RuleParamsMap['pack_renewals'], localDate: string, timeZone: string): 'low' | 'expiring' | null {
  if (row.status !== 'active') return null;
  if (row.planType !== 'otc') return null;
  if (isAutopayMembership(row)) return null;
  if (row.sessionsRemaining != null && row.sessionsRemaining <= params.sessions_remaining_lte) return 'low';
  if (params.expiring_within_days > 0 && row.expiresAt) {
    const days = daysBetween(localDate, localDateOf(new Date(row.expiresAt), timeZone));
    if (days >= 0 && days <= params.expiring_within_days) return 'expiring';
  }
  return null;
}

export function matchPacks(rule: EffectiveRule, rows: PackRow[], localDate: string, timeZone: string): DesiredItem[] {
  const params = rule.params as RuleParamsMap['pack_renewals'];
  return rows
    .map(row => ({ row, reason: packNeedsRenewal(row, params, localDate, timeZone) }))
    .filter((entry): entry is { row: PackRow; reason: 'low' | 'expiring' } => entry.reason != null)
    .sort((a, b) => (a.row.sessionsRemaining ?? 99) - (b.row.sessionsRemaining ?? 99) || a.row.player.localeCompare(b.row.player))
    .slice(0, MAX_ITEMS_PER_RULE)
    .map((entry, index) => {
      const remaining = entry.row.sessionsRemaining;
      const detail = entry.reason === 'low'
        ? `${entry.row.planName} · ${remaining} session${remaining === 1 ? '' : 's'} left`
        : `${entry.row.planName} · expiring ${formatWhen(entry.row.expiresAt!, timeZone)}`;
      return {
        ...itemBase(rule, rule.sortOrder * 100 + index),
        entityKey: `membership:${entry.row.membershipId}`,
        title: `Pack renewal: ${entry.row.player}`,
        detail,
        kidId: entry.row.kidId,
        familyId: entry.row.familyId,
        membershipId: entry.row.membershipId,
        bookingId: null,
        paymentEventId: null,
      };
    });
}

export function buildDesiredItems(rules: EffectiveRule[], snapshot: ChecklistSnapshot, now: Date, timeZone: string, localDate: string): DesiredItem[] {
  const items: DesiredItem[] = [];
  for (const rule of [...rules].sort((a, b) => a.sortOrder - b.sortOrder)) {
    if (!rule.enabled) continue;
    if (rule.sourceKey === 'appointments_to_confirm') items.push(...matchAppointments(rule, snapshot.appointments, now, timeZone));
    else if (rule.sourceKey === 'declined_payments') items.push(...matchDeclines(rule, snapshot.declines, now));
    else if (rule.sourceKey === 'first_day_members') items.push(...matchFirstDays(rule, snapshot.visits, timeZone));
    else if (rule.sourceKey === 'reeval_due') items.push(...matchReevals(rule, snapshot.reevals, localDate));
    else items.push(...matchPacks(rule, snapshot.packs, localDate, timeZone));
  }
  return items;
}

/** Re-runs refresh copy and drop stale open items. Checked items stay checked. */
export function planItemWrites(existing: ExistingItem[], desired: DesiredItem[]): ItemPlan {
  const byKey = new Map(existing.map(item => [`${item.sourceKey}:${item.entityKey}`, item]));
  const seen = new Set<string>();
  const inserts: DesiredItem[] = [];
  const updates: ItemPlan['updates'] = [];
  for (const item of desired) {
    const key = `${item.sourceKey}:${item.entityKey}`;
    seen.add(key);
    const previous = byKey.get(key);
    if (!previous) inserts.push(item);
    else updates.push({ id: previous.id, item, completedAt: previous.completedAt, completedBy: previous.completedBy });
  }
  const deleteIds: string[] = [];
  const preservedIds: string[] = [];
  for (const item of existing) {
    if (seen.has(`${item.sourceKey}:${item.entityKey}`)) continue;
    if (item.completedAt) preservedIds.push(item.id);
    else deleteIds.push(item.id);
  }
  return { inserts, updates, deleteIds, preservedIds };
}

export function emptySnapshot(): ChecklistSnapshot {
  return { appointments: [], declines: [], visits: [], reevals: [], packs: [] };
}
