// Owners/admins/super_admins must not need a staff_locations row, and the call notes
// panel must show failures instead of hiding them (Front Desk test run, 2026-12-24).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const migration = fs.readFileSync(path.join(__dirname, '../../supabase/migrations/20270105000000_crm_owner_admin_location_access.sql'), 'utf8');
const panel = fs.readFileSync(path.join(__dirname, '../components/crm/CallNotesPanel.tsx'), 'utf8');

test('crm_can_access lets owner, admin and super_admin of the tenant through, and keeps the tenant and location checks', () => {
  const fn = /CREATE OR REPLACE FUNCTION public\.crm_can_access[\s\S]*?\$\$;/.exec(migration)?.[0] || '';
  assert.match(fn, /app_role'\s*IN \('owner', 'admin', 'super_admin'\)/);
  assert.match(fn, /p_tenant = \(auth\.jwt\(\)->>'tenant_id'\)::uuid/);
  assert.match(fn, /FROM locations WHERE id = p_location AND tenant_id = p_tenant/);
  assert.match(fn, /staff_locations/, 'staff and coaches still need their grant');
});

test('crm_messaging_control is patched in place and fails loudly if its text changed', () => {
  assert.match(migration, /pg_get_functiondef/);
  assert.match(migration, /RAISE EXCEPTION 'crm_messaging_control staff_locations check found but not in the expected form/);
  assert.match(migration, /EXECUTE replace\(def, needle, ''\)/);
});

test('call notes and tasks get table privileges and a tenant-scoped policy', () => {
  assert.match(migration, /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.crm_lead_notes TO authenticated/);
  assert.match(migration, /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.crm_action_items TO authenticated/);
  for (const policy of ['tenant_crm_notes', 'tenant_crm_actions']) {
    const body = new RegExp(`CREATE POLICY "${policy}"[\\s\\S]*?;\\n`).exec(migration)?.[0] || '';
    assert.match(body, /tenant_id = NULLIF\(auth\.jwt\(\)->>'tenant_id', ''\)::uuid/, `${policy} is tenant scoped`);
  }
});

test('the call notes panel reports load and save failures', () => {
  assert.match(panel, /const \[error, setError\] = useState<string \| null>\(null\)/);
  assert.match(panel, /notesRes\.error \|\| actionsRes\.error/);
  assert.match(panel, /The note was not saved/);
  assert.match(panel, /The task was not saved/);
  assert.match(panel, /role="alert"/);
});
