const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, f);

const Anthropic = require('@anthropic-ai/sdk').default;
const { ModelCatalog } = require('../lib/crm/ai-bots/catalog.ts');
const { createClaudeCaller } = require('../lib/crm/ai-bots/claude-client.ts');
const { MemoryLedger } = require('../lib/crm/ai-bots/ledger.ts');
const { MemoryCapsGuard, MemorySpendGuard, periodStart } = require('../lib/crm/ai-bots/spend.ts');
const { MemoryEngineStore } = require('../lib/crm/ai-bots/engine-store.ts');
const { TestChannel } = require('../lib/crm/ai-bots/channels/test-channel.ts');
const { MockCalendarProvider } = require('../lib/crm/ai-bots/tools/calendar.ts');
const { applyTestOverrides, botSettingsSchema, defaultBotSettings, parseBotSettings } = require('../lib/crm/ai-bots/settings.ts');
const { acceptInbound, processEvent, sweep } = require('../lib/crm/ai-bots/pipeline.ts');
const { afterTurn, detectSignals, INITIAL_ROUTE_STATE, requestComplexity, routeReasonLabel, routeTurn } = require('../lib/crm/ai-bots/routing.ts');
const { zonedTimeToUtc } = require('../lib/crm/ai-bots/time.ts');
const seed = require('../lib/crm/ai-bots/catalog-seed.json');

const TZ = 'America/Chicago';
const HAIKU = 'claude-haiku-5-5';
const SONNET = 'claude-sonnet-5-5';
const at = (date, hhmm) => zonedTimeToUtc(date, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)), TZ);

let msgIds = 0;
const message = (content, stopReason = 'end_turn') => ({
  id: `msg_${++msgIds}`, type: 'message', role: 'assistant', model: HAIKU, content,
  stop_reason: stopReason, stop_sequence: null, stop_details: null,
  usage: { input_tokens: 400, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null },
});
const thinking = { type: 'thinking', thinking: '', signature: 'sig-1' };
const text = (value) => message([thinking, { type: 'text', text: value, citations: null }]);
let useIds = 0;
const toolUse = (name, input) => message([thinking, { type: 'tool_use', id: `toolu_${++useIds}`, name, input }], 'tool_use');

/** A calendar that is down: every lookup fails. */
const downCalendar = {
  listSlots: async () => { throw new Error('calendar offline'); },
  findBooking: async () => null,
  createBooking: async () => { throw new Error('calendar offline'); },
};

/**
 * Pipeline on the test channel with a scripted client. `bots` lists the
 * conversations to create (each with its own bot), all in tenant t-1.
 */
function harness(script = [], options = {}) {
  const clock = { now: options.start ?? at('2026-12-16', '14:00') };
  const calls = [];
  const client = {
    messages: {
      create: async (params) => {
        calls.push(JSON.parse(JSON.stringify(params)));
        const next = script.shift();
        if (!next) throw new Error('unexpected model call');
        if (next instanceof Error) throw next;
        return typeof next === 'function' ? next(params) : next;
      },
    },
  };
  const store = new MemoryEngineStore(() => clock.now);
  const bots = options.bots ?? [{ conversationId: 'conv-1', botId: 'bot-1' }];
  for (const bot of bots) {
    store.addConversation({
      conversation: {
        id: bot.conversationId, tenantId: 't-1', locationId: 'loc-1', botId: bot.botId, botVersionId: `v-${bot.botId}`,
        channel: bot.channel ?? 'test', state: 'active', handoffReason: null, handoffUntil: null,
      },
      botStatus: bot.botStatus ?? 'draft', settings: bot.settings ?? options.settings ?? defaultBotSettings(), timezone: TZ,
      locationName: 'Frisco', contactFirstName: 'Sam', testOverrides: bot.testOverrides ?? null,
    });
  }
  const ledger = new MemoryLedger();
  const spend = options.spend ?? new MemorySpendGuard('5');
  const callClaude = createClaudeCaller({
    client, catalog: ModelCatalog.fromRows(seed), ledger, spend, sleep: async () => {}, now: () => clock.now.getTime(), log: () => {},
  });
  const logs = [];
  const deps = {
    store, channels: { test: new TestChannel(), sms: new TestChannel() }, callClaude,
    calendar: options.calendar ?? new MockCalendarProvider(), now: () => clock.now, log: (e) => logs.push(e), retryDelayMs: 60_000,
  };
  let n = 0;
  const turn = async (body, conversationId = bots[0].conversationId) => {
    const accepted = await acceptInbound(deps, { conversationId, externalId: `ext-${++n}`, text: body, receivedAt: clock.now });
    return { eventId: accepted.eventId, outcome: await processEvent(deps, accepted.eventId) };
  };
  const models = () => calls.map((c) => c.model);
  return { deps, store, calls, ledger, spend, clock, turn, models, logs };
}

