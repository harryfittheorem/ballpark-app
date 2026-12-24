// Valid Twilio credentials for a different account than the one a location is
// bound to must not be reported as a credentials failure.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, f);

const source = fs.readFileSync(path.join(__dirname, '../lib/crm/connections.ts'), 'utf8');
const message = /export const ACCOUNT_SWITCH_BLOCKED = '([^']+)'/.exec(source)?.[1];
const { diagnosticCategory } = require('../lib/crm/diagnostics.ts');

test('account-switch block has its own wording, without credential or reconnect hints', () => {
  assert.ok(message, 'ACCOUNT_SWITCH_BLOCKED is exported');
  assert.match(message, /different Twilio account/);
  assert.doesNotMatch(message, /reconnect|credential|Auth Token/i);
  assert.match(source, /throw new Error\(ACCOUNT_SWITCH_BLOCKED\)/);
});

test('account-switch block is logged as a conflict and shown verbatim, not as an authorization failure', () => {
  assert.notEqual(diagnosticCategory(new Error(message)), 'authorization');
  assert.match(source, /const accountSwitch = text === ACCOUNT_SWITCH_BLOCKED;/);
  assert.match(source, /const category=accountSwitch\?'conflict':diagnosticCategory\(failure\);/);
  assert.match(source, /const customerError=accountSwitch\?ACCOUNT_SWITCH_BLOCKED:/);
});

test('a genuine Twilio 401 is still reported as an authorization failure', () => {
  assert.equal(diagnosticCategory(new Error('Twilio authorization rejected. Check the selected account and its Auth Token, then reconnect.')), 'authorization');
});
