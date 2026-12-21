const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, f);

const Anthropic = require('@anthropic-ai/sdk').default;
const { ModelCatalog } = require('../lib/crm/ai-bots/catalog.ts');
const { createClaudeCaller, DEFAULT_TIMEOUT_MS } = require('../lib/crm/ai-bots/claude-client.ts');
const { costOf, normalizeUsage, estimateMaxCost, requestBytes } = require('../lib/crm/ai-bots/cost.ts');
const { MemoryLedger } = require('../lib/crm/ai-bots/ledger.ts');
const { MemorySpendGuard } = require('../lib/crm/ai-bots/spend.ts');
const { buildRequestParams } = require('../lib/crm/ai-bots/request-params.ts');
const { createAiBotsAnthropicClient, AiBotsConfigError } = require('../lib/crm/ai-bots/env.ts');
const { checkCatalogModels } = require('../lib/crm/ai-bots/health.ts');
const seed = require('../lib/crm/ai-bots/catalog-seed.json');

const catalog = ModelCatalog.fromRows(seed);
const SECRET_TEXT = 'Customer says: my kid Jamie, phone 555-0100';

let ids = 0;
const message = (content, stopReason = 'end_turn', usage = {}, extra = {}) => ({
  id: `msg_test_${++ids}`, type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content,
  stop_reason: stopReason, stop_sequence: null, stop_details: null,
  usage: { input_tokens: 120, output_tokens: 30, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null, ...usage },
  ...extra,
});
const thinking = { type: 'thinking', thinking: '', signature: 'sig-abc' };
const text = (value) => ({ type: 'text', text: value, citations: null });
const apiError = (status, headers = {}) => Anthropic.APIError.generate(status, { type: 'error', error: { type: 'x', message: 'provider detail' } }, 'provider detail', new Headers(headers));

function harness(responses, options = {}) {
  const calls = [];
  const logs = [];
  const sleeps = [];
  let clock = 1000;
  const client = {
    messages: {
      create: async (params, requestOptions) => {
        calls.push({ params: JSON.parse(JSON.stringify(params)), options: { ...requestOptions, signal: undefined } });
        const next = responses.shift();
        if (!next) throw new Error('unexpected extra call');
        if (next instanceof Error) throw next;
        return next;
      },
    },
  };
  const ledger = options.ledger ?? new MemoryLedger();
  const spend = options.spend ?? new MemorySpendGuard('10');
  const call = createClaudeCaller({
    client, catalog, ledger, spend,
    log: (event) => logs.push(event),
    sleep: async (ms) => { sleeps.push(ms); },
    now: () => (clock += 7),
  });
  return { call, calls, logs, sleeps, ledger, spend };
}

const baseCall = (over = {}) => ({
  model: 'claude-haiku-5-5',
  system: [{ type: 'text', text: 'You are a test bot.' }],
  messages: [{ role: 'user', content: SECRET_TEXT }],
  effort: 'low',
  thinking: 'adaptive',
  maxTokens: 200,
  context: { tenantId: 'tenant-1', locationId: 'location-1', botId: 'bot-1', botVersionId: 'v-1', conversationId: 'conv-1', purpose: 'reply', routeReason: 'rules:default' },
  ...over,
});

test('builds the request from the catalog and turns SDK retries off on every call', async () => {
  const h = harness([message([text('Hello!')])]);
  const result = await h.call(baseCall());
  assert.equal(result.kind, 'ok');
  assert.equal(h.calls.length, 1);
  const { params, options } = h.calls[0];
  assert.equal(params.model, 'claude-haiku-5-5');
  assert.equal(params.max_tokens, 200);
  assert.deepEqual(params.thinking, { type: 'adaptive' });
  assert.deepEqual(params.output_config, { effort: 'low' });
  for (const key of ['temperature', 'top_p', 'top_k']) assert.equal(key in params, false);
  assert.equal(options.maxRetries, 0);
  assert.equal(options.timeout, DEFAULT_TIMEOUT_MS);
});

