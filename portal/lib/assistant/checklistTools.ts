import { checklistDb, resolveHqLocation, resolveLocation, type ChecklistActor } from '@/lib/checklist/access';
import { describeParams, effectiveRules, isPriority, isSourceKey, parseRuleParams, parseSection, RULE_CATALOGUE, SOURCE_KEYS } from '@/lib/checklist/logic';
import { loadHqRules, loadStoredRules } from '@/lib/checklist/queries';
import { readChecklist } from '@/lib/checklist/read';
import { previewRule } from '@/lib/checklist/generate';
import { checklistProposal } from './actions';
import { canCheckChecklistItem, canEditLocationChecklist, canManageHqChecklist, type AssistantContext } from './context';
import { id, obj, str, ToolInputError, type AssistantTool } from './toolKit';

const canEditRules = (ctx: AssistantContext) => canEditLocationChecklist(ctx) || canManageHqChecklist(ctx);
const canPreview = canEditRules;

function actorFrom(ctx: AssistantContext): ChecklistActor {
  return { userId: ctx.userId, role: ctx.role, tenantId: ctx.tenantId, isStaff: ctx.isStaff };
}

async function locationFor(ctx: AssistantContext, requested?: string) {
  if (canManageHqChecklist(ctx)) {
    if (!requested) throw new ToolInputError('locationId is required. Use get_network_locations and ask which location.');
    return resolveHqLocation(requested);
  }
  return resolveLocation(actorFrom(ctx), requested);
}

function sourceOf(value: string | undefined) {
  if (!value || !isSourceKey(value)) throw new ToolInputError(`sourceKey must be one of: ${SOURCE_KEYS.join(', ')}.`);
  return value;
}

function priorityOf(value: string | undefined, fallback: 'must_do' | 'nice_to_have') {
  if (!value) return fallback;
  if (!isPriority(value)) throw new ToolInputError('priority must be must_do or nice_to_have.');
  return value;
}

function paramsObject(args: Record<string, unknown>): unknown {
  const value = args.params;
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ToolInputError('params must be an object of rule settings.');
  return value;
}

function bool(args: Record<string, unknown>, key: string): boolean | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw new ToolInputError(`${key} must be true or false.`);
  return value;
}

function asInput<T>(fn: () => T): T {
  try { return fn(); }
  catch (error) { throw new ToolInputError(error instanceof Error ? error.message : 'That rule setting is not valid.'); }
}

function ruleSummary(source: ReturnType<typeof sourceOf>, params: unknown, priority: string, enabled: boolean) {
  const parsed = parseRuleParams(source, params ?? {});
  return {
    parsed,
    lines: [
      { label: 'Rule', value: RULE_CATALOGUE[source].label },
      { label: 'Priority', value: priority === 'must_do' ? 'Must do' : 'Nice to have' },
      { label: 'Enabled', value: enabled ? 'On' : 'Off' },
      { label: 'Settings', value: describeParams(source, parsed) },
    ],
  };
}

