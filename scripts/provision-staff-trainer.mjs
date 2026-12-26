#!/usr/bin/env node
// =============================================================================
// scripts/provision-staff-trainer.mjs
// =============================================================================
// Development-only: provisions a staff trainer *learner* login in the
// Infinite Hitting development business so the Training Playbook learner
// experience can be tested. The account is a coach with the "staff" preset;
// it can take courses but cannot create, edit, publish or assign them.
//
// Idempotent: re-running reuses the existing auth user, resets its password
// to the one supplied, re-asserts the coach row + staff preset, makes sure it
// is not an editor of any course, and re-applies course enrollments (the
// training_mutate 'assign' action ignores existing enrollments).
//
// Usage (password is read from the environment and never printed/stored):
//   STAFF_TRAINER_PASSWORD='<strong password>' \
//     node scripts/provision-staff-trainer.mjs
//
// Required env:
//   EXPO_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, STAFF_TRAINER_PASSWORD
// =============================================================================
import { createRequire } from 'node:module';
const require = createRequire(new URL('../portal/package.json', import.meta.url));
const { createClient } = require('@supabase/supabase-js');
const WebSocket = require('ws');

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const password = process.env.STAFF_TRAINER_PASSWORD;
if (!url || !serviceKey) throw new Error('Missing EXPO_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
if (!password || password.length < 16) throw new Error('Set STAFF_TRAINER_PASSWORD (16+ characters)');
if (new URL(url).hostname !== 'exjcwvvglthnxerzpukw.supabase.co') throw new Error('Unexpected database target');

const EMAIL = 'staff.trainer.test@ballpark.test';
const TENANT_ID = '00000000-0000-0000-0000-000000000001';
const TENANT_SLUG = 'infinitehitting';
const ASSIGNER_EMAIL = 'demo.owner.review@ballpark.test';
// Imported Trainual courses (coach audience) plus two demo courses that carry
// graded knowledge checks; imported courses have no quizzes, and assignment is
// what lets a learner open the owner-audience demo courses.
const ENROLL_TITLES = [
  'Welcome to the Company', 'Clubhouse Best Practices', 'Policies/Safety & Compliance',
  'Demo · Facility Opening & Cage Safety', 'Demo · Front Desk Check-In & Family Welcome',
];

const db = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
  realtime: { transport: WebSocket },
});
const must = (error, what) => { if (error) throw new Error(`${what}: ${error.message}`); };

const { data: tenant, error: te } = await db.from('tenants').select('name,slug').eq('id', TENANT_ID).single();
must(te, 'tenant lookup');
if (tenant.slug !== TENANT_SLUG || tenant.name !== 'Infinite Hitting') throw new Error('Tenant verification failed');

async function findUser(email) {
  for (let page = 1; page < 100; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    must(error, 'list users');
    const hit = data.users.find(u => u.email === email);
    if (hit || data.users.length < 1000) return hit ?? null;
  }
  throw new Error('User directory too large');
}

const metadata = { tenant_slug: TENANT_SLUG, app_role: 'coach', first_name: 'Staff', last_name: 'Trainer (Test)' };
const trusted = { app_role: 'coach', tenant_slug: TENANT_SLUG };
let user = await findUser(EMAIL);
if (user) {
  const { data, error } = await db.auth.admin.updateUserById(user.id, { password, email_confirm: true, user_metadata: metadata, app_metadata: trusted });
  must(error, 'update user'); user = data.user;
  console.log(`-> reused existing user ${user.id}`);
} else {
  // handle_new_user inserts the public.coaches row from this metadata.
  const { data, error } = await db.auth.admin.createUser({ email: EMAIL, password, email_confirm: true, user_metadata: metadata, app_metadata: trusted });
  must(error, 'create user'); user = data.user;
  console.log(`-> created user ${user.id}`);
}

const { data: coach, error: ce } = await db.from('coaches').select('id,tenant_id,is_active,capabilities').eq('user_id', user.id).maybeSingle();
must(ce, 'coach lookup');
if (!coach) {
  const { error } = await db.from('coaches').insert({ tenant_id: TENANT_ID, user_id: user.id, first_name: metadata.first_name, last_name: metadata.last_name, is_active: true, capabilities: { preset: 'staff' } });
  must(error, 'coach insert');
} else {
  if (coach.tenant_id !== TENANT_ID) throw new Error('Existing coach row belongs to another business');
  const { error } = await db.from('coaches').update({ is_active: true, capabilities: { ...(coach.capabilities ?? {}), preset: 'staff' } }).eq('id', coach.id);
  must(error, 'coach update');
}
console.log('-> coach row active with staff preset');

// A learner must never be a course editor.
const { data: edited, error: ee } = await db.from('training_courses').select('id,editors').eq('tenant_id', TENANT_ID).contains('editors', [user.id]);
must(ee, 'editor check');
if (edited.length) throw new Error(`Trainer is an editor of ${edited.length} course(s); remove manually before testing`);

const assigner = await findUser(ASSIGNER_EMAIL);
if (!assigner || (assigner.app_metadata?.app_role ?? assigner.user_metadata?.app_role) !== 'owner') throw new Error('Demo review owner unavailable to assign courses');
const { data: courses, error: coe } = await db.from('training_courses').select('id,published_version,archived,draft').eq('tenant_id', TENANT_ID);
must(coe, 'course lookup');
for (const title of ENROLL_TITLES) {
  const c = courses.find(c => c.draft?.title === title && c.published_version && !c.archived);
  if (!c) throw new Error(`Published course not found: ${title}`);
  const { error } = await db.rpc('training_mutate', { p_tenant: TENANT_ID, p_actor: assigner.id, p_action: 'assign', p_id: null, p_data: { userIds: [user.id], courseId: c.id, pathId: null, dueAt: null } });
  must(error, `assign ${title}`);
}
const { count, error: ae } = await db.from('training_assignments').select('id', { count: 'exact', head: true }).eq('tenant_id', TENANT_ID).eq('user_id', user.id);
must(ae, 'assignment count');
console.log(`-> ${count} enrollment(s) for ${EMAIL}`);
