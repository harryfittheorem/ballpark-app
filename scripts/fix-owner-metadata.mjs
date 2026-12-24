#!/usr/bin/env node
// =============================================================================
// scripts/fix-owner-metadata.mjs
// =============================================================================
// Patches owner@infinitehitting.com's user_metadata to ensure the JWT hook
// can inject the app_role and tenant_id claims.
//
// The custom_access_token_hook reads raw_user_meta_data->>'app_role' AND
// raw_user_meta_data->>'tenant_slug'. If tenant_slug is missing, the hook
// skips claim injection and the enrollment card never appears.
//
// Usage:
//   node scripts/fix-owner-metadata.mjs
//
// Required env:
//   EXPO_PUBLIC_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
// =============================================================================

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = 'owner@infinitehitting.com';

if (!url || !serviceKey) {
  console.error('Missing EXPO_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in env.');
  process.exit(2);
}

const adminHeaders = {
  'Content-Type': 'application/json',
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
};

// 1. Find the user
const list = await fetch(`${url}/auth/v1/admin/users?filter=${encodeURIComponent(email)}`, {
  headers: adminHeaders,
});
const listBody = await list.json();
const existing = (listBody?.users || []).find((u) => u.email === email);

if (!existing) {
  console.error(`User ${email} not found. Run provision-owner.mjs first.`);
  process.exit(1);
}

console.log(`-> Found user_id=${existing.id}`);
console.log(`   Current metadata: ${JSON.stringify(existing.user_metadata ?? existing.raw_user_meta_data)}`);

// 2. Patch metadata — keep existing fields, force correct app_role + tenant_slug
const patch = await fetch(`${url}/auth/v1/admin/users/${existing.id}`, {
  method: 'PUT',
  headers: adminHeaders,
  body: JSON.stringify({
    app_metadata: { app_role: 'owner', tenant_slug: 'infinitehitting' },
    user_metadata: {
      ...(existing.user_metadata ?? existing.raw_user_meta_data ?? {}),
      app_role: 'owner',
      tenant_slug: 'infinitehitting',
    },
  }),
});
const patchBody = await patch.json();
if (patch.status >= 400) {
  console.error(`FAIL (${patch.status}):`, JSON.stringify(patchBody, null, 2));
  process.exit(1);
}

console.log('PASS: metadata updated.');
console.log('      Sign out and sign back in as owner@infinitehitting.com to get a fresh JWT.');
console.log('      The "New Family Enrollment" card will appear on Coach Home.');
