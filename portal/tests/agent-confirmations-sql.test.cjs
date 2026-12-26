// The confirmation table on a real, private PostgreSQL: privileges, single use, expiry and re-runs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const file = path.resolve(__dirname, '../../docs/agent-delegation/isolated/agent-confirmations.sql');
test('additive install, service-only access, one open card, one winner, cleared arguments, clean undo', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'confirm-')), db = path.join(dir, 'db');
  const run = (name, args, input) => { const c = spawnSync(name, args, { input, encoding: 'utf8', timeout: 20000 }); assert.equal(c.status, 0, c.stderr); return c.stdout.trim(); };
  run('initdb', ['-D', db, '-U', 'postgres', '--auth=trust', '--no-locale', '-E', 'UTF8']);
  run('pg_ctl', ['-D', db, '-l', path.join(dir, 'log'), '-o', `-F -h '' -k ${dir}`, '-w', 'start']);
  t.after(() => { run('pg_ctl', ['-D', db, '-m', 'immediate', '-w', 'stop']); fs.rmSync(dir, { recursive: true, force: true }); });
  const sql = text => run('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', dir, '-U', 'postgres', '-d', 'postgres'], text);
  const grant = '11111111-1111-4111-8111-111111111111', user = '22222222-2222-4222-8222-222222222222', h = 'a'.repeat(64);
  sql(`create role service_role bypassrls; create role authenticated; create role anon; create table agent_grants(id uuid primary key); insert into agent_grants values('${grant}');
    grant usage on schema public to anon, authenticated, service_role; alter default privileges in schema public grant all on tables to anon, authenticated;`);
  const source = fs.readFileSync(file, 'utf8');
  sql(source); sql(source);
  for (const role of ['anon', 'authenticated']) for (const right of ['select', 'insert', 'update', 'delete']) assert.equal(sql(`select has_table_privilege('${role}','agent_confirmations','${right}')`), 'f', `${role} ${right}`);
  assert.equal(sql(`select relrowsecurity from pg_class where relname='agent_confirmations'`), 't');
  const as = text => sql(`set role service_role; ${text}`);
  const add = (extra = '') => as(`insert into agent_confirmations(user_id,grant_id,source,tool,args,args_hash,request_hash,snapshot_hash,card${extra && ',expires_at'}) values('${user}','${grant}','mcp','membership_cancel','{}','${h}','${h}','${h}','{}'${extra && `,${extra}`}) returning id`);
  const id = add();
  assert.throws(() => add(), /agent_confirmations_open_idx/, 'one open card per request');
  assert.throws(() => as(`update agent_confirmations set status='declined' where id='${id}'`), /args_cleared/);
  const claim = () => as(`update agent_confirmations set status='confirmed',args=null,decided_at=now() where id='${id}' and status='pending' and expires_at>now() returning id`);
  assert.equal(claim(), id); assert.equal(claim(), '', 'only the first tap wins');
  assert.throws(() => add(`now()+interval '1 hour'`), /ttl/);
  assert.equal(as('select count(*) from agent_confirmations'), '1');
  // The booking-cancel card reads only what the server key may read, under the real credit-record privileges.
  const card = fs.readFileSync(path.resolve(__dirname, '../lib/agent/confirmCards.ts'), 'utf8').split('async cancel_booking(d, a) {')[1].split('\n  },')[0];
  const reads = [...card.matchAll(/from\('(\w+)'\)\.select\('([^']+)'\)|one\('(\w+)', [^']*'([^']+)'/g)].map(m => [m[1] ?? m[3], m[2] ?? m[4]]);
  assert.deepEqual([...new Set(reads.map(r => r[0]))].sort(), ['bookings', 'kids', 'locations', 'memberships', 'tenant_config']);
  sql('alter default privileges in schema public grant all on tables to service_role; create table booking_credit_debits(booking_id uuid);');
  sql(fs.readFileSync(path.resolve(__dirname, '../../supabase/migrations/20261228000000_booking_credit_debits.sql'), 'utf8').match(/REVOKE ALL ON public\.booking_credit_debits[^;]*;/)[0]);
  assert.throws(() => as('select * from booking_credit_debits'), /permission denied/);
  for (const [table, columns] of reads) { sql(`create table ${table}(${columns.split(',').map(c => `${c} text`).join(',')})`); as(`select ${columns} from ${table}`); }
  sql('drop table public.agent_confirmations'); assert.equal(sql('select count(*) from agent_grants'), '1');
});
