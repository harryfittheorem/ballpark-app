// Browser voice setup must not get stuck when Twilio created nothing (2026-12-24).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, f);
const { setupFailureState, twilioRefusalMessage } = require('../lib/crm/voice-setup-errors.ts');
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');

test('setup is retryable only when nothing could exist in Twilio', () => {
  assert.equal(setupFailureState({ created: false, uncertain: false }), 'failed');
  assert.equal(setupFailureState({ created: false, uncertain: true }), 'unknown');
  assert.equal(setupFailureState({ created: true, uncertain: false }), 'unknown');
});

test('a Twilio refusal shows Twilio\'s own code and message', () => {
  const text = twilioRefusalMessage(403, { code: 32005, message: 'Voice calling has been disabled for this account' });
  assert.match(text, /error 32005/);
  assert.match(text, /Voice calling has been disabled/);
  assert.match(text, /Nothing was created/);
  assert.match(twilioRefusalMessage(400, null), /HTTP 400/);
  assert.equal(twilioRefusalMessage(401, { message: 'x'.repeat(500) }).includes('x'.repeat(201)), false);
});

test('setup handler records the tracked state and the screen re-reads it', () => {
  const handler = read('../lib/crm/voice-setup.ts');
  assert.match(handler, /state:setupFailureState\(track\)/);
  assert.doesNotMatch(handler, /"finish",\{state:"unknown"/);
  assert.match(handler, /response\.status>=400&&response\.status<500/);
  const screen = read('../components/crm/CRMVoiceSetup.tsx');
  assert.doesNotMatch(screen, /state: "uncertain", reason: "Provisioning response was not confirmed/);
  assert.match(screen, /if \(action === "enable"\) await refreshStatus\(\);/);
});
