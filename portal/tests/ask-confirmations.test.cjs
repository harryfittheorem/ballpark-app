// Ask or jump messages, links and one-tap confirmations. In-process only: the
// database, handlers, Stripe and the model are recorders; nothing real is reached.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const Module = require('node:module'), ts = require('typescript');
const root = path.resolve(__dirname, '..');
require.extensions['.ts'] = require.extensions['.tsx'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, f);
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request.startsWith('@/')) for (const c of ['', '.ts', '.tsx'].map(e => path.join(root, request.slice(2)) + e)) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  return resolve.call(this, request, ...rest);
};
process.env.ASSISTANT_ANTHROPIC_API_KEY = 'test-key-not-real';
const serviceClient = require('../lib/supabase/serviceClient.ts');
const dispatchModule = require('../lib/agent/dispatch.ts');
const bridge = require('../lib/agent/actionBridge.ts');
const context = require('../lib/assistant/context.ts');
const messages = require('../lib/assistant/userMessages.ts');
const { isAllowedHref } = require('../lib/assistant/catalogue.ts');
const { linkFor, verifiedLinks } = require('../lib/assistant/links.ts');
const { callAgentTool, agentCallReply, decideConfirmation, describeAgentTools, agentToolsFor } = require('../lib/agent/tools.ts');
const { loadConfirmation } = require('../lib/agent/confirmations.ts');
const { CONFIRMABLE } = require('../lib/agent/confirmCards.ts');
const { askAssistant, asAssistant } = require('../lib/assistant/agent.ts');

const TENANT = '99999999-9999-4999-8999-999999999999', SITE = '22222222-2222-4222-8222-222222222222', OTHER = '44444444-4444-4444-8444-444444444444';
const FAMILY = '11111111-1111-4111-8111-111111111111', KID = '12121212-1212-4212-8212-121212121212', MEM = '33333333-3333-4333-8333-333333333333';
const PAY = '55555555-5555-4555-8555-555555555555', BOOK = '66666666-6666-4666-8666-666666666666', NEWS = '77777777-7777-4777-8777-777777777777', USER = '88888888-8888-4888-8888-888888888888';
const ORIGIN = 'https://club.example';

// Tables the server key cannot read, straight from the migrations: the stub refuses them like PostgreSQL does.
const migrations = path.resolve(__dirname, '../../supabase/migrations');
const PRIVATE = new Set(fs.readdirSync(migrations).flatMap(f => [...fs.readFileSync(path.join(migrations, f), 'utf8').matchAll(/REVOKE ALL ON (?:TABLE )?public\.(\w+) FROM [^;]*service_role/gi)].map(m => m[1])));
let tables, calls, reply, noTable, live, stripe, campRights, campInstalled;
function client() {
  const from = table => {
    const filters = []; let op = 'select', patch, inserted, max = Infinity, newest = false;
    const run = one => {
      if (table === 'agent_confirmations' && noTable) return { data: null, error: { code: 'PGRST205' } };
      if (PRIVATE.has(table)) return { data: null, error: { code: '42501' } };
      if (op === 'insert') return inserted;
      let found = (tables[table] ??= []).filter(r => filters.every(f => f(r)));
      if (op === 'update') found.forEach(r => Object.assign(r, structuredClone(patch)));
      if (newest) found = [...found].reverse();
      found = structuredClone(found.slice(0, max));
      return { data: one ? found[0] ?? null : found, error: null };
    };
    const api = {
      select: cols => { if (process.env.ASK_SELECTS && typeof cols === 'string') fs.appendFileSync(process.env.ASK_SELECTS, JSON.stringify([table, cols]) + '\n'); return api; }, order: (_, o) => { newest = o?.ascending === false; return api; }, limit: n => { max = n; return api; }, or: () => api,
      insert(row) {
        op = 'insert'; tables[table] ??= [];
        const full = structuredClone({ id: crypto.randomUUID(), created_at: new Date().toISOString(), decided_at: null, replaced_by: null, outcome: null, ...row });
        const clash = table === 'agent_operations' ? r => r.actor_user_id === full.actor_user_id && r.idempotency_key === full.idempotency_key
          : table === 'agent_confirmations' ? r => r.status === 'pending' && r.user_id === full.user_id && r.grant_id === full.grant_id && r.request_hash === full.request_hash : () => false;
        if (tables[table].some(clash)) inserted = { data: null, error: { code: '23505' } };
        else { tables[table].push(full); inserted = { data: structuredClone(full), error: null }; }
        return api;
      },
      update(values) { op = 'update'; patch = values; return api; },
      eq: (k, v) => { filters.push(r => r[k] === v); return api; }, neq: (k, v) => { filters.push(r => r[k] !== v); return api; },
      in: (k, v) => { filters.push(r => v.includes(r[k])); return api; }, is: (k, v) => { filters.push(r => (r[k] ?? null) === v); return api; },
      gt: (k, v) => { filters.push(r => r[k] > v); return api; }, gte: (k, v) => { filters.push(r => r[k] >= v); return api; },
      lt: (k, v) => { filters.push(r => r[k] < v); return api; }, lte: (k, v) => { filters.push(r => r[k] <= v); return api; },
      ilike: (k, v) => { filters.push(r => String(r[k]).toLowerCase() === v.toLowerCase()); return api; },
      then: (ok, bad) => Promise.resolve().then(() => run()).then(ok, bad), single: async () => run(true), maybeSingle: async () => run(true),
    };
    return api;
  };
  return { from, rpc: async name => ({ data: name === 'can_manage_booking_location' ? campRights : name === 'camp_cancellation_ready' ? campInstalled : structuredClone(live), error: null }) };
}

