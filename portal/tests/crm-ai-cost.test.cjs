const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, f);

const { ModelCatalog } = require('../lib/crm/ai-bots/catalog.ts');
const { costOf, estimateMaxCost, normalizeUsage, requestBytes, PROMPT_OVERHEAD_TOKENS } = require('../lib/crm/ai-bots/cost.ts');
const { MemorySpendGuard, usdUnits, unitsToUsd } = require('../lib/crm/ai-bots/spend.ts');
const seed = require('../lib/crm/ai-bots/catalog-seed.json');

const catalog = ModelCatalog.fromRows(seed);
const haiku = catalog.get('claude-haiku-5-5');
const sonnet = catalog.get('claude-sonnet-5-5');
const usage = (over = {}) => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, ...over });
const ctx = { tenantId: 't', locationId: 'l', purpose: 'reply' };

test('Haiku cost uses every token class at base rates', () => {
  // 1000*0.10 + 2000*0.50 + 10000*0.01 + 4000*0.125 + 1000*0.20 = 1900 micro-dollars
  const cost = costOf(haiku, usage({ inputTokens: 1000, outputTokens: 2000, cacheReadTokens: 10000, cacheWrite5mTokens: 4000, cacheWrite1hTokens: 1000 }));
  assert.equal(cost.costUsd, '0.00190000');
  assert.equal(cost.tier, 'base');
  assert.equal(cost.promptTokens, 16000);
  assert.deepEqual(cost.rates, haiku.prices.base);
});

test('Sonnet cost', () => {
  assert.equal(costOf(sonnet, usage({ inputTokens: 3, outputTokens: 7 })).costUsd, '0.00007600');
  // Sonnet has no long-context tier: 200k prompt tokens stay at base rates.
  const big = costOf(sonnet, usage({ inputTokens: 200000, outputTokens: 1000 }));
  assert.equal(big.tier, 'base');
  assert.equal(big.costUsd, '0.41000000');
});

test('Haiku long-prompt tier starts above 100,000 prompt tokens and reprices every token, output included', () => {
  const at = costOf(haiku, usage({ inputTokens: 90000, cacheReadTokens: 10000, outputTokens: 10 }));
  assert.equal(at.tier, 'base');
  assert.equal(at.costUsd, '0.00910500'); // 90000*0.1 + 10000*0.01 + 10*0.5
  const over = costOf(haiku, usage({ inputTokens: 90001, cacheReadTokens: 10000, outputTokens: 10 }));
  assert.equal(over.tier, 'long_context');
  assert.equal(over.costUsd, '0.04552550'); // 90001*0.5 + 10000*0.05 + 10*2.5
  assert.deepEqual(over.rates, haiku.prices.long_context.rates);
});

test('rounding is half-up at 8 decimals and exact (no float drift)', () => {
  assert.equal(costOf(haiku, usage({ cacheReadTokens: 1 })).costUsd, '0.00000001');
  assert.equal(costOf(haiku, usage({ cacheWrite5mTokens: 1 })).costUsd, '0.00000013'); // 0.125e-6 -> 0.0000001250 -> up
  assert.equal(costOf(haiku, usage({ inputTokens: 3 })).costUsd, '0.00000030');
  let sum = 0n;
  for (let i = 0; i < 1000; i++) sum += usdUnits(costOf(haiku, usage({ inputTokens: 10, outputTokens: 10 })).costUsd);
  assert.equal(unitsToUsd(sum), '0.00600000');
});