// --- router rules --------------------------------------------------------------
test('signals: upset, sensitive and multi-part requests; length alone is never a signal', () => {
  const routing = defaultBotSettings().routing;
  assert.deepEqual(detectSignals('Do you have hitting lessons for a 9 year old?', routing), []);
  assert.deepEqual(detectSignals('This is ridiculous, nobody has called me back', routing), ['upset']);
  assert.deepEqual(detectSignals('WHY HAS NOBODY CALLED ME BACK', routing), ['upset'], 'shouting');
  assert.deepEqual(detectSignals('I was double charged last month', routing), ['sensitive']);
  assert.deepEqual(detectSignals('My son got hurt at practice', routing), ['sensitive']);
  assert.deepEqual(detectSignals('Can I cancel my lesson tomorrow?', routing), [], 'cancelling a lesson is routine');
  assert.deepEqual(detectSignals('Can both of my kids come Tuesday at 4pm and Thursday at 5pm?', routing), ['multi_step']);
  assert.equal(requestComplexity('Any openings Thursday at 5pm?'), 0, 'one day, one time');
  assert.equal(requestComplexity('Is Thursday open? What about Friday?'), 2, 'two days, two questions');
  const long = `Hi there, ${'we are really looking forward to getting started with lessons this season and '.repeat(10)}do you have a spot this week?`;
  assert.ok(long.length > 600);
  assert.deepEqual(detectSignals(long, routing), [], 'a long, simple message stays on the main model');
  assert.deepEqual(detectSignals('Do you take Venmo?', { ...routing, keywords: ['venmo'] }), ['keyword']);
  const quiet = { ...routing, signals: { ...routing.signals, upset: false } };
  assert.deepEqual(detectSignals('This is ridiculous', quiet), [], 'a signal can be switched off');
});

test('router: main model by default, stronger on a signal, sticky, optional reset after calm turns', () => {
  const settings = { ...defaultBotSettings(), routing: { ...defaultBotSettings().routing, sticky_reset_turns: 2 } };
  const plain = routeTurn({ settings, text: 'What time do you open?', state: INITIAL_ROUTE_STATE });
  assert.deepEqual([plain.model, plain.reason, plain.signals], [HAIKU, 'default_model', []]);

  const upset = routeTurn({ settings, text: 'This is unacceptable.', state: plain.next });
  assert.deepEqual([upset.model, upset.reason, upset.signals], [SONNET, 'signal:upset', ['upset']]);
  const calm1 = routeTurn({ settings, text: 'ok', state: upset.next });
  assert.deepEqual([calm1.model, calm1.reason, calm1.sticky], [SONNET, 'sticky:signal:upset', true]);
  const calm2 = routeTurn({ settings, text: 'thanks', state: calm1.next });
  assert.equal(calm2.model, SONNET);
  const back = routeTurn({ settings, text: 'see you then', state: calm2.next });
  assert.deepEqual([back.model, back.reason], [HAIKU, 'sticky_reset'], 'back to the main model after 2 calm turns');
  assert.equal(back.next.stickyModel, null);

  const forever = defaultBotSettings();
  let state = routeTurn({ settings: forever, text: 'I want my money back', state: INITIAL_ROUTE_STATE }).next;
  for (let i = 0; i < 10; i += 1) state = routeTurn({ settings: forever, text: 'ok', state }).next;
  assert.equal(routeTurn({ settings: forever, text: 'ok', state }).model, SONNET, 'with no reset rule it stays for the conversation');

  const off = { ...forever, routing: { ...forever.routing, mode: 'off' } };
  const offDecision = routeTurn({ settings: off, text: 'This is ridiculous', state: { ...INITIAL_ROUTE_STATE, stickyModel: SONNET, stickyReason: 'signal:upset' } });
  assert.deepEqual([offDecision.model, offDecision.reason, offDecision.next.stickyModel], [HAIKU, 'router_off', null]);
});