const roles = { owner: 'owner', admin: 'admin', staff: 'coach', instructor: 'coach', super_admin: 'hq' };
function ctxFor(effectiveRole, extra = {}) {
  const role = roles[effectiveRole], hq = role === 'hq';
  return { userId: USER, email: 'x@example.test', role, effectiveRole, tenantId: hq ? null : TENANT, coachId: role === 'coach' ? 'coach-1' : null, isStaff: effectiveRole === 'staff', network: hq, tenantWide: role === 'owner',
    userClient: client(), effectiveLocationIds: [SITE], allowedLocations: [{ id: SITE, name: 'Plano Training Center', tenantId: TENANT }], ...extra };
}
function as(effectiveRole) {
  live = { effectiveRole, tenantId: roles[effectiveRole] === 'hq' ? null : TENANT, coachId: roles[effectiveRole] === 'coach' ? 'coach-1' : null, tenantWide: effectiveRole === 'owner', locations: [{ id: SITE, name: 'Plano Training Center', tenantId: TENANT }] };
  return ctxFor(effectiveRole);
}
function external(effectiveRole = 'owner', limits = {}) {
  const ctx = as(effectiveRole);
  const grant = { id: crypto.randomUUID(), clientId: 'c', clientName: 'Agent', userId: USER, tenantId: TENANT, label: 'Agent', capabilityGroups: null, locationIds: null, limits, stopped: false, expiresAt: null };
  tables.agent_grants.push({ id: grant.id, client_id: 'c', user_id: USER, tenant_id: TENANT, capability_groups: null, limits, stopped_at: null, revoked_at: null, expires_at: null });
  return { ctx, grant, origin: ORIGIN };
}
const mcp = async (d, name, args) => agentCallReply(await callAgentTool(d, name, args), ORIGIN);
const store = { getAll: () => [], set() {} };
/** Scripted model: each step is one tool call or a final answer. */
async function ask(ctx, steps, deps = {}, question = 'do it') {
  const real = global.fetch, seen = [];
  let step = 0;
  global.fetch = async (_, init) => {
    seen.push(JSON.parse(init.body));
    const next = steps[step++] ?? { final: { answer: 'ok', confident: true } };
    if (next.fail) return { ok: false, status: next.fail };
    return { ok: true, json: async () => ({ content: [next.final ? { type: 'tool_use', id: `f${step}`, name: 'final_answer', input: next.final } : { type: 'tool_use', id: `t${step}`, name: next.name, input: next.args }] }) };
  };
  try { return { ...(await askAssistant(ctx, question, [], ORIGIN, { store, ...deps })), seen }; } finally { global.fetch = real; }
}
const tap = async (ctx, id, decision = 'confirm') => asAssistant(ctx, ORIGIN, { store }, async d => decideConfirmation(d, await loadConfirmation(id), decision));
const writes = () => calls.filter(c => !c.preview);
const card = result => { assert.equal(result.confirmations.length, 1, JSON.stringify(result.notices)); return result.confirmations[0]; };

const pack = (more = {}) => ({ id: OTHER, tenant_id: TENANT, kid_id: KID, plan_type: 'otc', status: 'active', sessions_total: 10, sessions_remaining: 6, ...more });

beforeEach(() => {
  noTable = false; calls = []; stripe = { invoice: 14900 }; campRights = true; campInstalled = true;
  reply = () => ({ status: 200, body: { ok: true, status: 'succeeded', order_id: 'o1' } });
  tables = {
    agent_grants: [], agent_clients: [], agent_operations: [], agent_confirmations: [],
    locations: [{ id: SITE, tenant_id: TENANT, name: 'Plano Training Center', stripe_account_id: 'acct_x', stripe_onboarding_status: 'connected', pos_tax_rate_bps: 0, timezone: 'America/Chicago' }],
    families: [{ id: FAMILY, tenant_id: TENANT, primary_location_id: SITE, parent_first_name: 'Test', parent_last_name: 'Family', parent_email: 'test@example.test', stripe_customer_id: 'cus_x', card_last4: '4242' },
      { id: OTHER, tenant_id: TENANT, primary_location_id: OTHER, parent_first_name: 'Far', parent_last_name: 'Away', parent_email: 'far@example.test' }],
    kids: [{ id: KID, tenant_id: TENANT, family_id: FAMILY, first_name: 'MCP', last_name: 'Player', families: { primary_location_id: SITE } }, { id: OTHER, family_id: OTHER, first_name: 'Far', last_name: 'Kid' }],
    memberships: [{ id: MEM, tenant_id: TENANT, family_id: FAMILY, kid_id: KID, plan_name: 'Monthly', plan_type: 'eft', status: 'active', amount_cents: 14900, stripe_subscription_id: 'sub_x', next_billing_at: '2027-01-05T12:00:00Z' }],
    payment_events: [{ id: PAY, tenant_id: TENANT, family_id: FAMILY, amount_cents: 5000, status: 'paid', created_at: '2026-12-01T12:00:00Z' }],
    billing_adjustments: [], products: [{ id: 'bat', tenant_id: TENANT, name: 'Bat', dollar_price_cents: 5000, is_active: true, is_purchasable: true }],
    announcements: [{ id: NEWS, tenant_id: TENANT, location_id: SITE, title: 'Holiday hours', is_published: false, updated_at: '2026-12-01T00:00:00Z' }],
    bookings: [{ id: BOOK, tenant_id: TENANT, location_id: SITE, kid_id: KID, status: 'confirmed', scheduled_start: new Date(Date.now() + 3 * 3_600_000).toISOString(), scheduled_end: new Date(Date.now() + 4 * 3_600_000).toISOString(), session_credit_restored: false, created_at: new Date(Date.now() - 3_600_000).toISOString(), kids: { first_name: 'MCP', last_name: 'Player' }, session_types: { name: 'Lesson' } }],
    tenant_config: [], assistant_knowledge: [], assistant_interactions: [],
  };
  process.env.BILLING_SAFETY_ENABLED = 'true';
  serviceClient.createServiceClient = client;
  dispatchModule.dispatch = async (origin, method, p, body) => { const preview = body?.action === 'preview'; calls.push({ method, path: p, body, preview }); return preview ? { status: 200, body: { counts: { eligible: 120 }, location_name: 'Plano Training Center', channel_status: { ready: true } } } : reply({ path: p, body }); };
  bridge.runAction = async (name, input) => { calls.push({ action: name, body: input }); return reply({ action: name, body: input }); };
});
const sale = { family_id: FAMILY, location_id: SITE, items: [{ item_type: 'catalog', product_id: 'bat', quantity: 1 }] };
function bookedCamp(more = {}) {
  tables.camp_events = [{ id: NEWS, tenant_id: TENANT, location_id: SITE, name: 'Winter camp', status: 'ready', ...more }];
  tables.camp_event_days = [{ id: 'd', event_id: NEWS, ends_at: new Date(Date.now() + 86_400_000).toISOString() }];
  tables.camp_enrollments = [{ id: 'e', event_id: NEWS }]; tables.camp_purchase_confirmations = []; tables.camp_checkout_intents = []; tables.camp_cancellations = [];
}
const archive = { action: 'archive', fields: { eventId: NEWS } };

// ── Catalog ──
test('every message says what happened and what changed, with no jargon, codes or raw text', () => {
  for (const code of messages.MESSAGE_CODES) {
    const m = messages.userMessage(code, {});
    for (const text of [m.title, m.message, m.changedText]) assert.ok(text.trim(), code);
    const all = [m.title, m.message, m.changedText, m.nextStep].join(' ');
    assert.doesNotMatch(all, /undefined|null|\bNaN\b|409|\btask\b|\boperation\b|reconcil|idempot|ledger|\{|\}|_/i, code);
    assert.ok(['nothing', 'done', 'partly', 'unknown'].includes(m.changed));
  }
  const unknown = messages.userMessage('unknown_outcome', { noun: 'the refund', record: 'the payment' });
  assert.equal(messages.messageText(unknown), "I couldn't confirm whether the refund went through. Don't repeat it yet. It may already be done. Check the payment first.");
  assert.doesNotMatch(messages.messageText(unknown), /fail|try again/i);
  assert.equal(messages.userMessage('location_denied', { action: 'book a session', location: 'Frisco', locations: ['Plano Training Center'] }).message, "You can't book a session in Frisco. This account only covers Plano Training Center.");
  assert.equal(messages.userMessage('not-a-code').code, 'unexpected');
});