test('normalizeUsage reads the API usage, including the cache-write split', () => {
  assert.deepEqual(normalizeUsage({ input_tokens: 5, output_tokens: 9, cache_read_input_tokens: null, cache_creation_input_tokens: null, cache_creation: null }),
    usage({ inputTokens: 5, outputTokens: 9 }));
  assert.deepEqual(normalizeUsage({ input_tokens: 5, output_tokens: 9, cache_read_input_tokens: 3, cache_creation_input_tokens: 700, cache_creation: null }),
    usage({ inputTokens: 5, outputTokens: 9, cacheReadTokens: 3, cacheWrite5mTokens: 700 }));
  assert.deepEqual(normalizeUsage({ input_tokens: 5, output_tokens: 9, cache_creation_input_tokens: 700, cache_creation: { ephemeral_5m_input_tokens: 200, ephemeral_1h_input_tokens: 500 } }),
    usage({ inputTokens: 5, outputTokens: 9, cacheWrite5mTokens: 200, cacheWrite1hTokens: 500 }));
  assert.throws(() => normalizeUsage({ input_tokens: -1, output_tokens: 0 }), RangeError);
  assert.throws(() => normalizeUsage({ input_tokens: 1.5, output_tokens: 0 }), RangeError);
});

test('requestBytes counts UTF-8 bytes, so emoji and accents cannot undercount', () => {
  assert.equal(requestBytes('a'), 3); // "a" with JSON quotes
  assert.equal(requestBytes('é'), 4);
  assert.equal(requestBytes('⚾'), 5);
  assert.equal(requestBytes('😀'), 6);
});

test('worst-case estimate is never below the real cost of a call within its bounds', () => {
  let seedValue = 42;
  const random = () => { seedValue = (seedValue * 1103515245 + 12345) % 2147483648; return seedValue / 2147483648; };
  for (const model of [haiku, sonnet]) {
    for (let i = 0; i < 2000; i++) {
      const bytes = Math.floor(random() * 300000);
      const maxTokens = 1 + Math.floor(random() * 20000);
      const estimate = estimateMaxCost(model, { requestBytes: bytes, maxTokens });
      // Any split of at most bytes + overhead prompt tokens across the token classes.
      let left = bytes + PROMPT_OVERHEAD_TOKENS;
      const take = () => { const n = Math.floor(random() * (left + 1)); left -= n; return n; };
      const actual = costOf(model, usage({ cacheWrite1hTokens: take(), cacheWrite5mTokens: take(), inputTokens: take(), cacheReadTokens: take(), outputTokens: Math.floor(random() * (maxTokens + 1)) }));
      assert.ok(usdUnits(estimate.costUsd) >= usdUnits(actual.costUsd), `${model.model_id} estimate ${estimate.costUsd} < actual ${actual.costUsd}`);
    }
  }
});

test('estimate switches to the long-prompt tier when the bound could exceed it', () => {
  assert.equal(estimateMaxCost(haiku, { requestBytes: 1000, maxTokens: 100 }).tier, 'base');
  assert.equal(estimateMaxCost(haiku, { requestBytes: 100000, maxTokens: 100 }).tier, 'long_context');
  assert.throws(() => estimateMaxCost(haiku, { requestBytes: 10, maxTokens: 0 }), RangeError);
});

test('memory spend guard: hard cap, single 80% warning, idempotent settle', async () => {
  const guard = new MemorySpendGuard('1.00');
  const a = await guard.reserve(ctx, '0.50000000');
  assert.equal(a.ok, true);
  assert.deepEqual(a.warnings, []);
  const b = await guard.reserve(ctx, '0.40000000');
  assert.equal(b.ok, true);
  assert.equal(b.warnings.length, 1);
  const blocked = await guard.reserve(ctx, '0.20000000');
  assert.equal(blocked.ok, false);
  assert.match(blocked.reason, /cap/);
  await guard.settle(a.reservationId, '0.10000000');
  await guard.settle(a.reservationId, '0.10000000');
  assert.equal(guard.spentUsd(), '0.10000000');
  const c = await guard.reserve(ctx, '0.20000000');
  assert.equal(c.ok, true);
  assert.deepEqual(c.warnings, []);
  assert.throws(() => usdUnits('-1'), RangeError);
  assert.throws(() => usdUnits('0.000000001'), RangeError);
});
