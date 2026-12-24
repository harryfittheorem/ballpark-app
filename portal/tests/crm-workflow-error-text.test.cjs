// Plain-language workflow/calendar errors and the workflow screen fixes from the
// Front Desk test run (2026-12-24).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, f);
const { friendlyWorkflowError } = require('../lib/crm/workflow-errors.ts');
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');

test('an empty branch is explained in plain words', () => {
  const yes = friendlyWorkflowError('Branch target yes must name a step');
  assert.match(yes, /"Replied" branch has no action yet/);
  assert.doesNotMatch(yes, /Branch target/);
  assert.match(friendlyWorkflowError('Branch target no must name a step'), /"Timed out" branch/);
  assert.match(friendlyWorkflowError('Branch target 8f2c must name a step'), /^A branch has no action yet/);
});

test('unrelated errors pass through unchanged', () => {
  assert.equal(friendlyWorkflowError('Connection changed. Refresh.'), 'Connection changed. Refresh.');
});

test('the suite banner uses the friendly text', () => {
  assert.match(read('../components/crm/CRMSuitePanel.tsx'), /\{friendlyWorkflowError\(error\)\}/);
});

test('paused workflows are not labelled Published in the pickers', () => {
  const ui = read('../components/crm/CRMWorkflowExperience.tsx');
  assert.doesNotMatch(ui, /\(\{w\.status === "published" \? "Published" : "Draft"\}\)/);
  assert.match(ui, /w\.pause_new \? "Paused" : "Published"/);
});

test('Publish asks for confirmation', () => {
  assert.match(read('../components/crm/CRMWorkflowExperience.tsx'), /window\.confirm\("Publish this workflow\?/);
});

test('the unreachable Test Enroll dialog is commented out, not deleted', () => {
  const ui = read('../components/crm/CRMWorkflowExperience.tsx');
  const live = ui.replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
  assert.doesNotMatch(live, /\{testEnrollOpen && workflow/);
  assert.match(ui, /Hidden for now: nothing opens this Test Enroll dialog/);
});

test('the calendar save failure explains what to check', () => {
  const src = read('../lib/crm/calendars.ts');
  assert.match(src, /Valid name, type, assignment, timezone and status required/);
  assert.match(src, /latest calendar update has not been installed yet/);
});