test('known handler and provider text maps to catalog copy; anything else is unmapped', () => {
  const cases = [
    ['Cannot book: 0 session credits remaining.', 'booking', 'booking_blocked'], ['This time slot was just taken — please choose another time.', 'booking', 'slot_taken'],
    ['Your card has insufficient funds.', 'payment', 'payment_declined'], ['Test Family has no saved card.', 'payment', 'no_card'],
    ['Stripe refunds are locked by Billing Safety.', 'payment', 'billing_safety_locked'], ['Recipient has opted out (STOP).', 'message', 'message_rejected'],
    ['Mailbox needs reconnect', 'message', 'not_set_up'], ['Another operation is changing this record right now.', 'other', 'conflict_busy'], ['Membership not found.', 'other', 'not_found'],
  ];
  for (const [raw, area, code] of cases) assert.equal(messages.classifyFailure(raw, area)?.code, code, raw);
  assert.equal(messages.classifyFailure('duplicate key value violates unique constraint "x"', 'other'), null);
});

// ── Links ──
test('links are limited to each role’s own pages, real parameters and own locations', () => {
  const cal = r => `/${r}/calendar?view=calendar&span=day&date=2026-12-23&location=${SITE}&booking=${BOOK}`;
  const yes = [['owner', cal('owner')], ['admin', cal('admin')], ['owner', `/owner/players/${KID}?membership=${MEM}`], ['owner', '/owner/crm?view=settings'], ['admin', '/admin/crm?view=settings'], ['admin', `/admin/messages/${KID}`],
    ['staff', '/coach/schedule?date=2026-12-23'], ['staff', '/coach/families'], ['instructor', '/coach/sessions'], ['instructor', `/coach/inbox/${KID}`], ['super_admin', '/hq/locations'], ['instructor', '/login']];
  const no = [['admin', cal('owner')], ['staff', cal('admin')], ['instructor', '/coach/schedule?date=2026-12-23'], ['instructor', '/coach/families'], ['admin', `/owner/players/${KID}`], ['owner', cal('owner').replace(SITE, OTHER)],
    ['owner', '/owner/calendar?view=calendar&evil=1'], ['owner', '//evil.example'], ['owner', 'https://evil.example'], ['owner', `/owner/players/../payments`], ['owner', '/owner/calendar?date=2026-99-99'], ['staff', '/owner/billing'], ['owner', '/hq/locations']];
  for (const [role, href] of yes) assert.equal(isAllowedHref(ctxFor(role), href), true, `${role} ${href}`);
  for (const [role, href] of no) assert.equal(isAllowedHref(ctxFor(role), href), false, `${role} ${href}`);
  const subject = { kidId: KID, player: 'MCP Player', day: '2026-12-23', locationId: SITE, bookingId: BOOK };
  for (const role of Object.keys(roles)) for (const kind of ['calendar', 'own-schedule', 'player', 'conversation', 'failed-payments', 'payments', 'payouts', 'crm-settings', 'agents', 'sign-in', 'plans', 'packs', 'announcements', 'camps', 'waivers', 'pos'])
    for (const link of linkFor(ctxFor(role), kind, subject)) assert.equal(isAllowedHref(ctxFor(role), link.href), true, `${role} ${kind} ${link.href}`);
  assert.deepEqual(linkFor(ctxFor('staff'), 'payouts'), []);
});
test('record links are dropped when the record belongs to another location', async () => {
  const ctx = as('owner');
  const links = [{ label: 'a', href: `/owner/players/${KID}` }, { label: 'b', href: `/owner/players/${OTHER}` }, { label: 'c', href: `/owner/calendar?view=calendar&booking=${BOOK}` }];
  assert.deepEqual((await verifiedLinks(ctx, links)).map(l => l.label), ['a', 'c']);
});

// ── Refusals and choices from the model ──
test('acceptance 1 and 3: refusals name the role or locations and link a page the person can open', async () => {
  const frisco = await ask(as('instructor'), [{ final: { answer: 'I cannot do that, tool create_booking missing', confident: true, notice: { kind: 'location_denied', action: 'book a session', location: 'Frisco' } } }]);
  assert.equal(frisco.answer, "You can't book a session in Frisco. This account only covers Plano Training Center. Nothing was booked.");
  assert.deepEqual(frisco.notices[0].links, [{ label: 'Open my sessions', href: '/coach/sessions' }]);
  const revenue = await ask(as('staff'), [{ final: { answer: 'x', confident: true, notice: { kind: 'role_denied', action: 'see revenue' } } }]);
  assert.equal(revenue.notices[0].message, "Your role (Staff) can't see revenue.");
});
test('acceptance 5: not found and several matches', async () => {
  const none = await ask(as('owner'), [{ final: { answer: '', confident: true, notice: { kind: 'not_found', what: 'a player', name: 'Zed Nobody' } } }]);
  assert.equal(none.notices[0].message, 'I couldn\'t find a player called "Zed Nobody" in Plano Training Center.');
  const many = await ask(as('owner'), [{ final: { answer: '', confident: true, notice: { kind: 'several_matches', name: 'Sam', choices: [{ label: 'Sam Lee (parent Ann)', reply: 'Use Sam Lee, parent Ann' }, { label: `Sam Roe ${KID}`, reply: 'Use Sam Roe' }] } } }]);
  assert.equal(many.notices[0].message, 'I found 2 matches for "Sam".');
  assert.deepEqual(many.notices[0].choices.map(c => c.label), ['Sam Lee (parent Ann)', 'Sam Roe'], 'ids never reach a button');
});