test('router: failed actions, rejected replies and no progress switch the following turns', () => {
  const settings = { ...defaultBotSettings(), routing: { ...defaultBotSettings().routing, no_progress_turns: 3 } };
  const failed = afterTurn(settings, INITIAL_ROUTE_STATE, { toolFailed: true, outputRejected: false, progress: false });
  assert.equal(failed.label, 'tool_failure');
  assert.deepEqual([failed.next.stickyModel, failed.next.stickyReason], [SONNET, 'signal:tool_failure']);
  assert.equal(routeTurn({ settings, text: 'ok', state: failed.next }).model, SONNET);
  const rejected = afterTurn(settings, INITIAL_ROUTE_STATE, { toolFailed: false, outputRejected: true, progress: false });
  assert.equal(rejected.next.stickyReason, 'signal:output_check');

  let state = INITIAL_ROUTE_STATE;
  for (let i = 0; i < 3; i += 1) state = afterTurn(settings, state, { toolFailed: false, outputRejected: false, progress: false }).next;
  const stuck = routeTurn({ settings, text: 'ok', state });
  assert.deepEqual([stuck.model, stuck.signals], [SONNET, ['no_progress']]);
  assert.equal(afterTurn(settings, state, { toolFailed: false, outputRejected: false, progress: true }).next.turnsSinceProgress, 0, 'a successful action resets the count');

  const noFailureSignal = { ...settings, routing: { ...settings.routing, signals: { ...settings.routing.signals, tool_failure: false } } };
  assert.equal(afterTurn(noFailureSignal, INITIAL_ROUTE_STATE, { toolFailed: true, outputRejected: false, progress: false }).next.stickyModel, null);

  assert.equal(routeReasonLabel('default_model'), 'Main model');
  assert.equal(routeReasonLabel('signal:upset+multi_step'), 'Stronger model: the parent seems upset, a request with several parts');
  assert.equal(routeReasonLabel('sticky:signal:tool_failure'), 'Stronger model (still, since an action failed)');
});

test('settings: versions saved before routing get the defaults; comparison overrides', () => {
  const legacy = defaultBotSettings();
  delete legacy.routing;
  const parsed = parseBotSettings(legacy);
  assert.equal(parsed.routing.mode, 'rules');
  assert.equal(parsed.routing.signals.upset, true);
  assert.equal(botSettingsSchema.safeParse({ ...defaultBotSettings(), routing: { ...defaultBotSettings().routing, mode: 'rules_plus_classifier' } }).success, false,
    'the classifier mode is not offered until checks show it pays');
  const compared = applyTestOverrides(defaultBotSettings(), { default_model: SONNET, routing_mode: 'off' });
  assert.deepEqual([compared.default_model, compared.routing.mode, compared.effort], [SONNET, 'off', 'low']);
  assert.equal(applyTestOverrides(defaultBotSettings(), null).default_model, HAIKU);
});

// --- acceptance: pipeline ------------------------------------------------------
test('acceptance: simple messages go to Haiku, flagged ones to Sonnet, and every decision is logged', async () => {
  const settings = { ...defaultBotSettings(), routing: { ...defaultBotSettings().routing, sticky_reset_turns: 1 } };
  const h = harness([
    text('We coach ages 6 and up.'),
    text("I'm sorry nobody called you back. Let me help right now."),
    text('Thursday has 3, 4 and 5 PM.'),
    text('You are welcome!'),
  ], { settings });
  const first = await h.turn('Do you have lessons for a 9 year old?');
  const upset = await h.turn('This is ridiculous, nobody has called me back.');
  const calm = await h.turn('What times are open on Thursday?');
  const reset = await h.turn('Thanks');
  assert.deepEqual([first, upset, calm, reset].map((t) => t.outcome.status), ['replied', 'replied', 'replied', 'replied']);
  assert.deepEqual(h.models(), [HAIKU, SONNET, SONNET, HAIKU]);
  assert.deepEqual(h.ledger.entries.map((e) => e.routeReason), ['default_model', 'signal:upset', 'sticky:signal:upset', 'sticky_reset']);
  assert.deepEqual(h.ledger.entries.map((e) => e.model), [HAIKU, SONNET, SONNET, HAIKU], 'the ledger records the routed model');
  const decisions = [first, upset, calm, reset].map((t) => h.store.routes.get(t.eventId));
  assert.deepEqual(decisions.map((d) => [d.model, d.reason, d.outcome]), [
    [HAIKU, 'default_model', 'no_progress'], [SONNET, 'signal:upset', 'no_progress'],
    [SONNET, 'sticky:signal:upset', 'no_progress'], [HAIKU, 'sticky_reset', 'no_progress'],
  ]);
  assert.deepEqual(decisions[1].signals, ['upset']);
  assert.ok(h.logs.some((l) => l.event === 'route' && l.reason === 'signal:upset'));
  assert.ok(h.logs.every((l) => !JSON.stringify(l).includes('ridiculous')), 'logs carry reasons, never message text');
});

