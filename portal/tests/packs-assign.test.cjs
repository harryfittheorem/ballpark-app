// Assign Pack: atomic family/athlete/pack creation, athlete matching, tenant
// scoping and idempotency release. Runs against an in-memory stand-in for
// PostgREST that rejects unknown columns the way the real API does, so the
// old `kids.tenant_id` bug would fail here.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request.startsWith('@/')) {
    const base = path.join(root, request.slice(2));
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]) if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return resolve.call(this, request, ...rest);
};

const { assignPack, assignPackIdempotent, matchAthlete } = require('../lib/packs/assignPack.ts');
const guard = require('../lib/actionGuard.ts');

const TENANT = 'tenant-a';
const OTHER_TENANT = 'tenant-b';
const SESSION_TYPE = 'st-1';

const COLUMNS = {
  session_types: ['id', 'tenant_id', 'name'],
  families: ['id', 'tenant_id', 'parent_first_name', 'parent_last_name', 'parent_email', 'parent_phone', 'primary_location_id', 'created_at'],
  locations: ['id', 'tenant_id', 'name'],
  kids: ['id', 'family_id', 'first_name', 'last_name', 'created_at'],
  memberships: ['id', 'tenant_id', 'family_id', 'kid_id', 'plan_name', 'plan_type', 'status', 'amount_cents', 'sessions_total', 'sessions_remaining', 'expires_at', 'started_at', 'created_at'],
};

