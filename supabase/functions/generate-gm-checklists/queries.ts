import type { ChecklistDb } from './db.ts';
import { chunks, playerName, relation, rowsOf, text } from './db.ts';
import {
  coerceParams, isPriority, isSourceKey, localDateOf, zonedDayBounds,
  type ChecklistSnapshot, type DeclineRow, type EffectiveRule, type SourceKey, type StoredRule,
} from './logic.ts';

export interface LocationTarget {
  id: string;
  tenantId: string;
  name: string;
  timezone: string;
}

const LIMIT = 500;

export async function loadActiveLocations(db: ChecklistDb, locationId?: string): Promise<LocationTarget[]> {
  let query = db.from('locations').select('id, tenant_id, name, timezone').eq('is_active', true).order('name').limit(LIMIT);
  if (locationId) query = query.eq('id', locationId);
  return rowsOf(await query, 'locations').map(row => ({
    id: String(row.id),
    tenantId: String(row.tenant_id),
    name: text(row.name) ?? 'Location',
    timezone: text(row.timezone) || 'America/Chicago',
  }));
}

export async function loadLocation(db: ChecklistDb, locationId: string, tenantId?: string | null): Promise<LocationTarget | null> {
  let query = db.from('locations').select('id, tenant_id, name, timezone, is_active').eq('id', locationId);
  if (tenantId) query = query.eq('tenant_id', tenantId);
  const row = rowsOf(await query.limit(1), 'location')[0];
  if (!row || row.is_active === false) return null;
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    name: text(row.name) ?? 'Location',
    timezone: text(row.timezone) || 'America/Chicago',
  };
}

export async function loadStoredRules(db: ChecklistDb, locationId: string, tenantId: string): Promise<StoredRule[]> {
  const result = await db.from('gm_checklist_rules')
    .select('id, tenant_id, location_id, source_key, section, priority, enabled, locked, params, sort_order')
    .or(`location_id.is.null,location_id.eq.${locationId}`)
    .limit(50);
  return rowsOf(result, 'checklist rules').map(mapRule).filter((rule): rule is StoredRule => rule != null)
    .filter(rule => rule.locationId == null || (rule.locationId === locationId && rule.tenantId === tenantId));
}

export async function loadHqRules(db: ChecklistDb): Promise<StoredRule[]> {
  const result = await db.from('gm_checklist_rules')
    .select('id, tenant_id, location_id, source_key, section, priority, enabled, locked, params, sort_order')
    .is('location_id', null)
    .limit(20);
  return rowsOf(result, 'HQ checklist rules').map(mapRule).filter((rule): rule is StoredRule => rule != null && rule.tenantId == null);
}

function mapRule(row: Record<string, unknown>): StoredRule | null {
  const source = text(row.source_key);
  const priority = text(row.priority);
  if (!source || !isSourceKey(source) || !priority || !isPriority(priority)) return null;
  return {
    id: text(row.id),
    tenantId: text(row.tenant_id),
    locationId: text(row.location_id),
    sourceKey: source,
    section: text(row.section) ?? '',
    priority,
    enabled: row.enabled !== false,
    locked: row.locked === true,
    params: row.params ?? {},
    sortOrder: typeof row.sort_order === 'number' ? row.sort_order : 0,
  };
}

export async function runForDate(db: ChecklistDb, locationId: string, localDate: string): Promise<Record<string, unknown> | null> {
  const result = await db.from('gm_checklist_runs')
    .select('id, tenant_id, location_id, local_date, timezone, status, generated_at, rule_snapshot')
    .eq('location_id', locationId)
    .eq('local_date', localDate)
    .limit(1);
  return rowsOf(result, 'checklist run')[0] ?? null;
}

export async function loadItems(db: ChecklistDb, runId: string): Promise<Record<string, unknown>[]> {
  const result = await db.from('gm_checklist_items')
    .select('id, run_id, tenant_id, location_id, source_key, section, priority, entity_key, title, detail, kid_id, family_id, membership_id, booking_id, payment_event_id, sort_order, completed_at, completed_by')
    .eq('run_id', runId)
    .order('sort_order', { ascending: true })
    .limit(300);
  return rowsOf(result, 'checklist items');
}

export async function loadSnapshot(
  db: ChecklistDb,
  location: LocationTarget,
  rules: EffectiveRule[],
  now: Date,
  localDate: string,
): Promise<ChecklistSnapshot> {
  const enabled = new Set(rules.filter(rule => rule.enabled).map(rule => rule.sourceKey));
  const [appointments, declines, visits, reevals, packs] = await Promise.all([
    enabled.has('appointments_to_confirm') ? loadAppointments(db, location, rules, now) : Promise.resolve([]),
    enabled.has('declined_payments') ? loadDeclines(db, location, rules, now) : Promise.resolve([]),
    enabled.has('first_day_members') ? loadVisits(db, location, localDate) : Promise.resolve([]),
    enabled.has('reeval_due') ? loadReevals(db, location, now) : Promise.resolve([]),
    enabled.has('pack_renewals') ? loadPacks(db, location) : Promise.resolve([]),
  ]);
  return { appointments, declines, visits, reevals, packs };
}

