import { ChecklistAuthError, checklistDb, type ChecklistActor } from './access';
import type { ChecklistDb } from './db';
import { rowsOf, text } from './db';
import {
  describeParams, effectiveRules, isPriority, isSourceKey, parseRuleParams, parseSection, RULE_CATALOGUE,
  type Priority, type RuleParamsMap, type SourceKey, type StoredRule,
} from './logic';
import { loadHqRules, loadStoredRules, type LocationTarget } from './queries';

export interface RuleInput {
  sourceKey: string;
  enabled?: boolean;
  priority?: string;
  section?: string;
  params?: unknown;
  locked?: boolean;
  via: 'ui' | 'agent';
}

export async function saveLocationRule(actor: ChecklistActor, location: LocationTarget, input: RuleInput, db: ChecklistDb = checklistDb()) {
  if (!actor.tenantId) throw new ChecklistAuthError(403, 'This action needs a location account.');
  const source = sourceOf(input.sourceKey);
  const stored = await loadStoredRules(db, location.id, actor.tenantId);
  const current = effectiveRules(stored, location.id).find(rule => rule.sourceKey === source);
  if (!current) throw new ChecklistAuthError(400, 'That checklist rule is not available.');
  if (current.locked) throw new ChecklistAuthError(403, 'HQ locked this rule. This location cannot change it.');
  const next = normalize(source, input, current);
  const existing = stored.find(rule => rule.locationId === location.id && rule.sourceKey === source) ?? null;
  const saved = await writeRule(db, {
    id: existing?.id ?? null,
    tenantId: actor.tenantId,
    locationId: location.id,
    sourceKey: source,
    section: next.section,
    priority: next.priority,
    enabled: next.enabled,
    locked: false,
    params: next.params,
    sortOrder: current.sortOrder,
    updatedBy: actor.userId,
  });
  await audit(db, {
    ruleId: saved.id, tenantId: actor.tenantId, locationId: location.id, sourceKey: source,
    actorId: actor.userId, actorRole: actor.role, via: input.via,
    action: input.enabled !== undefined && input.priority === undefined && input.params === undefined && input.section === undefined ? 'toggle' : existing ? 'update' : 'create',
    before: existing ? snapshot(existing) : null,
    after: snapshot(saved),
  });
  return { ...next, locked: false, summary: describeParams(source, next.params) };
}

export async function saveHqRule(actor: ChecklistActor, input: RuleInput, db: ChecklistDb = checklistDb()) {
  if (actor.role !== 'hq') throw new ChecklistAuthError(403, 'Only HQ can edit the network checklist defaults.');
  const source = sourceOf(input.sourceKey);
  const existing = (await loadHqRules(db)).find(rule => rule.sourceKey === source) ?? null;
  const entry = RULE_CATALOGUE[source];
  const base = existing ?? {
    section: entry.section, priority: entry.priority, enabled: true, params: {},
  };
  const next = normalize(source, input, { section: base.section, priority: base.priority, enabled: base.enabled, params: 'params' in base ? base.params : {} });
  const saved = await writeRule(db, {
    id: existing?.id ?? null,
    tenantId: null,
    locationId: null,
    sourceKey: source,
    section: next.section,
    priority: next.priority,
    enabled: next.enabled,
    locked: input.locked === undefined ? existing?.locked === true : input.locked === true,
    params: next.params,
    sortOrder: entry.sortOrder,
    updatedBy: actor.userId,
  });
  await audit(db, {
    ruleId: saved.id, tenantId: null, locationId: null, sourceKey: source,
    actorId: actor.userId, actorRole: 'hq', via: input.via,
    action: existing ? 'update' : 'create',
    before: existing ? snapshot(existing) : null,
    after: snapshot(saved),
  });
  return saved;
}

function sourceOf(value: string): SourceKey {
  if (!isSourceKey(value)) throw new ChecklistAuthError(400, 'That checklist rule is not in the catalogue.');
  return value;
}