test('parses by block type: a leading thinking block is kept for the tool loop but never read as the reply', async () => {
  const content = [thinking, text('Hi there'), text('How can I help?')];
  const h = harness([message(content)]);
  const result = await h.call(baseCall());
  assert.equal(result.kind, 'ok');
  assert.equal(result.text, 'Hi there\nHow can I help?');
  assert.deepEqual(result.assistantContent, content);
  assert.equal(result.assistantContent[0].type, 'thinking');
  assert.equal(result.truncated, false);
});

test('tool calls are returned with the full content to append', async () => {
  const use = { type: 'tool_use', id: 'toolu_1', name: 'escalate_to_human', input: { reason: 'refund' }, caller: { type: 'direct' } };
  const h = harness([message([thinking, use], 'tool_use')]);
  const result = await h.call(baseCall({ tools: [{ name: 'escalate_to_human', description: 'Hand off', input_schema: { type: 'object', properties: { reason: { type: 'string' } } } }] }));
  assert.equal(result.kind, 'ok');
  assert.equal(result.text, '');
  assert.deepEqual(result.toolUses, [use]);
  assert.equal(result.stopReason, 'tool_use');
});

test('max_tokens before any text: one retry with a higher limit, both responses in the ledger', async () => {
  const h = harness([
    message([thinking], 'max_tokens', { output_tokens: 200 }),
    message([thinking, text('Done.')], 'end_turn', { output_tokens: 260 }),
  ]);
  const result = await h.call(baseCall());
  assert.equal(result.kind, 'ok');
  assert.equal(result.text, 'Done.');
  assert.deepEqual(h.calls.map((c) => c.params.max_tokens), [200, 400]);
  assert.deepEqual(h.ledger.entries.map((e) => [e.attempt, e.purpose]), [[1, 'reply'], [2, 'max_tokens_retry']]);
  assert.ok(h.logs.some((e) => e.event === 'max_tokens_retry' && e.detail === '200->400'));
  assert.ok(!h.logs.some((e) => e.event === 'refusal'), 'not treated as a handoff');
});

test('max_tokens twice: truncated, no third call; explicit retry limit respected', async () => {
  const h = harness([message([thinking], 'max_tokens'), message([thinking], 'max_tokens')]);
  const result = await h.call(baseCall({ retryMaxTokens: 900 }));
  assert.equal(result.kind, 'truncated');
  assert.deepEqual(h.calls.map((c) => c.params.max_tokens), [200, 900]);
  assert.equal(h.ledger.entries.length, 2);
});

test('max_tokens with some text: returned as truncated text, no retry', async () => {
  const h = harness([message([thinking, text('We are open from 9 to')], 'max_tokens')]);
  const result = await h.call(baseCall());
  assert.equal(result.kind, 'ok');
  assert.equal(result.truncated, true);
  assert.deepEqual(result.toolUses, []);
  assert.equal(h.calls.length, 1);
});

test('refusal: no text returned, not retried, logged with its category, usage recorded', async () => {
  const h = harness([message([text('partial')], 'refusal', {}, { stop_details: { type: 'refusal', category: 'general_harms', explanation: null } })]);
  const result = await h.call(baseCall());
  assert.equal(result.kind, 'refusal');
  assert.equal(result.category, 'general_harms');
  assert.equal('text' in result, false);
  assert.equal(h.calls.length, 1);
  assert.equal(h.ledger.entries.length, 1);
  assert.ok(h.logs.some((e) => e.event === 'refusal' && e.category === 'general_harms'));
});

test('429 and 529: one retry after Retry-After; the rejected attempt is not charged', async () => {
  for (const status of [429, 529]) {
    const h = harness([apiError(status, { 'retry-after': '1' }), message([text('ok')])]);
    const result = await h.call(baseCall());
    assert.equal(result.kind, 'ok', `status ${status}`);
    assert.equal(h.calls.length, 2);
    assert.deepEqual(h.sleeps, [1000]);
    assert.equal(h.spend.spentUsd(), h.ledger.entries[0].costUsd, 'only the successful response is spent');
  }
});

