/** Call outcomes: the shared list, the request checks, and that the pending SQL agrees with them. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, f);

const lib = require('../lib/crm/call-dispositions.ts');
const dir = path.join(__dirname, '..', '..', 'supabase', 'pending', 'call-dispositions');
const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
const sql = read('20270108000000_crm_call_dispositions.sql');
const rollback = read('20270108000000_crm_call_dispositions.rollback.sql');
const U = '11111111-1111-4111-8111-111111111111';
const base = { location_id: U, thread_id: U, call_id: U, outcome: 'no_answer' };

test('the six outcomes have labels and match the database CHECK list', () => {
  assert.deepEqual([...lib.CALL_OUTCOMES], ['no_answer', 'answered', 'voicemail', 'follow_up', 'not_interested', 'incorrect_number']);
  assert.equal(lib.callOutcomeLabel('no_answer'), 'No answer');
  assert.equal(lib.callOutcomeLabel('incorrect_number'), 'Incorrect number');
  assert.equal(lib.callOutcomeLabel(null), 'No outcome yet');
  assert.equal(lib.callOutcomeLabel('made-up'), 'No outcome yet');
  const quoted = (text) => [...text.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  const check = /outcome text NOT NULL CHECK \(outcome IN \(([^)]*)\)\)/.exec(sql)?.[1];
  assert.ok(check, 'table CHECK found');
  assert.deepEqual(quoted(check), [...lib.CALL_OUTCOMES]);
  const fn = /p_outcome NOT IN \(([^)]*)\)/.exec(sql)?.[1];
  assert.deepEqual(quoted(fn), [...lib.CALL_OUTCOMES]);
});

test('saving: accepts a good request and rejects bad ones', () => {
  assert.ok(lib.saveOutcomeSchema.safeParse(base).success);
  assert.ok(lib.saveOutcomeSchema.safeParse({ ...base, note: '  called back  ' }).success);
  assert.equal(lib.saveOutcomeSchema.parse({ ...base, note: '  hi  ' }).note, 'hi');
  assert.ok(!lib.saveOutcomeSchema.safeParse({ ...base, outcome: 'maybe' }).success);
  assert.ok(!lib.saveOutcomeSchema.safeParse({ ...base, call_id: 'nope' }).success);
  assert.ok(!lib.saveOutcomeSchema.safeParse({ ...base, note: 'x'.repeat(501) }).success);
  assert.ok(lib.saveOutcomeSchema.safeParse({ ...base, note: 'x'.repeat(500) }).success);
  assert.ok(!lib.saveOutcomeSchema.safeParse({ ...base, tenant_id: U }).success, 'the tenant is never taken from the request');
  const { outcome, ...none } = base;
  assert.ok(!lib.saveOutcomeSchema.safeParse(none).success);
});

test('history query: limit defaults to 50 and is capped', () => {
  assert.equal(lib.historyQuerySchema.parse({ location_id: U, thread_id: U }).limit, 50);
  assert.equal(lib.historyQuerySchema.parse({ location_id: U, thread_id: U, limit: '20' }).limit, 20);
  assert.ok(!lib.historyQuerySchema.safeParse({ location_id: U, thread_id: U, limit: '500' }).success);
  assert.ok(!lib.historyQuerySchema.safeParse({ location_id: U }).success);
});

test('every error code the database raises has a message, and vice versa', () => {
  const raised = new Set([...sql.matchAll(/ERRCODE = '(CD\d{3})'/g)].map((m) => m[1]));
  assert.deepEqual([...raised].sort(), Object.keys(lib.DISPOSITION_ERRORS).sort());
  for (const e of Object.values(lib.DISPOSITION_ERRORS)) assert.ok(e.message && e.status >= 400);
  assert.ok(lib.isMissingSchema('PGRST202') && lib.isMissingSchema('42P01') && !lib.isMissingSchema('CD001') && !lib.isMissingSchema(null));
});

test('the SQL is service-role only, scoped, and changes nothing that already exists', () => {
  assert.match(sql, /ALTER TABLE public\.crm_call_dispositions ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON public\.crm_call_dispositions FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.crm_call_disposition_set[^;]*TO service_role/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.crm_call_history[^;]*TO service_role/);
  assert.doesNotMatch(sql, /GRANT[^;]*TO (anon|authenticated)/i);
  assert.match(sql, /call_id uuid NOT NULL UNIQUE REFERENCES public\.crm_outbox\(id\)/);
  // Only new objects: no DROP and no ALTER of anything existing in the migration.
  assert.doesNotMatch(sql, /\bDROP\b/i);
  const alters = [...sql.matchAll(/ALTER TABLE ([\w.]+)/gi)].map((m) => m[1]);
  assert.deepEqual(alters, ['public.crm_call_dispositions']);
  assert.doesNotMatch(sql, /CREATE (OR REPLACE )?TRIGGER[^;]*ON public\.crm_(threads|outbox)/i, 'no trigger on existing tables');
  // Every function runs with a fixed search_path.
  const defs = sql.match(/CREATE FUNCTION/g).length;
  assert.equal(sql.match(/SET search_path = public, pg_temp/g).length, defs);
});

test('the undo script drops exactly what the migration created', () => {
  const made = [...sql.matchAll(/CREATE (?:FUNCTION|TABLE|TRIGGER) (?:public\.)?(\w+)/g)].map((m) => m[1]).sort();
  const dropped = [...rollback.matchAll(/DROP (?:FUNCTION|TABLE|TRIGGER) IF EXISTS (?:public\.)?(\w+)/g)].map((m) => m[1]).sort();
  assert.deepEqual(dropped, made);
});

test('the pending migration is newer than every applied one (so db push would accept it)', () => {
  const applied = fs.readdirSync(path.join(__dirname, '..', '..', 'supabase', 'migrations')).filter((f) => /^\d{14}_/.test(f)).sort();
  assert.ok('20270108000000' > applied[applied.length - 1].slice(0, 14));
});

test('the route reads identity from the session, never from the request', () => {
  const route = fs.readFileSync(path.join(__dirname, '..', 'app', 'api', 'crm', 'call-dispositions', 'route.ts'), 'utf8');
  assert.match(route, /p_tenant: ctx\.tenantId/);
  assert.match(route, /p_actor: ctx\.userId/);
  assert.match(route, /ctx\.locations\.some/);
  assert.doesNotMatch(route, /body\.tenant|parsed\.data\.tenant/);
});
