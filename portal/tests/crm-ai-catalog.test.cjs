const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, f);

const { ModelCatalog, parseCatalogRows, CatalogError } = require('../lib/crm/ai-bots/catalog.ts');
const { buildRequestParams, RequestConfigError } = require('../lib/crm/ai-bots/request-params.ts');
const seed = require('../lib/crm/ai-bots/catalog-seed.json');

const SQL = path.join(__dirname, '../../supabase/pending/ai-bots/20261217000000_crm_ai_bots_foundation.sql');
const catalog = ModelCatalog.fromRows(seed);
const haiku = catalog.get('claude-haiku-5-5');
const sonnet = catalog.get('claude-sonnet-5-5');
const clone = (value) => JSON.parse(JSON.stringify(value));
const request = (over = {}) => ({
  system: [{ type: 'text', text: 'You are a test bot.' }],
  messages: [{ role: 'user', content: 'Hi' }],
  effort: 'low',
  thinking: 'adaptive',
  maxTokens: 300,
  ...over,
});
const tool = { name: 'escalate_to_human', description: 'Hand off', input_schema: { type: 'object', properties: {} } };

test('seed catalog parses: Haiku 5.5 and Sonnet 5.5 in display order', () => {
  assert.deepEqual(catalog.list().map((m) => m.model_id), ['claude-haiku-5-5', 'claude-sonnet-5-5']);
  assert.equal(haiku.capabilities.thinking_off, 'disabled');
  assert.equal(sonnet.capabilities.thinking_off, 'between_tools');
  assert.equal(haiku.capabilities.default_effort, 'medium');
  assert.equal(sonnet.capabilities.default_effort, 'high');
  assert.equal(haiku.capabilities.forced_tool_choice, true);
  assert.equal(sonnet.capabilities.forced_tool_choice, false);
  assert.equal(haiku.prices.long_context.over_prompt_tokens, 100000);
});

test('Sonnet 4.6 is seeded inactive with its verified prices, ready to switch on as data', () => {
  const row = seed.find((m) => m.model_id === 'claude-sonnet-4-6');
  assert.ok(row);
  assert.equal(row.active, false);
  assert.throws(() => catalog.get('claude-sonnet-4-6'), /not active/);
  assert.deepEqual(row.prices.base, { input: 3, output: 15, cache_write_5m: 3.75, cache_write_1h: 6, cache_read: 0.3 });
  assert.equal(row.prices.long_context, null);
  assert.deepEqual(row.capabilities.efforts, ['low', 'medium', 'high', 'max']);
  assert.equal(row.capabilities.thinking_off, 'disabled');
  // Switching it on is a data change: the same row, active, builds a valid request.
  const on = ModelCatalog.fromRows(seed.map((m) => (m.model_id === 'claude-sonnet-4-6' ? { ...m, active: true } : m)));
  const params = buildRequestParams(on.get('claude-sonnet-4-6'), request({ thinking: 'off', effort: 'max' }));
  assert.deepEqual(params.thinking, { type: 'disabled' });
  assert.throws(() => buildRequestParams(on.get('claude-sonnet-4-6'), request({ effort: 'xhigh' })), RequestConfigError);
});

test('the SQL seed block equals catalog-seed.json', () => {
  const sql = fs.readFileSync(SQL, 'utf8');
  const block = /-- CATALOG_SEED_BEGIN\s*\$catalog\$([\s\S]*?)\$catalog\$\s*-- CATALOG_SEED_END/.exec(sql);
  assert.ok(block, 'seed markers present');
  assert.deepEqual(JSON.parse(block[1]), seed);
});

