// Live report validation harness. Talks to the Supabase project named in portal/.env.local.
// It only ever writes to ONE throwaway tenant it creates itself ("REPORTS TEST ONLY <id>")
// and removes it afterwards. It never touches other tenants.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const ts = require('typescript');
const root = path.resolve(__dirname, '../..');

for (const line of fs.readFileSync(path.join(root, '.env.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && m[2] && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
}
const { createClient } = require('@supabase/supabase-js');

function load(file, mocks = {}) {
  const filename = path.join(root, file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  function scopedRequire(id) {
    if (Object.hasOwn(mocks, id)) return mocks[id];
    if (id.startsWith('@/') || id.startsWith('.')) {
      const target = id.startsWith('@/') ? path.join(root, id.slice(2)) : path.resolve(path.dirname(filename), id);
      const found = [target, `${target}.ts`, `${target}.tsx`, `${target}/index.ts`].find(f => fs.existsSync(f) && fs.statSync(f).isFile());
      if (found) return load(path.relative(root, found), mocks);
    }
    return require(id);
  }
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(scopedRequire, mod, mod.exports);
  return mod.exports;
}

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const uuid = () => crypto.randomUUID();
const must = (res, what) => { if (res.error) throw new Error(`${what}: ${res.error.message}`); return res.data; };

async function insert(table, rows) { return must(await sb.from(table).insert(rows).select(), `insert ${table}`); }

module.exports = { sb, load, uuid, must, insert, root };

/** Remove everything belonging to one test tenant, following foreign keys reported by the database. */
async function cleanupTenant(tenantId, authIds = []) {
  const log = [];
  const famIds = ((await sb.from('families').select('id').eq('tenant_id', tenantId)).data ?? []).map(r => r.id);
  const kidIds = famIds.length ? ((await sb.from('kids').select('id').in('family_id', famIds)).data ?? []).map(r => r.id) : [];
  const locIds = ((await sb.from('locations').select('id').eq('tenant_id', tenantId)).data ?? []).map(r => r.id);
  const tried = new Set();
  const del = async (table, col, vals) => {
    if (!vals.length) return null;
    const r = await sb.from(table).delete().in(col, vals);
    return r.error;
  };
  // Children first. Unknown children are discovered from FK errors and retried.
  const known = [
    ['payment_events', 'tenant_id', [tenantId]], ['bookings', 'tenant_id', [tenantId]], ['sessions', 'tenant_id', [tenantId]],
    ['memberships', 'tenant_id', [tenantId]], ['session_types', 'tenant_id', [tenantId]], ['coaches', 'tenant_id', [tenantId]],
    ['kids', 'id', kidIds], ['families', 'tenant_id', [tenantId]], ['tenant_config', 'tenant_id', [tenantId]],
  ];
  for (const [t, c, v] of known) { const e = await del(t, c, v); if (e) log.push(`${t}: ${e.message}`); }
  for (let pass = 0; pass < 12; pass++) {
    const e1 = await del('locations', 'id', locIds);
    const e2 = await sb.from('tenants').delete().eq('id', tenantId).then(r => r.error);
    if (!e1 && !e2) break;
    const msg = (e1 || e2).message;
    const child = [...msg.matchAll(/on table "([a-z_]+)"/g)].pop()?.[1];
    if (!child || tried.has(child + pass)) { log.push(`stuck: ${msg}`); break; }
    tried.add(child + pass);
    let e = await del(child, 'tenant_id', [tenantId]);
    if (e && /tenant_id/.test(e.message)) e = await del(child, 'location_id', locIds);
    if (e) log.push(`${child}: ${e.message}`);
  }
  for (const id of authIds) await sb.auth.admin.deleteUser(id);
  const left = (await sb.from('tenants').select('id').eq('id', tenantId)).data ?? [];
  return { removed: left.length === 0, log };
}
module.exports.cleanupTenant = cleanupTenant;

/** Remove any test tenants a crashed run left behind. */
async function sweepTestTenants() {
  const rows = (await sb.from('tenants').select('id,name').like('name', 'REPORTS TEST ONLY%')).data ?? [];
  const out = [];
  for (const r of rows) out.push([r.name, (await cleanupTenant(r.id)).removed]);
  return out;
}
module.exports.sweepTestTenants = sweepTestTenants;