test('429 twice, or a long Retry-After: give up without further calls', async () => {
  const twice = harness([apiError(429), apiError(429)]);
  const r1 = await twice.call(baseCall());
  assert.equal(r1.kind, 'error');
  assert.equal(r1.code, 'rate_limited');
  assert.equal(twice.calls.length, 2);
  const slow = harness([apiError(429, { 'retry-after': '30' })]);
  const r2 = await slow.call(baseCall());
  assert.equal(r2.code, 'rate_limited');
  assert.equal(slow.calls.length, 1);
  assert.deepEqual(slow.sleeps, []);
});

test('timeouts, dropped connections and 5xx are never retried, and stay charged at worst case', async () => {
  for (const [error, code] of [[new Anthropic.APIConnectionTimeoutError(), 'timeout'], [new Anthropic.APIConnectionError({ message: 'reset' }), 'connection'], [apiError(500), 'server'], [apiError(503), 'server']]) {
    const h = harness([error]);
    const call = baseCall();
    const result = await h.call(call);
    assert.equal(result.kind, 'error');
    assert.equal(result.code, code);
    assert.equal(result.billingUnconfirmed, true);
    assert.equal(h.calls.length, 1, `${code} must not be retried`);
    const params = buildRequestParams(catalog.get(call.model), call);
    const worst = estimateMaxCost(catalog.get(call.model), { requestBytes: requestBytes(params), maxTokens: call.maxTokens });
    assert.equal(h.spend.spentUsd(), worst.costUsd, `${code} charged at worst case`);
  }
});

test('auth, billing and missing-model errors use fixed messages, never provider text', async () => {
  const cases = [[401, 'authorization'], [403, 'permission'], [402, 'billing'], [404, 'model_unavailable'], [400, 'bad_request']];
  for (const [status, code] of cases) {
    const h = harness([apiError(status)]);
    const result = await h.call(baseCall());
    assert.equal(result.code, code);
    assert.equal(result.retryable, false);
    assert.ok(!result.message.includes('provider detail'));
    assert.equal(h.calls.length, 1);
  }
  const credit = Anthropic.APIError.generate(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } }, undefined, new Headers());
  assert.equal((await harness([credit]).call(baseCall())).code, 'billing');
});

test('invalid settings fail before any spend is reserved or any call is made', async () => {
  const spend = new MemorySpendGuard('10');
  const reserve = spend.reserve.bind(spend);
  let reserved = 0;
  spend.reserve = async (...args) => { reserved++; return reserve(...args); };
  const h = harness([], { spend });
  const tools = [{ name: 'escalate_to_human', description: 'Hand off', input_schema: { type: 'object', properties: {} } }];
  const bad = [
    baseCall({ model: 'claude-sonnet-5-5', tools, toolChoice: { type: 'any' } }),
    baseCall({ model: 'claude-sonnet-5-5', thinking: 'off', effort: 'max' }),
    baseCall({ messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: 'Sure, ' }] }),
    baseCall({ model: 'claude-opus-5-5' }),
    baseCall({ model: 'gpt-4o' }),
  ];
  for (const call of bad) {
    const result = await h.call(call);
    assert.equal(result.kind, 'error');
    assert.equal(result.code, 'config');
  }
  assert.equal(h.calls.length, 0);
  assert.equal(reserved, 0);
});

test('thinking off maps per model: between_tools for Sonnet, disabled for Haiku', async () => {
  const h = harness([message([text('a')]), message([text('b')])]);
  await h.call(baseCall({ model: 'claude-sonnet-5-5', thinking: 'off', effort: 'medium' }));
  await h.call(baseCall({ thinking: 'off', effort: 'low' }));
  assert.deepEqual(h.calls.map((c) => c.params.thinking), [{ type: 'between_tools' }, { type: 'disabled' }]);
});

test('spend cap blocks the call before it is sent', async () => {
  const h = harness([message([text('never')])], { spend: new MemorySpendGuard('0.00001') });
  const result = await h.call(baseCall());
  assert.equal(result.kind, 'error');
  assert.equal(result.code, 'spend_cap');
  assert.equal(h.calls.length, 0);
  assert.ok(h.logs.some((e) => e.event === 'spend_blocked'));
});

