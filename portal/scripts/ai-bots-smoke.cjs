#!/usr/bin/env node
// AI Bots smoke test: one real, trivial call to each catalog model.
//
// 1. Checks GET /v1/models/{id} for every catalog model (no messages, no cost).
// 2. Calls only the models the account can use, through the same wrapper the
//    bots use, with a hard in-memory spend cap of $0.05 for the whole run.
// 3. Prints stop reason, the short reply, tokens and cost. Never prints the key.
//
// Needs AI_BOTS_ANTHROPIC_API_KEY (and optionally AI_BOTS_ANTHROPIC_WORKSPACE_ID)
// in the environment. Usage rows stay in memory: the crm_ai_usage table is not
// in the shared database until the schema is approved.
//
//   cd portal && npm run ai-bots:smoke
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, f);

const { ModelCatalog } = require('../lib/crm/ai-bots/catalog.ts');
const { createClaudeCaller } = require('../lib/crm/ai-bots/claude-client.ts');
const { MemoryLedger } = require('../lib/crm/ai-bots/ledger.ts');
const { MemorySpendGuard } = require('../lib/crm/ai-bots/spend.ts');
const { createAiBotsAnthropicClient, aiBotsAnthropicConfigured, AI_BOTS_KEY_ENV } = require('../lib/crm/ai-bots/env.ts');
const { checkCatalogModels } = require('../lib/crm/ai-bots/health.ts');
const seed = require('../lib/crm/ai-bots/catalog-seed.json');

const RUN_CAP_USD = '0.05';

async function main() {
  if (!aiBotsAnthropicConfigured()) {
    console.error(`${AI_BOTS_KEY_ENV} is not set. Add it to the environment (Replit: Tools > Secrets) and run again.`);
    process.exitCode = 2;
    return;
  }
  const catalog = ModelCatalog.fromRows(seed);
  const client = createAiBotsAnthropicClient();

  console.log('Model availability (GET /v1/models):');
  const health = await checkCatalogModels(client, catalog);
  for (const h of health) {
    console.log(h.available ? `  ${h.model}: available (${h.displayName})` : `  ${h.model}: NOT available (${h.code}${h.status ? `, HTTP ${h.status}` : ''})`);
  }

  const ledger = new MemoryLedger();
  const spend = new MemorySpendGuard(RUN_CAP_USD);
  const callClaude = createClaudeCaller({ client, catalog, ledger, spend, log: () => {} });

  let failures = health.filter((h) => !h.available).length;
  for (const h of health.filter((x) => x.available)) {
    const result = await callClaude({
      model: h.model,
      system: [{ type: 'text', text: 'You are a connectivity check. Reply with one short friendly word.' }],
      messages: [{ role: 'user', content: 'Say hello.' }],
      effort: 'low',
      thinking: 'adaptive',
      maxTokens: 256,
      context: { tenantId: null, locationId: null, purpose: 'smoke', routeReason: 'smoke' },
    });
    const tokens = result.usage.map((u) => `in ${u.inputTokens + u.cacheReadTokens + u.cacheWrite5mTokens + u.cacheWrite1hTokens} / out ${u.outputTokens}`).join(', ');
    if (result.kind === 'ok') {
      console.log(`  ${h.model}: ok, stop ${result.stopReason}, reply "${result.text.slice(0, 60)}", ${tokens}, $${result.costUsd}`);
    } else {
      failures++;
      const why = result.kind === 'error' ? `${result.code}: ${result.message}` : result.kind;
      console.log(`  ${h.model}: FAILED (${why}) ${tokens}`);
    }
  }
  console.log(`Total recorded cost: $${spend.spentUsd()} (run cap $${RUN_CAP_USD}). Ledger rows: ${ledger.entries.length}.`);
  if (failures) process.exitCode = 1;
}

main().catch((error) => {
  // The SDK never puts the key in error messages; print only the message.
  console.error('Smoke test failed:', error && error.message ? error.message : 'unknown error');
  process.exitCode = 1;
});
