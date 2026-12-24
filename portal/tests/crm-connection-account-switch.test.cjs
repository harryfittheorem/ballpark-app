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

test('a deliberately disconnected location can be connected to a different account', () => {
  assert.match(source, /stored\?\.info\.state !== 'disconnected' && \(stored\?\.info\.sender \|\| stored\?\.info\.sms_sender\)/);
});

test('disconnect drops the binding, the location account and the calling setup', () => {
  const branch = /body\.action === 'disconnect'\) \{[\s\S]*?\} else if \(body\.action === 'health'\)/.exec(source)?.[0] || '';
  assert.match(branch, /unboundInfo\(stored\.info, stored\.revision \+ 1\)/);
  assert.match(branch, /releaseLocationBinding\(ctx, location\)/);
  const { unboundInfo } = require('../lib/crm/connections.ts');
  const out = unboundInfo({ state: 'authorized', provider: 'twilio', sender: '+15551230000', sms_sender: '+15551230000', account_hint: '…ee1950',
    sms_number_sid: 'PN1', generation: 'g', numbers: [{ phone: '+15551230000' }], checked_at: 'x' }, 9);
  assert.equal(out.state, 'disconnected');
  assert.equal(out.revision, 9);
  assert.deepEqual(out.numbers, []);
  for (const k of ['sender', 'sms_sender', 'account_hint', 'sms_number_sid', 'generation']) assert.equal(k in out, false, k);
  assert.equal(out.provider, 'twilio');
});

test('releasing the location clears sender and account together with connection=missing', () => {
  assert.match(source, /update\(\{ sender: null, account_sid: null, connection: 'missing' \}\)/);
  assert.match(source, /update\(\{ enabled: false, state: 'disabled', application_sid: null, key_sid: null, encrypted_credentials: null \}\)/);
});
