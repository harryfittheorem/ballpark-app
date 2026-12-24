// Runs the staff role fix against a throwaway local PostgreSQL. No network, no live database.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const FIX = 'supabase/security-fix/staff_roles.sql';
const UNDO = 'supabase/security-fix/staff_roles_undo.sql';

const SCHEMA = `
CREATE ROLE anon; CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text, banned_until timestamptz,
  raw_user_meta_data jsonb NOT NULL DEFAULT '{}', raw_app_meta_data jsonb NOT NULL DEFAULT '{}');
CREATE TABLE tenants(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text UNIQUE);
CREATE TABLE super_admins(user_id uuid);
CREATE TABLE locations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, name text);
CREATE TABLE families(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, parent_user_id uuid,
  parent_first_name text, parent_last_name text, parent_phone text, parent_email text, primary_location_id uuid, role text DEFAULT 'parent');
CREATE TABLE coaches(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, user_id uuid UNIQUE,
  first_name text, last_name text, is_active boolean, capabilities jsonb);
CREATE TABLE training_rules(id uuid); CREATE TABLE training_courses(id uuid);
INSERT INTO tenants(slug) VALUES('club');
`;

test('staff roles can only come from server-written metadata', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'staff-role-'));
  const data = path.join(dir, 'data');
  const run = (bin, args, input) => execFileSync(bin, args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  run('initdb', ['-D', data, '-A', 'trust', '-U', 'postgres']);
  run('pg_ctl', ['-D', data, '-o', `-k ${dir} -c listen_addresses=''`, '-l', path.join(dir, 'log'), '-w', 'start']);
  const sql = (text) => run('psql', ['-h', dir, '-U', 'postgres', '-d', 'postgres', '-qtAX', '-v', 'ON_ERROR_STOP=1'], text).trim();
  let n = 0;
  const signup = (user, app = {}) => {
    n += 1;
    const id = `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
    sql(`INSERT INTO auth.users(id, email, raw_user_meta_data, raw_app_meta_data)
      VALUES('${id}', 'u${n}@example.test', '${JSON.stringify({ tenant_slug: 'club', first_name: 'A', last_name: 'B', ...user })}', '${JSON.stringify(app)}')`);
    return id;
  };
  const role = (id) => sql(`SELECT custom_access_token_hook('{"user_id":"${id}","claims":{}}')->'claims'->>'app_role'`);
  const count = (table, column, id) => Number(sql(`SELECT count(*) FROM ${table} WHERE ${column}='${id}'`));
  const grant = (id, app) => sql(`UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data || '${JSON.stringify(app)}' WHERE id='${id}'`);

  try {
    sql(SCHEMA);
    sql(read(UNDO));
    sql('CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_user()');

    // The hole, as installed today.
    const owner = signup({ app_role: 'owner' });
    const admin = signup({ app_role: 'admin' });
    const coach = signup({ app_role: 'coach' });
    assert.equal(role(signup({ app_role: 'owner' })), 'owner');
    assert.equal(role(coach), 'coach');

    assert.throws(() => sql(read(FIX)), /run the reviewed staff backfill first/);
    assert.equal(role(owner), 'owner', 'a refused run changes nothing');

    grant(owner, { app_role: 'owner', tenant_slug: 'club', role_reviewed: true });
    grant(admin, { app_role: 'admin', tenant_slug: 'club', role_reviewed: true });
    sql(read(FIX));

    // Existing staff keep access.
    assert.equal(role(owner), 'owner');
    assert.equal(role(admin), 'admin');
    assert.equal(role(coach), 'coach');

    // Self-signups asking for staff roles get nothing.
    for (const asked of ['owner', 'admin', 'coach', 'staff']) {
      const id = signup({ app_role: asked });
      assert.equal(role(id), '', asked);
      assert.equal(count('coaches', 'user_id', id), 0);
      assert.equal(count('families', 'parent_user_id', id), 0);
    }

    // Parents are unchanged, and editing their own metadata grants nothing.
    const parent = signup({});
    assert.equal(role(parent), 'parent');
    sql(`UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data || '{"app_role":"owner"}' WHERE id='${parent}'`);
    assert.equal(role(parent), 'parent');

    // Server-created coach: the account is inserted first, then given its role.
    const invited = signup({ app_role: 'coach' });
    grant(invited, { app_role: 'coach', tenant_slug: 'club' });
    assert.equal(role(invited), 'coach');
    // Role present at insert works too, and never twice.
    const direct = signup({ app_role: 'coach' }, { app_role: 'coach', tenant_slug: 'club' });
    assert.equal(count('coaches', 'user_id', direct), 1);
    // A deactivated coach is not switched back on.
    sql(`UPDATE coaches SET is_active=false WHERE user_id='${direct}'`);
    grant(direct, { app_role: 'coach' });
    assert.equal(role(direct), '');

    sql(read(UNDO));
    assert.equal(role(signup({ app_role: 'owner' })), 'owner', 'undo restores the previous functions');
  } finally {
    run('pg_ctl', ['-D', data, '-m', 'immediate', 'stop']);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the backfill writes only reviewed rows', async () => {
  const { candidates, toCsv, fromCsv, plan } = await import('../scripts/staff-role-backfill.mjs');
  const rows = candidates(
    [
      { id: 'o', email: 'o@example.test', user_metadata: { app_role: 'owner', tenant_slug: 'club' } },
      { id: 'c', email: '=c@example.test', user_metadata: { app_role: 'owner', tenant_slug: 'other' } },
      { id: 'p', email: 'p@example.test', user_metadata: {} },
    ],
    [{ user_id: 'c', tenant_id: 't', is_active: true }],
    [{ id: 't', slug: 'club' }],
  );
  assert.deepEqual(rows.map((r) => [r.user_id, r.role, r.tenant_slug]), [['o', 'owner', 'club'], ['c', 'coach', 'club']]);
  const read1 = fromCsv(toCsv(rows));
  assert.deepEqual(plan(read1), { approved: [], rejected: [] });
  read1[0].approve = 'yes';
  read1[1].approve = 'no';
  assert.equal(plan(read1).approved[0].user_id, 'o');
  assert.equal(plan(read1).rejected[0].user_id, 'c');
});

test('membership functions never read a role from user_metadata', () => {
  for (const name of ['pause-membership', 'resume-membership']) {
    assert.doesNotMatch(read(`supabase/functions/${name}/index.ts`), /user_metadata\??\.app_role/);
  }
});
