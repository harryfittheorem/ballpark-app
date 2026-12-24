// A saved call request that the server never recorded must not lock the Call button forever (2026-12-24).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '../components/crm/CRMContactCalling.tsx'), 'utf8');

test('saved call requests carry their creation time', () => {
  assert.match(src, /createdAt\?: number \}/);
  assert.match(src, /preview, createdAt: Date\.now\(\) \}/);
});

test('refresh releases an old request with no matching call, nothing in flight and no live call', () => {
  const block = src.slice(src.indexOf('const unresolved = pendingRef.current;'), src.indexOf('const hasActiveCall = snapshot.calls.some(blocksCalling);'));
  assert.match(block, /operation_key === unresolved\.key/);
  assert.match(block, /startFlight\.current === null && !snapshot\.calls\.some\(blocksCalling\)/);
  assert.match(block, /Date\.now\(\) - \(unresolved\.createdAt \|\| 0\) > PENDING_RELEASE_MS/);
  assert.match(block, /sessionStorage\.removeItem\(pendingKey\(requestScope\)\)/);
  assert.match(block, /was not placed\. You can call again/);
  assert.match(src, /const PENDING_RELEASE_MS = 60_000;/);
});
