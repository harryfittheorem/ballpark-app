import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  claimIdempotencyKey,
  completeIdempotencyKey,
  consumeActionLimit,
  formatWaitTime,
  inspectActionLimit,
  rateLimitResponse,
  readIdempotencyKey,
  releaseIdempotencyKey,
  resetActionGuardState,
} from '../lib/actionGuard';

test('sliding-window campaign rate limit enforces max 3 sends per 10 minutes and reports retry metadata', () => {
  resetActionGuardState();
  const key = 'reengagement-campaign:tenant-1';
  const windowMs = 10 * 60_000;
  const t0 = 1_700_000_000_000;

  assert.equal(inspectActionLimit(key, 3, windowMs, t0).remaining, 3);
  assert.equal(consumeActionLimit(key, 3, windowMs, t0).allowed, true);
  assert.equal(consumeActionLimit(key, 3, windowMs, t0 + 1000).allowed, true);
  const third = consumeActionLimit(key, 3, windowMs, t0 + 2000);
  assert.equal(third.allowed, true);
  assert.equal(third.remaining, 0);

  const fourth = consumeActionLimit(key, 3, windowMs, t0 + 3000);
  assert.equal(fourth.allowed, false);
  assert.equal(fourth.remaining, 0);
  assert.ok(fourth.retryAfterSec >= 595 && fourth.retryAfterSec <= 600);
  assert.ok(fourth.lastTriggeredAt);
  assert.ok(fourth.nextAllowedAt);

  // After the 10-minute window passes, the oldest slot expires and a new launch succeeds.
  const afterWindow = consumeActionLimit(key, 3, windowMs, t0 + windowMs + 1);
  assert.equal(afterWindow.allowed, true);
});

test('idempotency guard blocks concurrent double-clicks, replays completed retries, and releases on failure', () => {
  resetActionGuardState();
  const key = 'packs-assign:tenant-1:req-123';
  const t0 = 1_700_000_000_000;

  assert.deepEqual(claimIdempotencyKey(key, 600_000, t0), { state: 'acquired' });
  // Rapid second click while first request is still running -> blocked as in_flight.
  assert.deepEqual(claimIdempotencyKey(key, 600_000, t0 + 50), { state: 'in_flight' });

  // First request completes -> network retry with same key gets exact cached response.
  completeIdempotencyKey(key, 200, { ok: true, membershipId: 'mem-1' }, 600_000, t0 + 200);
  assert.deepEqual(claimIdempotencyKey(key, 600_000, t0 + 5000), {
    state: 'replay',
    responseStatus: 200,
    responseBody: { ok: true, membershipId: 'mem-1' },
  });

  // Failure releases the key so the user can retry cleanly.
  const failKey = 'send-reengagement:tenant-1:req-fail';
  assert.deepEqual(claimIdempotencyKey(failKey, 600_000, t0), { state: 'acquired' });
  releaseIdempotencyKey(failKey);
  assert.deepEqual(claimIdempotencyKey(failKey, 600_000, t0 + 100), { state: 'acquired' });
});

test('readIdempotencyKey reads header or body and rateLimitResponse sets 429 + Retry-After', async () => {
  const reqWithHeader = new Request('https://example.test/api', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'abc-123' },
  });
  assert.equal(readIdempotencyKey(reqWithHeader, {}), 'abc-123');

  const reqWithBody = new Request('https://example.test/api', { method: 'POST' });
  assert.equal(readIdempotencyKey(reqWithBody, { idempotencyKey: 'body-key-1' }), 'body-key-1');

  const res = rateLimitResponse(
    {
      allowed: false,
      limit: 3,
      remaining: 0,
      retryAfterSec: 125,
      lastTriggeredAt: '2026-12-14T10:00:00.000Z',
      nextAllowedAt: '2026-12-14T10:02:05.000Z',
    },
    'Re-engagement campaign',
  );
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('Retry-After'), '125');
  const json = await res.json() as { error: string; rateLimited: boolean; retryAfterSec: number };
  assert.equal(json.rateLimited, true);
  assert.equal(json.retryAfterSec, 125);
  assert.match(json.error, /2m 5s/);
  assert.equal(formatWaitTime(45), '45 seconds');
});

test('all Critical & High action routes enforce backend actionGuard protections', () => {
  const portalRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const guardedRoutes = [
    'app/api/owner/send-reengagement/route.ts',
    'app/api/owner/send-renewal-reminder/route.ts',
    'app/api/owner/settings/invite-staff/route.ts',
    'app/api/owner/members/message/route.ts',
    'app/api/hq/invite/route.ts',
    'app/api/owner/packs/assign/route.ts',
    'app/api/crm/workflows/test-email/route.ts',
    'app/api/crm/workflows/test-sms/route.ts',
  ];
  for (const rel of guardedRoutes) {
    const src = fs.readFileSync(path.join(portalRoot, rel), 'utf8');
    assert.ok(src.includes("from '@/lib/actionGuard'") || src.includes('from "@/lib/actionGuard"'), `${rel} missing actionGuard import`);
  }
});

test('Critical & High UI action surfaces wire ConfirmDialog and Idempotency-Key', () => {
  const portalRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const confirmScreens = [
    'app/owner/at-risk/AtRiskContent.tsx',
    'app/owner/expiring-packs/ExpiringPacksContent.tsx',
    'app/owner/low-balance-packs/LowBalancePacksContent.tsx',
    'app/owner/settings/SettingsContent.tsx',
    'app/owner/packs/PacksContent.tsx',
  ];
  for (const rel of confirmScreens) {
    const src = fs.readFileSync(path.join(portalRoot, rel), 'utf8');
    assert.ok(src.includes('ConfirmDialog'), `${rel} missing ConfirmDialog`);
    assert.ok(src.includes('Idempotency-Key'), `${rel} missing Idempotency-Key header`);
  }
});