test('a retried event reuses its routing decision and does not move the state twice', async () => {
  const h = harness([
    Anthropic.APIError.generate(500, { type: 'error', error: { type: 'api_error', message: 'x' } }, 'x', new Headers()),
    text("I'm sorry about that. Let me fix it."),
  ]);
  const { eventId, outcome } = await h.turn('This is ridiculous.');
  assert.deepEqual(outcome, { status: 'retry_later', reason: 'server' });
  const afterFirst = { ...h.store.runtimes.get('conv-1').route };
  h.clock.now = new Date(h.clock.now.getTime() + 120_000);
  await sweep(h.deps);
  assert.deepEqual(h.models(), [SONNET, SONNET], 'the retry used the same model');
  assert.equal(h.store.routes.size, 1, 'one decision for the event');
  assert.equal(h.store.routes.get(eventId).outcome, 'no_progress');
  assert.equal(h.store.runtimes.get('conv-1').route.calmTurns, afterFirst.calmTurns, 'state not advanced twice');
  const replay = await h.store.recordRoute({ eventId, conversationId: 'conv-1', model: HAIKU, reason: 'default_model', signals: [], sticky: false, next: INITIAL_ROUTE_STATE });
  assert.deepEqual([replay.replayed, replay.model, replay.reason], [true, SONNET, 'signal:upset']);
});

test('a failed action switches the next turn to Sonnet; the failed turn is not re-run', async () => {
  const h = harness([
    toolUse('check_availability', { date: '2026-12-17' }),
    text("Sorry, I can't load open times right now."),
    text('A team member will text you the open times shortly.'),
  ], { calendar: downCalendar });
  await h.turn('Any openings Thursday?');
  await h.turn('ok');
  assert.deepEqual(h.models(), [HAIKU, HAIKU, SONNET]);
  assert.equal(h.ledger.entries.at(-1).routeReason, 'sticky:signal:tool_failure', 'switched because of the earlier failure');
  assert.equal(h.calls.length, 3, 'no extra call was made to redo the failed turn');
});

test('comparison settings apply to test chats only; real channels ignore them', async () => {
  const h = harness([text('From Sonnet.'), text('From Haiku.')], {
    bots: [
      { conversationId: 'conv-a', botId: 'bot-1', testOverrides: { default_model: SONNET, routing_mode: 'off' } },
      { conversationId: 'conv-b', botId: 'bot-2', channel: 'sms', botStatus: 'active', testOverrides: { default_model: SONNET } },
    ],
  });
  await h.turn('Do you have lessons for a 9 year old?', 'conv-a');
  await h.turn('Do you have lessons for a 9 year old?', 'conv-b');
  assert.deepEqual(h.models(), [SONNET, HAIKU]);
  assert.deepEqual(h.ledger.entries.map((e) => e.routeReason), ['router_off', 'default_model']);
});