test('ledger rows carry real usage, cost and context; a ledger failure is flagged, not thrown', async () => {
  const usage = { input_tokens: 50, output_tokens: 40, cache_read_input_tokens: 900, cache_creation_input_tokens: 600, cache_creation: { ephemeral_5m_input_tokens: 600, ephemeral_1h_input_tokens: 0 } };
  const h = harness([message([text('ok')], 'end_turn', usage)]);
  const result = await h.call(baseCall());
  const [entry] = h.ledger.entries;
  assert.equal(entry.costUsd, costOf(catalog.get('claude-haiku-5-5'), normalizeUsage(usage)).costUsd);
  assert.equal(result.costUsd, entry.costUsd);
  assert.deepEqual([entry.tenantId, entry.botVersionId, entry.conversationId, entry.routeReason, entry.model, entry.stopReason],
    ['tenant-1', 'v-1', 'conv-1', 'rules:default', 'claude-haiku-5-5', 'end_turn']);
  assert.equal(entry.cacheReadTokens, 900);
  assert.equal(entry.outputTokens, 40);
  assert.equal(entry.latencyMs, 7);
  assert.match(entry.reservationId, /^memory-/);

  const failing = { record: async () => { throw new Error('db down'); } };
  const f = harness([message([text('ok')])], { ledger: failing });
  const flagged = await f.call(baseCall());
  assert.equal(flagged.kind, 'ok');
  assert.equal(flagged.usageRecorded, false);
  assert.ok(f.logs.some((e) => e.event === 'ledger_write_failed'));
});

test('logs and ledger rows never contain message text', async () => {
  const h = harness([apiError(429), message([thinking], 'max_tokens'), message([text('Reply with Jamie')])]);
  await h.call(baseCall());
  const dump = JSON.stringify([h.logs, h.ledger.entries]);
  assert.ok(!dump.includes('Jamie'));
  assert.ok(!dump.includes('555-0100'));
  assert.ok(!dump.includes('provider detail'));
});

test('client factory: dedicated key only, SDK retries off, base URL pinned, no key in errors', () => {
  const previous = process.env.ANTHROPIC_BASE_URL;
  process.env.ANTHROPIC_BASE_URL = 'https://example.invalid';
  try {
    const client = createAiBotsAnthropicClient({ AI_BOTS_ANTHROPIC_API_KEY: ' sk-ant-test-value ', ANTHROPIC_API_KEY: 'sk-ant-other' });
    assert.equal(client.maxRetries, 0);
    assert.equal(client.baseURL, 'https://api.anthropic.com');
    assert.equal(client.apiKey, 'sk-ant-test-value');
    assert.equal(client.timeout, DEFAULT_TIMEOUT_MS);
  } finally {
    if (previous === undefined) delete process.env.ANTHROPIC_BASE_URL; else process.env.ANTHROPIC_BASE_URL = previous;
  }
  assert.throws(() => createAiBotsAnthropicClient({ ANTHROPIC_API_KEY: 'sk-ant-other', CRM_ANTHROPIC_API_KEY: 'sk-ant-crm' }),
    (error) => error instanceof AiBotsConfigError && error.message === 'AI_BOTS_ANTHROPIC_API_KEY is not set');
});

test('model health check reports each catalog model without generating messages', async () => {
  const seen = [];
  const client = { models: { retrieve: async (id, _params, options) => {
    seen.push([id, options.maxRetries]);
    if (id === 'claude-sonnet-5-5') throw apiError(404);
    return { id, display_name: 'Claude Haiku 5.5' };
  } } };
  const health = await checkCatalogModels(client, catalog);
  assert.deepEqual(health, [
    { model: 'claude-haiku-5-5', available: true, displayName: 'Claude Haiku 5.5' },
    { model: 'claude-sonnet-5-5', available: false, code: 'model_unavailable', status: 404 },
  ]);
  assert.deepEqual(seen, [['claude-haiku-5-5', 0], ['claude-sonnet-5-5', 0]]);
});
