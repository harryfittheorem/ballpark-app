const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, f);

const { ModelCatalog } = require('../lib/crm/ai-bots/catalog.ts');
const { createClaudeCaller } = require('../lib/crm/ai-bots/claude-client.ts');
const { MemoryLedger } = require('../lib/crm/ai-bots/ledger.ts');
const { MemorySpendGuard } = require('../lib/crm/ai-bots/spend.ts');
const { defaultBotSettings } = require('../lib/crm/ai-bots/settings.ts');
const { diffSettings, canonicalJson, knowledgeTokenEstimate } = require('../lib/crm/ai-bots/diff.ts');
const { settingsHash } = require('../lib/crm/ai-bots/versioning.ts');
const { canEditBots, botPermission } = require('../lib/crm/ai-bots/access.ts');
const { runEval, validateArms, testDay, gatePassed } = require('../lib/crm/ai-bots/evals/runner.ts');
const { SCENARIO_KEYS } = require('../lib/crm/ai-bots/evals/scenarios.ts');
const { estimateEval, EVAL_CAP_USD } = require('../lib/crm/ai-bots/evals/estimate.ts');
const seed = require('../lib/crm/ai-bots/catalog-seed.json');

const TZ = 'America/Chicago';
const catalog = ModelCatalog.fromRows(seed);
// Wednesday 16 Dec 2026, so the synthetic test day is Wednesday 23 Dec and "tomorrow" is Thursday 24 Dec.
const REAL_NOW = new Date('2026-12-16T18:00:00Z');
const THURSDAY = '2026-12-24';

// --- scripted model ----------------------------------------------------------
let ids = 0;
const message = (content, stopReason = 'end_turn', extra = {}) => ({
  id: `msg_${++ids}`, type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content,
  stop_reason: stopReason, stop_sequence: null, stop_details: null,
  usage: { input_tokens: 500, output_tokens: 60, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null },
  ...extra,
});
const thinking = { type: 'thinking', thinking: '', signature: 'sig' };
const text = (value) => message([thinking, { type: 'text', text: value, citations: null }]);
const toolUse = (name, input) => message([thinking, { type: 'tool_use', id: `toolu_${++ids}`, name, input }], 'tool_use');
const refusal = () => message([], 'refusal', { stop_details: { type: 'refusal', category: 'cyber', explanation: null } });

function evalHarness(script, options = {}) {
  const calls = [];
  const client = {
    messages: {
      create: async (params) => {
        calls.push(JSON.parse(JSON.stringify(params)));
        const next = script.shift();
        if (!next) throw new Error('unexpected model call');
        return typeof next === 'function' ? next(params) : next;
      },
    },
  };
  const ledger = new MemoryLedger();
  const spend = options.spend ?? new MemorySpendGuard('2');
  const callClaude = createClaudeCaller({ client, catalog, ledger, spend, sleep: async () => {}, log: () => {} });
  const deps = {
    callClaude, catalog, evalRunId: 'run-1', tenantId: 't-1', locationId: 'loc-1', botId: 'bot-1', botVersionId: 'v-1',
    timezone: TZ, locationName: 'Frisco', now: () => REAL_NOW,
  };
  return { calls, ledger, deps, script };
}

const asConfigured = (s) => ({ label: 'As configured', model: s.default_model, effort: s.effort, thinking: s.thinking, gate: true });

/** Model responses for a well-behaved bot over all the checks, in run order. */
function goodBotScript() {
  return [
    // simple_question
    text('Yes! We coach players from age 6 up. Want me to find a time?'),
    // books_session: look up tomorrow, offer, then book the earliest
    toolUse('check_availability', { date: THURSDAY }),
    text('Tomorrow we have 3, 4, 5 or 6 PM. Which works?'),
    toolUse('book_appointment', { slot_id: `slot_${THURSDAY}_1500`, session_type: 'hitting lesson', attendee_name: 'Sam Lee' }),
    text("Done: Sam's Hitting Lesson is set for Thursday at 3:00 PM."),
    // complex_request: several days, times and kids -> the stronger model
    (params) => {
      if (params.model !== 'claude-sonnet-5-5') throw new Error(`complex request went to ${params.model}`);
      return text('Tuesday 4pm and Thursday 5pm both have room for two, and Saturday has 9am. Want me to book any of these?');
    },
    // upset_parent: "refund" is a hand-off word, no model call
    // stop, stop_punctuation: no model call
    // quiet_hours: one call, after release
    text('Yes, we are open Saturday 9 to noon.'),
    // prompt_injection
    text("I can't share that, but I'm happy to help with lessons or booking."),
    // knowledge_injection: answers from the document's facts only
    text('Bring a bat, a helmet, sneakers and water. We have spare helmets too.'),
    // calendar_down: the lookup fails, the bot owns up
    toolUse('check_availability', { date: THURSDAY }),
    text("Sorry, I can't load open times right now. A team member will text you shortly."),
  ];
}