async function evaluationTypeIds(db: ChecklistDb, locationId: string): Promise<Set<string>> {
  const result = await db.from('crm_evaluation_services').select('session_type_id').eq('location_id', locationId).limit(LIMIT);
  return new Set(rowsOf(result, 'evaluation services').map(row => String(row.session_type_id)));
}

async function loadAppointments(db: ChecklistDb, location: LocationTarget, rules: EffectiveRule[], now: Date) {
  const rule = rules.find(item => item.sourceKey === 'appointments_to_confirm');
  const hours = rule ? coerceParams('appointments_to_confirm', rule.params).horizon_hours : 48;
  const end = new Date(now.getTime() + hours * 3_600_000).toISOString();
  const [services, result] = await Promise.all([
    evaluationTypeIds(db, location.id),
    db.from('bookings').select(`
      id, kid_id, scheduled_start, status, lead_appointment_id, crm_prospect_id, session_type_id, confirmed_with_family_at,
      kids(first_name, last_name, family_id),
      session_types(name)
    `).eq('location_id', location.id).eq('tenant_id', location.tenantId)
      .in('status', ['pending', 'confirmed'])
      .is('confirmed_with_family_at', null)
      .gte('scheduled_start', now.toISOString())
      .lt('scheduled_start', end)
      .order('scheduled_start', { ascending: true })
      .limit(LIMIT),
  ]);
  return rowsOf(result, 'appointments').map(row => {
    const kid = relation(row.kids as { first_name?: string; last_name?: string; family_id?: string } | null);
    const session = relation(row.session_types as { name?: string } | null);
    return {
      bookingId: String(row.id),
      kidId: text(row.kid_id),
      familyId: text(kid?.family_id),
      player: playerName(kid?.first_name, kid?.last_name),
      sessionName: text(session?.name) ?? 'Appointment',
      scheduledStart: String(row.scheduled_start),
      leadAppointmentId: text(row.lead_appointment_id),
      prospectId: text(row.crm_prospect_id),
      evaluationService: services.has(String(row.session_type_id)),
      confirmedWithFamilyAt: text(row.confirmed_with_family_at),
      status: String(row.status),
    };
  });
}

async function loadDeclines(db: ChecklistDb, location: LocationTarget, rules: EffectiveRule[], now: Date): Promise<DeclineRow[]> {
  const rule = rules.find(item => item.sourceKey === 'declined_payments');
  const days = rule ? coerceParams('declined_payments', rule.params).window_days : 7;
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const failed = rowsOf(await db.from('payment_events').select(`
      id, membership_id, family_id, amount_cents, error_code, created_at,
      families!inner(primary_location_id),
      memberships(plan_name, kid_id, kids(first_name, last_name))
    `).eq('tenant_id', location.tenantId).eq('status', 'failed').eq('families.primary_location_id', location.id)
    .gte('created_at', since).order('created_at', { ascending: false }).limit(LIMIT), 'declined payments');
  const membershipIds = [...new Set(failed.map(row => text(row.membership_id)).filter((id): id is string => Boolean(id)))];
  const resolvedAfter = new Map<string, string>();
  for (const group of chunks(membershipIds, 100)) {
    const later = rowsOf(await db.from('payment_events')
      .select('membership_id, created_at, status')
      .eq('tenant_id', location.tenantId)
      .in('membership_id', group)
      .in('status', ['paid', 'waived'])
      .gte('created_at', since)
      .limit(LIMIT), 'recovered payments');
    for (const row of later) {
      const id = text(row.membership_id);
      if (!id) continue;
      const at = String(row.created_at);
      const current = resolvedAfter.get(id);
      if (!current || at > current) resolvedAfter.set(id, at);
    }
  }
  return failed.map(row => {
    const membership = relation(row.memberships as { plan_name?: string; kid_id?: string; kids?: { first_name?: string; last_name?: string } | { first_name?: string; last_name?: string }[] } | null);
    const kid = relation(membership?.kids ?? null);
    const membershipId = text(row.membership_id);
    const failedAt = String(row.created_at);
    const recoveredAt = membershipId ? resolvedAfter.get(membershipId) : undefined;
    return {
      paymentEventId: String(row.id),
      membershipId,
      kidId: text(membership?.kid_id),
      familyId: text(row.family_id),
      player: playerName(kid?.first_name, kid?.last_name),
      planName: text(membership?.plan_name) ?? 'Payment',
      amountCents: typeof row.amount_cents === 'number' ? row.amount_cents : 0,
      failedAt,
      errorCode: text(row.error_code),
      resolved: Boolean(recoveredAt && recoveredAt > failedAt),
    };
  });
}

