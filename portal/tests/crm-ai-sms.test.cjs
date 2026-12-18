/** Phase 6 Stop A: bot replies to known contacts on real texts (mock Twilio only). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, f);

const { ModelCatalog } = require('../lib/crm/ai-bots/catalog.ts');
const { createClaudeCaller } = require('../lib/crm/ai-bots/claude-client.ts');
const { MemoryLedger } = require('../lib/crm/ai-bots/ledger.ts');
const { MemorySpendGuard } = require('../lib/crm/ai-bots/spend.ts');
const { MemoryEngineStore } = require('../lib/crm/ai-bots/engine-store.ts');
const { TestChannel } = require('../lib/crm/ai-bots/channels/test-channel.ts');
const { TwilioSmsChannel, RECONCILE_GIVE_UP_MS } = require('../lib/crm/ai-bots/channels/sms-twilio.ts');
const { MockCalendarProvider } = require('../lib/crm/ai-bots/tools/calendar.ts');
const { defaultBotSettings, realChannelSettings } = require('../lib/crm/ai-bots/settings.ts');
const { acceptInbound, processEvent, deliver } = require('../lib/crm/ai-bots/pipeline.ts');
const { contactGate, gateLabel, parseContactFacts } = require('../lib/crm/ai-bots/contact-gate.ts');
const go = require('../lib/crm/ai-bots/go-live.ts');
const { forwardInboundSms } = require('../lib/crm/ai-bots/sms-inbound.ts');
const { alertEmailContent, alertIdempotencyKey, sendSpendAlertEmails } = require('../lib/crm/ai-bots/spend-alert-email.ts');
const { zonedTimeToUtc } = require('../lib/crm/ai-bots/time.ts');
const seed = require('../lib/crm/ai-bots/catalog-seed.json');

const TZ = 'America/Chicago';
const CAL = '11111111-1111-4111-8111-111111111111';
const NOW = zonedTimeToUtc('2026-12-16', 14 * 60, TZ); // a Wednesday, 2 PM
const hours = (n) => new Date(NOW.getTime() + n * 3_600_000);
const watching = () => ({ ...defaultBotSettings(), stop_on_booking: { calendar_ids: [CAL] } });
const enabled = (over = {}) => ({ enabled: true, enabledAt: hours(-2), dnd: false, bookings: [], ...over });

// --- staff reply pauses the bot ------------------------------------------------------
test('gate: a team member replying after Enable pauses the bot until Enable is pressed again', () => {
  assert.deepEqual(contactGate(enabled({ staffRepliedAt: hours(-1) }), [CAL]), { allowed: false, reason: 'staff_replied' });
  assert.equal(contactGate(enabled({ staffRepliedAt: hours(-3) }), [CAL]).allowed, true, 'a staff text before the last Enable is ignored');
  assert.equal(contactGate(enabled({ enabledAt: hours(-0.5), staffRepliedAt: hours(-1) }), [CAL]).allowed, true, 'Enable again hands it back');
  assert.equal(contactGate(enabled({ dnd: true, staffRepliedAt: hours(-1) }), [CAL]).reason, 'dnd', 'DND still wins');
  const label = gateLabel({ allowed: false, reason: 'staff_replied' }, TZ);
  assert.equal(label.label, 'AI bot paused');
  assert.match(label.reason, /Press Enable/);
  assert.equal(parseContactFacts({ enabled: true, enabled_at: hours(-2).toISOString(), dnd: false, staff_replied_at: hours(-1).toISOString(), bookings: [] }).staffRepliedAt.getTime(), hours(-1).getTime());
});

// --- going live and real texts --------------------------------------------------------
test('go-live: a bot needs its own daily or monthly limit; real texts need the bot on and live texting', () => {
  assert.equal(go.goLiveProblem({ liveSettings: watching(), otherActiveBots: 0, hasSpendLimit: false }), go.NEEDS_SPEND_LIMIT);
  assert.equal(go.goLiveProblem({ liveSettings: watching(), otherActiveBots: 0, hasSpendLimit: true }), null);
  assert.equal(go.realTextsProblem({ status: 'paused', hasSpendLimit: true, smsLive: true }), go.REAL_TEXTS_NEEDS_ON);
  assert.equal(go.realTextsProblem({ status: 'active', hasSpendLimit: false, smsLive: true }), go.NEEDS_SPEND_LIMIT);
  assert.equal(go.realTextsProblem({ status: 'active', hasSpendLimit: true, smsLive: false }), go.REAL_TEXTS_NEEDS_SMS);
  assert.equal(go.realTextsProblem({ status: 'active', hasSpendLimit: true, smsLive: true }), null);
  assert.equal(go.hasBotSpendLimit([{ scope: 'tenant', period: 'day', active: true }]), false, 'account limits do not count');
  assert.equal(go.hasBotSpendLimit([{ scope: 'bot', period: 'day', active: false }]), false, 'a removed limit does not count');
  assert.equal(go.hasBotSpendLimit([{ scope: 'bot', period: 'month', active: true }]), true);
  assert.equal(go.goLiveRefusal({ code: 'AIB02' }), go.NEEDS_SPEND_LIMIT);
  assert.equal(go.goLiveRefusal({ code: 'AIB03' }), go.REAL_TEXTS_NEEDS_ON);
  assert.equal(go.goLiveRefusal({ code: 'AIB04' }), go.REAL_TEXTS_NEEDS_SMS);
});

// --- pipeline on a real channel ------------------------------------------------------
let ids = 0;
const message = (content, stopReason = 'end_turn') => ({
  id: `msg_${++ids}`, type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content,
  stop_reason: stopReason, stop_sequence: null, stop_details: null,
  usage: { input_tokens: 400, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null },
});
const text = (value) => message([{ type: 'text', text: value, citations: null }]);

function harness(script, { channel = 'sms', adapter = new TestChannel() } = {}) {
  const clock = { now: NOW };
  const calls = [];
  const client = { messages: { create: async (params) => { calls.push(JSON.parse(JSON.stringify(params))); const next = script.shift(); if (!next) throw new Error('unexpected model call'); return typeof next === 'function' ? next(params) : next; } } };
  const store = new MemoryEngineStore(() => clock.now);
  store.addConversation({
    conversation: { id: 'conv-1', tenantId: 't-1', locationId: 'loc-1', botId: 'bot-1', botVersionId: 'v-1', channel, state: 'active', handoffReason: null, handoffUntil: null, threadId: 'thread-1' },
    botStatus: channel === 'test' ? 'draft' : 'active', settings: watching(), timezone: TZ, locationName: 'Frisco', contactFirstName: 'Sam',
  });
  store.setContactFacts('conv-1', enabled());
  const callClaude = createClaudeCaller({ client, catalog: ModelCatalog.fromRows(seed), ledger: new MemoryLedger(), spend: new MemorySpendGuard('5'), sleep: async () => {}, now: () => clock.now.getTime(), log: () => {} });
  const deps = { store, channels: { test: adapter, sms: adapter }, callClaude, calendar: new MockCalendarProvider(), now: () => clock.now, log: () => {}, retryDelayMs: 60_000 };
  let n = 0;
  const turn = async (body = 'Can I book a session for Saturday?') => {
    const accepted = await acceptInbound(deps, { conversationId: 'conv-1', externalId: `SM${String(++n).padStart(32, '0')}`, text: body, receivedAt: clock.now });
    return processEvent(deps, accepted.eventId);
  };
  return { store, calls, deps, clock, turn };
}

test('real texts: the bot gets no calendar actions and is told to hand booking to the team', async () => {
  const h = harness([text('A team member will follow up to book a time.')]);
  const outcome = await h.turn();
  assert.equal(outcome.status, 'replied');
  const toolNames = (h.calls[0].tools ?? []).map((t) => t.name);
  assert.ok(!toolNames.includes('check_availability') && !toolNames.includes('book_appointment'), `tools: ${toolNames}`);
  assert.ok(toolNames.includes('escalate_to_human'));
  const system = JSON.stringify(h.calls[0].system);
  assert.match(system, /cannot look up open times or book sessions/);
  assert.doesNotMatch(system, /call check_availability/);
});

test('test chat keeps the practice-calendar actions', async () => {
  const h = harness([text('Saturday works.')], { channel: 'test' });
  await h.turn();
  const toolNames = (h.calls[0].tools ?? []).map((t) => t.name);
  assert.ok(toolNames.includes('check_availability') && toolNames.includes('book_appointment'));
  const s = realChannelSettings(watching());
  assert.equal(s.tools.check_availability.enabled, false);
  assert.equal(s.tools.book_appointment.enabled, false);
  assert.equal(watching().tools.check_availability.enabled, true, 'the saved settings are not changed');
});

test('real texts: a staff reply that arrives while the bot is writing stops the reply', async () => {
  const h = harness([async () => { h.store.setContactFacts('conv-1', enabled({ staffRepliedAt: h.clock.now })); return text('Hi!'); }]);
  h.clock.now = hours(0.5);
  const outcome = await h.turn();
  assert.equal(outcome.status, 'dropped');
  assert.equal(outcome.reason, 'dropped');
  const delivery = [...h.store.deliveries.values()][0];
  assert.equal(delivery.reason, 'contact_staff_replied');
});

// --- Twilio channel (mock) -----------------------------------------------------------
const CONV = { id: 'conv-1', tenantId: 't-1', locationId: 'loc-1', botId: 'bot-1', botVersionId: 'v-1', channel: 'sms', state: 'active', handoffReason: null, handoffUntil: null, threadId: 'thread-1' };
const SID = 'SM' + 'a'.repeat(32);
const BEGUN = { ok: true, attempt_id: 'att-1', sender: '+15550001111', endpoint: '+15550002222', body: 'Hello there', callback_url: 'https://portal.example/api/crm/messaging/callback?location_id=loc-1' };

function twilio({ begin = BEGUN, attempt = { found: false }, respond, list } = {}) {
  const rpcCalls = [];
  const fetches = [];
  const channel = new TwilioSmsChannel({
    rpc: async (fn, args) => {
      rpcCalls.push({ fn, args });
      if (fn === 'crm_ai_sms_begin') return begin instanceof Error ? { data: null, error: begin } : { data: begin, error: null };
      if (fn === 'crm_ai_sms_attempt') return { data: attempt, error: null };
      return { data: { recorded: true }, error: null };
    },
    credential: async () => ({ account: 'AC' + '1'.repeat(32), token: 'secret-token' }),
    fetch: async (url, init) => {
      fetches.push({ url: String(url), init });
      if (init.method === 'GET') return list ? list(url) : new Response(JSON.stringify({ messages: [] }), { status: 200 });
      return respond(init);
    },
    now: () => NOW,
    log: () => {},
  });
  return { channel, rpcCalls, fetches, finishes: () => rpcCalls.filter((c) => c.fn === 'crm_ai_sms_finish').map((c) => c.args) };
}
const accepted = (init) => {
  const form = new URLSearchParams(init.body);
  return new Response(JSON.stringify({ sid: SID, account_sid: 'AC' + '1'.repeat(32), to: form.get('To'), from: form.get('From') }), { status: 201 });
};

test('twilio: sends once through the location number, with the status callback for this record', async () => {
  const t = twilio({ respond: accepted });
  const result = await t.channel.send({ conversation: CONV, idempotencyKey: 'reply:e1', text: 'ignored: the stored body is sent' });
  assert.deepEqual(result, { status: 'accepted', providerRef: SID });
  assert.equal(t.fetches.length, 1);
  const form = new URLSearchParams(t.fetches[0].init.body);
  assert.equal(form.get('From'), BEGUN.sender);
  assert.equal(form.get('To'), BEGUN.endpoint);
  assert.equal(form.get('Body'), BEGUN.body);
  assert.equal(new URL(form.get('StatusCallback')).searchParams.get('attempt_id'), 'att-1');
  assert.match(t.fetches[0].init.headers.Authorization, /^Basic /);
  assert.deepEqual(t.finishes(), [{ p_key: 'reply:e1', p_status: 'accepted', p_provider_id: SID, p_error_code: null }]);
});

test('twilio: refusals from the database send nothing', async () => {
  for (const [begin, expected] of [
    [{ ok: false, reason: 'real_texts_off', retryable: false }, { status: 'failed', retryable: false, reason: 'real_texts_off' }],
    [{ ok: false, reason: 'reply_window_expired', retryable: false }, { status: 'failed', retryable: false, reason: 'reply_window_expired' }],
    [{ ok: false, reason: 'Reconcile uncertain sends before sending another message', retryable: true }, { status: 'failed', retryable: true, reason: 'Reconcile uncertain sends before sending another message' }],
    [{ ok: false, existing: 'accepted', provider_id: SID }, { status: 'accepted', providerRef: SID }],
    [{ ok: false, existing: 'in_flight' }, { status: 'unknown', reason: 'in_flight' }],
    [new Error('db down'), { status: 'failed', retryable: true, reason: 'begin_unavailable' }],
  ]) {
    const t = twilio({ begin, respond: () => { throw new Error('must not send'); } });
    assert.deepEqual(await t.channel.send({ conversation: CONV, idempotencyKey: 'reply:e1', text: 'x' }), expected);
    assert.equal(t.fetches.length, 0);
  }
});

test('twilio: 21610 (unsubscribed) fails for good and records the opt-out; other answers map safely', async () => {
  let t = twilio({ respond: () => new Response(JSON.stringify({ code: 21610, message: 'unsubscribed' }), { status: 400 }) });
  assert.deepEqual(await t.channel.send({ conversation: CONV, idempotencyKey: 'k', text: 'x' }), { status: 'failed', retryable: false, reason: 'recipient_unsubscribed' });
  assert.equal(t.finishes()[0].p_error_code, '21610');
  assert.equal(t.finishes()[0].p_status, 'failed');

  t = twilio({ respond: () => new Response('{}', { status: 503 }) });
  assert.equal((await t.channel.send({ conversation: CONV, idempotencyKey: 'k', text: 'x' })).status, 'unknown', 'a 5xx may have been sent: never resent blindly');
  assert.equal(t.finishes()[0].p_status, 'unknown');

  t = twilio({ respond: () => { throw new Error('timeout'); } });
  assert.equal((await t.channel.send({ conversation: CONV, idempotencyKey: 'k', text: 'x' })).status, 'unknown');

  t = twilio({ respond: () => new Response(JSON.stringify({ sid: SID, account_sid: 'ACother', to: BEGUN.endpoint, from: BEGUN.sender }), { status: 201 }) });
  assert.equal((await t.channel.send({ conversation: CONV, idempotencyKey: 'k', text: 'x' })).status, 'unknown', 'a reply from another account is not trusted');
});

test('twilio: reconcile finds a sent text, waits, then closes one Twilio never had', async () => {
  const pending = { found: true, status: 'attempting', attempt_id: 'att-1', sender: BEGUN.sender, endpoint: BEGUN.endpoint, body: BEGUN.body, attempted_at: new Date(NOW.getTime() - 60_000).toISOString() };
  let t = twilio({ attempt: pending, list: () => new Response(JSON.stringify({ messages: [{ sid: SID, body: BEGUN.body, date_created: NOW.toUTCString() }] }), { status: 200 }) });
  assert.equal(await t.channel.reconcile({ conversation: CONV, idempotencyKey: 'k' }), 'accepted');
  assert.equal(t.finishes()[0].p_provider_id, SID);
  const listUrl = new URL(t.fetches[0].url);
  assert.equal(listUrl.searchParams.get('To'), BEGUN.endpoint);
  assert.equal(listUrl.searchParams.get('From'), BEGUN.sender);

  t = twilio({ attempt: pending });
  assert.equal(await t.channel.reconcile({ conversation: CONV, idempotencyKey: 'k' }), 'unknown', 'not listed yet: keep waiting');
  assert.equal(t.finishes().length, 0);

  const old = { ...pending, attempted_at: new Date(NOW.getTime() - RECONCILE_GIVE_UP_MS - 1000).toISOString() };
  t = twilio({ attempt: old });
  assert.equal(await t.channel.reconcile({ conversation: CONV, idempotencyKey: 'k' }), 'not_sent');
  assert.deepEqual(t.finishes()[0], { p_key: 'k', p_status: 'failed', p_provider_id: null, p_error_code: 'unconfirmed_not_found' });

  assert.equal(await twilio({ attempt: { found: false } }).channel.reconcile({ conversation: CONV, idempotencyKey: 'k' }), 'not_sent');
  assert.equal(await twilio({ attempt: { ...pending, status: 'delivered' } }).channel.reconcile({ conversation: CONV, idempotencyKey: 'k' }), 'accepted');
  t = twilio({ attempt: pending, list: () => new Response('{}', { status: 500 }) });
  assert.equal(await t.channel.reconcile({ conversation: CONV, idempotencyKey: 'k' }), 'unknown');
});

test('twilio: a closed "not sent" record is never sent again by the pipeline', async () => {
  // Reconcile says not_sent, the delivery goes back to prepared, begin refuses (already_failed): no second text.
  const h = harness([text('Hello there')], { adapter: twilio({ begin: { ok: false, reason: 'already_failed', retryable: false }, attempt: { found: true, status: 'failed' }, respond: () => { throw new Error('must not send'); } }).channel });
  const outcome = await h.turn('Hi');
  assert.equal(outcome.status, 'failed');
  const delivery = [...h.store.deliveries.values()][0];
  assert.equal(delivery.state, 'failed');
  assert.equal(await deliver(h.deps, delivery), 'failed');
});

test('twilio: opt-outs are per contact', () => {
  assert.equal(new TwilioSmsChannel({ rpc: async () => ({}), credential: async () => ({}), fetch }).suppressionKey(CONV), 'sms:thread-1');
});

// --- webhook hand-off never fails the webhook ----------------------------------------
test('inbound: hands a stored text to the bot, skips what it should, never throws', async () => {
  const run = async (rpcResult, accept = async () => ({ eventId: 'e1', duplicate: false })) => {
    const scheduled = [];
    const result = await forwardInboundSms({ rpc: async () => rpcResult, accept, schedule: (id) => scheduled.push(id), timeoutMs: 200 }, { locationId: 'loc-1', providerId: SID });
    return { result, scheduled };
  };
  let r = await run({ data: { conversation_id: 'conv-1', body: 'Hi', received_at: NOW.toISOString() }, error: null });
  assert.deepEqual(r, { result: 'forwarded', scheduled: ['e1'] });
  r = await run({ data: { conversation_id: 'conv-1', body: 'Hi' }, error: null }, async () => ({ eventId: 'e1', duplicate: true }));
  assert.deepEqual(r, { result: 'duplicate', scheduled: [] }, 'a Twilio resend is not processed twice');
  for (const reason of ['not_received', 'no_bot', 'not_enabled']) {
    assert.equal((await run({ data: { skipped: reason }, error: null })).result, `skipped:${reason}`);
  }
  assert.equal((await run({ data: null, error: new Error('db') })).result, 'error');
  assert.equal((await run({ data: { conversation_id: 'c', body: 'Hi' }, error: null }, async () => { throw new Error('store down'); })).result, 'error');
  assert.equal((await run({ data: { conversation_id: 'c', body: 'Hi' }, error: null }, () => new Promise(() => {}))).result, 'timeout');
  const thrown = await forwardInboundSms({ rpc: () => { throw new Error('sync throw'); }, accept: async () => ({}), schedule: () => {}, log: () => { throw new Error('log'); } }, { locationId: 'l', providerId: SID });
  assert.equal(thrown, 'error');
});

test('webhook: the callback only hands off newly stored inbound texts, behind AI_BOTS_ENABLED', () => {
  const src = fs.readFileSync(require.resolve('../lib/crm/messaging-callback.ts'), 'utf8');
  assert.match(src, /if\(!attempt && stored\?\.recorded===true && process\.env\.AI_BOTS_ENABLED==='true'\)/);
  const hook = src.slice(src.indexOf('AI Bots (off unless'), src.indexOf('// Inbound response cannot'));
  assert.match(hook, /try \{[\s\S]*forwardSmsToAiBot\(location,sid\);[\s\S]*\} catch/);
  assert.ok(src.indexOf('AI Bots (off unless') > src.indexOf("recordSystemDiagnostic(false,location,'provider'"), 'runs after the existing work');
});

// --- spend alert emails --------------------------------------------------------------
const ALERT = { id: 'a-1', kind: 'warning', scope: 'bot', period: 'day', limit_usd: 5, spent_usd: 4.1, on_cap: 'pause_handoff', bot_name: 'Front desk', location_name: 'Frisco', recipients: ['owner@example.com', 'admin@example.com'] };

test('alert emails: plain words, amounts and where to change it; no contact data', () => {
  const warn = alertEmailContent(ALERT);
  assert.match(warn.subject, /near its daily limit/);
  assert.match(warn.text, /\$4\.10 of the daily limit of \$5\.00/);
  assert.match(warn.text, /Usage tab/);
  const blocked = alertEmailContent({ ...ALERT, kind: 'blocked' });
  assert.match(blocked.subject, /paused/);
  assert.match(blocked.text, /stopped replying/);
  const over = alertEmailContent({ ...ALERT, kind: 'over_cap', on_cap: 'alert_only', scope: 'tenant', period: 'month' });
  assert.match(over.text, /alert only, so the bot keeps replying/);
  assert.match(over.text, /Your account's AI bots/);
  assert.equal(alertEmailContent({ ...ALERT, bot_name: '<b>x</b>' }).html.includes('<b>x</b>'), false, 'names are escaped');
});

test('alert emails: one email per recipient with a stable idempotency key; failures retry, none-to-send is skipped', async () => {
  const run = async (claimed, send) => {
    const finished = [];
    const summary = await sendSpendAlertEmails({
      rpc: async (fn, args) => {
        if (fn === 'crm_ai_claim_spend_alert_emails') return { data: claimed, error: null };
        finished.push(args);
        return { data: null, error: null };
      },
      send,
    });
    return { summary, finished };
  };
  const sent = [];
  let r = await run([ALERT], async (email) => { sent.push(email); return { ok: true }; });
  assert.deepEqual(r.summary, { sent: 1, retry: 0, skipped: 0 });
  assert.deepEqual(sent.map((e) => e.to), ALERT.recipients);
  assert.equal(sent[0].idempotencyKey, alertIdempotencyKey('a-1', 'OWNER@example.com'), 'the key ignores letter case');
  assert.notEqual(sent[0].idempotencyKey, sent[1].idempotencyKey);
  assert.deepEqual(r.finished, [{ p_alert: 'a-1', p_result: 'sent' }]);

  r = await run([ALERT], async (email) => ({ ok: email.to !== 'admin@example.com' }));
  assert.deepEqual(r.finished, [{ p_alert: 'a-1', p_result: 'retry' }]);
  r = await run([ALERT], async () => { throw new Error('network'); });
  assert.deepEqual(r.finished, [{ p_alert: 'a-1', p_result: 'retry' }]);
  r = await run([{ ...ALERT, recipients: [] }], async () => { throw new Error('must not send'); });
  assert.deepEqual(r.finished, [{ p_alert: 'a-1', p_result: 'skipped' }]);
});
