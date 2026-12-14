import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const portalRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

test('POST /api/owner/enroll always saves new memberships as pending_enrollment before payment', () => {
  const src = fs.readFileSync(path.join(portalRoot, 'app/api/owner/enroll/route.ts'), 'utf8');
  assert.match(src, /status:\s*'pending_enrollment'/);
  assert.doesNotMatch(src, /status:\s*isMobileEnrollment\(req\)\s*\?\s*'pending_enrollment'\s*:\s*'active'/);
});

test('ownerQueries excludes pending_enrollment from MRR and At Risk counts', () => {
  const src = fs.readFileSync(path.join(portalRoot, 'lib/supabase/ownerQueries.ts'), 'utf8');
  assert.match(src, /status:.*'pending_enrollment'/);
  assert.match(src, /const isPendingEnrollment = r\.status === 'pending_enrollment'/);
  assert.match(src, /const isInactiveStatus = isPendingEnrollment \|\| r\.status === 'cancelled' \|\| r\.status === 'paused'/);
  assert.match(src, /mrr: isInactiveStatus \? 0 : r\.amount_cents \/ 100/);
  assert.match(src, /m\.status !== 'pending_enrollment' && \(m\.churnRisk === 'high' \|\| m\.churnRisk === 'medium'\)/);
  // getOwnerKPIs only sums active memberships for MRR and active|paused for atRiskCount
  assert.match(src, /const active = memberships\.filter\(m => m\.status === 'active'\)/);
  assert.match(src, /const atRiskMemberships = memberships\.filter\(m => m\.status === 'active' \|\| m\.status === 'paused'\)/);
});

test('MembersContent provides Pending filter chip with count and Complete enrollment / Resend link action', () => {
  const src = fs.readFileSync(path.join(portalRoot, 'app/owner/members/MembersContent.tsx'), 'utf8');
  assert.match(src, /id:\s*'pending',\s*label:\s*'Pending',\s*count:\s*counts\.pending/);
  assert.match(src, /Complete enrollment \/ Resend link/);
  assert.match(src, /\/owner\/enroll\?resume=/);
  assert.match(src, /\/api\/owner\/enroll\/resend-link/);
});

test('EnrollPage supports resuming pending_enrollment and resend-link route is guarded with actionGuard', () => {
  const enrollPage = fs.readFileSync(path.join(portalRoot, 'app/(kiosk)/owner/enroll/page.tsx'), 'utf8');
  assert.match(enrollPage, /\.eq\('status', 'pending_enrollment'\)/);
  assert.match(enrollPage, /initialResume/);

  const resendRoute = fs.readFileSync(path.join(portalRoot, 'app/api/owner/enroll/resend-link/route.ts'), 'utf8');
  assert.match(resendRoute, /from '@\/lib\/actionGuard'/);
  assert.match(resendRoute, /mem\.status !== 'pending_enrollment'/);
});