// --- acceptance: spend limits ----------------------------------------------------
test('acceptance: a bot limit blocks further calls; the conversation goes to a person and an alert is kept', async () => {
  const spend = new MemoryCapsGuard([{ id: 'cap-bot-day', tenantId: 't-1', scope: 'bot', botId: 'bot-1', period: 'day', limitUsd: '0.00010000', onCap: 'pause_handoff', timezone: TZ }]);
  const h = harness([text('never used')], { spend });
  const { outcome } = await h.turn('Do you have lessons for a 9 year old?');
  assert.equal(h.calls.length, 0, 'no API call');
  assert.equal(outcome.status, 'handoff');
  assert.match(outcome.reason, /^spend_cap/);
  assert.equal(h.store.runtimes.get('conv-1').conversation.state, 'handoff');
  const sent = [...h.store.deliveries.values()];
  assert.deepEqual(sent.map((d) => [d.kind, d.state]), [['handoff_notice', 'accepted']], 'the parent is told a person will reply');
  assert.deepEqual(spend.alerts.map((a) => [a.capId, a.kind]), [['cap-bot-day', 'blocked']]);
  assert.equal(h.ledger.entries.length, 0, 'nothing billed');
});

test('limits: account limit spans bots, alert-only lets calls through, 80% warns once, a new day resets', async () => {
  const clock = { now: at('2026-12-16', '14:00') };
  const guard = new MemoryCapsGuard([
    { id: 'a-tenant', tenantId: 't-1', scope: 'tenant', period: 'month', limitUsd: '1.00000000', onCap: 'pause_handoff', timezone: TZ },
    { id: 'b-bot', tenantId: 't-1', scope: 'bot', botId: 'bot-1', period: 'day', limitUsd: '0.50000000', onCap: 'alert_only', timezone: TZ },
    { id: 'c-other-tenant', tenantId: 't-2', scope: 'tenant', period: 'day', limitUsd: '0.00000001', onCap: 'pause_handoff' },
  ], () => clock.now);
  const bot1 = { tenantId: 't-1', botId: 'bot-1', purpose: 'reply' };
  const bot2 = { tenantId: 't-1', botId: 'bot-2', purpose: 'reply' };

  const r1 = await guard.reserve(bot1, '0.42000000');
  assert.ok(r1.ok && r1.warnings.length === 1, 'bot limit at 84%: one warning');
  await guard.settle(r1.reservationId, '0.42000000');
  const r2 = await guard.reserve(bot1, '0.20000000');
  assert.ok(r2.ok, 'alert-only bot limit lets the call through');
  assert.match(r2.warnings.join(' '), /Over the bot cap/);
  await guard.settle(r2.reservationId, '0.20000000');
  const r3 = await guard.reserve(bot2, '0.30000000');
  assert.ok(r3.ok, 'other bot under the account limit');
  assert.match(r3.warnings.join(' '), /Near the tenant cap/);
  await guard.settle(r3.reservationId, '0.30000000');
  const r4 = await guard.reserve(bot2, '0.10000000');
  assert.deepEqual([r4.ok, r4.capId, r4.scope], [false, 'a-tenant', 'tenant'], 'account limit blocks every bot');
  await guard.reserve(bot2, '0.10000000');
  assert.deepEqual(guard.alerts.map((a) => [a.capId, a.kind]), [
    ['b-bot', 'warning'], ['b-bot', 'over_cap'], ['a-tenant', 'warning'], ['a-tenant', 'blocked'],
  ], 'each alert once per limit and period');

  clock.now = at('2026-12-17', '09:00');
  const nextDay = await guard.reserve(bot1, '0.10000000');
  assert.equal(nextDay.ok, false, 'the monthly account limit still applies the next day');
  assert.equal(guard.spentUsd('b-bot'), '0.00000000', 'the daily bot limit starts again');
  assert.equal(periodStart('month', at('2026-12-31', '23:30'), TZ), '2026-12-01');
  assert.equal(periodStart('day', at('2026-12-31', '23:30'), TZ), '2026-12-31', 'periods follow the limit time zone, not UTC');
  assert.equal(periodStart('total', new Date(), TZ), '1970-01-01');
});

test('permissions: only owners set account-wide limits; location admins set bot limits', () => {
  const { canEditBots, canManageAccountLimits } = require('../lib/crm/ai-bots/access.ts');
  assert.ok(canManageAccountLimits('owner') && canManageAccountLimits('super_admin'));
  assert.equal(canManageAccountLimits('admin'), false);
  assert.equal(canManageAccountLimits('coach'), false);
  assert.ok(canEditBots('admin'), 'location admins still edit bots and their limits');
});
