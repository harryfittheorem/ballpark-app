#!/usr/bin/env node
// =============================================================================
// scripts/provision-mcp-test-users.mjs
// =============================================================================
// Idempotently provisions and verifies the seven MCP role-wise test accounts
// in Infinite Hitting on the shared Supabase project
// (exjcwvvglthnxerzpukw.supabase.co, used by both dev preview and
// https://ih.fittcoaching.ai):
//
//   1. mcp.hq@ballpark.test            -> super_admin (network-wide)
//   2. mcp.owner@ballpark.test         -> owner (tenant-wide: Plano + Frisco)
//   3. mcp.owner.plano@ballpark.test   -> owner (location-scoped: Plano only)
//   4. mcp.admin.plano@ballpark.test   -> admin (location-scoped: Plano only)
//   5. mcp.staff.plano@ballpark.test   -> staff preset coach (Plano only)
//   6. mcp.instructor.plano@ballpark.test -> instructor coach (Plano only)
//   7. mcp.parent@ballpark.test        -> parent (negative test; rejected by MCP)
//
// Passwords are never hardcoded or committed:
//   - Set MCP_TEST_PASSWORD (12+ chars) to assign a shared password to all 7
//     accounts, OR omit it to generate a strong random password per account at
//     runtime.
//   - The script prints a ready-to-use credentials table when finished.
//
// Usage:
//   node scripts/provision-mcp-test-users.mjs
//   MCP_TEST_PASSWORD='<strong-password>' node scripts/provision-mcp-test-users.mjs
//
// Required env:
//   EXPO_PUBLIC_SUPABASE_URL
//   EXPO_PUBLIC_SUPABASE_ANON_KEY
//   SUPABASE_SERVICE_ROLE_KEY
// =============================================================================
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../portal/package.json', import.meta.url));
const { createClient } = require('@supabase/supabase-js');
const WebSocket = require('ws');

const EXPECTED_HOST = 'exjcwvvglthnxerzpukw.supabase.co';
const TENANT_ID = '00000000-0000-0000-0000-000000000001';
const TENANT_SLUG = 'infinitehitting';
const TENANT_NAME = 'Infinite Hitting';
const PLANO_NAME = 'Plano Training Center';
const FRISCO_NAME = 'Frisco Academy';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const sharedPassword = process.env.MCP_TEST_PASSWORD;

if (!url || !anonKey || !serviceKey) {
  throw new Error(
    'Missing required env: EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY',
  );
}
if (new URL(url).hostname !== EXPECTED_HOST) {
  throw new Error(`Refusing to run against unexpected database host: ${new URL(url).hostname}`);
}
if (sharedPassword !== undefined && sharedPassword.length < 12) {
  throw new Error('MCP_TEST_PASSWORD must be at least 12 characters long');
}

function generatePassword(length = 20) {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*';
  const all = upper + lower + digits + symbols;
  const pick = (alphabet) => alphabet[crypto.randomInt(0, alphabet.length)];
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < length) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function decodeJwtPayload(token) {
  const parts = token.split('.');
  if (parts.length < 2) throw new Error('Malformed JWT');
  let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4;
  if (pad) b64 += '='.repeat(4 - pad);
  return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
}

const db = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
  realtime: { transport: WebSocket },
});

const must = (error, what) => {
  if (error) throw new Error(`${what}: ${error.message}`);
};

// ─── Verify target tenant and active locations ───────────────────────────────
const { data: tenant, error: tenantErr } = await db
  .from('tenants')
  .select('id,name,slug')
  .eq('id', TENANT_ID)
  .single();
must(tenantErr, 'tenant lookup');
if (tenant.slug !== TENANT_SLUG || tenant.name !== TENANT_NAME) {
  throw new Error(`Tenant verification failed: expected ${TENANT_NAME} (${TENANT_SLUG})`);
}

const { data: allActiveLocations, error: locErr } = await db
  .from('locations')
  .select('id,tenant_id,name,is_active')
  .eq('is_active', true)
  .order('id');
must(locErr, 'active locations lookup');

const ihLocations = allActiveLocations.filter((l) => l.tenant_id === TENANT_ID);
const plano = ihLocations.find((l) => l.name === PLANO_NAME);
const frisco = ihLocations.find((l) => l.name === FRISCO_NAME);
if (!plano || !frisco) {
  throw new Error(
    `Expected active Infinite Hitting locations "${PLANO_NAME}" and "${FRISCO_NAME}", found: ${ihLocations
      .map((l) => l.name)
      .join(', ')}`,
  );
}