export const CHECKLIST_TOOLS: AssistantTool[] = [
  {
    name: 'get_checklist',
    title: 'Today’s GM checklist',
    description: 'Today’s generated Daily GM Checklist for this location: sections, must-do and nice-to-have items, and which are already checked. Item ids can be passed to propose_set_checklist_item. Does not invent rows.',
    kind: 'read',
    inputSchema: obj({ locationId: { type: 'string', description: 'Optional. Required only when the account has more than one location.' } }),
    allowed: (ctx) => canCheckChecklistItem(ctx),
    run: async (ctx, args) => {
      const location = await locationFor(ctx, str(args, 'locationId'));
      const checklist = await readChecklist(actorFrom(ctx), location);
      return {
        location: checklist.locationName,
        date: checklist.date,
        timeZone: checklist.timezone,
        generated: !checklist.pending,
        progress: checklist.progress,
        sections: checklist.sections.map(section => ({
          section: section.section,
          items: section.items.map(item => ({
            itemId: item.id,
            title: item.title,
            detail: item.detail,
            priority: item.priority,
            completed: item.completed,
            links: item.links,
          })),
        })),
        page: ctx.role === 'admin' ? '/admin/checklist' : '/owner/checklist',
      };
    },
  },
  {
    name: 'list_checklist_rules',
    title: 'Checklist rules',
    description: 'The five checklist rules and their current settings. Location staff see the rules that apply at their location, including which are locked by HQ. HQ sees the network defaults.',
    kind: 'read',
    inputSchema: obj({ locationId: { type: 'string' } }),
    allowed: (ctx) => canCheckChecklistItem(ctx) || canManageHqChecklist(ctx),
    run: async (ctx, args) => {
      const db = checklistDb();
      if (canManageHqChecklist(ctx)) {
        const rules = effectiveRules(await loadHqRules(db), '00000000-0000-0000-0000-000000000000');
        return { scope: 'hq', rules: rules.map(presentRule) };
      }
      const location = await locationFor(ctx, str(args, 'locationId'));
      const rules = effectiveRules(await loadStoredRules(db, location.id, location.tenantId), location.id);
      return { scope: 'location', location: location.name, canEdit: canEditLocationChecklist(ctx), rules: rules.map(presentRule), page: ctx.role === 'admin' ? '/admin/checklist' : '/owner/checklist' };
    },
  },
  {
    name: 'preview_checklist_rule',
    title: 'Preview a checklist rule',
    description: 'Run a proposed rule against this location’s real members and appointments right now, without saving it. Use this before propose_save_checklist_rule. Returns who would appear. sourceKey is one of the five catalogue rules; params are that rule’s settings.',
    kind: 'read',
    inputSchema: obj({
      sourceKey: { type: 'string', description: SOURCE_KEYS.join(', ') },
      params: { type: 'object', description: 'horizon_hours, window_days, visit_numbers, milestones, lead_days, sessions_remaining_lte, expiring_within_days — only the fields for that source.' },
      priority: { type: 'string', description: 'must_do or nice_to_have' },
      section: { type: 'string' },
      locationId: { type: 'string', description: 'Required for HQ. Optional for a location account with one location.' },
    }, ['sourceKey']),
    allowed: canPreview,
    run: async (ctx, args) => {
      const source = sourceOf(str(args, 'sourceKey', { required: true }));
      const entry = RULE_CATALOGUE[source];
      const priority = priorityOf(str(args, 'priority'), entry.priority);
      const section = asInput(() => parseSection(str(args, 'section'), entry.section));
      const params = asInput(() => parseRuleParams(source, paramsObject(args) ?? {}));
      const location = await locationFor(ctx, str(args, 'locationId'));
      const matches = await previewRule(checklistDb(), location, {
        sourceKey: source, label: entry.label, section, priority, enabled: true, locked: false, overridden: false,
        params, sortOrder: entry.sortOrder, hqRuleId: null, locationRuleId: null, summary: entry.summary,
      });
      return {
        source, location: location.name, settings: describeParams(source, params),
        count: matches.length,
        matches: matches.slice(0, 25).map(match => ({ item: match.player, detail: match.detail })),
        note: matches.length > 25 ? `showing first 25 of ${matches.length}` : undefined,
      };
    },
  },
  {
    name: 'propose_save_checklist_rule',
    title: 'Propose: save a checklist rule',
    description: 'Prepare a confirmation card that creates or updates one checklist rule. Nothing is saved until the person confirms. Owners and managers edit their location. HQ edits the network default and may set locked=true so locations cannot change it. Call preview_checklist_rule first when a location’s members matter.',
    kind: 'action',
    inputSchema: obj({
      sourceKey: { type: 'string' },
      params: { type: 'object' },
      priority: { type: 'string' },
      section: { type: 'string' },
      enabled: { type: 'boolean' },
      locked: { type: 'boolean', description: 'HQ only. True forces every location to keep this rule.' },
      locationId: { type: 'string' },
    }, ['sourceKey']),
    allowed: canEditRules,
    run: async (ctx, args) => {
      const source = sourceOf(str(args, 'sourceKey', { required: true }));
      const entry = RULE_CATALOGUE[source];
      const priority = priorityOf(str(args, 'priority'), entry.priority);
      const section = asInput(() => parseSection(str(args, 'section'), entry.section));
      const enabled = bool(args, 'enabled') ?? true;
      const params = asInput(() => parseRuleParams(source, paramsObject(args) ?? {}));
      const summary = ruleSummary(source, params, priority, enabled);
      if (canManageHqChecklist(ctx)) {
        const locked = bool(args, 'locked') === true;
        return checklistProposal({
          kind: 'save_rule',
          title: locked ? `Lock network rule: ${entry.label}` : `Save network rule: ${entry.label}`,
          details: [...summary.lines, { label: 'Locked', value: locked ? 'Locations cannot change it' : 'Locations may override it' }, { label: 'Scope', value: 'Every location, unless a location has its own override' }],
          confirmLabel: 'Save network rule',
          endpoint: '/api/owner/checklist/rules',
          body: { scope: 'hq', sourceKey: source, params, priority, section, enabled, locked, via: 'agent' },
          reviewHref: '/hq/settings',
        });
      }
      if (!canEditLocationChecklist(ctx)) throw new ToolInputError('Only a location owner or manager can edit checklist rules.');
      const location = await locationFor(ctx, str(args, 'locationId'));
      const matches = await previewRule(checklistDb(), location, {
        sourceKey: source, label: entry.label, section, priority, enabled, locked: false, overridden: true,
        params, sortOrder: entry.sortOrder, hqRuleId: null, locationRuleId: null, summary: entry.summary,
      });
      const names = matches.slice(0, 8).map(match => match.player);
      return checklistProposal({
        kind: 'save_rule',
        title: `Save checklist rule: ${entry.label}`,
        details: [
          ...summary.lines,
          { label: 'Location', value: location.name },
          { label: 'Would match now', value: matches.length ? `${matches.length}: ${names.join('; ')}${matches.length > names.length ? '…' : ''}` : 'Nobody right now' },
        ],
        confirmLabel: 'Save rule',
        endpoint: '/api/owner/checklist/rules',
        body: { sourceKey: source, params, priority, section, enabled, locationId: location.id, via: 'agent' },
        reviewHref: ctx.role === 'admin' ? '/admin/checklist' : '/owner/checklist',
      });
    },
  },
  {
    name: 'propose_toggle_checklist_rule',
    title: 'Propose: turn a checklist rule on or off',
    description: 'Prepare a confirmation card that enables or disables one checklist rule. Locked HQ rules cannot be turned off by a location. Nothing changes until the person confirms.',
    kind: 'action',
    inputSchema: obj({
      sourceKey: { type: 'string' },
      enabled: { type: 'boolean' },
      locationId: { type: 'string' },
    }, ['sourceKey', 'enabled']),
    allowed: canEditRules,
    run: async (ctx, args) => {
      const source = sourceOf(str(args, 'sourceKey', { required: true }));
      const enabled = bool(args, 'enabled');
      if (enabled === undefined) throw new ToolInputError('enabled is required (true or false).');
      const entry = RULE_CATALOGUE[source];
      if (canManageHqChecklist(ctx)) {
        return checklistProposal({
          kind: 'toggle_rule',
          title: `${enabled ? 'Enable' : 'Disable'} network rule: ${entry.label}`,
          details: [{ label: 'Rule', value: entry.label }, { label: 'Enabled', value: enabled ? 'On' : 'Off' }, { label: 'Scope', value: 'Network default' }],
          confirmLabel: enabled ? 'Enable rule' : 'Disable rule',
          endpoint: '/api/owner/checklist/rules',
          body: { scope: 'hq', sourceKey: source, enabled, via: 'agent' },
        });
      }
      const location = await locationFor(ctx, str(args, 'locationId'));
      return checklistProposal({
        kind: 'toggle_rule',
        title: `${enabled ? 'Enable' : 'Disable'} ${entry.label}`,
        details: [{ label: 'Rule', value: entry.label }, { label: 'Location', value: location.name }, { label: 'Enabled', value: enabled ? 'On' : 'Off' }],
        confirmLabel: enabled ? 'Enable rule' : 'Disable rule',
        endpoint: '/api/owner/checklist/rules',
        body: { sourceKey: source, enabled, locationId: location.id, via: 'agent' },
        reviewHref: ctx.role === 'admin' ? '/admin/checklist' : '/owner/checklist',
      });
    },
  },
  {
    name: 'propose_regenerate_checklist',
    title: 'Propose: regenerate today’s checklist',
    description: 'Prepare a confirmation card that rebuilds today’s checklist for this location. Items already checked stay checked. Nothing is regenerated until the person confirms.',
    kind: 'action',
    inputSchema: obj({ locationId: { type: 'string' } }),
    allowed: canEditLocationChecklist,
    run: async (ctx, args) => {
      const location = await locationFor(ctx, str(args, 'locationId'));
      return checklistProposal({
        kind: 'regenerate',
        title: `Regenerate today’s checklist for ${location.name}`,
        details: [
          { label: 'Location', value: location.name },
          { label: 'Keeps', value: 'Items that are already checked' },
          { label: 'Refreshes', value: 'Open items from the current rules' },
        ],
        confirmLabel: 'Regenerate checklist',
        endpoint: '/api/owner/checklist/regenerate',
        body: { locationId: location.id, via: 'agent' },
        reviewHref: ctx.role === 'admin' ? '/admin/checklist' : '/owner/checklist',
      });
    },
  },
  {
    name: 'propose_set_checklist_item',
    title: 'Propose: check or uncheck a checklist item',
    description: 'Prepare a confirmation card that checks or unchecks one checklist item. Checking an appointment-confirmation item also marks that appointment confirmed with the family. Unchecking clears it. Nothing changes until the person confirms. Needs itemId from get_checklist.',
    kind: 'action',
    inputSchema: obj({
      itemId: { type: 'string' },
      completed: { type: 'boolean' },
      locationId: { type: 'string' },
    }, ['itemId', 'completed']),
    allowed: (ctx) => canCheckChecklistItem(ctx),
    run: async (ctx, args) => {
      const completed = bool(args, 'completed');
      if (completed === undefined) throw new ToolInputError('completed is required (true or false).');
      const location = await locationFor(ctx, str(args, 'locationId'));
      const itemId = id(args, 'itemId');
      const checklist = await readChecklist(actorFrom(ctx), location);
      const item = checklist.sections.flatMap(section => section.items).find(entry => entry.id === itemId);
      if (!item) throw new ToolInputError('That item is not on today’s checklist. Call get_checklist again.');
      return checklistProposal({
        kind: 'set_item',
        title: completed ? `Check off: ${item.title}` : `Uncheck: ${item.title}`,
        details: [
          { label: 'Item', value: item.title },
          ...(item.detail ? [{ label: 'Detail', value: item.detail }] : []),
          { label: 'Mark', value: completed ? 'Done' : 'Not done' },
          ...(item.sourceKey === 'appointments_to_confirm' ? [{ label: 'Appointment', value: completed ? 'Confirmed with the family' : 'Family confirmation cleared' }] : []),
        ],
        confirmLabel: completed ? 'Check item' : 'Uncheck item',
        endpoint: '/api/owner/checklist/items',
        body: { itemId, completed, locationId: location.id, via: 'agent' },
        reviewHref: ctx.role === 'admin' ? '/admin/checklist' : '/owner/checklist',
      });
    },
  },
];

function presentRule(rule: ReturnType<typeof effectiveRules>[number]) {
  return {
    sourceKey: rule.sourceKey,
    label: rule.label,
    section: rule.section,
    priority: rule.priority,
    enabled: rule.enabled,
    locked: rule.locked,
    overridden: rule.overridden,
    settings: describeParams(rule.sourceKey, rule.params),
    summary: rule.summary,
  };
}