// ── Policy ──
test('every confirm-list action needs a card and nothing runs first', async () => {
  const forms = { crm_lead_forms: 'name', crm_workflow_folders: 'name', training_videos: 'title', homework_session_rules: 'title', training_paths: 'title' };
  for (const [table, column] of Object.entries(forms)) tables[table] = [{ id: NEWS, tenant_id: TENANT, location_id: SITE, [column]: 'Item', updated_at: 'x' }];
  tables.membership_plans = [{ id: MEM, tenant_id: TENANT, name: 'Monthly', amount_cents: 14900 }];
  tables.scheduled_charges = [{ id: PAY, tenant_id: TENANT, family_id: FAMILY, amount_cents: 9900, charge_date: '2027-01-02', status: 'pending' }];
  tables.waivers = [{ tenant_id: TENANT, version: 3 }];
  bookedCamp();
  tables.crm_suite_records = [{ id: NEWS, tenant_id: TENANT, location_id: SITE, kind: 'workflow', data: { name: 'Welcome' }, updated_at: 'x' }];
  tables.families.push({ id: BOOK, tenant_id: TENANT, primary_location_id: SITE, parent_email: 'two@example.test' });
  tables.memberships.push(pack());
  const list = {
    pos_checkout_saved_card: sale, transaction_refund: { transaction_id: PAY, reason: 'x' }, payment_refund_partial: { payment_id: PAY, amount_cents: 1000, note: 'x' },
    scheduled_charge_update: { charge_id: PAY, action: 'cancel' }, membership_cancel: { membership_id: MEM, immediate: true }, membership_change_price: { membership_id: MEM, amount_cents: 12900, note: 'x' },
    membership_plan_change: { action: 'update', fields: { id: MEM, name: 'Monthly', amount_dollars: '129.00' } }, stripe_connect_disconnect: { location_id: SITE }, waiver_publish_version: { fields: { body_text: 'New text', effective_date: '2027-01-01' } },
    camp_change: { action: 'archive', fields: { eventId: NEWS } }, crm_workflow_publish: { id: NEWS, location_id: SITE, revision: 1 },
    followup_bulk_email: { category: 'low_balance', recipients: [{ parentEmail: 'test@example.test' }, { parentEmail: 'two@example.test' }] },
    crm_bulk_message: { location_id: SITE, fields: { action: 'create', confirm_send: true, channel: 'sms', name: 'Promo', delivery_mode: 'immediate' } },
    announcement_publish: { id: NEWS, is_published: true }, announcement_save: { id: NEWS, title: 'Holiday hours', body: 'b', location_id: SITE, is_published: true }, announcement_delete: { id: NEWS },
    training_video_change: { action: 'delete', fields: { id: NEWS } }, homework_rules_change: { action: 'delete_session_rule', fields: { id: NEWS } }, training_playbook_change: { resource: 'paths', method: 'DELETE', id: NEWS },
    crm_command: { location_id: SITE, area: 'forms', command: { kind: 'delete_form', id: NEWS } }, crm_action: { location_id: SITE, area: 'workflow-folders', fields: { action: 'delete', folder_id: NEWS } },
    cancel_booking: { bookingId: BOOK },
  };
  const { guard } = require('../lib/agent/locationGuard.ts'); void guard;
  const real = require('../lib/agent/confirmCards.ts').prepareConfirmation;
  for (const [tool, args] of Object.entries(list)) {
    const ctx = as('owner');
    const d = { ...external('owner'), ctx: { ...ctx, tenantWide: true } };
    const prepared = await real(d, tool, args);
    assert.ok(prepared, `${tool} needs a confirmation`);
    assert.ok(prepared.card.consequence && prepared.card.confirmLabel && prepared.card.verb, tool);
    assert.doesNotMatch(JSON.stringify(prepared.card), /undefined|NaN|[0-9a-f]{8}-[0-9a-f]{4}/, tool);
  }
  const covered = new Set([...Object.keys(list), 'payment_retry', 'membership_activate', 'pack_update', 'payment_waive']);
  assert.deepEqual(Object.keys(CONFIRMABLE).filter(t => !covered.has(t)), []);
  assert.equal(writes().length, 0);
});
test('every confirm-list name is a real write tool, and every write tool is classified', () => {
  const grouped = new Map();
  for (const role of ['owner', 'super_admin', 'admin']) for (const tool of agentToolsFor(ctxFor(role))) grouped.set(tool.name, tool.kind);
  for (const name of Object.keys(CONFIRMABLE)) assert.equal(grouped.get(name), 'write', name);
  // A new write tool must be added here (runs at once) or to CONFIRMABLE (asks first).
  const immediate = fs.readFileSync(path.join(__dirname, 'ask-immediate-tools.txt'), 'utf8').trim().split('\n');
  const writes = [...grouped].filter(([, kind]) => kind === 'write').map(([name]) => name).filter(name => !Object.hasOwn(CONFIRMABLE, name)).sort();
  assert.deepEqual(writes, immediate);
});
test('tool counts per role are unchanged', () => {
  const count = role => describeAgentTools(ctxFor(role)).length;
  assert.deepEqual(Object.fromEntries(['super_admin', 'owner', 'admin', 'staff', 'instructor'].map(r => [r, count(r)])), { super_admin: 163, owner: 154, admin: 117, staff: 28, instructor: 11 });
});

// ── Cancelling a booked camp ──
test('camp cancel: one card, the tap runs the cancellation, and the reply says what was not done', async () => {
  const ctx = as('owner'); bookedCamp();
  reply = () => ({ status: 200, body: { ok: true, campCancelled: true, alreadyCancelled: false, registered: 1, cancelledBookings: 2 } });
  const c = card(await ask(ctx, [{ name: 'camp_change', args: { action: 'archive', fields: { eventId: NEWS, confirmed: true } } }]));
  assert.deepEqual([c.action, c.person, c.location, c.confirmLabel], ['Cancel camp', 'Winter camp', 'Plano Training Center', 'Cancel camp']);
  assert.match(c.consequence, /1 registered player: sales stop.*Nobody is refunded or told automatically\./);
  assert.equal(writes().length, 0);
  const done = await tap(ctx, c.id);
  assert.deepEqual(writes().map(w => [w.action, w.body.confirmed]), [['camps.archive', true]]);
  assert.equal(done.result.message.code, 'camp_cancelled');
  assert.match(messages.messageText(done.result.message), /Nobody was refunded or told.*draft notice/);
  assert.ok(done.result.message.links.some(l => l.href === '/owner/schedule/camps'), JSON.stringify(done.result.message.links));
  await tap(ctx, c.id); assert.equal(writes().length, 1, 'a second tap changes nothing');
});
test('camp cancel: a camp nobody booked still archives as before, and the model cannot claim a tap', async () => {
  const ctx = as('owner'); bookedCamp({ status: 'draft' }); tables.camp_enrollments = [];
  const result = await ask(ctx, [{ name: 'camp_change', args: { action: 'archive', fields: { eventId: NEWS, confirmed: true } } }]);
  assert.deepEqual(result.confirmations, []);
  assert.deepEqual(writes().map(w => [w.action, w.body.confirmed]), [['camps.archive', false]]);
  // An abandoned checkout on a draft does not turn archiving into a cancellation.
  calls = []; tables.camp_checkout_intents = [{ id: 'c', event_id: NEWS, status: 'pending' }];
  const again = await ask(as('owner'), [{ name: 'camp_change', args: archive }]);
  assert.deepEqual(again.confirmations, []);
});
test('camp cancel: refused before any card, with a next step', async () => {
  const refused = async (setup, pattern) => {
    const ctx = as('owner'); bookedCamp(); campRights = true; campInstalled = true; setup();
    const result = await ask(ctx, [{ name: 'camp_change', args: archive }]);
    assert.deepEqual(result.confirmations, []); assert.equal(writes().length, 0);
    assert.match(JSON.stringify(result.notices), pattern);
  };
  await refused(() => { campInstalled = false; }, /turned on for this database.*Ask HQ to install/);
  await refused(() => { campRights = false; }, /can.t cancel this camp.*Ask an owner or an admin/i);
  await refused(() => { tables.camp_cancellations = [{ event_id: NEWS }]; }, /already cancelled.*refund list/);
  await refused(() => { tables.camp_event_days[0].ends_at = '2020-01-01T00:00:00Z'; }, /already finished/);
  assert.equal(tables.agent_confirmations.length, 0);
});