// ─── User directory helper ───────────────────────────────────────────────────
async function listAllUsers() {
  const users = new Map();
  for (let page = 1; page < 100; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    must(error, 'list users');
    for (const u of data.users) {
      if (u.email) users.set(u.email.toLowerCase(), u);
    }
    if (data.users.length < 1000) return users;
  }
  throw new Error('User directory too large');
}

const existingUsers = await listAllUsers();

// Only app_metadata grants a staff role; user_metadata is editable by the user.
function trustedRole(meta) {
  return { app_role: meta.app_role ?? null, tenant_slug: meta.tenant_slug ?? null };
}

async function ensureAuthUser({ email, password, createMetadata, finalMetadata }) {
  const existing = existingUsers.get(email.toLowerCase());
  if (existing) {
    const { data, error } = await db.auth.admin.updateUserById(existing.id, {
      password,
      email_confirm: true,
      user_metadata: finalMetadata,
      app_metadata: trustedRole(finalMetadata),
    });
    must(error, `update auth user ${email}`);
    return { user: data.user, created: false };
  }

  const { data, error } = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: createMetadata,
    app_metadata: trustedRole(createMetadata),
  });
  must(error, `create auth user ${email}`);
  let user = data.user;

  if (finalMetadata !== createMetadata) {
    const { data: updated, error: updErr } = await db.auth.admin.updateUserById(user.id, {
      user_metadata: finalMetadata,
      app_metadata: trustedRole(finalMetadata),
    });
    if (updErr) {
      await db.auth.admin.deleteUser(user.id);
      throw new Error(`finalize metadata for ${email}: ${updErr.message}`);
    }
    user = updated.user;
  }

  existingUsers.set(email.toLowerCase(), user);
  return { user, created: true };
}

// ─── DB wiring helpers ───────────────────────────────────────────────────────
async function clearRows(table, column, value) {
  const { error } = await db.from(table).delete().eq(column, value);
  must(error, `clear ${table} for ${value}`);
}

async function setStaffLocations(userId, locationIds) {
  const { error: delErr } = await db
    .from('staff_locations')
    .delete()
    .eq('user_id', userId)
    .eq('tenant_id', TENANT_ID);
  must(delErr, `clear staff_locations for ${userId}`);

  if (locationIds.length > 0) {
    const rows = locationIds.map((location_id) => ({
      user_id: userId,
      tenant_id: TENANT_ID,
      location_id,
    }));
    const { error: insErr } = await db
      .from('staff_locations')
      .upsert(rows, { onConflict: 'user_id,location_id' });
    must(insErr, `upsert staff_locations for ${userId}`);
  }
}

async function ensureCoach({ userId, firstName, lastName, preset, locationId }) {
  const { data: existing, error: selErr } = await db
    .from('coaches')
    .select('id,tenant_id,capabilities')
    .eq('user_id', userId)
    .maybeSingle();
  must(selErr, `lookup coach for ${userId}`);

  let coachId;
  if (!existing) {
    const { data: inserted, error: insErr } = await db
      .from('coaches')
      .insert({
        tenant_id: TENANT_ID,
        user_id: userId,
        first_name: firstName,
        last_name: lastName,
        primary_location_id: locationId,
        is_active: true,
        capabilities: { preset },
      })
      .select('id')
      .single();
    must(insErr, `insert coach for ${userId}`);
    coachId = inserted.id;
  } else {
    if (existing.tenant_id !== TENANT_ID) {
      throw new Error(`Existing coach row for ${userId} belongs to another tenant`);
    }
    const { error: updErr } = await db
      .from('coaches')
      .update({
        first_name: firstName,
        last_name: lastName,
        primary_location_id: locationId,
        is_active: true,
        capabilities: { preset },
      })
      .eq('id', existing.id);
    must(updErr, `update coach for ${userId}`);
    coachId = existing.id;
  }

  const { error: delLocErr } = await db.from('coach_locations').delete().eq('coach_id', coachId);
  must(delLocErr, `clear coach_locations for ${coachId}`);

  const { error: insLocErr } = await db
    .from('coach_locations')
    .upsert(
      { coach_id: coachId, location_id: locationId, is_primary: true },
      { onConflict: 'coach_id,location_id' },
    );
  must(insLocErr, `upsert coach_locations for ${coachId}`);

  return coachId;
}

