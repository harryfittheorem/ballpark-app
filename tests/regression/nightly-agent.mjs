#!/usr/bin/env node
/**
 * Nightly test agent.
 * Reads the catalog, runs the safety guard, runs automated rows P0 then P1
 * then P2, writes HTML and JSON reports with labeled screenshots, lists
 * manual and gap rows as not run, and writes a draft summary of failed ids.
 * Does not merge, deploy, or touch production data.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadCatalog } from './catalog.mjs';
import { SCREENSHOT_DIR, scenarioIdFromTitle, scenarioIdsFromTitle } from './screenshots.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const output = path.join(root, 'generated-artifacts/regression');
const reportDir = path.join(output, 'agent-report');

function run(command, args, extraEnv = {}) {
  return spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
  });
}

function readJson(file) {
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function collectPlaywrightResults(report) {
  const rows = [];
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const last = test.results?.[test.results.length - 1] ?? {};
        const ids = scenarioIdsFromTitle(spec.title);
        rows.push({
          title: spec.title,
          id: ids[0] ?? scenarioIdFromTitle(spec.title),
          ids,
          status: last.status ?? test.status ?? 'unknown',
          error: last.error?.message ?? null,
        });
      }
    }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report?.suites ?? []) walk(suite);
  return rows;
}

function screenshotIndex() {
  if (!fs.existsSync(SCREENSHOT_DIR)) return [];
  return fs.readdirSync(SCREENSHOT_DIR)
    .filter((name) => name.endsWith('.png'))
    .sort()
    .map((name) => {
      const [id, result, ...state] = name.replace(/\.png$/, '').split('__');
      return { file: name, id, result, state: state.join('__') };
    });
}

function htmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function writeReports({ catalog, results, shots, mobile }) {
  fs.mkdirSync(reportDir, { recursive: true });
  const automated = catalog.filter((row) => row.status === 'automated');
  const ranIds = new Set(results.flatMap((row) => (row.ids?.length ? row.ids : [row.id]).filter(Boolean)));
  const notRun = catalog.filter((row) => !ranIds.has(row.id));
  const failed = results.filter((row) => row.status === 'failed' || row.status === 'timedOut');
  const summary = {
    generated_at: new Date().toISOString(),
    location_id: process.env.REGRESSION_LOCATION_ID || 'a1180001-0000-0000-0000-000000000002',
    counts: {
      automated: automated.length,
      manual: catalog.filter((row) => row.status === 'manual').length,
      gap: catalog.filter((row) => row.status === 'gap').length,
      passed: results.filter((row) => row.status === 'passed').length,
      failed: failed.length,
      skipped: results.filter((row) => row.status === 'skipped').length,
    },
    results,
    not_run: notRun.map((row) => ({
      id: row.id,
      status: row.status,
      expected: row.expected,
      reason: row.status === 'automated' && String(row.test ?? '').startsWith('tests/e2e/') && !row.regression_spec
        ? 'Automated in tests/e2e. This regression-e2e job did not execute that suite.'
        : (row.notes || row.status),
    })),
    screenshots: shots,
    mobile,
    failed_ids: [...new Set(failed.map((row) => row.id).filter(Boolean))],
  };
  fs.writeFileSync(path.join(reportDir, 'agent-report.json'), `${JSON.stringify(summary, null, 2)}\n`);

  const shotHtml = shots.map((shot) => (
    `<figure><img src="../screenshots/${htmlEscape(shot.file)}" alt="${htmlEscape(shot.id)} ${htmlEscape(shot.result)} ${htmlEscape(shot.state)}"><figcaption>${htmlEscape(shot.id)} · ${htmlEscape(shot.result)} · ${htmlEscape(shot.state)}</figcaption></figure>`
  )).join('\n');
  const resultRows = results.map((row) => (
    `<tr><td>${htmlEscape((row.ids?.length ? row.ids : [row.id]).filter(Boolean).join(', '))}</td><td>${htmlEscape(row.title)}</td><td>${htmlEscape(row.status)}</td><td>${htmlEscape(row.error ?? '')}</td></tr>`
  )).join('\n');
  const notRunRows = summary.not_run.map((row) => (
    `<tr><td>${htmlEscape(row.id)}</td><td>${htmlEscape(row.status)}</td><td>${htmlEscape(row.expected)}</td></tr>`
  )).join('\n');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Clubhouse regression agent report</title>
<style>
body{font-family:sans-serif;margin:24px;color:#1a1a1a}
table{border-collapse:collapse;width:100%;margin:16px 0}
td,th{border:1px solid #ccc;padding:6px 8px;text-align:left;vertical-align:top}
img{max-width:420px;border:1px solid #ddd}
figure{display:inline-block;margin:8px}
.failed{color:#9b1c1c}.passed{color:#276749}
</style></head><body>
<h1>Clubhouse regression agent report</h1>
<p>Location id: ${htmlEscape(summary.location_id)}. Default is Frisco Academy.</p>
<p>Passed ${summary.counts.passed}, failed ${summary.counts.failed}, skipped ${summary.counts.skipped}. Automated catalog rows: ${summary.counts.automated}. Manual: ${summary.counts.manual}. Gap: ${summary.counts.gap}.</p>
<h2>Executed tests</h2>
<table><thead><tr><th>Id</th><th>Title</th><th>Result</th><th>Error</th></tr></thead><tbody>${resultRows}</tbody></table>
<h2>Catalog rows not executed by this job</h2>
<table><thead><tr><th>Id</th><th>Status</th><th>Expected</th></tr></thead><tbody>${notRunRows}</tbody></table>
<h2>Screenshots</h2>
${shotHtml || '<p>No screenshots were captured.</p>'}
</body></html>`;
  fs.writeFileSync(path.join(reportDir, 'index.html'), html);

  const draft = [
    '# Draft regression summary',
    '',
    'This draft lists failed scenario ids. It does not merge, deploy, or change production data.',
    '',
    failed.length ? failed.map((row) => `- ${row.id ?? 'UNLABELED'}: ${row.title}`).join('\n') : '- No failed ids.',
    '',
    '## Not run',
    '',
    ...notRun.map((row) => `- ${row.id} (${row.status}): ${String(row.expected).replace(/\n/g, ' ')}`),
    '',
  ].join('\n');
  fs.writeFileSync(path.join(reportDir, 'DRAFT-SUMMARY.md'), draft);
  return summary;
}

function grepForPriority(catalog, priority) {
  const ids = catalog.filter((row) => row.status === 'automated' && row.priority === priority).map((row) => row.id);
  return ids.length ? ids.join('|') : null;
}

const catalog = loadCatalog();
fs.mkdirSync(output, { recursive: true });
const reportOnly = process.argv.includes('--report-only') || process.env.REGRESSION_REPORT_ONLY === '1';

let suiteStatus = 0;
if (!reportOnly) {
  const guard = run(process.execPath, [path.join(here, 'preflight.mjs')]);
  if (guard.status !== 0) process.exit(guard.status ?? 1);

  const playwright = path.join(root, 'node_modules/@playwright/test/cli.js');
  for (const priority of ['P0', 'P1', 'P2']) {
    const grep = grepForPriority(catalog, priority);
    if (!grep) continue;
    const result = run(process.execPath, [
      playwright,
      'test',
      '--config',
      path.join(here, 'playwright.config.mjs'),
      '--grep',
      grep,
    ]);
    if (result.status) suiteStatus = result.status;
  }
  const remaining = run(process.execPath, [
    playwright,
    'test',
    '--config',
    path.join(here, 'playwright.config.mjs'),
    '--grep-invert',
    catalog.filter((row) => row.status === 'automated').map((row) => row.id).join('|') || 'NO_AUTOMATED_IDS',
  ]);
  if (remaining.status) suiteStatus = remaining.status ?? 1;

  const mobile = run(process.execPath, [path.join(here, 'mobile/run.mjs')]);
  if (mobile.status) suiteStatus = mobile.status ?? 1;
}

const results = collectPlaywrightResults(readJson(path.join(output, 'results.json')));
const mobileReport = readJson(path.join(output, 'mobile-results.json'));
const mobileResults = collectPlaywrightResults(mobileReport);
const summary = writeReports({
  catalog,
  results: [...results, ...mobileResults],
  shots: screenshotIndex(),
  mobile: mobileReport,
});

console.log(`Nightly agent report: ${path.join(reportDir, 'index.html')}`);
console.log(`Failed ids: ${summary.failed_ids.join(', ') || 'none'}`);
process.exit(reportOnly ? 0 : suiteStatus);
