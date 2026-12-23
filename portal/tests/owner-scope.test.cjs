// Location limits for the owner portal: two sibling locations (A, B), a second
// tenant (C) and records with no location. No network: Supabase is a small
// stand-in that applies the same location filters to its rows.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const compile = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, file);
require.extensions['.ts'] = compile; require.extensions['.tsx'] = compile;
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request.startsWith('@/')) {
    const base = path.join(root, request.slice(2));
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`]) if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return resolve.call(this, request, ...rest);
};
global.WebSocket ??= class {};
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.example';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T1 = uuid(1), T2 = uuid(2), A = uuid(11), B = uuid(12), C = uuid(21);
const SITES = { [A]: { id: A, tenantId: T1, name: 'Plano' }, [B]: { id: B, tenantId: T1, name: 'Frisco' }, [C]: { id: C, tenantId: T2, name: 'Other' } };
// Every table holds one row per location, plus one with none.
const rowIds = { [A]: uuid(101), [B]: uuid(102), [C]: uuid(103), none: uuid(104) };
const ROWS = [[A, T1], [B, T1], [C, T2], ['none', T1]].map(([site, tenant]) => ({
  id: rowIds[site], site, tenant, parent_email: `${site}@example.test`, stripe_subscription_id: `sub_${site}`,
}));

let session, live, liveError, calls;
beforeEach(() => { session = null; live = {}; liveError = false; calls = []; });
global.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url ?? input);
  const table = url.pathname.split('/').at(-1);
  calls.push({ url, table, method: init.method ?? 'GET' });
  if (url.host !== 'db.example') throw new Error(`Unexpected network call: ${url}`);
  if (table === 'agent_live_access') {
    if (liveError) return Response.json({ message: 'unavailable' }, { status: 500 });
    return Response.json(live[JSON.parse(init.body).p_user] ?? null);
  }
  let rows = table === 'locations' ? Object.values(SITES).map((s) => ({ id: s.id, site: s.id, tenant: s.tenantId })) : ROWS;
  for (const [key, value] of url.searchParams) {
    const list = /in\.\(([^)]*)\)/.exec(value)?.[1].split(',').map((v) => v.replaceAll('"', ''));
    if (/location_id/.test(key + value) && list) rows = rows.filter((row) => list.includes(row.site));
    else if (key === 'id' && list) rows = rows.filter((row) => list.includes(row.id));
    else if (key === 'tenant_id') rows = rows.filter((row) => value === `eq.${row.tenant}`);
    else if (key === 'or' && /ilike/.test(value)) rows = rows.filter((row) => value.includes(row.parent_email) || value.includes(`"${row.stripe_subscription_id}"`.replaceAll('_', '\\\\_')));
  }
  return new Response(init.method === 'HEAD' ? null : JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json', 'content-range': `0-${rows.length}/${rows.length}` } });
};

function stub(request, exports) {
  const file = Module._resolveFilename(request, module);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
stub('@/lib/supabase/requestAuth', {
  getRequestAuth: async () => ({ client: null, session, user: session?.user ?? null }),
  getSessionHint: async () => ({ userId: session?.user.id ?? null }),
});
const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
const person = (id, role, tenant = T1) => ({ access_token: jwt({ sub: id, app_role: role, tenant_id: tenant }), user: { id, app_metadata: {} } });
const access = (ids, tenantWide = false, tenantId = T1) => ({ effectiveRole: 'owner', tenantId, tenantWide, locations: ids.map((id) => SITES[id]) });
const OWNER = uuid(900);
function signIn(ids, wide = false) { session = person(OWNER, 'owner'); live[OWNER] = ids && access(ids, wide); }

const { ownerRoute, ownerPage, ownerAction, parentEmailRefs } = require('../lib/owner/scope.ts');
const { activeOwnerScope, outsideOwnerScope } = require('../lib/owner/scopeStore.ts');
const { ownerScopedUrl, ownerTableRule } = require('../lib/agent/scopedFetch.ts');
const { createServiceClient } = require('../lib/supabase/serviceClient.ts');
const { execution } = require('../lib/agent/requestScope.ts');

const families = async () => (await createServiceClient().from('families').select('id').eq('tenant_id', T1)).data.map((row) => row.site);
/** A handler whose side effects are visible, like a Stripe charge or an email. */
function handler(options) {
  const effects = [];
  const run = ownerRoute(async () => { effects.push('ran'); return Response.json({ rows: await families() }); }, options);
  return { run, effects };
}
const req = (body, query = '', headers = {}) => new Request(`https://club.example/api/owner/x${query}`, body ? { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } } : { headers });

test('reads return only the assigned location, or all assigned locations combined', async () => {
  signIn([A]);
  assert.deepEqual((await (await handler().run(req())).json()).rows, [A]);
  signIn([A, B]);
  assert.deepEqual((await (await handler().run(req())).json()).rows, [A, B], 'both locations together, but not the family without one');
});

test('tenant-wide owners, HQ, admins and coaches are not filtered and owner lookups are not run for other roles', async () => {
  signIn([A, B], true);
  assert.deepEqual((await (await handler({ tenantWide: true }).run(req())).json()).rows, [A, B, 'none']);
  for (const role of ['super_admin', 'admin', 'coach']) {
    session = person(uuid(901), role); calls = [];
    assert.deepEqual((await (await handler({ tenantWide: true }).run(req({ kidId: rowIds[B] }))).json()).rows, [A, B, 'none'], role);
    assert.ok(!calls.some((call) => call.table === 'agent_live_access'), role);
  }
});

test('"tenant-wide" that no longer covers every active location is treated as assigned locations', async () => {
  signIn([A], true);
  assert.deepEqual((await (await handler().run(req())).json()).rows, [A]);
});

test('no assignment and a failed lookup load nothing and never fall back to every location', async () => {
  signIn(null);
  let { run, effects } = handler();
  let res = await run(req());
  assert.equal(res.status, 403); assert.equal((await res.json()).code, 'no_location_assigned'); assert.deepEqual(effects, []);
  signIn([]);
  assert.equal((await run(req())).status, 403);
  signIn([A], true); liveError = true;
  res = await run(req());
  assert.equal(res.status, 503); assert.equal((await res.json()).notPerformed, true); assert.deepEqual(effects, []);
  liveError = false; live[OWNER] = access([C], true, T2);
  assert.equal((await run(req())).status, 503, 'access for another tenant is never used');
});

const kinds = {
  kidId: rowIds, family_id: rowIds, membershipId: rowIds, transactionId: rowIds, booking_id: rowIds, orderId: rowIds,
  waitlistId: rowIds, chargeId: rowIds, coachId: rowIds, announcementId: rowIds, videoId: null, location_id: { [A]: A, [B]: B, [C]: C, none: uuid(999) },
};
test('writes refuse a sibling, another tenant, a location-less or a missing record before any side effect', async () => {
  signIn([A]);
  for (const [key, ids] of Object.entries(kinds)) {
    if (!ids) continue;
    const { run, effects } = handler();
    const refusals = new Set();
    for (const id of [ids[B], ids[C], ids.none, uuid(555)]) {
      const res = await run(req({ nested: [{ [key]: id }] }));
      assert.equal(res.status, 403, `${key} ${id}`);
      refusals.add(await res.text());
    }
    assert.equal(refusals.size, 1, 'the refusal never says whether the record exists');
    assert.equal(JSON.parse([...refusals][0]).notPerformed, true);
    assert.deepEqual(effects, [], key);
    assert.equal((await run(req({ [key]: ids[A] }))).status, 200, key);
  }
});

test('the member card route refuses another location’s membership before touching Stripe', async () => {
  signIn([A]);
  const route = require('../app/api/owner/memberships/[id]/card/route.ts');
  const context = { params: Promise.resolve({ id: rowIds[B] }) };
  for (const [method, body] of [['POST'], ['PUT', { setup_intent_id: 'seti_1' }]]) {
    const res = await route[method](new Request('https://club.example/api/owner/memberships/x/card', { method, body: body && JSON.stringify(body) }), context);
    assert.equal(res.status, 403, method);
    assert.equal((await res.json()).code, 'location_scope_denied');
  }
});

test('records named in the address, the query or a contact id are checked too', async () => {
  signIn([A]);
  const { run, effects } = handler({ ids: { id: 'membership' } });
  assert.equal((await run(req(), { params: Promise.resolve({ id: rowIds[B] }) })).status, 403);
  assert.equal((await run(req(null, `?location=x&kidId=${rowIds[B]}`))).status, 403);
  assert.equal((await run(req({ contact_id: `family:${rowIds[B]}` }))).status, 403);
  assert.equal((await run(req({ kidId: 'not-an-id' }))).status, 403);
  assert.deepEqual(effects, []);
  assert.equal((await run(req(), { params: Promise.resolve({ id: rowIds[A] }) })).status, 200);
});

test('a repeated key or a mislabelled body cannot hide a sibling record from the check', async () => {
  signIn([A]);
  const { run, effects } = handler({ ids: { id: 'membership' } });
  const [mine, theirs] = [rowIds[A], rowIds[B]];
  for (const [first, second] of [[theirs, mine], [mine, theirs]]) {
    assert.equal((await run(req(null, `?kidId=${first}&kidId=${second}`))).status, 403);
    assert.equal((await run(req(null, `?id=${first}&id=${second}`))).status, 403);
    assert.equal((await run(req(null, `?contact_id=family:${first}&contact_id=family:${second}`))).status, 403);
    const form = new FormData(); form.append('kid_id', first); form.append('kid_id', second);
    assert.equal((await run(new Request('https://club.example/x', { method: 'POST', body: form }))).status, 403);
  }
  // Handlers call req.json() whatever the header says.
  for (const type of ['application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'image/png', 'text/plain']) {
    assert.equal((await run(req({ kidId: theirs }, '', { 'content-type': type }))).status, 403, type);
  }
  assert.deepEqual(effects, []);

  const crm = handler({ crm: true });
  for (const query of ['?preview=0&preview=1', '?preview=1&preview=0']) assert.equal((await crm.run(req(null, `${query}&kidId=${theirs}`))).status, 403, query);
  assert.deepEqual(crm.effects, []);

  let ran = 0;
  const form = new FormData(); form.append('location_id', B); form.append('location_id', A);
  await assert.rejects(ownerAction({}, async () => { ran += 1; })(form), { code: 'location_scope_denied' });
  assert.equal(ran, 0);
});

test('an owner token that could not be verified never reaches the handler', async () => {
  const { run, effects } = handler();
  const headers = { authorization: `Bearer ${person(uuid(903), 'owner').access_token}` };
  assert.equal((await run(req(null, '', headers), undefined, async () => null)).status, 401);
  assert.equal((await run(req(null, '', headers), undefined, async () => { throw new Error('unreachable'); })).status, 401);
  assert.deepEqual(effects, []);
});

test('a bulk request with one out-of-scope target is refused whole', async () => {
  signIn([A]);
  const { run, effects } = handler({ refs: parentEmailRefs });
  assert.equal((await run(req({ recipients: [{ parentEmail: `${A}@example.test` }, { parentEmail: `${B}@example.test` }] }))).status, 403);
  assert.deepEqual(effects, []);
  assert.equal((await run(req({ recipients: [{ parentEmail: `${A}@example.test` }] }))).status, 200);
});

test('shared settings: scoped owners may read but not change them', async () => {
  signIn([A]);
  const { run, effects } = handler({ tenantWide: 'write' });
  assert.equal((await run(req())).status, 200);
  assert.equal((await run(req({ name: 'x' }))).status, 403);
  assert.deepEqual(effects, ['ran']);
});

test('mobile bearer sessions are limited the same way, and two different owners at once are refused', async () => {
  const mobile = person(uuid(902), 'owner'); live[uuid(902)] = access([A]);
  const lookup = async (token) => (token === mobile.access_token ? mobile : null);
  const headers = { authorization: `Bearer ${mobile.access_token}` };
  const { run, effects } = handler();
  assert.deepEqual((await (await run(req(null, '', headers), undefined, lookup)).json()).rows, [A]);
  assert.equal((await run(req({ kidId: rowIds[B] }, '', headers), undefined, lookup)).status, 403);
  assert.deepEqual(effects, ['ran']);
  signIn([A, B], true);
  assert.equal((await run(req(null, '', headers), undefined, lookup)).status, 503);
});

test('delegated agent calls keep their own grant scope', async () => {
  signIn(null);
  const { run } = handler();
  const res = await execution.run({ ctx: { tenantId: T1, effectiveLocationIds: [B] }, name: 'members' }, () => run(req()));
  assert.deepEqual((await res.json()).rows, [B]);
});

test('pages: another location’s record is the normal not-found page; no access goes to the explanation', async () => {
  let rendered = 0;
  const page = ownerPage(async () => { rendered += 1; return activeOwnerScope()?.ids ?? null; }, { ids: { id: 'kid' } });
  const open = (id) => page({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) });
  const digest = (value) => (error) => String(error.digest).includes(value);
  signIn([A]);
  await assert.rejects(open(rowIds[B]), digest('404'));
  await assert.rejects(open(rowIds.none), digest('404'));
  assert.equal(rendered, 0);
  assert.deepEqual(await open(rowIds[A]), [A]);
  signIn(null); await assert.rejects(open(rowIds[A]), digest('/no-location;'));
  signIn([A]); liveError = true; await assert.rejects(open(rowIds[A]), digest('/no-location?reason=unverified'));
  liveError = false; signIn([A, B], true);
  assert.equal(await open(rowIds[B]), null, 'tenant-wide pages are not filtered');
});

test('server actions refuse out-of-scope targets in their own error shape', async () => {
  signIn([A]);
  let ran = 0;
  const soft = ownerAction({ args: ['booking_id'], soft: true }, async () => { ran += 1; return { ok: true }; });
  assert.equal((await soft(rowIds[B])).ok, false);
  await assert.rejects(ownerAction({}, async () => { ran += 1; })({ locationId: B }), { code: 'location_scope_denied' });
  await assert.rejects(ownerAction({ tenantWide: true, redirectTo: '/admin/settings' }, async () => { ran += 1; })(new FormData()), (e) => e.digest.includes('/admin/settings?error='));
  assert.equal(ran, 0);
  assert.deepEqual(await soft(rowIds[A]), { ok: true });
});

test('an uniqueness check may look past the limit without widening the reads around it', async () => {
  signIn([A]);
  let seen;
  await ownerRoute(async () => { seen = [await families(), await outsideOwnerScope(families), await families()]; return new Response(); })(req());
  assert.deepEqual(seen, [[A], [A, B, 'none'], [A]]);
});

test('payment rows follow the family home, and a walk-in sale follows its till', () => {
  const q = ownerScopedUrl(new URL('https://db.example/rest/v1/payment_events?select=id'), [A, B]).searchParams;
  assert.equal(q.get('agent_home.primary_location_id'), `in.(${A},${B})`);
  assert.equal(q.get('agent_order.location_id'), `in.(${A},${B})`);
  assert.match(q.get('or'), /family_id\.is\.null,membership_id\.is\.null,agent_order\.not\.is\.null/);
  for (const table of ['memberships', 'payment_events', 'billing_adjustments', 'coach_messages', 'membership_admin_events', 'swings']) {
    const select = ownerScopedUrl(new URL(`https://db.example/rest/v1/${table}?select=id`), [A]).searchParams.get('select');
    // A join on the table name would take over the page's own `memberships.plan_type` style filters.
    assert.doesNotMatch(select, /:(memberships|families|kids|payment_events|pos_orders)\b/, table);
  }
  assert.throws(() => ownerScopedUrl(new URL('https://db.example/rest/v1/brand_new_table'), [A]), /No owner location rule/);
});

// ── Completeness: a new page, route, action or table cannot skip the limit ──
const walk = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const inventory = fs.readFileSync(path.join(root, '..', 'docs/owner-location-scope.md'), 'utf8');
const listed = (file) => inventory.includes(`\`${file}\``);

test('every endpoint is limited or explained in the inventory', () => {
  const loose = walk('app/api').filter((file) => file.endsWith('route.ts') && !listed(file)).filter((file) => {
    const source = read(file);
    return /export (async )?function (GET|POST|PUT|PATCH|DELETE)\b/.test(source)
      || (source.match(/export const (GET|POST|PUT|PATCH|DELETE)\s*=\s*(?!ownerRoute\()/) !== null) || !source.includes('ownerRoute(');
  });
  assert.deepEqual(loose, []);
});

test('every page an owner can open is limited or explained in the inventory', () => {
  const loose = walk('app').filter((file) => file.endsWith('page.tsx') && !listed(file) && !/export default ownerPage\(/.test(read(file))
    && !/^export \{ ?default(, dynamic)? ?\} from '@\/(app\/admin\/check-in\/page|components\/agents\/AgentPage)'/m.test(read(file)));
  assert.deepEqual(loose, []);
});

test('every server action is limited or explained in the inventory', () => {
  const loose = [...walk('app'), ...walk('components'), ...walk('lib')].filter((file) => /\.tsx?$/.test(file) && /^['"]use server['"]/m.test(read(file)) && !listed(file) && /^export async function/m.test(read(file)));
  assert.deepEqual(loose, []);
});

test('every table the portal reads has a location rule', () => {
  const missing = new Set();
  for (const file of [...walk('app'), ...walk('lib')].filter((f) => /\.tsx?$/.test(f) && !/^(app|lib)\/hq\b|^app\/api\/hq\b/.test(f))) {
    for (const [, table] of read(file).matchAll(/\.from\(\s*['"]([a-z_]+)['"]/g)) if (ownerTableRule(table) === 'unknown') missing.add(`${table} (${file})`);
  }
  assert.deepEqual([...missing], []);
});

test('no endpoint an owner can call builds its own database client around the limit', () => {
  const raw = walk('app').filter((file) => /\.tsx?$/.test(file) && !/^app\/api\/(hq|auth|platform)\//.test(file) && /createServerClient\(/.test(read(file)));
  assert.deepEqual(raw, []);
});