// ─── Account definitions ─────────────────────────────────────────────────────
const accounts = [
  {
    key: 'hq',
    label: 'HQ / super_admin',
    email: 'mcp.hq@ballpark.test',
    // Create with app_role='admin' + tenant_slug so handle_new_user skips
    // families/coaches creation, then finalize to pure super_admin metadata.
    createMetadata: {
      tenant_slug: TENANT_SLUG,
      app_role: 'admin',
      first_name: 'MCP',
      last_name: 'HQ',
    },
    finalMetadata: {
      app_role: 'super_admin',
      name: 'MCP HQ (Test)',
    },
    expectedJwtRole: 'super_admin',
    expectedLiveRole: 'super_admin',
    expectedTenantWide: false,
    expectedLocationIds: allActiveLocations.map((l) => l.id).sort(),
    scopeSummary: `All active locations (${allActiveLocations.length} across network)`,
    wire: async (user) => {
      await clearRows('families', 'parent_user_id', user.id);
      await clearRows('coaches', 'user_id', user.id);
      await clearRows('staff_locations', 'user_id', user.id);
      await clearRows('agent_owner_scope', 'user_id', user.id);
      const { error } = await db
        .from('super_admins')
        .upsert(
          { user_id: user.id, name: 'MCP HQ (Test)', email: user.email },
          { onConflict: 'user_id' },
        );
      must(error, 'upsert super_admins');
    },
  },
  {
    key: 'owner_tenant',
    label: 'Tenant-wide owner',
    email: 'mcp.owner@ballpark.test',
    createMetadata: {
      tenant_slug: TENANT_SLUG,
      app_role: 'owner',
      first_name: 'MCP',
      last_name: 'Owner',
    },
    expectedJwtRole: 'owner',
    expectedLiveRole: 'owner',
    expectedTenantWide: true,
    expectedLocationIds: ihLocations.map((l) => l.id).sort(),
    scopeSummary: ihLocations.map((l) => l.name).join(', '),
    wire: async (user) => {
      await clearRows('super_admins', 'user_id', user.id);
      await clearRows('families', 'parent_user_id', user.id);
      await clearRows('coaches', 'user_id', user.id);
      // Clear staff_locations BEFORE setting agent_owner_scope='tenant',
      // because the agent_pin_assignment trigger sets mode='assigned' on DELETE.
      await setStaffLocations(user.id, []);
      const { error } = await db
        .from('agent_owner_scope')
        .upsert(
          { user_id: user.id, tenant_id: TENANT_ID, mode: 'tenant' },
          { onConflict: 'user_id,tenant_id' },
        );
      must(error, 'upsert tenant agent_owner_scope');
    },
  },
  {
    key: 'owner_plano',
    label: 'Location-scoped owner',
    email: 'mcp.owner.plano@ballpark.test',
    createMetadata: {
      tenant_slug: TENANT_SLUG,
      app_role: 'owner',
      first_name: 'MCP',
      last_name: 'Owner Plano',
    },
    expectedJwtRole: 'owner',
    expectedLiveRole: 'owner',
    expectedTenantWide: false,
    expectedLocationIds: [plano.id],
    scopeSummary: `${PLANO_NAME} only`,
    wire: async (user) => {
      await clearRows('super_admins', 'user_id', user.id);
      await clearRows('families', 'parent_user_id', user.id);
      await clearRows('coaches', 'user_id', user.id);
      await setStaffLocations(user.id, [plano.id]);
      const { error } = await db
        .from('agent_owner_scope')
        .upsert(
          { user_id: user.id, tenant_id: TENANT_ID, mode: 'assigned' },
          { onConflict: 'user_id,tenant_id' },
        );
      must(error, 'upsert assigned agent_owner_scope');
    },
  },
  {
    key: 'admin_plano',
    label: 'Admin',
    email: 'mcp.admin.plano@ballpark.test',
    createMetadata: {
      tenant_slug: TENANT_SLUG,
      app_role: 'admin',
      first_name: 'MCP',
      last_name: 'Admin Plano',
    },
    expectedJwtRole: 'admin',
    expectedLiveRole: 'admin',
    expectedTenantWide: false,
    expectedLocationIds: [plano.id],
    scopeSummary: `${PLANO_NAME} only`,
    wire: async (user) => {
      await clearRows('super_admins', 'user_id', user.id);
      await clearRows('families', 'parent_user_id', user.id);
      await clearRows('coaches', 'user_id', user.id);
      await setStaffLocations(user.id, [plano.id]);
      await clearRows('agent_owner_scope', 'user_id', user.id);
    },
  },
  {
    key: 'staff_plano',
    label: 'Staff (front desk preset)',
    email: 'mcp.staff.plano@ballpark.test',
    createMetadata: {
      tenant_slug: TENANT_SLUG,
      app_role: 'coach',
      first_name: 'MCP',
      last_name: 'Staff Plano',
    },
    expectedJwtRole: 'coach',
    expectedLiveRole: 'staff',
    expectedTenantWide: false,
    expectedLocationIds: [plano.id],
    scopeSummary: `${PLANO_NAME} only`,
    wire: async (user) => {
      await clearRows('super_admins', 'user_id', user.id);
      await clearRows('families', 'parent_user_id', user.id);
      await ensureCoach({
        userId: user.id,
        firstName: 'MCP',
        lastName: 'Staff Plano',
        preset: 'staff',
        locationId: plano.id,
      });
      await setStaffLocations(user.id, [plano.id]);
      await clearRows('agent_owner_scope', 'user_id', user.id);
    },
  },
  {
    key: 'instructor_plano',
    label: 'Instructor (coach)',
    email: 'mcp.instructor.plano@ballpark.test',
    createMetadata: {
      tenant_slug: TENANT_SLUG,
      app_role: 'coach',
      first_name: 'MCP',
      last_name: 'Instructor Plano',
    },
    expectedJwtRole: 'coach',
    expectedLiveRole: 'instructor',
    expectedTenantWide: false,
    expectedLocationIds: [plano.id],
    scopeSummary: `${PLANO_NAME} only`,
    wire: async (user) => {
      await clearRows('super_admins', 'user_id', user.id);
      await clearRows('families', 'parent_user_id', user.id);
      await ensureCoach({
        userId: user.id,
        firstName: 'MCP',
        lastName: 'Instructor Plano',
        preset: 'instructor',
        locationId: plano.id,
      });
      await setStaffLocations(user.id, []);
      await clearRows('agent_owner_scope', 'user_id', user.id);
    },
  },
  {
    key: 'parent',
    label: 'Parent (negative test)',
    email: 'mcp.parent@ballpark.test',
    createMetadata: {
      tenant_slug: TENANT_SLUG,
      first_name: 'MCP',
      last_name: 'Parent',
    },
    expectedJwtRole: 'parent',
    expectedLiveRole: null,
    expectedTenantWide: false,
    expectedLocationIds: [],
    scopeSummary: 'Rejected by MCP; redirects to /login?reason=parent',
    wire: async (user) => {
      await clearRows('super_admins', 'user_id', user.id);
      await clearRows('coaches', 'user_id', user.id);
      await clearRows('staff_locations', 'user_id', user.id);
      await clearRows('agent_owner_scope', 'user_id', user.id);
      const { error } = await db.from('families').upsert(
        {
          tenant_id: TENANT_ID,
          parent_user_id: user.id,
          parent_first_name: 'MCP',
          parent_last_name: 'Parent',
          parent_email: user.email,
          primary_location_id: plano.id,
          role: 'parent',
        },
        { onConflict: 'parent_user_id' },
      );
      must(error, 'upsert families');
    },
  },
];