function normalize(source: SourceKey, input: RuleInput, current: { section: string; priority: string; enabled: boolean; params: unknown }): {
  section: string; priority: Priority; enabled: boolean; params: RuleParamsMap[SourceKey];
} {
  let priority: Priority = current.priority === 'nice_to_have' ? 'nice_to_have' : 'must_do';
  if (input.priority !== undefined) {
    if (!isPriority(input.priority)) throw new ChecklistAuthError(400, 'Priority must be must_do or nice_to_have.');
    priority = input.priority;
  }
  let section = current.section;
  if (input.section !== undefined) {
    try { section = parseSection(input.section, RULE_CATALOGUE[source].section); }
    catch (error) { throw new ChecklistAuthError(400, error instanceof Error ? error.message : 'Invalid section.'); }
  }
  let params: RuleParamsMap[SourceKey];
  try { params = parseRuleParams(source, input.params !== undefined ? input.params : current.params); }
  catch (error) {
    if (input.params !== undefined) throw new ChecklistAuthError(400, error instanceof Error ? error.message : 'Invalid rule parameters.');
    params = parseRuleParams(source, {});
  }
  return { section, priority, enabled: input.enabled === undefined ? current.enabled : input.enabled === true, params };
}

async function writeRule(db: ChecklistDb, rule: {
  id: string | null; tenantId: string | null; locationId: string | null; sourceKey: SourceKey;
  section: string; priority: Priority; enabled: boolean; locked: boolean; params: unknown; sortOrder: number; updatedBy: string;
}): Promise<StoredRule> {
  const payload = {
    tenant_id: rule.tenantId,
    location_id: rule.locationId,
    source_key: rule.sourceKey,
    section: rule.section,
    priority: rule.priority,
    enabled: rule.enabled,
    locked: rule.locked,
    params: rule.params,
    sort_order: rule.sortOrder,
    updated_by: rule.updatedBy,
  };
  const saved = rule.id
    ? await db.from('gm_checklist_rules').update(payload).eq('id', rule.id).select('id, tenant_id, location_id, source_key, section, priority, enabled, locked, params, sort_order').maybeSingle()
    : await db.from('gm_checklist_rules').insert(payload).select('id, tenant_id, location_id, source_key, section, priority, enabled, locked, params, sort_order').maybeSingle();
  if (saved.error || !saved.data) {
    const duplicate = saved.error && /duplicate|unique/i.test(saved.error.message);
    throw new ChecklistAuthError(400, duplicate ? 'That rule was just saved. Refresh and try again.' : 'The rule could not be saved.');
  }
  return {
    id: String(saved.data.id),
    tenantId: text(saved.data.tenant_id),
    locationId: text(saved.data.location_id),
    sourceKey: rule.sourceKey,
    section: rule.section,
    priority: rule.priority,
    enabled: rule.enabled,
    locked: rule.locked,
    params: rule.params,
    sortOrder: rule.sortOrder,
  };
}

function snapshot(rule: StoredRule | { sourceKey: SourceKey; section: string; priority: string; enabled: boolean; locked: boolean; params: unknown }) {
  return {
    sourceKey: rule.sourceKey, section: rule.section, priority: rule.priority,
    enabled: rule.enabled, locked: rule.locked, params: rule.params,
  };
}

async function audit(db: ChecklistDb, row: {
  ruleId: string | null; tenantId: string | null; locationId: string | null; sourceKey: SourceKey;
  actorId: string; actorRole: string; via: 'ui' | 'agent'; action: 'create' | 'update' | 'toggle';
  before: unknown; after: unknown;
}) {
  rowsOf(await db.from('gm_checklist_rule_audit').insert({
    rule_id: row.ruleId,
    tenant_id: row.tenantId,
    location_id: row.locationId,
    source_key: row.sourceKey,
    actor_id: row.actorId,
    actor_role: row.actorRole,
    via: row.via,
    action: row.action,
    before: row.before,
    after: row.after,
  }), 'checklist rule audit');
}