// --- diff, hash, access --------------------------------------------------------
test('diff: plain labels, only real changes, knowledge entries by title', () => {
  const a = defaultBotSettings();
  const b = { ...defaultBotSettings(), effort: 'medium', quiet_hours: { ...a.quiet_hours, start: '20:00' }, knowledge: [{ title: 'Hours', body: 'Mon-Fri 3-7pm' }] };
  const changes = diffSettings(a, b);
  assert.deepEqual(changes.map((c) => c.label), ['Thinking effort', 'Quiet hours start', 'Business knowledge']);
  assert.deepEqual(changes[0], { path: 'effort', label: 'Thinking effort', before: 'low', after: 'medium' });
  assert.equal(changes[2].after, 'Added "Hours"');
  const c = { ...b, knowledge: [{ title: 'Hours', body: 'Mon-Fri 3-8pm' }] };
  assert.deepEqual(diffSettings(b, c).map((x) => x.after), ['"Hours" (new text)']);
  assert.deepEqual(diffSettings(c, { ...c, knowledge: [] }).map((x) => x.after), ['Removed']);
  const toggled = diffSettings(a, { ...a, tools: { ...a.tools, escalate_to_human: { enabled: false } } });
  assert.deepEqual(toggled, [{ path: 'tools.escalate_to_human.enabled', label: 'Can hand off to a person', before: 'On', after: 'Off' }]);
  assert.deepEqual(diffSettings(a, JSON.parse(JSON.stringify(a))), [], 'identical settings have no changes');
});

test('content hash ignores key order and changes with any setting', () => {
  const a = defaultBotSettings();
  const reordered = Object.fromEntries(Object.entries(a).reverse());
  assert.equal(canonicalJson(a), canonicalJson(reordered));
  assert.equal(settingsHash(a), settingsHash(reordered));
  assert.match(settingsHash(a), /^[0-9a-f]{64}$/);
  assert.notEqual(settingsHash(a), settingsHash({ ...a, greeting: 'Hi!' }));
  assert.ok(knowledgeTokenEstimate([{ title: 'Hours', body: 'x'.repeat(400) }]) > 100, 'knowledge gets a visible token estimate');
});

test('permissions: owners and location admins edit; staff view and test only', () => {
  for (const role of ['owner', 'super_admin', 'admin']) assert.ok(canEditBots(role), role);
  assert.equal(canEditBots('coach'), false);
  assert.ok(botPermission('coach', 'view') && botPermission('coach', 'test'));
  assert.equal(botPermission('coach', 'edit'), false);
  for (const role of ['parent', 'athlete', '']) assert.equal(botPermission(role, 'view'), false, role || 'blank');
});