// ─── Provision & verify all 7 accounts ───────────────────────────────────────
const results = [];

for (const spec of accounts) {
  const password = sharedPassword ?? generatePassword();
  const finalMetadata = spec.finalMetadata ?? spec.createMetadata;
  const { user, created } = await ensureAuthUser({
    email: spec.email,
    password,
    createMetadata: spec.createMetadata,
    finalMetadata,
  });

  try {
    await spec.wire(user);
  } catch (err) {
    if (created) {
      await db.auth.admin.deleteUser(user.id);
    }
    throw err;
  }

  // Verify email/password login via anon client and inspect JWT claims.
  const anon = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
  const { data: signInData, error: signInErr } = await anon.auth.signInWithPassword({
    email: spec.email,
    password,
  });
  must(signInErr, `signInWithPassword for ${spec.email}`);
  const accessToken = signInData.session?.access_token;
  if (!accessToken) throw new Error(`No access token returned for ${spec.email}`);
  const claims = decodeJwtPayload(accessToken);
  const jwtRole = claims.app_role ?? 'parent';
  if (jwtRole !== spec.expectedJwtRole) {
    throw new Error(
      `JWT app_role mismatch for ${spec.email}: expected ${spec.expectedJwtRole}, got ${jwtRole}`,
    );
  }
  if (spec.expectedJwtRole !== 'super_admin' && claims.tenant_id !== TENANT_ID) {
    throw new Error(
      `JWT tenant_id mismatch for ${spec.email}: expected ${TENANT_ID}, got ${claims.tenant_id}`,
    );
  }
  await anon.auth.signOut();

  // Verify agent_live_access resolution.
  const { data: live, error: liveErr } = await db.rpc('agent_live_access', { p_user: user.id });
  must(liveErr, `agent_live_access for ${spec.email}`);

  if (spec.expectedLiveRole === null) {
    if (live !== null) {
      throw new Error(
        `Expected agent_live_access to reject ${spec.email} with null, got ${JSON.stringify(live)}`,
      );
    }
  } else {
    if (!live) {
      throw new Error(`Expected agent_live_access data for ${spec.email}, got null`);
    }
    if (live.effectiveRole !== spec.expectedLiveRole) {
      throw new Error(
        `effectiveRole mismatch for ${spec.email}: expected ${spec.expectedLiveRole}, got ${live.effectiveRole}`,
      );
    }
    const actualTenantWide = Boolean(live.tenantWide);
    if (actualTenantWide !== spec.expectedTenantWide) {
      throw new Error(
        `tenantWide mismatch for ${spec.email}: expected ${spec.expectedTenantWide}, got ${actualTenantWide}`,
      );
    }
    const expectedTenantId = spec.expectedLiveRole === 'super_admin' ? null : TENANT_ID;
    if ((live.tenantId ?? null) !== expectedTenantId) {
      throw new Error(
        `live.tenantId mismatch for ${spec.email}: expected ${expectedTenantId}, got ${live.tenantId}`,
      );
    }
    if (
      (spec.expectedLiveRole === 'staff' || spec.expectedLiveRole === 'instructor') &&
      !live.coachId
    ) {
      throw new Error(`Expected live.coachId for ${spec.email}`);
    }
    const actualLocIds = (live.locations ?? []).map((l) => l.id).sort();
    if (JSON.stringify(actualLocIds) !== JSON.stringify(spec.expectedLocationIds)) {
      throw new Error(
        `Location scope mismatch for ${spec.email}: expected ${JSON.stringify(
          spec.expectedLocationIds,
        )}, got ${JSON.stringify(actualLocIds)}`,
      );
    }
  }

  results.push({
    label: spec.label,
    email: spec.email,
    password,
    status: created ? 'created' : 'updated',
    jwtRole,
    effectiveRole: live?.effectiveRole ?? 'REJECTED (null)',
    tenantWide: live ? Boolean(live.tenantWide) : false,
    locationCount: live?.locations?.length ?? 0,
    locations:
      spec.expectedLiveRole === 'super_admin'
        ? `All ${live.locations.length} active locations (includes Plano Training Center, Frisco Academy)`
        : live
          ? live.locations.map((l) => l.name).join(', ')
          : 'None (rejected)',
  });
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ host: EXPECTED_HOST, tenant: TENANT_NAME, accounts: results }, null, 2));
} else {
  console.log(`\nPASS: Provisioned and verified ${results.length} MCP role-wise test accounts on ${EXPECTED_HOST}\n`);
  console.log(
    '| Role | Email | Password | JWT app_role | agent_live_access effectiveRole | tenantWide | Locations |',
  );
  console.log(
    '| --- | --- | --- | --- | --- | --- | --- |',
  );
  for (const r of results) {
    console.log(
      `| ${r.label} | ${r.email} | ${r.password} | ${r.jwtRole} | ${r.effectiveRole} | ${r.tenantWide} | ${r.locations} |`,
    );
  }
  console.log('');
}
