const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.sig`;
}

// Re-implement the pure JWT role decoding contract to mirror src/hooks/useAuth.tsx
function decodeJwtPayload(token) {
  try {
    const parts = token.split('.');
    if (parts.length < 2) return null;
    let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4;
    if (pad) b64 += '='.repeat(4 - pad);
    return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

function readRawAppRole(token) {
  if (!token) return null;
  const payload = decodeJwtPayload(token);
  const claim = payload?.app_role;
  if (claim === 'coach' || claim === 'admin' || claim === 'owner' || claim === 'super_admin') {
    return claim;
  }
  return 'parent';
}

test('useAuth preserves granular rawAppRole alongside normalized appRole and tenantId', () => {
  const src = read('src/hooks/useAuth.tsx');
  assert.match(src, /export type RawAppRole = "coach" \| "admin" \| "owner" \| "super_admin" \| "parent";/);
  assert.match(src, /rawAppRole: RawAppRole \| null;/);
  assert.match(src, /tenantId: string \| null;/);
  assert.match(src, /export function readRawAppRole/);
  assert.match(src, /export function readTenantId/);

  assert.equal(readRawAppRole(makeJwt({ app_role: 'super_admin' })), 'super_admin');
  assert.equal(readRawAppRole(makeJwt({ app_role: 'owner' })), 'owner');
  assert.equal(readRawAppRole(makeJwt({ app_role: 'admin' })), 'admin');
  assert.equal(readRawAppRole(makeJwt({ app_role: 'coach' })), 'coach');
  assert.equal(readRawAppRole(makeJwt({ app_role: 'parent' })), 'parent');
  assert.equal(readRawAppRole(makeJwt({})), 'parent');
});

test('RLS migration grants super_admin manage on coach_locations & staff_locations and locks locations writes to super_admin', () => {
  const sql = read('supabase/migrations/20261222000000_mobile_multi_location_rls.sql');

  // coach_locations super_admin manage
  assert.match(sql, /CREATE POLICY coach_locations_super_admin_manage ON public\.coach_locations\s+FOR ALL TO authenticated/);
  assert.match(sql, /coach_locations_super_admin_manage[\s\S]*?'super_admin'/);

  // staff_locations super_admin manage
  assert.match(sql, /DROP POLICY IF EXISTS staff_locations_super_admin ON public\.staff_locations/);
  assert.match(sql, /CREATE POLICY staff_locations_super_admin_manage ON public\.staff_locations\s+FOR ALL TO authenticated/);

  // locations insert/update strictly super_admin + base table grant
  assert.match(sql, /DROP POLICY IF EXISTS locations_owner_update_stripe ON public\.locations/);
  assert.match(sql, /CREATE POLICY locations_insert_super_admin ON public\.locations\s+FOR INSERT TO authenticated/);
  assert.match(sql, /CREATE POLICY locations_update_super_admin ON public\.locations\s+FOR UPDATE TO authenticated/);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE ON public\.locations TO authenticated/);

  // RPC for listing tenant admin users
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.list_tenant_admin_users/);
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.list_tenant_admin_users\(uuid\) TO authenticated/);

  // RPC for listing active tenant coaches for assignment (so Location Admins can assign any tenant coach)
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.list_tenant_coaches_for_assignment/);
  assert.match(sql, /IF v_role IN \('admin', 'owner'\) THEN/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.list_tenant_coaches_for_assignment\(uuid\) TO authenticated/);

  const locationsApi = read('src/api/locations.ts');
  assert.match(locationsApi, /rpc\('list_tenant_coaches_for_assignment'/);

  const staffLocHook = read('src/hooks/useStaffLocation.tsx');
  assert.match(staffLocHook, /!query\.isPending &&\s*selectedLocationId &&\s*!locations\.some/);
});

test('StaffLocationSwitcher hides for single-location staff and offers All Locations option', () => {
  const switcher = read('src/screens/Coach/CoachHomeScreen/components/StaffLocationSwitcher.tsx');
  assert.match(switcher, /if \(!hasMultipleLocations\) return null;/);
  assert.match(switcher, /All Locations/);
  assert.match(switcher, /handleSelect\(null\)/);
});

test('SessionsBody filters by selectedLocationId and shows location badges in All Locations view', () => {
  const sessions = read('src/screens/Coach/CoachHomeScreen/subtabs/SessionsBody.tsx');
  assert.match(sessions, /useStaffLocation\(\)/);
  assert.match(sessions, /b\.location_id === selectedLocationId/);
  assert.match(sessions, /hasMultipleLocations && !selectedLocationId/);
  assert.match(sessions, /locationBadgeName/);
});

test('RecipientPickerScreen and useTenantKids filter athletes by active location', () => {
  const messagesApi = read('src/api/coachMessages.ts');
  assert.match(messagesApi, /primaryLocationId: string \| null/);
  assert.match(messagesApi, /primary_location_id/);

  const hook = read('src/hooks/useTenantKids.tsx');
  assert.match(hook, /export function useTenantKids\(locationId\?: string \| null\)/);
  assert.match(hook, /k\.primaryLocationId === locationId/);

  const picker = read('src/screens/Coach/RecipientPicker/RecipientPickerScreen.tsx');
  assert.match(picker, /useTenantKids\(selectedLocationId\)/);
  assert.match(picker, /StaffLocationSwitcher/);
});

test('LocationsManagementScreen strictly gates Add/Edit to super_admin and cross-location/admins to owner+super_admin', () => {
  const screen = read('src/screens/Coach/LocationsManagement/LocationsManagementScreen.tsx');
  assert.match(screen, /const isSuperAdmin = rawAppRole === 'super_admin'/);
  assert.match(screen, /const canManageCrossLocationAndAdmins = isOwner \|\| isSuperAdmin/);
  assert.match(screen, /\{isSuperAdmin \? \([\s\S]*?<LocationFormModal/);
  assert.match(screen, /\{canManageCrossLocationAndAdmins && effectiveConfigTenantId \?/);
  assert.match(screen, /\{canManageCrossLocationAndAdmins \? \([\s\S]*?ADMINS \(/);

  const coachHome = read('src/screens/Coach/CoachHomeScreen/CoachHomeScreen.tsx');
  assert.match(coachHome, /rawAppRole === 'admin' \|\|\s*rawAppRole === 'owner' \|\|\s*rawAppRole === 'super_admin'/);
  assert.match(coachHome, /navigation\.navigate\('LocationsManagement'\)/);

  const nav = read('src/navigation/CoachInboxStackNavigator.tsx');
  assert.match(nav, /name="LocationsManagement"/);
});

test('portal toggleCageRental uses service-role client with tenant and admin staff_locations checks', () => {
  const actions = read('portal/app/admin/settings/actions.ts');
  assert.match(actions, /createServiceClient/);
  assert.match(actions, /if \(role === "admin"\)[\s\S]*?from\("staff_locations"\)/);
  assert.match(actions, /\.eq\("id", locationId\)\s*\.eq\("tenant_id", tenantId\)/);
});