test('catalog rejects bad rows with a clear reason', () => {
  const bad = (mutate, pattern) => {
    const rows = clone(seed);
    mutate(rows);
    assert.throws(() => parseCatalogRows(rows), (error) => error instanceof CatalogError && pattern.test(error.message));
  };
  bad((rows) => { rows[0].model_id = 'gpt-4o'; }, /Anthropic Claude/);
  bad((rows) => { rows[1].model_id = rows[0].model_id; }, /twice/);
  bad((rows) => { rows[0].capabilities.default_effort = 'xhigh'; rows[0].capabilities.efforts = ['low']; rows[0].capabilities.thinking_off_efforts = ['low']; }, /default_effort/);
  bad((rows) => { rows[0].capabilities.thinking_off = null; }, /thinking_off_efforts/);
  bad((rows) => { rows[0].prices.base.input = 0.0000001; }, /6 decimal/);
  bad((rows) => { rows[0].prices.currency = 'EUR'; }, /prices\.currency/);
  bad((rows) => { rows[0].capabilities.temperature = 1; }, /capabilities/);
});

test('unknown and inactive models are refused, never substituted', () => {
  assert.throws(() => catalog.get('claude-opus-5-5'), /not in the catalog/);
  const rows = clone(seed);
  rows[1].active = false;
  const partial = ModelCatalog.fromRows(rows);
  assert.deepEqual(partial.list().map((m) => m.model_id), ['claude-haiku-5-5']);
  assert.throws(() => partial.get('claude-sonnet-5-5'), /not active/);
});

test('no request ever carries temperature, top_p or top_k', () => {
  for (const model of catalog.list()) {
    for (const effort of model.capabilities.efforts) {
      for (const thinking of ['adaptive', 'off']) {
        if (thinking === 'off' && !model.capabilities.thinking_off_efforts.includes(effort)) continue;
        const params = buildRequestParams(model, request({ effort, thinking }));
        for (const key of ['temperature', 'top_p', 'top_k']) assert.equal(key in params, false, `${model.model_id} ${effort} ${thinking} ${key}`);
        assert.deepEqual(params.output_config, { effort });
      }
    }
  }
});

test('thinking off follows the catalog: between_tools on Sonnet, disabled on Haiku, high effort at most', () => {
  assert.deepEqual(buildRequestParams(sonnet, request({ thinking: 'off', effort: 'medium' })).thinking, { type: 'between_tools' });
  assert.deepEqual(buildRequestParams(haiku, request({ thinking: 'off', effort: 'low' })).thinking, { type: 'disabled' });
  assert.deepEqual(buildRequestParams(haiku, request()).thinking, { type: 'adaptive' });
  assert.throws(() => buildRequestParams(sonnet, request({ thinking: 'off', effort: 'xhigh' })), RequestConfigError);
  assert.throws(() => buildRequestParams(haiku, request({ thinking: 'off', effort: 'max' })), RequestConfigError);
});

test('forced tool choice only where the catalog allows it', () => {
  const tools = [tool];
  assert.throws(() => buildRequestParams(sonnet, request({ tools, toolChoice: { type: 'any' } })), /forced tool choice/);
  assert.throws(() => buildRequestParams(sonnet, request({ tools, toolChoice: { type: 'tool', name: 'escalate_to_human' } })), /forced tool choice/);
  assert.deepEqual(buildRequestParams(haiku, request({ tools, toolChoice: { type: 'any' } })).tool_choice, { type: 'any' });
  assert.throws(() => buildRequestParams(haiku, request({ tools, toolChoice: { type: 'tool', name: 'book' } })), /not in the request/);
  assert.deepEqual(buildRequestParams(sonnet, request({ tools })).tool_choice, { type: 'auto' });
  assert.equal('tool_choice' in buildRequestParams(sonnet, request()), false);
});

test('requests must start and end with a user turn (no prefill) and respect max tokens', () => {
  assert.throws(() => buildRequestParams(haiku, request({ messages: [] })), /at least one/);
  assert.throws(() => buildRequestParams(haiku, request({ messages: [{ role: 'assistant', content: 'Hi' }, { role: 'user', content: 'x' }] })), /first message/);
  assert.throws(() => buildRequestParams(haiku, request({ messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: 'Sure' }] })), /prefill/);
  assert.throws(() => buildRequestParams(haiku, request({ maxTokens: 128001 })), /max tokens/);
  assert.throws(() => buildRequestParams(haiku, request({ maxTokens: 0 })), /max tokens/);
  assert.throws(() => buildRequestParams(haiku, request({ effort: 'extreme' })), /effort/);
});
