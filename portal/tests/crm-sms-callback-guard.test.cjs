// SMS enable/test must refuse a callback Twilio cannot reach (localhost or plain http)
// before turning the channel off, reserving sms_routing_pending, or writing to Twilio.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, f);

const { assertPublicSmsCallback, MessagingPolicyError } = require('../lib/crm/messaging.ts');
const source = fs.readFileSync(path.join(__dirname, '../lib/crm/messaging.ts'), 'utf8');
const L = 'a1180001-0000-0000-0000-000000000001';

test('localhost and plain-http callbacks are rejected as a policy error', () => {
  for (const url of [
    `http://localhost:3000/api/crm/messaging/callback?location_id=${L}`,
    `https://localhost:3000/api/crm/messaging/callback?location_id=${L}`,
    `http://127.0.0.1:3000/api/crm/messaging/callback?location_id=${L}`,
    `http://ih.fittcoaching.ai/api/crm/messaging/callback?location_id=${L}`,
    'not a url',
  ]) {
    assert.throws(() => assertPublicSmsCallback(url), e => e instanceof MessagingPolicyError && /public HTTPS address/.test(e.message), url);
  }
});

test('the public HTTPS portal callback is accepted', () => {
  assert.doesNotThrow(() => assertPublicSmsCallback(`https://ih.fittcoaching.ai/api/crm/messaging/callback?location_id=${L}`));
});

test('the guard runs before the channel is turned off, routing is reserved, or Twilio is written', () => {
  const guard = source.indexOf('assertPublicSmsCallback(callback);');
  assert.ok(guard > 0, 'guard is called in the enable/test path');
  for (const later of ["messagingRPC(ctx,location,kind,'off'", 'sms_routing_pending:true', 'routeTwilioSMS(credential']) {
    const at = source.indexOf(later);
    assert.ok(at > guard, `${later} happens after the guard`);
  }
});
