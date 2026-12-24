const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const src = fs.readFileSync(path.join(__dirname, '../lib/crm/bulk-messaging.ts'), 'utf8');
const m = src.match(/export function isReleaseMissingError[\s\S]*?\n}\n/)[0];
const out = ts.transpileModule(m, { compilerOptions: { module: "commonjs" } }).outputText;
const mod = { exports: {} };
new Function("exports", out)(mod.exports);
const fn = mod.exports.isReleaseMissingError;

test('missing bulk function is a release-missing error', () => {
  assert.equal(fn('PGRST202', 'Could not find the function public.crm_bulk_create_batch in the schema cache'), true);
  assert.equal(fn('42P01', 'relation "crm_bulk_batches" does not exist'), true);
});
test('errors raised inside an installed function are not hidden', () => {
  assert.equal(fn('42883', 'operator does not exist: text = uuid'), false);
  assert.equal(fn('42P01', 'relation "crm_threads" does not exist'), false);
  assert.equal(fn(undefined, 'column foo does not exist'), false);
});
