#!/usr/bin/env node
// Static check of every CRM-related PL/pgSQL function and trigger against the
// real database schema, using the plpgsql_check extension.
//
// Why: PL/pgSQL only resolves columns when a branch actually runs, so a trigger
// that references a missing column (e.g. crm_threads.updated_at) installs
// cleanly and then breaks unrelated writes such as booking cancel/check-in.
//
// How it stays safe on the shared Supabase target: everything runs inside ONE
// DO block that always ends by raising an exception carrying the results, so
// the temporary plpgsql_check extension and any overlaid migrations are rolled
// back. Nothing is ever committed.
//
// What it checks: the live catalog, plus local migrations that the target has
// not recorded as applied (overlaid in order, each in its own subtransaction),
// so a new or changed CRM function in this branch is checked before merge.
//
// Usage:
//   node scripts/check-crm-plpgsql.mjs                 # check, exit 1 on new errors
//   node scripts/check-crm-plpgsql.mjs --overlay x.sql # also apply extra SQL first
//   node scripts/check-crm-plpgsql.mjs --json          # print raw findings
//
// Known, already-tracked findings live in scripts/crm-plpgsql-baseline.json.
// Only findings missing from the baseline fail the check.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const BASELINE = path.join(ROOT, 'scripts/crm-plpgsql-baseline.json');
const MARKER = 'CRM_PLPGSQL_CHECK:';

// SQLSTATEs meaning "this object already exists": the pending migration was
// already applied by hand, so the live definitions are what get checked.
const ALREADY_APPLIED_STATES = new Set(['42P07', '42710', '42701', '42723', '42P06', '42P16', '23505']);

export function migrationVersion(file) {
  const m = /^(\d+)_/.exec(file);
  return m ? m[1] : null;
}

// Untracked migrations split into two groups:
//  - ahead: newer than everything the target has applied (this branch's new
//    work). These are overlaid in order.
//  - stale: older than the newest applied migration. On this project those were
//    applied by hand or superseded by later migrations; replaying them would
//    put old function bodies back over newer ones, so they are not overlaid
//    unless they are uncommitted local edits (see `changed`).
export function pendingMigrations(files, appliedVersions, changed = []) {
  const applied = new Set(appliedVersions);
  const newest = [...applied].sort().at(-1) || '';
  const changedSet = new Set(changed);
  const untracked = files
    .filter((f) => f.endsWith('.sql') && migrationVersion(f) && !applied.has(migrationVersion(f)))
    .sort();
  return {
    ahead: untracked.filter((f) => migrationVersion(f) > newest || changedSet.has(f)),
    stale: untracked.filter((f) => migrationVersion(f) <= newest && !changedSet.has(f)),
  };
}

// Migration files with uncommitted changes (new, modified) in this checkout.
function locallyChangedMigrations() {
  const r = spawnSync('git', ['status', '--porcelain', '--untracked-files=all', '--', 'supabase/migrations'], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) return [];
  return r.stdout.split('\n').map((l) => l.slice(3).trim()).filter(Boolean).map((f) => path.basename(f));
}

// Migration files may wrap themselves in BEGIN/COMMIT; transaction control is
// not allowed inside the check's DO block, so drop those top-level lines.
export function stripTransactionControl(sql) {
  return sql.replace(/^[ \t]*(begin(\s+transaction)?|start\s+transaction|commit)[ \t]*;[ \t]*$/gim, '');
}

export function buildCheckSql(overlays) {
  const payload = JSON.stringify(overlays);
  let tag;
  do tag = `crmchk_${crypto.randomBytes(6).toString('hex')}`; while (payload.includes(tag));
  return `do $${tag}$
declare
  overlays jsonb := $${tag}_o$${payload}$${tag}_o$::jsonb;
  o jsonb;
  applied jsonb := '[]'::jsonb;
  skipped jsonb := '[]'::jsonb;
  findings jsonb;
  checked int;
begin
  create extension if not exists plpgsql_check;
  for o in select value from jsonb_array_elements(overlays) loop
    begin
      execute o->>'sql';
      applied := applied || jsonb_build_array(o->>'name');
    exception when others then
      skipped := skipped || jsonb_build_array(jsonb_build_object('name', o->>'name', 'state', sqlstate, 'message', sqlerrm));
    end;
  end loop;

  create temp table crm_chk_targets on commit drop as
  with fns as (
    select p.oid, p.prorettype = 'trigger'::regtype as is_trigger
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    join pg_language l on l.oid = p.prolang
    where n.nspname = 'public' and l.lanname = 'plpgsql'
      and (p.proname ilike '%crm%'
        or p.prosrc ilike '%crm\\_%'
        or exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
                   where t.tgfoid = p.oid and c.relname like 'crm\\_%'))
  )
  select f.oid as fn, 0::oid as relid from fns f where not f.is_trigger
  union
  select f.oid, t.tgrelid from fns f join pg_trigger t on t.tgfoid = f.oid and not t.tgisinternal
  where f.is_trigger;

  select count(*) into checked from crm_chk_targets;

  select coalesce(jsonb_agg(jsonb_build_object(
      'function', x.fn::regprocedure::text,
      'relation', case when x.relid = 0 then null else x.relid::regclass::text end,
      'line', r.lineno,
      'statement', r.statement,
      'sqlstate', r.sqlstate,
      'message', r.message,
      'query', r.query
    ) order by x.fn::regprocedure::text, x.relid::regclass::text, r.lineno), '[]'::jsonb)
  into findings
  from crm_chk_targets x
  cross join lateral plpgsql_check_function_tb(x.fn, relid => x.relid,
      fatal_errors => false, other_warnings => false,
      performance_warnings => false, extra_warnings => false) r
  where r.level = 'error';

  raise exception '${MARKER}%', jsonb_build_object(
    'checked', checked, 'applied', applied, 'skipped', skipped, 'findings', findings);
end $${tag}$;`;
}