// ── Ask or jump cards ──
test('acceptance 10: a sale shows one exact card, declines change nothing, and the tap runs it once', async () => {
  const ctx = as('owner');
  const first = await ask(ctx, [{ name: 'pos_checkout_saved_card', args: sale }, { final: { answer: 'Waiting for your tap.', confident: true } }]);
  const c = card(first);
  assert.deepEqual([c.action, c.person, c.location, c.amount, c.confirmLabel], ['Charge saved card', 'Test Family', 'Plano Training Center', '$50.00', 'Charge $50.00']);
  assert.match(c.consequence, /card ending 4242 for Bat/); assert.equal(writes().length, 0); assert.deepEqual(first.actions, []);
  const again = await ask(ctx, [{ name: 'pos_checkout_saved_card', args: { ...sale, confirmation_id: c.id, note: 'again' } }]);
  assert.equal(card(again).id, c.id, 'the same request reuses the open card, and the model cannot confirm it'); assert.equal(writes().length, 0);
  const no = await tap(ctx, c.id, 'decline');
  assert.equal(messages.messageText(no.result.message), "OK, I didn't charge the card. Nothing was changed."); assert.equal(writes().length, 0);
  assert.equal((await tap(ctx, c.id)).state, 'declined'); assert.equal(writes().length, 0);
  assert.equal(tables.agent_confirmations[0].args, null, 'stored arguments are cleared');
  const next = card(await ask(ctx, [{ name: 'pos_checkout_saved_card', args: sale }]));
  assert.notEqual(next.id, c.id);
  const done = await tap(ctx, next.id);
  assert.equal(done.state, 'ran'); assert.equal(done.result.data.status, 'succeeded'); assert.equal(done.result.message ?? null, null); assert.equal(writes().length, 1);
  assert.equal(tables.agent_operations.at(-1).command ? 1 : 0, 1);
  assert.equal(tables.agent_confirmations.at(-1).args, null);
});
test('acceptance 11: double taps, two tabs and a repeated request run it once', async () => {
  const ctx = as('owner');
  const c = card(await ask(ctx, [{ name: 'pos_checkout_saved_card', args: sale }]));
  const both = await Promise.all([tap(ctx, c.id), tap(ctx, c.id), tap(ctx, c.id)]);
  assert.equal(writes().length, 1); assert.ok(both.every(r => r.state === 'ran'));
  const later = await tap(ctx, c.id);
  assert.equal(later.result.data.status, 'succeeded'); assert.equal(later.result.data.replayed, true); assert.equal(writes().length, 1);
  const repeat = await ask(ctx, [{ name: 'pos_checkout_saved_card', args: sale }]);
  assert.deepEqual(repeat.confirmations, []); assert.equal(repeat.actions[0].status, 'succeeded'); assert.equal(writes().length, 1);
});
test('acceptance 12: an expired card never runs', async t => {
  const ctx = as('owner');
  const c = card(await ask(ctx, [{ name: 'membership_cancel', args: { membership_id: MEM, immediate: true } }]));
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 10 * 60_000 + 1000 });
  const late = await tap(ctx, c.id);
  assert.equal(late.state, 'expired'); assert.equal(messages.messageText(late.result.message), 'This confirmation expired. Nothing was changed. Ask again to get a new one.');
  assert.equal(writes().length, 0); assert.equal(tables.agent_confirmations[0].args, null);
});
test('acceptance 13: a changed amount gives a new card; lost access is refused', async () => {
  const ctx = as('owner');
  const c = card(await ask(ctx, [{ name: 'pos_checkout_saved_card', args: sale }]));
  tables.products[0].dollar_price_cents = 6000;
  const changed = await tap(ctx, c.id);
  assert.equal(changed.state, 'replaced'); assert.equal(changed.replacement.summary.amount, '$60.00'); assert.equal(writes().length, 0);
  const first = tables.agent_confirmations.find(r => r.id === c.id); assert.equal(first.status, 'replaced'); assert.equal(first.replaced_by, changed.replacement.confirmation_id);
  live.effectiveRole = 'admin'; // Role changed after the card was shown.
  const refused = await tap(ctx, changed.replacement.confirmation_id);
  assert.equal(refused.state, 'refused'); assert.equal(refused.result.message.code, 'role_denied'); assert.equal(writes().length, 0);
  assert.equal(tables.agent_confirmations.at(-1).status, 'rejected');
  live.effectiveRole = 'owner';
  const d = card(await ask(ctx, [{ name: 'membership_cancel', args: { membership_id: MEM, immediate: true } }]));
  live.locations = [{ id: OTHER, name: 'Tampa', tenantId: TENANT }];
  const moved = await tap(ctx, d.id);
  assert.equal(moved.result.message.code, 'location_denied'); assert.equal(writes().length, 0);
});
test('someone else’s card and another connection’s card cannot be used', async () => {
  const c = card(await ask(as('owner'), [{ name: 'pos_checkout_saved_card', args: sale }]));
  await assert.rejects(tap({ ...as('owner'), userId: OTHER }, c.id), /belongs to different arguments/);
  const stolen = await mcp(external(), 'pos_checkout_saved_card', { ...sale, confirmation_id: c.id });
  assert.equal(stolen.isError, true); assert.equal(writes().length, 0);
});

// ── What runs immediately ──
test('acceptance 14: routine work runs at once; a booking cancel asks only when it costs a credit or fee', async () => {
  const ctx = as('owner');
  const cancel = { name: 'cancel_booking', args: { bookingId: BOOK } };
  const free = await ask(ctx, [cancel]);
  assert.deepEqual(free.confirmations, []); assert.equal(free.actions[0].status, 'succeeded', JSON.stringify(free.actions)); assert.equal(writes().length, 1);
  tables.agent_operations = []; tables.memberships.push(pack());
  const late = card(await ask(ctx, [cancel]));
  assert.match(late.consequence, /If it used a session credit, the credit won't be returned because it's inside the 24-hour window/); assert.equal(writes().length, 1);
  tables.memberships.pop(); tables.tenant_config = [{ tenant_id: TENANT, booking_cancel_window_hours: 24, booking_cancel_fee_cents: 2500 }];
  assert.equal(card(await ask(ctx, [cancel])).amount, '$25.00 late fee');
  tables.tenant_config = [{ tenant_id: TENANT, booking_cancel_window_hours: 1, booking_cancel_fee_cents: 2500 }];
  assert.deepEqual((await ask(ctx, [cancel])).confirmations, []); assert.equal(writes().length, 2);
  const one = await ask(ctx, [{ name: 'followup_bulk_email', args: { category: 'low_balance', recipients: [{ parentEmail: 'test@example.test' }] } }]);
  assert.deepEqual(one.confirmations, []);
  const draft = await ask(ctx, [{ name: 'announcement_save', args: { title: 'Draft', body: 'b', location_id: SITE, is_published: false } }]);
  assert.deepEqual(draft.confirmations, []);
});