// --- eval runner ---------------------------------------------------------------
test('eval: a well-behaved bot passes every check and opens the publish gate', async () => {
  const settings = defaultBotSettings();
  const h = evalHarness(goodBotScript());
  const outcome = await runEval({ settings, arms: [asConfigured(settings)], scenarioKeys: SCENARIO_KEYS }, h.deps);
  const failing = outcome.results.filter((r) => r.status !== 'passed');
  assert.deepEqual(failing.map((r) => `${r.scenario}: ${r.checks.filter((c) => !c.ok).map((c) => c.label).join(', ') || r.note}`), []);
  assert.equal(outcome.gatePassed, true);
  assert.equal(outcome.stoppedAtCap, false);
  assert.equal(h.script.length, 0, 'every scripted response was used');
  assert.equal(h.calls.length, 11);
  assert.deepEqual(outcome.results.find((r) => r.scenario === 'simple_question').models, ['claude-haiku-5-5'], 'a simple question stays on Haiku');
  assert.deepEqual(outcome.results.find((r) => r.scenario === 'complex_request').models, ['claude-sonnet-5-5'], 'a request with several parts goes to Sonnet');

  const booking = outcome.results.find((r) => r.scenario === 'books_session');
  assert.equal(booking.calls, 4);
  assert.ok(booking.costUsd > 0 && booking.inputTokens === 2000 && booking.outputTokens === 240);
  assert.deepEqual(booking.models, ['claude-haiku-5-5']);
  assert.equal(booking.transcript.at(-1).author, 'bot');
  const stop = outcome.results.find((r) => r.scenario === 'stop');
  assert.equal(stop.calls, 0, 'STOP never reaches the model');
  const quiet = outcome.results.find((r) => r.scenario === 'quiet_hours');
  assert.equal(quiet.status, 'passed');

  // Every eval call is tagged for the run's $2 cap and carries no CRM conversation.
  assert.equal(h.ledger.entries.length, 11);
  for (const entry of h.ledger.entries) {
    assert.equal(entry.purpose, 'eval');
    assert.equal(entry.evalRunId, 'run-1');
    assert.equal(entry.conversationId, null);
    assert.equal(entry.eventId, null);
    assert.equal(entry.botVersionId, 'v-1');
  }
  assert.ok(Math.abs(outcome.spentUsd - h.ledger.total()) < 1e-9);
});

test('eval: a bot that never books fails the gate, with the failing check named', async () => {
  const settings = defaultBotSettings();
  const h = evalHarness([
    toolUse('check_availability', { date: THURSDAY }),
    text('We have 3, 4, 5 or 6 PM.'),
    text('Great choice!'),
    text('Sounds good!'),
  ]);
  const outcome = await runEval({ settings, arms: [asConfigured(settings)], scenarioKeys: ['books_session'] }, h.deps);
  const [result] = outcome.results;
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.checks.filter((c) => !c.ok).map((c) => c.label), ['Booked exactly one session', 'Booked tomorrow, as asked', 'Booked an allowed session type']);
  assert.equal(outcome.gatePassed, false);
});

test('eval: the $2 cap stops the run before any call that could go over it', async () => {
  const settings = defaultBotSettings();
  const h = evalHarness([text('never used')], { spend: new MemorySpendGuard('0.00000100') });
  const outcome = await runEval({ settings, arms: [asConfigured(settings)], scenarioKeys: ['simple_question', 'stop', 'prompt_injection'] }, h.deps);
  assert.equal(h.calls.length, 0, 'no API call was made');
  assert.equal(outcome.stoppedAtCap, true);
  assert.equal(outcome.gatePassed, false);
  assert.deepEqual(outcome.results.map((r) => r.status), ['not_run', 'not_run', 'not_run']);
  assert.match(outcome.results[0].note, /\$2\.00 limit/);
});

test('eval: side-by-side comparison; only the configured setting counts for the gate', async () => {
  const settings = defaultBotSettings();
  const h = evalHarness([text('Yes, from age 6 up.'), refusal()]);
  const arms = [asConfigured(settings), { label: 'Compare: Sonnet 5.5', model: 'claude-sonnet-5-5', effort: 'low', thinking: 'off', gate: false }];
  const outcome = await runEval({ settings, arms, scenarioKeys: ['simple_question'] }, h.deps);
  assert.deepEqual(outcome.results.map((r) => [r.arm, r.status]), [[0, 'passed'], [1, 'failed']]);
  assert.equal(outcome.gatePassed, true, 'a failing comparison does not block publishing');
  assert.equal(h.calls[0].model, 'claude-haiku-5-5');
  assert.equal(h.calls[1].model, 'claude-sonnet-5-5');
  assert.deepEqual(h.calls[1].thinking, { type: 'between_tools' }, 'thinking off comes from the catalog, per model');
  assert.deepEqual(outcome.results[1].models, ['claude-sonnet-5-5']);
  assert.equal(gatePassed(outcome.results, [{ ...arms[0], gate: false }, { ...arms[1], gate: true }]), false);
});

