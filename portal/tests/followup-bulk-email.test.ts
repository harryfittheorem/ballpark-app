import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  __resetFollowUpEmailStoreForTests,
  appendFollowUpSentLogs,
  buildFollowUpEmailTemplate,
  formatBulkSendSummary,
  getCategoryLastSentAt,
  getFollowUpSentLogs,
  getRecentSentEmails,
  markRecipientSentNow,
  partitionBulkRecipients,
  TWENTY_FOUR_HOURS_MS,
  wasSentWithin24Hours,
  type BulkEmailRecipient,
  type FollowUpCategory,
} from '../lib/followupEmailStore';

test('24-hour per-parent deduplication enforces cooldown per tenant & category and expires after 24h', () => {
  __resetFollowUpEmailStoreForTests();
  const t0 = 1_700_000_000_000;

  assert.equal(wasSentWithin24Hours('tenant-a', 'failed_payments', 'Parent@Example.com', t0), false);
  markRecipientSentNow('tenant-a', 'failed_payments', 'Parent@Example.com', t0);

  // Within 24 hours: skipped for same tenant + category (case-insensitive email)
  assert.equal(wasSentWithin24Hours('tenant-a', 'failed_payments', 'parent@example.com', t0 + 60_000), true);
  assert.equal(getRecentSentEmails('tenant-a', 'failed_payments', t0 + 60_000).includes('parent@example.com'), true);
  assert.ok(getCategoryLastSentAt('tenant-a', 'failed_payments'));

  // Different category or different tenant is NOT blocked
  assert.equal(wasSentWithin24Hours('tenant-a', 'at_risk', 'parent@example.com', t0 + 60_000), false);
  assert.equal(wasSentWithin24Hours('tenant-b', 'failed_payments', 'parent@example.com', t0 + 60_000), false);

  // After 24 hours: allowed again
  assert.equal(
    wasSentWithin24Hours('tenant-a', 'failed_payments', 'parent@example.com', t0 + TWENTY_FOUR_HOURS_MS + 1),
    false,
  );
});

test('partitionBulkRecipients deduplicates same-batch emails and separates recent 24h & missing emails', () => {
  const recipients: BulkEmailRecipient[] = [
    { id: '1', parentName: 'Darius Williams', parentEmail: 'darius@example.com', memberName: 'Marcus', amount: 280 },
    { id: '2', parentName: 'Darius Williams', parentEmail: 'DARIUS@example.com', memberName: 'Marcus Sibling', amount: 120 },
    { id: '3', parentName: 'Patrick Murphy', parentEmail: 'patrick@example.com', memberName: 'Owen', amount: 450 },
    { id: '4', parentName: 'Raj Patel', parentEmail: null, memberName: 'Noah', amount: 280 },
  ];

  const recent = new Set(['patrick@example.com']);
  const result = partitionBulkRecipients(recipients, recent);

  assert.equal(result.eligible.length, 1);
  assert.equal(result.eligible[0].id, '1');
  assert.equal(result.skippedRecent.length, 1);
  assert.equal(result.skippedRecent[0].id, '3');
  assert.equal(result.skippedNoEmail.length, 1);
  assert.equal(result.skippedNoEmail[0].id, '4');
});

test('buildFollowUpEmailTemplate builds subject, preview text, and HTML for all 6 Follow-up categories', () => {
  const categories: FollowUpCategory[] = [
    'failed_payments',
    'at_risk',
    'missing_in_action',
    'cancellations',
    'expiring_packs',
    'low_balance_packs',
  ];

  for (const cat of categories) {
    const tpl = buildFollowUpEmailTemplate(
      cat,
      { parentName: 'Maya Johnson', memberName: 'Ella Johnson', amount: 280, planName: 'Unlimited Monthly', detail: '2 left' },
      'Clearwater Academy',
    );
    assert.ok(tpl.subject.length > 10, `subject missing for ${cat}`);
    assert.match(tpl.previewText, /Maya Johnson/);
    assert.match(tpl.previewText, /Ella Johnson/);
    assert.match(tpl.html, /Clearwater Academy/);
  }
});

test('formatBulkSendSummary reports sent and skipped counts clearly and sent logs persist newest-first', () => {
  __resetFollowUpEmailStoreForTests();
  const msg = formatBulkSendSummary({
    sentCount: 3,
    skippedRecentCount: 2,
    skippedNoEmailCount: 1,
    failedCount: 0,
  });
  assert.match(msg, /Sent to 3 parents/);
  assert.match(msg, /2 skipped \(already sent in last 24h\)/);
  assert.match(msg, /1 skipped \(no email\)/);

  appendFollowUpSentLogs('tenant-x', 'failed_payments', [
    {
      id: 'log-1',
      batchId: 'b-1',
      category: 'failed_payments',
      sentAt: '2026-12-14T12:00:00.000Z',
      parentName: 'Darius Williams',
      parentEmail: 'darius@example.com',
      memberName: 'Marcus Williams',
      amount: 280,
      status: 'sent',
    },
  ]);
  const logs = getFollowUpSentLogs('tenant-x', 'failed_payments');
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 'sent');
});

test('All 6 Follow-up screens and bulk-email API wire confirmation, Cancel default focus, 24h dedupe, and View sent log', () => {
  const portalRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

  const failedSrc = fs.readFileSync(path.join(portalRoot, 'app/owner/failed-payments/FailedPaymentsContent.tsx'), 'utf8');
  assert.doesNotMatch(failedSrc, /Email All Parents/);
  assert.match(failedSrc, /Send Payment Reminders/);
  assert.match(failedSrc, /Total outstanding/);

  const screens = [
    'app/owner/failed-payments/FailedPaymentsContent.tsx',
    'app/owner/at-risk/AtRiskContent.tsx',
    'app/owner/missing-in-action/MissingInActionContent.tsx',
    'app/owner/cancellations/CancellationsContent.tsx',
    'app/owner/expiring-packs/ExpiringPacksContent.tsx',
    'app/owner/low-balance-packs/LowBalancePacksContent.tsx',
  ];
  for (const rel of screens) {
    const src = fs.readFileSync(path.join(portalRoot, rel), 'utf8');
    assert.match(src, /<BulkFollowUpEmailButton/, `${rel} must use BulkFollowUpEmailButton`);
  }

  const btnSrc = fs.readFileSync(path.join(portalRoot, 'components/owner/BulkFollowUpEmailButton.tsx'), 'utf8');
  assert.match(btnSrc, /Preview email/);
  assert.match(btnSrc, /View recipients/);
  assert.match(btnSrc, /View sent log/);
  assert.match(btnSrc, /Send to \$\{eligibleCount\} parent/);
  assert.match(btnSrc, /data-autofocus=""[\s\S]*?Cancel/);
  assert.match(btnSrc, /Idempotency-Key/);

  const apiSrc = fs.readFileSync(path.join(portalRoot, 'app/api/owner/followup/bulk-email/route.ts'), 'utf8');
  assert.match(apiSrc, /wasSentWithin24Hours/);
  assert.match(apiSrc, /claimIdempotencyKey/);
  assert.match(apiSrc, /consumeActionLimit/);
});