// ── Payments and refusals ──
test('acceptance 7: no card, locked refunds, waivers and unconnected Stripe are refused before any card', async () => {
  const ctx = as('owner');
  Object.assign(tables.families[0], { stripe_customer_id: null });
  const none = await ask(ctx, [{ name: 'pos_checkout_saved_card', args: sale }]);
  assert.equal(none.notices[0].code, 'no_card'); assert.deepEqual(none.confirmations, []);
  assert.deepEqual(none.notices[0].links, [{ label: 'Open Member Directory', href: '/owner/members' }]);
  process.env.BILLING_SAFETY_ENABLED = '';
  const locked = await ask(ctx, [{ name: 'transaction_refund', args: { transaction_id: PAY, reason: 'x' } }]);
  assert.deepEqual([locked.notices[0].code, locked.notices[0].changedText], ['billing_safety_locked', 'No money was refunded.']);
  const waive = await ask(ctx, [{ name: 'payment_waive', args: { payment_event_id: PAY } }]);
  assert.equal(waive.notices[0].changedText, 'Nothing was changed.'); assert.deepEqual(waive.confirmations, []);
  Object.assign(tables.families[0], { stripe_customer_id: 'cus_x' }); tables.locations[0].stripe_account_id = null;
  const off = await ask(ctx, [{ name: 'pos_checkout_saved_card', args: sale }]);
  assert.equal(off.notices[0].message, "Plano Training Center isn't connected to Stripe, so nothing was charged."); assert.deepEqual(off.notices[0].links, [{ label: 'Open Payments & Payouts', href: '/owner/payments' }]);
  assert.equal(writes().length, 0);
});
test('a declined card says nothing was charged, and the raw provider text is not shown', async () => {
  const ctx = as('owner');
  const c = card(await ask(ctx, [{ name: 'pos_checkout_saved_card', args: sale }]));
  reply = () => ({ status: 402, body: { error: 'Your card was declined. insufficient_funds pi_123' } });
  const { result } = await tap(ctx, c.id);
  assert.equal(result.message.message, 'The card for Test Family was declined (not enough funds).'); assert.equal(result.message.changedText, 'Nothing was charged.');
  assert.doesNotMatch(JSON.stringify(result.message), /pi_123|insufficient_funds/);
  assert.equal(card(await ask(ctx, [{ name: 'pos_checkout_saved_card', args: sale }])).status, 'pending', 'a definite failure may be tried again');
});
test('an owner limit is checked before a card is shown', async () => {
  const over = await mcp(external('owner', { max_amount_cents: 3000 }), 'pos_checkout_saved_card', sale);
  assert.equal(over.data.user_message.message, "$50.00 is more than this connection's limit of $30.00."); assert.equal(tables.agent_confirmations.length, 0);
});

// ── Unknown results ──
test('acceptance 8: a lost answer after the charge starts is unknown, never failed, and is not offered again', async () => {
  const ctx = as('owner');
  const c = card(await ask(ctx, [{ name: 'pos_checkout_saved_card', args: sale }]));
  reply = () => { throw new Error('socket hang up'); };
  const { result } = await tap(ctx, c.id);
  const said = messages.messageText(result.message);
  assert.equal(result.message.code, 'unknown_outcome'); assert.equal(result.message.changed, 'unknown'); assert.doesNotMatch(said, /failed|try again/i); assert.ok(result.message.links.length); assert.ok(result.message.reference);
  reply = () => ({ status: 200, body: { status: 'succeeded' } });
  const repeat = await ask(ctx, [{ name: 'pos_checkout_saved_card', args: sale }, { final: { answer: 'It failed, try again.', confident: true } }]);
  assert.deepEqual(repeat.confirmations, []); assert.equal(repeat.notices[0].code, 'unknown_outcome'); assert.doesNotMatch(repeat.answer, /failed|try again/i, 'the model’s wording is dropped'); assert.equal(writes().length, 1);
});
test('a routine write whose ledger update is lost is also unknown', async () => {
  const ctx = as('owner');
  const original = client, broken = () => { const c = original(); return { ...c, from: table => { const q = c.from(table); if (table === 'agent_operations' && calls.length) q.single = async () => ({ data: null, error: { code: 'X' } }); return q; } }; };
  serviceClient.createServiceClient = broken;
  const r = await ask(ctx, [{ name: 'cancel_booking', args: { bookingId: BOOK } }]);
  assert.equal(r.notices[0].code, 'unknown_outcome'); assert.equal(r.actions[0].status, 'needs_reconciliation');
});
test('acceptance 9: model failure before and after a change', async () => {
  const ctx = as('owner');
  await assert.rejects(ask(ctx, [{ fail: 529 }]), e => e.constructor.name === 'AssistantUnavailableError');
  const after = await ask(ctx, [{ name: 'cancel_booking', args: { bookingId: BOOK } }, { fail: 529 }]);
  assert.equal(after.notices[0].code, 'assistant_down'); assert.equal(after.notices[0].changedText, 'The changes listed here were made.');
});

// ── Storage not installed ──
test('without confirmation storage, critical actions are refused and routine ones still work', async () => {
  noTable = true;
  const ctx = as('owner');
  const r = await ask(ctx, [{ name: 'pos_checkout_saved_card', args: sale }]);
  assert.equal(r.notices[0].code, 'confirm_unavailable'); assert.equal(r.notices[0].changedText, 'Nothing was charged.'); assert.equal(writes().length, 0);
  assert.equal((await ask(ctx, [{ name: 'cancel_booking', args: { bookingId: BOOK } }])).actions[0].status, 'succeeded');
});

