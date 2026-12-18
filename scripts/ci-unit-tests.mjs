#!/usr/bin/env node
/**
 * Node test suites for CI.
 *
 * Runs the root node:test files and the portal tests. Two CRM ledger files
 * throw on import unless a rehearsal profile is set, so they are not part of
 * this command. Pre-existing failures, if any, are named in KNOWN_FAILURES
 * and reported without turning the job red.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_PATH = path.join(root, 'tests/regression/known-unit-failures.txt');

/**
 * TODO: these files are real tests, but loading them without their rehearsal
 * profile throws before any test runs, and the two profiles cannot be set at
 * once. Run them in a dedicated job once a local CRM preview socket is part
 * of CI. Do not point that job at production.
 */
const EXCLUDED = [
  [
    'portal/tests/crm-voice-ledger.test.cjs',
    'Requires CRM_REHEARSAL_PROFILE=voice-tests and a local preview socket from scripts/crm-preview.py.',
  ],
  [
    'portal/tests/crm-calling-ledger.test.cjs',
    'Requires CRM_REHEARSAL_PROFILE=call-tests, which conflicts with the other CRM rehearsal files.',
  ],
];

function loadBaseline() {
  if (!fs.existsSync(BASELINE_PATH)) return [];
  return fs.readFileSync(BASELINE_PATH, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

function isTest(relativePath) {
  return relativePath.endsWith('.test.cjs') || relativePath.endsWith('.test.mjs');
}

function postgresPath() {
  const versions = fs.existsSync('/usr/lib/postgresql') ? fs.readdirSync('/usr/lib/postgresql') : [];
  for (const version of versions.sort()) {
    const bin = `/usr/lib/postgresql/${version}/bin`;
    if (fs.existsSync(path.join(bin, 'initdb')) && fs.existsSync(path.join(bin, 'psql'))) return bin;
  }
  return '';
}

function collect(dir) {
  return walk(path.join(root, dir))
    .map((file) => path.relative(root, file))
    .filter(isTest)
    .sort();
}

function relativeFile(location) {
  const file = location.replace(/:\d+:\d+$/u, '');
  if (!file) return '';
  const absolute = path.isAbsolute(file) ? file : path.resolve(root, file);
  const relative = path.relative(root, absolute);
  return relative.startsWith('..') ? file : relative;
}

function parseTapFailures(text) {
  const failures = [];
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(/^\s*not ok \d+ - (.*)$/u);
    if (!match) continue;
    let location = '';
    for (let follow = index + 1; follow < lines.length && follow < index + 40; follow += 1) {
      if (/^\s*(?:ok |not ok |# Subtest:|1\.\.)/u.test(lines[follow])) break;
      const found = lines[follow].match(/^\s+location:\s+'([^']+)'/u);
      if (found) {
        location = found[1];
        break;
      }
    }
    const file = relativeFile(location);
    const name = match[1].startsWith(root) ? path.relative(root, match[1]) : match[1];
    failures.push(`${file}\t${name}`);
  }
  return [...new Set(failures)].sort();
}

function run(files) {
  if (files.length === 0) return { status: 0, failures: [] };
  const result = spawnSync(process.execPath, [
    '--test',
    '--test-concurrency=1',
    '--test-reporter=tap',
    ...files.map((file) => path.join(root, file)),
  ], { cwd: root, env: process.env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  process.stdout.write(output);
  return { status: result.status ?? 1, failures: parseTapFailures(result.stdout || '') };
}

const bin = postgresPath();
if (bin) process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;

const excluded = new Set(EXCLUDED.map(([file]) => file));
const files = [...collect('tests'), ...collect('portal/tests')].filter((file) => !excluded.has(file));

console.log(`Running ${files.length} unit test file(s).`);
if (bin) console.log(`PostgreSQL tools: ${bin}`);
else console.log('PostgreSQL tools were not found. SQL tests that call initdb will fail if they run.');

for (const [file, reason] of EXCLUDED) {
  console.log(`TODO: not in the default run: ${file}`);
  console.log(`      ${reason}`);
}

const { status, failures } = run(files);
if (status !== 0 && failures.length === 0) {
  console.error('Unit tests failed, and the TAP output had no recognizable failures.');
  process.exit(status);
}
const record = process.argv.includes('--record-baseline');
if (record) {
  const header = [
    '# Pre-existing node:test failures on main.',
    '# One "file<TAB>test name" per line. scripts/ci-unit-tests.mjs allows these and fails on any other failure.',
    '# Regenerate with: node scripts/ci-unit-tests.mjs --record-baseline',
    '',
  ];
  fs.writeFileSync(BASELINE_PATH, `${header.join('\n')}${failures.join('\n')}${failures.length ? '\n' : ''}`);
  console.log(`Recorded ${failures.length} known failure(s) in ${path.relative(root, BASELINE_PATH)}.`);
  process.exit(0);
}

const baseline = new Set(loadBaseline());
const unexpected = failures.filter((failure) => !baseline.has(failure));
const recovered = [...baseline].filter((failure) => !failures.includes(failure));

if (failures.length > 0) {
  console.log(`\nTODO: ${failures.length} pre-existing unit test failure(s) are listed in tests/regression/known-unit-failures.txt and do not fail this job.`);
}
if (recovered.length > 0) {
  console.log('\nTODO: these known failures passed. Remove them from tests/regression/known-unit-failures.txt:');
  for (const failure of recovered) console.log(`- ${failure}`);
}
if (unexpected.length > 0) {
  console.error(`\n${unexpected.length} unit test failure(s) are not in the known-failure list:`);
  for (const failure of unexpected) console.error(`- ${failure}`);
  process.exit(1);
}
process.exit(0);
