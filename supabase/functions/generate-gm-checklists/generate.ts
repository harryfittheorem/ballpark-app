import type { ChecklistDb } from './db.ts';
import { ChecklistDataError, oneRow, rowsOf } from './db.ts';
import {
  buildDesiredItems, effectiveRules, localClock, planItemWrites, shouldGenerate,
  type DesiredItem, type EffectiveRule, type ExistingItem,
} from './logic.ts';
import {
  loadActiveLocations, loadItems, loadSnapshot, loadStoredRules, ruleIdFor, runForDate,
  type LocationTarget,
} from './queries.ts';

export interface GenerateResult {
  locationId: string;
  localDate: string;
  timezone: string;
  runId: string;
  inserted: number;
  updated: number;
  deleted: number;
  preserved: number;
  itemCount: number;
}

export async function generateLocation(db: ChecklistDb, location: LocationTarget, now = new Date()): Promise<GenerateResult> {
  const clock = localClock(now, location.timezone);
  const stored = await loadStoredRules(db, location.id, location.tenantId);
  const rules = effectiveRules(stored, location.id);
  const snapshot = await loadSnapshot(db, location, rules, now, clock.date);
  const desired = buildDesiredItems(rules, snapshot, now, location.timezone, clock.date);
  const run = await upsertRun(db, location, clock.date, desired.length > 0 ? 'ready' : 'empty', rules);
  const existing = (await loadItems(db, run.id)).map(mapExisting);
  const plan = planItemWrites(existing, desired);
  for (const item of plan.inserts) await insertItem(db, location, run.id, item, rules);
  for (const update of plan.updates) {
    rowsOf(await db.from('gm_checklist_items').update(itemPatch(update.item, rules)).eq('id', update.id), 'update checklist item');
  }
  if (plan.deleteIds.length) {
    rowsOf(await db.from('gm_checklist_items').delete().in('id', plan.deleteIds), 'delete checklist items');
  }
  return {
    locationId: location.id,
    localDate: clock.date,
    timezone: location.timezone,
    runId: run.id,
    inserted: plan.inserts.length,
    updated: plan.updates.length,
    deleted: plan.deleteIds.length,
    preserved: plan.preservedIds.length,
    itemCount: desired.length + plan.preservedIds.length,
  };
}

export async function generateDueChecklists(db: ChecklistDb, options: { now?: Date; force?: boolean; locationId?: string } = {}) {
  const now = options.now ?? new Date();
  const locations = await loadActiveLocations(db, options.locationId);
  const results: { locationId: string; status: 'generated' | 'skipped' | 'error'; detail?: string }[] = [];
  for (const location of locations) {
    try {
      const clock = localClock(now, location.timezone);
      const existing = await runForDate(db, location.id, clock.date);
      const force = options.force === true;
      if (!shouldGenerate({ hour: clock.hour, hasRun: Boolean(existing), force })) {
        results.push({ locationId: location.id, status: 'skipped' });
        continue;
      }
      const generated = await generateLocation(db, location, now);
      results.push({ locationId: location.id, status: 'generated', detail: generated.localDate });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Generation failed';
      console.error('[gm-checklist]', location.id, message);
      results.push({ locationId: location.id, status: 'error' });
    }
  }
  return {
    generated: results.filter(result => result.status === 'generated').length,
    skipped: results.filter(result => result.status === 'skipped').length,
    errors: results.filter(result => result.status === 'error').length,
    results,
  };
}

export async function previewRule(
  db: ChecklistDb,
  location: LocationTarget,
  draft: EffectiveRule,
  now = new Date(),
): Promise<{ player: string; detail: string }[]> {
  const clock = localClock(now, location.timezone);
  const snapshot = await loadSnapshot(db, location, [draft], now, clock.date);
  return buildDesiredItems([draft], snapshot, now, location.timezone, clock.date).map(item => ({
    player: item.title,
    detail: item.detail,
  }));
}

async function upsertRun(db: ChecklistDb, location: LocationTarget, localDate: string, status: 'ready' | 'empty', rules: EffectiveRule[]) {
  const saved = await db.from('gm_checklist_runs').upsert({
    tenant_id: location.tenantId,
    location_id: location.id,
    local_date: localDate,
    timezone: location.timezone,
    status,
    generated_at: new Date().toISOString(),
    rule_snapshot: rules.map(rule => ({
      sourceKey: rule.sourceKey,
      enabled: rule.enabled,
      locked: rule.locked,
      priority: rule.priority,
      section: rule.section,
      params: rule.params,
    })),
  }, { onConflict: 'location_id,local_date' }).select('id').maybeSingle();
  const row = oneRow(saved, 'save checklist run');
  if (!row?.id) throw new ChecklistDataError('Checklist run was not saved.');
  return { id: String(row.id) };
}

function mapExisting(row: Record<string, unknown>): ExistingItem {
  return {
    id: String(row.id),
    sourceKey: String(row.source_key),
    entityKey: String(row.entity_key),
    completedAt: typeof row.completed_at === 'string' ? row.completed_at : null,
    completedBy: typeof row.completed_by === 'string' ? row.completed_by : null,
  };
}

function itemPatch(item: DesiredItem, rules: EffectiveRule[]) {
  return {
    source_key: item.sourceKey,
    section: item.section,
    priority: item.priority,
    entity_key: item.entityKey,
    title: item.title.slice(0, 200),
    detail: item.detail.slice(0, 300),
    kid_id: item.kidId,
    family_id: item.familyId,
    membership_id: item.membershipId,
    booking_id: item.bookingId,
    payment_event_id: item.paymentEventId,
    sort_order: item.sortOrder,
    rule_id: ruleIdFor(rules, item.sourceKey),
  };
}

async function insertItem(db: ChecklistDb, location: LocationTarget, runId: string, item: DesiredItem, rules: EffectiveRule[]) {
  const saved = await db.from('gm_checklist_items').insert({
    ...itemPatch(item, rules),
    run_id: runId,
    tenant_id: location.tenantId,
    location_id: location.id,
  }).select('id').maybeSingle();
  if (!saved.error) return;
  if (!/duplicate|unique/i.test(saved.error.message)) throw new ChecklistDataError(`insert checklist item: ${saved.error.message}`);
  const current = rowsOf(await db.from('gm_checklist_items')
    .select('id').eq('run_id', runId).eq('source_key', item.sourceKey).eq('entity_key', item.entityKey).limit(1), 'existing checklist item')[0];
  if (!current) throw new ChecklistDataError('insert checklist item: duplicate without a row');
  rowsOf(await db.from('gm_checklist_items').update(itemPatch(item, rules)).eq('id', current.id), 'update checklist item');
}