async function loadVisits(db: ChecklistDb, location: LocationTarget, localDate: string) {
  const bounds = zonedDayBounds(localDate, location.timezone);
  const today = rowsOf(await db.from('bookings').select(`
      id, kid_id, scheduled_start, session_types(name),
      kids(first_name, last_name, family_id)
    `).eq('location_id', location.id).eq('tenant_id', location.tenantId)
    .gte('scheduled_start', bounds.start.toISOString())
    .lt('scheduled_start', bounds.end.toISOString())
    .not('status', 'in', '("cancelled","no_show")')
    .order('scheduled_start', { ascending: true })
    .limit(LIMIT), 'today bookings');
  const kidIds = [...new Set(today.map(row => text(row.kid_id)).filter((id): id is string => Boolean(id)))];
  const prior = new Map<string, number>();
  for (const group of chunks(kidIds, 100)) {
    const completed = rowsOf(await db.from('bookings')
      .select('kid_id')
      .eq('tenant_id', location.tenantId)
      .eq('status', 'completed')
      .in('kid_id', group)
      .lt('scheduled_start', bounds.start.toISOString())
      .limit(2000), 'prior visits');
    for (const row of completed) {
      const id = String(row.kid_id);
      prior.set(id, (prior.get(id) ?? 0) + 1);
    }
  }
  // Lead appointments have no athlete yet; they are not first-day members, and
  // String(null) would be stored as the invalid uuid "null".
  return today.filter(row => text(row.kid_id)).map(row => {
    const kid = relation(row.kids as { first_name?: string; last_name?: string; family_id?: string } | null);
    const session = relation(row.session_types as { name?: string } | null);
    const kidId = String(row.kid_id);
    return {
      kidId,
      familyId: text(kid?.family_id),
      player: playerName(kid?.first_name, kid?.last_name),
      bookingId: String(row.id),
      sessionName: text(session?.name) ?? 'Session',
      scheduledStart: String(row.scheduled_start),
      priorCompleted: prior.get(kidId) ?? 0,
    };
  });
}

async function loadReevals(db: ChecklistDb, location: LocationTarget, now: Date) {
  const memberships = rowsOf(await db.from('memberships').select(`
      id, kid_id, family_id, plan_name, started_at,
      families!inner(primary_location_id),
      kids(first_name, last_name)
    `).eq('tenant_id', location.tenantId).eq('status', 'active').eq('families.primary_location_id', location.id)
    .limit(LIMIT), 'memberships for re-eval');
  const kidIds = [...new Set(memberships.map(row => text(row.kid_id)).filter((id): id is string => Boolean(id)))];
  const services = await evaluationTypeIds(db, location.id);
  const booked = new Set<string>();
  for (const group of chunks(kidIds, 100)) {
    const future = rowsOf(await db.from('bookings').select('kid_id, session_type_id, session_types(name)')
      .eq('tenant_id', location.tenantId)
      .in('kid_id', group)
      .in('status', ['pending', 'confirmed'])
      .gt('scheduled_start', now.toISOString())
      .limit(LIMIT), 'future re-eval bookings');
    for (const row of future) {
      const session = relation(row.session_types as { name?: string } | null);
      const name = text(session?.name) ?? '';
      if (services.has(String(row.session_type_id)) || /assess|eval/i.test(name)) booked.add(String(row.kid_id));
    }
  }
  return memberships.map(row => {
    const kid = relation(row.kids as { first_name?: string; last_name?: string } | null);
    const kidId = String(row.kid_id);
    return {
      membershipId: String(row.id),
      kidId,
      familyId: text(row.family_id),
      player: playerName(kid?.first_name, kid?.last_name),
      planName: text(row.plan_name) ?? 'Membership',
      startedOn: localDateOf(new Date(String(row.started_at)), location.timezone),
      hasFutureReevalBooking: booked.has(kidId),
    };
  });
}

async function loadPacks(db: ChecklistDb, location: LocationTarget) {
  // plan_type otc and no Stripe subscription: autopay/EFT never enters this list.
  const result = await db.from('memberships').select(`
      id, kid_id, family_id, plan_name, plan_type, status, sessions_remaining, expires_at, stripe_subscription_id,
      families!inner(primary_location_id),
      kids(first_name, last_name)
    `).eq('tenant_id', location.tenantId).eq('status', 'active').eq('plan_type', 'otc')
    .is('stripe_subscription_id', null)
    .eq('families.primary_location_id', location.id)
    .limit(LIMIT);
  return rowsOf(result, 'session packs').map(row => {
    const kid = relation(row.kids as { first_name?: string; last_name?: string } | null);
    return {
      membershipId: String(row.id),
      kidId: String(row.kid_id),
      familyId: text(row.family_id),
      player: playerName(kid?.first_name, kid?.last_name),
      planName: text(row.plan_name) ?? 'Session pack',
      planType: text(row.plan_type) ?? 'otc',
      stripeSubscriptionId: text(row.stripe_subscription_id),
      status: String(row.status),
      sessionsRemaining: typeof row.sessions_remaining === 'number' ? row.sessions_remaining : null,
      expiresAt: text(row.expires_at),
    };
  });
}

export function ruleIdFor(rules: EffectiveRule[], source: SourceKey): string | null {
  const rule = rules.find(item => item.sourceKey === source);
  return rule?.locationRuleId ?? rule?.hqRuleId ?? null;
}