function fakeDb() {
  const tables = { session_types: [{ id: SESSION_TYPE, tenant_id: TENANT, name: 'Hitting' }], locations: [{ id: 'loc-a', tenant_id: TENANT, name: 'Alpha' }, { id: 'loc-b', tenant_id: OTHER_TENANT, name: 'Aardvark' }], families: [], kids: [], memberships: [] };
  const failInsert = {};
  let seq = 0;
  function from(table) {
    let op = 'select', row = null, head = false, wantKids = false, limitN = null;
    const filters = [];
    const api = {
      select(cols, opts) { if (op === 'select') { head = Boolean(opts?.head); wantKids = /kids\(/.test(cols ?? ''); } return api; },
      insert(r) { op = 'insert'; row = r; return api; },
      delete() { op = 'delete'; return api; },
      eq(k, v) { filters.push((r) => r[k] === v); return api; },
      ilike(k, pattern) {
        const literal = pattern.replace(/\\([\\%_])/g, '$1');
        filters.push((r) => String(r[k] ?? '').toLowerCase() === literal.toLowerCase());
        return api;
      },
      order() { return api; },
      limit(n) { limitN = n; return api; },
      single() { return Promise.resolve(run(true)); },
      maybeSingle() { return Promise.resolve(run(true)); },
      then(res, rej) { return Promise.resolve(run(false)).then(res, rej); },
    };
    function run(one) {
      if (op === 'insert') {
        const unknown = Object.keys(row).find((k) => !COLUMNS[table].includes(k));
        if (unknown) return { data: null, error: { message: `Could not find the '${unknown}' column of '${table}' in the schema cache` } };
        if (failInsert[table]) { failInsert[table] -= 1; return { data: null, error: { message: `${table} insert failed` } }; }
        const inserted = { id: `${table}-${++seq}`, created_at: new Date(Date.now() + seq).toISOString(), ...row };
        tables[table].push(inserted);
        return { data: { id: inserted.id }, error: null };
      }
      const found = tables[table].filter((r) => filters.every((f) => f(r)));
      if (op === 'delete') {
        tables[table] = tables[table].filter((r) => !found.includes(r));
        if (table === 'families') tables.kids = tables.kids.filter((k) => !found.some((f) => f.id === k.family_id));
        return { data: null, error: null };
      }
      if (head) return { data: null, count: found.length, error: null };
      let rows = found.map((r) => (wantKids ? { ...r, kids: tables.kids.filter((k) => k.family_id === r.id) } : r));
      if (limitN != null) rows = rows.slice(0, limitN);
      return { data: one ? rows[0] ?? null : rows, error: null };
    }
    return api;
  }
  return { tables, failInsert, client: { from } };
}

const input = (over = {}) => ({ athleteName: 'Sam Rivera', email: 'Parent@Example.com', sessionTypeId: SESSION_TYPE, sessions: 5, priceCents: 25000, ...over });

beforeEach(() => guard.resetActionGuardState());

test('new customer: family, athlete and pack are created together; kids get no tenant_id', async () => {
  const db = fakeDb();
  const res = await assignPack(db.client, TENANT, input());
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(db.tables.families.length, 1);
  assert.equal(db.tables.families[0].tenant_id, TENANT);
  assert.equal(db.tables.families[0].parent_email, 'parent@example.com');
  // A new family gets a home location in its own tenant, so the athlete can be booked.
  assert.equal(db.tables.families[0].primary_location_id, 'loc-a');
  assert.equal(db.tables.kids.length, 1);
  assert.equal('tenant_id' in db.tables.kids[0], false);
  assert.deepEqual([db.tables.kids[0].first_name, db.tables.kids[0].last_name], ['Sam', 'Rivera']);
  assert.equal(db.tables.memberships.length, 1);
  assert.equal(db.tables.memberships[0].kid_id, db.tables.kids[0].id);
  assert.equal(db.tables.memberships[0].plan_name, '5-Pack: Hitting');
  // A date-only start would sort behind plans added earlier the same day.
  assert.match(db.tables.memberships[0].started_at, /T\d{2}:\d{2}:\d{2}/);
});

test('a failed pack insert returns 500 and leaves no orphan family or athlete', async () => {
  const db = fakeDb();
  db.failInsert.memberships = 1;
  const res = await assignPack(db.client, TENANT, input());
  assert.equal(res.status, 500);
  assert.match(String(res.body.error), /Could not create pack/);
  assert.equal(db.tables.families.length, 0);
  assert.equal(db.tables.kids.length, 0);
  assert.equal(db.tables.memberships.length, 0);
});

test('a failed athlete insert removes the family it just created', async () => {
  const db = fakeDb();
  db.failInsert.kids = 1;
  const res = await assignPack(db.client, TENANT, input());
  assert.equal(res.status, 500);
  assert.equal(db.tables.families.length, 0);
});

test('retrying with the same key after a failure does not return 409 and succeeds', async () => {
  const db = fakeDb();
  db.failInsert.memberships = 1;
  const first = await assignPackIdempotent(db.client, TENANT, input(), 'key-1');
  assert.equal(first.status, 500);
  const retry = await assignPackIdempotent(db.client, TENANT, input(), 'key-1');
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  assert.equal(db.tables.families.length, 1);
  assert.equal(db.tables.memberships.length, 1);
});

test('validation errors and thrown errors release the key too', async () => {
  const db = fakeDb();
  const bad = await assignPackIdempotent(db.client, TENANT, input({ sessionTypeId: 'missing' }), 'key-2');
  assert.equal(bad.status, 400);
  const throwing = { from() { throw new Error('network down'); } };
  await assert.rejects(assignPackIdempotent(throwing, TENANT, input(), 'key-2'), /network down/);
  const ok = await assignPackIdempotent(db.client, TENANT, input(), 'key-2');
  assert.equal(ok.status, 200);
});

test('a duplicate of a successful request replays the first result without a second pack', async () => {
  const db = fakeDb();
  const first = await assignPackIdempotent(db.client, TENANT, input(), 'key-3');
  const dup = await assignPackIdempotent(db.client, TENANT, input(), 'key-3');
  assert.equal(first.status, 200);
  assert.equal(dup.status, 200);
  assert.equal(dup.body.membershipId, first.body.membershipId);
  assert.equal(db.tables.memberships.length, 1);
});

test('a concurrent duplicate is rejected with 409 only while the first is in flight', async () => {
  const db = fakeDb();
  const pending = assignPackIdempotent(db.client, TENANT, input(), 'key-4');
  const concurrent = await assignPackIdempotent(db.client, TENANT, input(), 'key-4');
  assert.equal(concurrent.status, 409);
  assert.equal((await pending).status, 200);
  assert.equal(db.tables.memberships.length, 1);
});

test('existing family without the named athlete gets that athlete, not the first child', async () => {
  const db = fakeDb();
  db.tables.families.push({ id: 'fam-1', tenant_id: TENANT, parent_email: 'parent@example.com', created_at: '2026-01-01' });
  db.tables.kids.push({ id: 'kid-older', family_id: 'fam-1', first_name: 'Alex', last_name: 'Rivera' });
  const res = await assignPack(db.client, TENANT, input());
  assert.equal(res.status, 200);
  assert.equal(db.tables.families.length, 1);
  assert.equal(db.tables.kids.length, 2);
  const sam = db.tables.kids.find((k) => k.first_name === 'Sam');
  assert.equal(sam.family_id, 'fam-1');
  assert.equal(db.tables.memberships[0].kid_id, sam.id);
});

test('existing family with the named athlete reuses that athlete', async () => {
  const db = fakeDb();
  db.tables.families.push({ id: 'fam-1', tenant_id: TENANT, parent_email: 'PARENT@example.com', created_at: '2026-01-01' });
  db.tables.kids.push({ id: 'kid-alex', family_id: 'fam-1', first_name: 'Alex', last_name: 'Rivera' });
  db.tables.kids.push({ id: 'kid-sam', family_id: 'fam-1', first_name: 'sam', last_name: 'rivera' });
  const res = await assignPack(db.client, TENANT, input());
  assert.equal(res.status, 200);
  assert.equal(db.tables.kids.length, 2);
  assert.equal(db.tables.memberships[0].kid_id, 'kid-sam');
  assert.equal(db.tables.memberships[0].family_id, 'fam-1');
});

test('family lookup stays inside the owner tenant and prefers a family with athletes over an orphan', async () => {
  const db = fakeDb();
  db.tables.families.push({ id: 'fam-other', tenant_id: OTHER_TENANT, parent_email: 'parent@example.com', created_at: '2025-01-01' });
  db.tables.kids.push({ id: 'kid-other', family_id: 'fam-other', first_name: 'Sam', last_name: 'Rivera' });
  db.tables.families.push({ id: 'fam-orphan', tenant_id: TENANT, parent_email: 'parent@example.com', created_at: '2026-01-01' });
  db.tables.families.push({ id: 'fam-real', tenant_id: TENANT, parent_email: 'parent@example.com', created_at: '2026-02-01' });
  db.tables.kids.push({ id: 'kid-real', family_id: 'fam-real', first_name: 'Sam', last_name: 'Rivera' });
  const res = await assignPack(db.client, TENANT, input());
  assert.equal(res.status, 200);
  assert.equal(db.tables.memberships[0].family_id, 'fam-real');
  assert.equal(db.tables.memberships[0].kid_id, 'kid-real');
});

test('matchAthlete: first name alone matches a single athlete; ambiguous first names do not', () => {
  const kids = [{ id: 'a', first_name: 'Sam', last_name: 'Rivera' }, { id: 'b', first_name: 'Alex', last_name: 'Rivera' }];
  assert.equal(matchAthlete(kids, 'sam', null)?.id, 'a');
  assert.equal(matchAthlete(kids, 'Sam', 'Lee'), null);
  assert.equal(matchAthlete([...kids, { id: 'c', first_name: 'Sam', last_name: 'Lee' }], 'Sam', null), null);
});

test('withIdempotencyHold releases in-flight claims but never a completed result', async () => {
  const key = 'route:tenant:k';
  const early = await guard.withIdempotencyHold(async (hold) => {
    assert.equal(guard.claimIdempotencyKey(key).state, 'acquired');
    hold.key = key;
    return 'early-return';
  });
  assert.equal(early, 'early-return');
  assert.equal(guard.claimIdempotencyKey(key).state, 'acquired', 'early return released the claim');
  guard.releaseIdempotencyKey(key);

  await guard.withIdempotencyHold(async (hold) => {
    guard.claimIdempotencyKey(key);
    hold.key = key;
    guard.completeIdempotencyKey(key, 200, { ok: true });
  });
  assert.equal(guard.claimIdempotencyKey(key).state, 'replay', 'completed result stays replayable');
});

test('every route that claims an idempotency key releases it through withIdempotencyHold', () => {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === 'route.ts') files.push(full);
    }
  };
  walk(path.join(root, 'app'));
  const claiming = files.filter((f) => fs.readFileSync(f, 'utf8').includes('claimIdempotencyKey('));
  const viaLib = files.filter((f) => fs.readFileSync(f, 'utf8').includes('assignPackIdempotent('));
  assert.ok(claiming.length >= 10, `expected the guarded routes, found ${claiming.length}`);
  assert.ok(viaLib.length === 1, 'Assign Pack route uses the shared idempotent helper');
  for (const f of claiming) {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(src.includes('withIdempotencyHold('), `${path.relative(root, f)} must wrap its handler in withIdempotencyHold`);
    assert.ok(/hold\.key = \w+;/.test(src), `${path.relative(root, f)} must record the acquired key on the hold`);
  }
});