export function parseResult(text) {
  const at = text.indexOf(MARKER);
  if (at < 0) throw new Error(`Check did not report results. Database said: ${text.slice(0, 2000)}`);
  const rest = text.slice(at + MARKER.length);
  const end = rest.search(/\n(CONTEXT|DETAIL|HINT):/);
  return JSON.parse((end < 0 ? rest : rest.slice(0, end)).trim());
}

export function findingKey(f) {
  return [f.function, f.relation || '', f.message].join(' | ');
}

export function compareWithBaseline(findings, baseline) {
  const known = new Map(baseline.map((b) => [findingKey(b), b]));
  const seen = new Set();
  const fresh = [];
  for (const f of findings) {
    const key = findingKey(f);
    if (known.has(key)) seen.add(key);
    else fresh.push(f);
  }
  const resolved = baseline.filter((b) => !seen.has(findingKey(b)));
  return { fresh, resolved };
}

export function classifySkipped(skipped) {
  return {
    alreadyApplied: skipped.filter((s) => ALREADY_APPLIED_STATES.has(s.state)),
    failed: skipped.filter((s) => !ALREADY_APPLIED_STATES.has(s.state)),
  };
}

function projectRef() {
  if (process.env.SUPABASE_PROJECT_REF) return process.env.SUPABASE_PROJECT_REF;
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const m = /^https:\/\/([a-z0-9]+)\.supabase\.co/.exec(url);
  if (!m) throw new Error('Cannot determine the Supabase project: set SUPABASE_PROJECT_REF or EXPO_PUBLIC_SUPABASE_URL.');
  return m[1];
}

async function query(sql) {
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  if (!token) throw new Error('SUPABASE_ACCESS_TOKEN is not set; the CRM PL/pgSQL check needs it to read the database schema.');
  const res = await fetch(`https://api.supabase.com/v1/projects/${projectRef()}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { message: text }; }
  return { ok: res.ok, body };
}

function describe(f) {
  const where = f.relation ? ` (trigger on ${f.relation})` : '';
  const q = f.query ? `\n      query: ${f.query}` : '';
  return `  - ${f.function}${where}, line ${f.line ?? '?'}: ${f.message}${q}`;
}

async function main() {
  const args = process.argv.slice(2);
  const extra = [];
  for (let i = 0; i < args.length; i++) if (args[i] === '--overlay') extra.push(args[++i]);
  const asJson = args.includes('--json');

  const applied = await query('select version from supabase_migrations.schema_migrations');
  if (!applied.ok || !Array.isArray(applied.body)) {
    throw new Error(`Could not read applied migrations: ${JSON.stringify(applied.body).slice(0, 500)}`);
  }
  const { ahead, stale } = pendingMigrations(
    fs.readdirSync(MIGRATIONS), applied.body.map((r) => r.version), locallyChangedMigrations());
  const overlays = [
    ...ahead.map((name) => ({ name, sql: stripTransactionControl(fs.readFileSync(path.join(MIGRATIONS, name), 'utf8')) })),
    ...extra.map((p) => ({ name: p, sql: stripTransactionControl(fs.readFileSync(path.resolve(p), 'utf8')) })),
  ];

  const run = await query(buildCheckSql(overlays));
  const result = parseResult(typeof run.body?.message === 'string' ? run.body.message : JSON.stringify(run.body));
  if (asJson) console.log(JSON.stringify(result, null, 2));

  const baseline = JSON.parse(fs.readFileSync(BASELINE, 'utf8')).known;
  const { fresh, resolved } = compareWithBaseline(result.findings, baseline);
  const { alreadyApplied, failed } = classifySkipped(result.skipped);

  console.log(`[crm-plpgsql] checked ${result.checked} CRM function/trigger targets`);
  console.log(`[crm-plpgsql] overlaid ${result.applied.length} unapplied migration(s); ${alreadyApplied.length} already present on the target`);
  if (stale.length) console.log(`[crm-plpgsql] not overlaid (older than the target's newest migration; applied by hand or superseded): ${stale.join(', ')}`);
  for (const s of failed) console.log(`[crm-plpgsql] WARN could not overlay ${s.name}: ${s.state} ${s.message}`);
  for (const b of resolved) console.log(`[crm-plpgsql] baseline entry no longer reproduces, remove it: ${findingKey(b)}`);
  const knownCount = result.findings.length - fresh.length;
  if (knownCount) console.log(`[crm-plpgsql] ${knownCount} known finding(s) from the baseline`);

  if (fresh.length) {
    console.error(`[crm-plpgsql] FAIL: ${fresh.length} new error(s) in CRM PL/pgSQL code:`);
    for (const f of fresh) console.error(describe(f));
    console.error('Fix the function (usually a missing column or wrong type), or, if it is a reviewed false positive, add it to scripts/crm-plpgsql-baseline.json with a reason.');
    process.exit(1);
  }
  console.log('[crm-plpgsql] OK: no new errors');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`[crm-plpgsql] ERROR: ${err.message}`);
    process.exit(2);
  });
}
