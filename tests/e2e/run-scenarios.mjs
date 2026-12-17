#!/usr/bin/env node
/**
 * Ballpark E2E Scenario Runner
 *
 * Usage:
 *   npm run test:e2e
 *   npm run test:e2e -- --suite=crm,auth
 *   npm run test:e2e -- --id=CRM-01,CRM-06
 *   npm run test:e2e -- --base=http://127.0.0.1:5100
 *   npm run test:e2e -- --list
 */
import { E2EHarness, writeReports } from './harness.mjs';
import { assertSafeRegressionEnvironment } from '../regression/env-guard.mjs';
import { authScenarios } from './suites/auth.mjs';
import { homeScenarios } from './suites/home.mjs';
import { crmScenarios } from './suites/crm.mjs';
import { membersBillingScenarios } from './suites/members-billing.mjs';
import { opsScenarios } from './suites/scheduling-ops.mjs';
import { coachScenarios } from './suites/coach.mjs';

const ALL_SCENARIOS = [
  ...authScenarios,
  ...homeScenarios,
  ...crmScenarios,
  ...membersBillingScenarios,
  ...opsScenarios,
  ...coachScenarios,
];

function parseArgs(argv) {
  const opts = {
    baseUrl: process.env.E2E_BASE_URL || 'http://127.0.0.1:5000',
    suites: null,
    ids: null,
    list: false,
  };
  for (const arg of argv) {
    if (arg === '--list') opts.list = true;
    else if (arg.startsWith('--base=')) opts.baseUrl = arg.slice('--base='.length);
    else if (arg.startsWith('--suite=')) opts.suites = arg.slice('--suite='.length).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    else if (arg.startsWith('--id=')) opts.ids = arg.slice('--id='.length).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.list) {
    console.log('\nRegistered Ballpark E2E Scenarios:\n');
    for (const s of ALL_SCENARIOS) {
      console.log(`  ${s.id.padEnd(10)} [${s.suite.padEnd(7)}] (${s.role.padEnd(5)}) ${s.title}`);
    }
    console.log(`\nTotal: ${ALL_SCENARIOS.length} scenarios. Full passing criteria: tests/e2e/SCENARIOS.md\n`);
    return;
  }

  let selected = ALL_SCENARIOS;
  if (opts.suites) {
    selected = selected.filter((s) => opts.suites.includes(s.suite.toLowerCase()));
  }
  if (opts.ids) {
    selected = selected.filter((s) => opts.ids.includes(s.id.toUpperCase()));
  }
  if (selected.length === 0) {
    console.error('No matching scenarios found. Run with --list to see available IDs and suites.');
    process.exit(1);
  }

  assertSafeRegressionEnvironment(process.env, { baseUrl: opts.baseUrl });
  const harness = new E2EHarness({ baseUrl: opts.baseUrl });
  const startedAt = Date.now();
  const results = [];

  console.log(`\nRunning ${selected.length} E2E scenario(s) against ${opts.baseUrl}...\n`);

  try {
    await harness.init();

    for (const scenario of selected) {
      const t0 = Date.now();
      let passed = false;
      let detail = '';
      let error = null;
      let screenshot = null;

      try {
        detail = (await scenario.run(harness)) || 'OK';
        passed = true;
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
        // Attempt screenshot from the most recent open page if available
        const lastCtx = harness.contexts[harness.contexts.length - 1];
        const lastPage = lastCtx?.pages?.()?.[0];
        screenshot = await harness.captureFailure(scenario.id, lastPage);
      }

      const durationMs = Date.now() - t0;
      const badge = passed ? 'PASS' : 'FAIL';
      console.log(`  [${badge}] ${scenario.id.padEnd(9)} ${scenario.title} (${durationMs}ms)`);
      if (passed && detail) console.log(`         ${detail}`);
      if (!passed) {
        console.log(`         ERROR: ${error}`);
        if (screenshot) console.log(`         Screenshot: ${screenshot}`);
      }

      results.push({
        id: scenario.id,
        suite: scenario.suite,
        title: scenario.title,
        role: scenario.role,
        passed,
        durationMs,
        detail,
        error,
        screenshot,
      });
    }
  } finally {
    await harness.teardown();
  }

  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;
  const report = {
    baseUrl: opts.baseUrl,
    total: results.length,
    passed: passedCount,
    failed: failedCount,
    durationMs: Date.now() - startedAt,
    finishedAt: new Date().toISOString(),
    results,
  };

  const { jsonPath, mdPath } = writeReports(report);
  console.log(`\nSummary: ${passedCount}/${results.length} passed, ${failedCount} failed (${report.durationMs}ms)`);
  console.log(`Reports: ${mdPath} | ${jsonPath}\n`);

  if (failedCount > 0) process.exit(1);
}

main().catch((err) => {
  console.error('E2E runner fatal error:', err);
  process.exit(1);
});
