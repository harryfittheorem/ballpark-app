// Unit tests for the helpers behind scripts/check-crm-plpgsql.mjs (the
// plpgsql_check run against the shared database). The live run itself is the
// `crm-plpgsql` validation step; these tests keep its safety and matching logic
// honest without needing database access.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// The ESM loader needs a file:// URL for absolute paths on Windows (drive letters read as URL schemes).
const load = () => import(require('node:url').pathToFileURL(path.resolve(__dirname, '../../scripts/check-crm-plpgsql.mjs')).href);

test('only migrations ahead of the target or changed locally are overlaid', async () => {
  const { pendingMigrations } = await load();
  const files = [
    '20261201000000_a.sql',
    '20261210000000_old_untracked.sql',
    '20261211000000_edited_here.sql',
    '20261220000000_applied.sql',
    '20261230000000_new.sql',
    'README.md',
  ];
  const r = pendingMigrations(files, ['20261201000000', '20261220000000'], ['20261211000000_edited_here.sql']);
  assert.deepEqual(r.ahead, ['20261211000000_edited_here.sql', '20261230000000_new.sql']);
  assert.deepEqual(r.stale, ['20261210000000_old_untracked.sql']);
});

test('transaction control is stripped but PL/pgSQL BEGIN/END blocks are kept', async () => {
  const { stripTransactionControl } = await load();
  const sql = 'BEGIN;\ncreate function f() returns void language plpgsql as $$\nBEGIN\n  perform 1;\nEND;\n$$;\nCOMMIT;\n';
  const out = stripTransactionControl(sql);
  assert.doesNotMatch(out, /^BEGIN;$/m);
  assert.doesNotMatch(out, /^COMMIT;$/m);
  assert.match(out, /^BEGIN$/m);
  assert.match(out, /^END;$/m);
});

test('check SQL always aborts so nothing is committed', async () => {
  const { buildCheckSql } = await load();
  const sql = buildCheckSql([{ name: 'x.sql', sql: "select '$$';" }]);
  assert.match(sql, /^do \$crmchk_[0-9a-f]+\$/);
  assert.match(sql, /raise exception 'CRM_PLPGSQL_CHECK:%'/);
  assert.match(sql, /plpgsql_check_function_tb\(x\.fn, relid => x\.relid/);
  assert.doesNotMatch(sql, /^\s*commit\s*;/im);
  assert.ok(sql.trimEnd().endsWith('$;'), 'whole check is a single DO block');
  // Each trigger function is checked once per table it is attached to.
  assert.match(sql, /join pg_trigger t on t\.tgfoid = f\.oid and not t\.tgisinternal/);
});

test('results are parsed out of the aborting error message', async () => {
  const { parseResult } = await load();
  const payload = { checked: 2, applied: [], skipped: [], findings: [{ function: 'f()', relation: 'bookings', message: 'column t.updated_at does not exist' }] };
  const msg = `Failed to run sql query: ERROR:  P0001: CRM_PLPGSQL_CHECK:${JSON.stringify(payload)}\nCONTEXT:  PL/pgSQL function inline_code_block line 60 at RAISE\n`;
  assert.deepEqual(parseResult(msg), payload);
  assert.throws(() => parseResult('ERROR: permission denied'), /did not report results/);
});

test('baseline hides only reviewed findings and reports fixed ones', async () => {
  const { compareWithBaseline } = await load();
  const findings = [
    { function: 'a()', relation: 'bookings', message: 'column t.updated_at does not exist' },
    { function: 'b()', relation: null, message: 'operator does not exist: text = uuid' },
    { function: 'b()', relation: null, message: 'operator does not exist: text = uuid' },
  ];
  const baseline = [
    { function: 'b()', relation: null, message: 'operator does not exist: text = uuid' },
    { function: 'gone()', relation: null, message: 'old' },
  ];
  const { fresh, resolved } = compareWithBaseline(findings, baseline);
  assert.deepEqual(fresh.map((f) => f.function), ['a()']);
  assert.deepEqual(resolved.map((f) => f.function), ['gone()']);
});

test('every baseline entry explains why it is accepted', () => {
  const file = path.resolve(__dirname, '../../scripts/crm-plpgsql-baseline.json');
  const { known } = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const k of known) {
    assert.ok(k.function && k.message, 'entry needs function and message');
    assert.ok(typeof k.reason === 'string' && k.reason.length > 20, `entry for ${k.function} needs a reason`);
  }
});