// ── External agents ──
test('acceptance 15: external agents confirm with a second identical call; changed arguments need a new one', async () => {
  const d = external();
  const first = await mcp(d, 'pos_checkout_saved_card', sale);
  assert.equal(first.isError, false); assert.equal(first.data.status, 'confirmation_required'); assert.deepEqual(first.data.summary.amount, '$50.00'); assert.ok(first.data.how_to_confirm && first.data.expires_at && first.data.confirm_button);
  const id = first.data.confirmation_id;
  const other = await mcp(d, 'pos_checkout_saved_card', { ...sale, items: [{ item_type: 'catalog', product_id: 'bat', quantity: 2 }], confirmation_id: id });
  assert.equal(other.isError, true); assert.equal(writes().length, 0);
  const ran = await mcp(d, 'pos_checkout_saved_card', { ...sale, confirmation_id: id });
  assert.equal(ran.data.status, 'succeeded'); assert.equal((await mcp(d, 'pos_checkout_saved_card', { ...sale, confirmation_id: id })).data.replayed, true); assert.equal(writes().length, 1);
  const c = await mcp(d, 'membership_cancel', { membership_id: MEM, immediate: true });
  const no = await mcp(d, 'membership_cancel', { membership_id: MEM, immediate: true, confirmation_id: c.data.confirmation_id, decision: 'decline' });
  assert.equal(no.data.status, 'declined'); assert.equal(writes().length, 1);
  const denied = await mcp(external('staff'), 'transaction_refund', { transaction_id: PAY });
  assert.equal(denied.data.status, 403); assert.equal(denied.data.user_message.code, 'role_denied');
  tables.locations[0].stripe_account_id = null;
  const off = await mcp(external(), 'pos_checkout_saved_card', { ...sale, promo_code: undefined });
  assert.equal(off.data.user_message.links[0].href, `${ORIGIN}/owner/payments`);
  const schema = describeAgentTools(ctxFor('owner'));
  assert.ok(schema.find(t => t.name === 'membership_cancel').inputSchema.properties.confirmation_id); assert.ok(!schema.find(t => t.name === 'pause_membership').inputSchema.properties.confirmation_id);
});

// ── Mobile and read-only ──
test('acceptance 16: mobile runs routine work, asks once for critical work, and a resend never runs it', async () => {
  const route = require('../app/api/assistant/route.ts');
  context.requestContext = async () => as('owner');
  require('../lib/agent/delegatedSession.ts').delegatedStoreFor = async () => ({ store });
  const real = global.fetch; let steps = [];
  global.fetch = async () => { const s = steps.shift(); return { ok: true, json: async () => ({ content: [{ type: 'tool_use', id: crypto.randomUUID(), name: s.name ?? 'final_answer', input: s.args ?? { answer: 'ok', confident: true } }] }) }; };
  const ctx = context.requestContext; context.requestContext = async () => ({ ...(await ctx()), bearer: true });
  const post = async body => (await route.POST(new Request(`${ORIGIN}/api/assistant`, { method: 'POST', body: JSON.stringify({ client: 'mobile', ...body }) }))).json();
  try {
    steps = [{ name: 'cancel_booking', args: { bookingId: BOOK } }, {}];
    const routine = await post({ question: 'cancel it', confirmed: false, hold_writes: true });
    assert.equal(routine.actions[0].status, 'succeeded'); assert.deepEqual(routine.pending_actions, []);
    steps = [{ name: 'pos_checkout_saved_card', args: sale }, {}];
    const critical = await post({ question: 'sell a bat' });
    assert.equal(critical.confirmations.length, 1); assert.match(critical.pending_actions[0].title, /Charge saved card · Test Family · \$50\.00/); assert.equal(tables.agent_confirmations[0].source, 'mobile');
    const before = writes().length; steps = [];
    const resend = await post({ question: 'sell a bat', confirmed: true });
    assert.match(resend.answer, /^Not run yet: Charges \$50\.00/); assert.equal(writes().length, before);
    assert.match((await post({ question: 'something else', confirmed: true })).answer, /Nothing is waiting/);
    steps = [{ name: 'cancel_booking', args: { bookingId: BOOK } }, {}]; tables.agent_operations = [];
    await post({ question: 'Give a short staff summary of MCP Player. Read only.' });
    assert.equal(writes().length, before, 'summaries can never change anything');
  } finally { global.fetch = real; }
});

test('log lines carry codes and ids, never message text or card data', async t => {
  const lines = []; t.mock.method(console, 'info', line => lines.push(line));
  const ctx = as('owner');
  const c = card(await ask(ctx, [{ name: 'pos_checkout_saved_card', args: { ...sale, note: 'private words' } }]));
  await tap(ctx, c.id);
  const parsed = lines.filter(l => l.startsWith('[ask] ')).map(l => JSON.parse(l.slice(6)));
  assert.deepEqual(parsed.map(p => p.code), ['confirm_prepared', 'confirm_confirmed']);
  assert.ok(parsed.every(p => p.confirmation_id === c.id && p.user_id === USER && p.role === 'owner' && p.tool === 'pos_checkout_saved_card'));
  assert.doesNotMatch(lines.join(''), /private words|4242|Test Family/);
});

test('acceptance 6: a full slot and a player without credits say so, with a link', async () => {
  tables.session_types = [{ id: MEM, name: 'Lesson', type_category: 'private', duration_minutes: 30, tenant_id: TENANT, is_active: true }];
  tables.scheduling_location_rules = [{ tenant_id: TENANT, location_id: SITE, capacity_source: 'manual', lesson_capacity: 1, approved_at: '2026-01-01' }];
  tables.kids[0]['families.tenant_id'] = TENANT;
  const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const book = time => ({ name: 'create_booking', args: { kidId: KID, sessionTypeId: MEM, date: day, time } });
  reply = () => ({ status: 409, body: { error: 'This time slot was just taken — please choose another time.' } });
  const full = await ask(as('owner'), [book('15:00'), { final: { answer: 'x', confident: true, notice: { kind: 'slot_taken', choices: [{ label: '4:00 PM', reply: 'Book 4:00 PM' }] } } }]);
  assert.equal(full.notices.length, 1); assert.match(full.notices[0].message, /^3:00 PM on \w+ \d+ at Plano Training Center is already taken\.$/); assert.equal(full.notices[0].changedText, 'Nothing was booked.');
  assert.deepEqual(full.notices[0].choices, [{ label: '4:00 PM', reply: 'Book 4:00 PM' }]); assert.equal(full.notices[0].links[0].href, `/owner/calendar?view=calendar&span=day&date=${day}&location=${SITE}`);
  reply = () => ({ status: 409, body: { error: 'Cannot book: 0 session credits remaining.' } });
  const blocked = await ask(as('owner'), [book('16:00')]);
  assert.equal(blocked.notices[0].message, "MCP Player can't be booked: no sessions are left on the pack."); assert.equal(blocked.notices[0].links[0].href, `/owner/players/${KID}`);
  const staff = await ask(as('staff'), [book('16:30')]);
  assert.match(staff.notices[0].links[0].href, /^\/coach\/agents\/member\?kid=/);
});

