// A CRM request with no location_id must open the location chosen in the portal header
// (cookie), not the first granted one (Front Desk test run, 2026-12-24).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, f);
const { defaultCRMLocation } = require('../lib/crm/default-location.ts');

const granted = [{ id: 'aaa' }, { id: 'bbb' }, { id: 'ccc' }];
const req = cookie => new Request('http://localhost/api/crm', { headers: cookie ? { cookie } : {} });

test('uses the header location when it is granted', () => {
  assert.equal(defaultCRMLocation(req('theme=dark; portal-location=bbb; x=1'), granted), 'bbb');
});

test('falls back to the first granted location when there is no cookie or it is not granted', () => {
  assert.equal(defaultCRMLocation(req(), granted), 'aaa');
  assert.equal(defaultCRMLocation(req('portal-location=zzz'), granted), 'aaa');
  assert.equal(defaultCRMLocation(req('portal-location=%E0%A4%A'), granted), 'aaa');
});

test('returns an empty string (so the caller rejects it) when nothing is granted', () => {
  assert.equal(defaultCRMLocation(req('portal-location=bbb'), []), '');
});

test('the three CRM entry points use the shared default', () => {
  for (const file of ['../lib/crm/http.ts', '../lib/crm/suite.ts', '../lib/crm/calendars.ts']) {
    const src = fs.readFileSync(path.join(__dirname, file), 'utf8');
    assert.match(src, /defaultCRMLocation\(/, file);
    assert.doesNotMatch(src, /\|\| ctx\.locations\[0\]\?\.id/, file);
  }
});