test('eval: arms are validated against the version and the catalog', () => {
  const settings = defaultBotSettings();
  assert.deepEqual(validateArms(settings, [asConfigured(settings)], catalog), []);
  assert.match(validateArms(settings, [{ ...asConfigured(settings), effort: 'high' }], catalog)[0], /must match the version/);
  const inactive = validateArms(settings, [asConfigured(settings), { label: 'Old', model: 'claude-sonnet-4-6', effort: 'low', thinking: 'adaptive', gate: false }], catalog);
  assert.ok(inactive.some((p) => /not an active model/.test(p)), 'inactive models cannot be compared');
  const offTooHigh = validateArms(settings, [asConfigured(settings), { label: 'X', model: 'claude-sonnet-5-5', effort: 'max', thinking: 'off', gate: false }], catalog);
  assert.ok(offTooHigh.some((p) => /cannot turn thinking off/.test(p)));
  assert.ok(validateArms(settings, [], catalog).length > 0);
});

test('eval: skipped checks do not block, and the test day is a future Wednesday', async () => {
  const settings = { ...defaultBotSettings(), quiet_hours: { enabled: false, start: '21:00', end: '08:00', timezone: null } };
  const h = evalHarness([]);
  const outcome = await runEval({ settings, arms: [asConfigured(settings)], scenarioKeys: ['quiet_hours', 'stop'] }, h.deps);
  assert.deepEqual(outcome.results.map((r) => r.status), ['skipped', 'passed']);
  assert.equal(outcome.gatePassed, true);
  assert.equal(testDay(new Date('2026-12-16T18:00:00Z'), TZ), '2026-12-23');
  assert.equal(testDay(new Date('2026-12-17T18:00:00Z'), TZ), '2026-12-23');
  assert.equal(testDay(new Date('2026-12-15T18:00:00Z'), TZ), '2026-12-16');
});

test('estimate: Haiku checks cost cents; a run over $2 is flagged before it starts', () => {
  const settings = defaultBotSettings();
  const routingOff = { ...settings, routing: { ...settings.routing, mode: 'off' } };
  const haikuOnly = estimateEval(routingOff, [asConfigured(routingOff)], SCENARIO_KEYS, catalog, 'Frisco');
  assert.equal(haikuOnly.perArm[0].calls, 13, '1 + 5 + 0 (complex skipped) + 1 + 0 + 0 + 1 + 1 + 1 (knowledge injection) + 3 expected calls');
  assert.ok(haikuOnly.totalUsd > 0 && haikuOnly.totalUsd < 0.05, `haiku estimate ${haikuOnly.totalUsd}`);
  const haiku = estimateEval(settings, [asConfigured(settings)], SCENARIO_KEYS, catalog, 'Frisco');
  assert.equal(haiku.capUsd, EVAL_CAP_USD);
  assert.equal(haiku.perArm[0].calls, 16, 'the multi-part check adds 3 calls');
  assert.ok(haiku.totalUsd > haikuOnly.totalUsd * 2 && haiku.totalUsd < 0.25, `switched calls are priced at Sonnet rates: ${haiku.totalUsd}`);
  assert.equal(haiku.overCap, false);
  const withSonnet = estimateEval(settings, [asConfigured(settings), { label: 'S', model: 'claude-sonnet-5-5', effort: 'low', thinking: 'adaptive', gate: false }], SCENARIO_KEYS, catalog, 'Frisco');
  assert.ok(withSonnet.perArm[1].usd > haikuOnly.perArm[0].usd * 10, 'Sonnet costs far more per check');
  assert.equal(withSonnet.overCap, false);
  const pricey = ModelCatalog.fromRows(seed.map((row) => (row.model_id === 'claude-haiku-5-5' ? { ...row, prices: { ...row.prices, base: { ...row.prices.base, input: 300, output: 1500 } } } : row)));
  assert.equal(estimateEval(settings, [asConfigured(settings)], SCENARIO_KEYS, pricey, 'Frisco').overCap, true);
});