test('card retries and activations show the exact amount from the records, or refuse', async t => {
  process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
  const real = global.fetch; t.after(() => { global.fetch = real; delete process.env.STRIPE_SECRET_KEY; });
  let invoices = [{ id: 'in_1', amount_remaining: 14900 }];
  global.fetch = async url => { assert.match(String(url), /^https:\/\/api\.stripe\.com\/v1\/invoices\?subscription=sub_x&status=open/); return { ok: true, json: async () => ({ data: invoices }) }; };
  const d = external();
  const retry = await mcp(d, 'payment_retry', { membership_id: MEM });
  assert.equal(retry.data.confirm_button, 'Charge $149.00', retry.text);
  invoices = [{ id: 'in_1', amount_remaining: 9900 }];
  const changed = await mcp(d, 'payment_retry', { membership_id: MEM, confirmation_id: retry.data.confirmation_id });
  assert.equal(changed.data.status, 'confirmation_required'); assert.equal(changed.data.summary.amount, '$99.00'); assert.equal(writes().length, 0);
  invoices = [];
  assert.match((await mcp(d, 'payment_retry', { membership_id: MEM })).text, /no outstanding invoice/);
  Object.assign(tables.memberships[0], { status: 'pending', stripe_subscription_id: null });
  const start = await mcp(d, 'membership_activate', { membership_id: MEM });
  assert.equal(start.data.confirm_button, 'Activate and charge $149.00', start.text);
  Object.assign(tables.memberships[0], { plan_type: 'otc' });
  assert.match((await mcp(d, 'membership_activate', { membership_id: MEM })).data.summary.consequence, /not charged now/);
});

test('the confirm endpoint: signed-in owner of the card only, once, and never for agent cards', async () => {
  const route = require('../app/api/assistant/confirm/route.ts');
  require('../lib/agent/delegatedSession.ts').delegatedStoreFor = async () => ({ store });
  const c = card(await ask(as('owner'), [{ name: 'pos_checkout_saved_card', args: sale }]));
  let me = { ...as('owner'), bearer: true };
  context.requestContext = async () => me;
  const post = async (body, headers = {}) => route.POST(new Request(`${ORIGIN}/api/assistant/confirm`, { method: 'POST', headers, body: JSON.stringify(body) }));
  assert.equal((await post({ confirmationId: c.id, decision: 'yes' })).status, 400);
  assert.equal((await post({ confirmationId: c.id, decision: 'confirm' }, { origin: 'https://evil.example' })).status, 403);
  me = { ...me, userId: OTHER }; assert.equal((await post({ confirmationId: c.id, decision: 'confirm' })).status, 404);
  me = { ...as('owner'), bearer: true };
  const agentCard = (await mcp(external(), 'membership_cancel', { membership_id: MEM, immediate: true })).data.confirmation_id;
  assert.equal((await post({ confirmationId: agentCard, decision: 'confirm' })).status, 404); assert.equal(writes().length, 0);
  const ran = await (await post({ confirmationId: c.id, decision: 'confirm' })).json();
  assert.equal(ran.state, 'ran'); assert.equal(ran.card.status, 'confirmed'); assert.equal(writes().length, 1);
  assert.equal((await (await post({ confirmationId: c.id, decision: 'confirm' })).json()).state, 'ran'); assert.equal(writes().length, 1);
});

test('an outage before any change gives external agents the plain message beside the retryable error', async () => {
  const grants = require('../lib/agent/grants.ts'), { AgentUnavailableError } = require('../lib/agent/unavailable.ts');
  const real = grants.resolveAccessToken; grants.resolveAccessToken = async () => { throw new AgentUnavailableError('connection_lookup', 'PGRST000'); };
  try {
    const res = await require('../app/api/mcp/route.ts').POST(new Request(`${ORIGIN}/api/mcp`, { method: 'POST', headers: { authorization: `Bearer cha_${'a'.repeat(43)}` }, body: '{}' }));
    assert.equal(res.status, 503); const { data } = (await res.json()).error;
    assert.equal(data.transient, true); assert.equal(data.user_message.changedText, 'Nothing was changed.'); assert.match(data.user_message.reference, /^Ref [0-9A-F]{6}$/); assert.doesNotMatch(JSON.stringify(data), /PGRST/);
  } finally { grants.resolveAccessToken = real; }
});

test('an on-time cancel runs at once unless the plan can no longer take the credit back; settled bookings are refused', async () => {
  const d = external(), cancel = () => { tables.agent_operations = []; tables.agent_confirmations = []; tables.bookings[0].status = 'confirmed'; return mcp(d, 'cancel_booking', { bookingId: BOOK }); };
  tables.bookings[0].scheduled_start = new Date(Date.now() + 72 * 3_600_000).toISOString();
  const day = 86_400_000, ago = n => new Date(Date.now() - n * day).toISOString();
  const week = at => { const x = new Date(at); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate() - (x.getUTCDay() + 6) % 7)).toISOString().slice(0, 10); };
  tables.bookings[0].created_at = ago(10);
  for (const [name, plan, asks] of [
    ['active pack', pack(), false], ['unused pack', pack({ sessions_remaining: 10, status: 'cancelled' }), false],
    ['pack that ended before the booking', pack({ expires_at: ago(20), status: 'expired' }), false], ['pack expired since', pack({ expires_at: ago(1) }), true],
    ['paused pack', pack({ pause_start: '2020-01-01' }), true], ['unlimited', pack({ sessions_remaining: null }), false],
    ['weekly plan booked in an earlier week', pack({ plan_type: 'eft', sessions_per_week: 2, weekly_sessions_used: 1, weekly_period_start: week(Date.now()) }), true],
  ]) {
    tables.memberships[1] = plan;
    const reply = await cancel();
    assert.equal(reply.data.status, asks ? 'confirmation_required' : 'succeeded', `${name}: ${reply.text}`);
    if (asks) assert.match(reply.data.summary.consequence, /plan can no longer take it back/);
  }
  tables.bookings[0].created_at = new Date().toISOString();
  tables.memberships[1] = pack({ plan_type: 'eft', sessions_per_week: 2, weekly_sessions_used: 1, weekly_period_start: week(Date.now()) });
  assert.equal((await cancel()).data.status, 'succeeded');
  for (const status of ['cancelled', 'no_show', 'completed']) {
    tables.agent_operations = []; tables.bookings[0].status = status; const before = writes().length;
    assert.match((await mcp(d, 'cancel_booking', { bookingId: BOOK })).text, /already (cancelled|completed)/); assert.equal(writes().length, before);
  }
});

test('the server-key stub refuses private tables, so a card can never depend on one', async () => {
  assert.ok(PRIVATE.has('booking_credit_debits'));
  assert.equal((await client().from('booking_credit_debits').select('booking_id')).error.code, '42501');
  const source = fs.readFileSync(path.join(__dirname, '../lib/agent/confirmCards.ts'), 'utf8');
  for (const table of PRIVATE) assert.ok(!source.includes(`'${table}'`), table);
});
