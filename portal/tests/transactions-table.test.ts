import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeTransactionSummary,
  filterTransactions,
  formatCardMethod,
  formatShortTxId,
  formatTransactionDateTime,
  getPaginationWindow,
  getTransactionBadges,
  sortTransactions,
  toTitleCase,
  type NormalizedTransaction,
  type TransactionFilterState,
} from '../lib/transactionsTableUtils';

const SAMPLE: NormalizedTransaction[] = [
  {
    id: '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    date: 'May 12, 2026',
    createdAt: '2026-05-12T14:15:00.000Z',
    member: 'jake martinez',
    package: 'Unlimited Monthly',
    amount: 280,
    method: 'EFT',
    cardBrand: 'visa',
    cardLast4: '4242',
    status: 'paid',
  },
  {
    id: '22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    date: 'May 11, 2026',
    createdAt: '2026-05-11T09:30:00.000Z',
    member: "ANNA-MARIE O'BRIEN",
    package: 'Team Training',
    amount: 450,
    method: 'CARD',
    cardBrand: 'mastercard',
    cardLast4: '5555',
    stripePaymentIntentId: 'pi_3ABC12345678',
    status: 'waived',
  },
  {
    id: '33333333-cccc-4ccc-8ccc-cccccccccccc',
    date: 'May 10, 2026',
    createdAt: '2026-05-10T18:05:00.000Z',
    member: 'Marcus Williams',
    package: '8-Pack Lessons',
    amount: 320,
    method: 'EFT',
    status: 'failed',
  },
  {
    id: '44444444-dddd-4ddd-8ddd-dddddddddddd',
    date: 'May 9, 2026',
    createdAt: '2026-05-09T11:00:00.000Z',
    member: 'Noah Patel',
    package: 'Unlimited Monthly',
    amount: 280,
    method: 'CARD',
    cardBrand: 'amex',
    cardLast4: '9876',
    status: 'refunded',
  },
];

const ALL_FILTERS: TransactionFilterState = {
  search: '',
  status: 'all',
  method: 'all',
  pkg: 'all',
  datePreset: 'all',
  dateFrom: '',
  dateTo: '',
};

test('toTitleCase formats lowercase, uppercase, hyphenated, and apostrophe names cleanly', () => {
  assert.equal(toTitleCase('jake martinez'), 'Jake Martinez');
  assert.equal(toTitleCase("ANNA-MARIE O'BRIEN"), "Anna-Marie O'Brien");
  assert.equal(toTitleCase('—'), '—');
});

test('formatShortTxId, formatTransactionDateTime, and formatCardMethod format data clearly', () => {
  assert.equal(formatShortTxId('11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'TXN-11111111');
  assert.equal(formatShortTxId('22222222-bbbb', 'pi_3ABC12345678'), 'PI-12345678');

  const dt = formatTransactionDateTime('2026-05-12T14:15:00.000Z');
  assert.match(dt.datePart, /May 12, 2026/);
  assert.ok(dt.timePart && /\d{1,2}:\d{2}\s[AP]M/.test(dt.timePart));

  assert.deepEqual(formatCardMethod('eft', 'visa', '4242'), { primary: 'EFT', detail: 'Visa ···· 4242' });
  assert.deepEqual(formatCardMethod('card', null, '9999'), { primary: 'CARD', detail: 'Card ···· 9999' });
  assert.deepEqual(formatCardMethod('cash', null, null), { primary: 'CASH', detail: null });
});

test('filterTransactions supports search (member & tx ID), status, method, package, and custom date range', () => {
  assert.equal(filterTransactions(SAMPLE, { ...ALL_FILTERS, search: 'martinez' }).length, 1);
  assert.equal(filterTransactions(SAMPLE, { ...ALL_FILTERS, search: 'PI-12345678' }).length, 1);
  assert.equal(filterTransactions(SAMPLE, { ...ALL_FILTERS, status: 'waived' }).length, 1);
  assert.equal(filterTransactions(SAMPLE, { ...ALL_FILTERS, method: 'CARD' }).length, 2);
  assert.equal(filterTransactions(SAMPLE, { ...ALL_FILTERS, pkg: 'Unlimited Monthly' }).length, 2);
  assert.equal(
    filterTransactions(SAMPLE, {
      ...ALL_FILTERS,
      datePreset: 'custom',
      dateFrom: '2026-05-10',
      dateTo: '2026-05-11',
    }).length,
    2,
  );
});

test('sortTransactions sorts by date (newest first), member, amount (waived=$0), and status', () => {
  const byDateDesc = sortTransactions(SAMPLE, 'date', 'desc');
  assert.equal(byDateDesc[0].id, SAMPLE[0].id);

  const byMemberAsc = sortTransactions(SAMPLE, 'member', 'asc');
  assert.equal(toTitleCase(byMemberAsc[0].member), "Anna-Marie O'Brien");

  const byAmountAsc = sortTransactions(SAMPLE, 'amount', 'asc');
  // Waived row has effective amount $0, so it sorts first ascending
  assert.equal(byAmountAsc[0].status, 'waived');

  const byStatusAsc = sortTransactions(SAMPLE, 'status', 'asc');
  assert.equal(byStatusAsc[0].status, 'failed');
});

test('computeTransactionSummary computes Collected, Refunded, Disputed, and Net figures separately', () => {
  const summary = computeTransactionSummary(SAMPLE);
  assert.equal(summary.totalCount, 4);
  assert.equal(summary.totalCollected, 280);
  assert.equal(summary.totalRefunded, 280);
  assert.equal(summary.totalDisputed, 0);
  assert.equal(summary.totalNet, 0);
  assert.equal(summary.paidCount, 1);
  assert.equal(summary.failedCount, 1);
  assert.equal(summary.refundedCount, 1);
  assert.equal(summary.disputedCount, 0);
  assert.equal(summary.waivedCount, 1);

  const adjusted: NormalizedTransaction[] = [
    { ...SAMPLE[0], id: 'p-full-ref', amount: 200, status: 'paid', refundedAmount: 200 },
    { ...SAMPLE[0], id: 'p-part-ref', amount: 300, status: 'paid', refundedAmount: 75.5 },
    { ...SAMPLE[0], id: 'p-disp-open', amount: 150, status: 'paid', disputeState: 'needs_response', disputedAmount: 150 },
    { ...SAMPLE[0], id: 'p-disp-won', amount: 100, status: 'paid', disputeState: 'won', disputedAmount: 0 },
    { ...SAMPLE[0], id: 'p-disp-lost', amount: 120, status: 'paid', disputeState: 'lost', disputedAmount: 120 },
    { ...SAMPLE[0], id: 'p-clean', amount: 400, status: 'paid' },
  ];

  const adjSummary = computeTransactionSummary(adjusted);
  assert.equal(adjSummary.totalCollected, 1270);
  assert.equal(adjSummary.totalRefunded, 275.5);
  assert.equal(adjSummary.totalDisputed, 270);
  assert.equal(adjSummary.totalNet, 724.5);
  assert.equal(adjSummary.refundedCount, 2);
  assert.equal(adjSummary.disputedCount, 3);

  // Badges for each adjustment state
  assert.deepEqual(getTransactionBadges(adjusted[0]), [{ label: 'Refunded', color: 'warning' }]);
  assert.deepEqual(getTransactionBadges(adjusted[1]), [{ label: 'Partially refunded $75.50', color: 'warning' }]);
  assert.deepEqual(getTransactionBadges(adjusted[2]), [{ label: 'Disputed – needs response', color: 'danger' }]);
  assert.deepEqual(getTransactionBadges(adjusted[3]), [{ label: 'Dispute won', color: 'success' }]);
  assert.deepEqual(getTransactionBadges(adjusted[4]), [{ label: 'Dispute lost', color: 'danger' }]);
  assert.deepEqual(getTransactionBadges(adjusted[5]), [{ label: 'Paid', color: 'success' }]);

  // Filters isolate refunded, disputed, and refunded_or_disputed payments
  assert.equal(filterTransactions(adjusted, { ...ALL_FILTERS, status: 'refunded' }).length, 2);
  assert.equal(filterTransactions(adjusted, { ...ALL_FILTERS, status: 'disputed' }).length, 3);
  assert.equal(filterTransactions(adjusted, { ...ALL_FILTERS, status: 'refunded_or_disputed' }).length, 5);
});

test('getPaginationWindow returns compact ellipsis pagination for large page counts', () => {
  assert.deepEqual(getPaginationWindow(1, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(getPaginationWindow(5, 12), [1, 'ellipsis', 4, 5, 6, 'ellipsis', 12]);
});

test('TransactionsTable is wired across Billing and Revenue Reports with required UX & guardrails', () => {
  const portalRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const billingSrc = fs.readFileSync(path.join(portalRoot, 'app/owner/billing/BillingContent.tsx'), 'utf8');
  const revSrc = fs.readFileSync(path.join(portalRoot, 'app/owner/revenue-reports/RevenueReportsContent.tsx'), 'utf8');
  const tableSrc = fs.readFileSync(path.join(portalRoot, 'components/owner/TransactionsTable.tsx'), 'utf8');

  assert.match(billingSrc, /<TransactionsTable/);
  assert.match(revSrc, /<TransactionsTable/);
  assert.match(tableSrc, /position:\s*'sticky'/);
  assert.doesNotMatch(tableSrc, /maxHeight:\s*560/);
  assert.match(tableSrc, /<option value=\{25\}>25<\/option>/);
  assert.match(tableSrc, /gx-tx-desktop/);
  assert.match(tableSrc, /gx-tx-mobile/);
  assert.match(tableSrc, /<Tooltip/);
  assert.match(tableSrc, /ConfirmDialog/);
  assert.match(tableSrc, /Idempotency-Key/);
  assert.match(tableSrc, /Clear all/);
  assert.match(tableSrc, /Go to page/);
  assert.match(tableSrc, /Showing \{showingFrom\}–\{showingTo\} of \{sorted\.length\}/);
});

test('Shared owner page layout enforces 24px section spacing, responsive grids, and flush card body alignment', () => {
  const portalRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const ownerCss = fs.readFileSync(path.join(portalRoot, 'app/glass-owner.css'), 'utf8');
  const dashCss = fs.readFileSync(path.join(portalRoot, 'app/glass-dashboard.css'), 'utf8');
  const billingSrc = fs.readFileSync(path.join(portalRoot, 'app/owner/billing/BillingContent.tsx'), 'utf8');
  const safetySrc = fs.readFileSync(path.join(portalRoot, 'app/owner/billing/BillingSafetyPanel.tsx'), 'utf8');

  assert.match(ownerCss, /--gx-section-gap:\s*24px/);
  assert.match(ownerCss, /\.gx-page\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*gap:\s*var\(--gx-section-gap\)/);
  assert.match(ownerCss, /\.gx-kpi-grid--3\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(ownerCss, /\.gx-kpi-grid--4\s*\{[^}]*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(ownerCss, /\.gx-billing-insights\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*3fr\)\s+minmax\(0,\s*2fr\)/);
  assert.match(ownerCss, /\.gx-billing-drawer\s*\{/);
  assert.match(ownerCss, /@media \(max-width: 1024px\)/);
  assert.match(ownerCss, /@media \(max-width: 600px\)/);
  assert.match(dashCss, /\.gx-card\s*\{[^}]*overflow-wrap:\s*break-word/);

  assert.match(billingSrc, /<OPageBody>/);
  assert.match(billingSrc, /className="gx-kpi-grid--4"/);
  assert.doesNotMatch(billingSrc, /className="gx-kpi-grid--3"/);
  assert.doesNotMatch(billingSrc, /BillingSafetyPanel/);
  assert.doesNotMatch(billingSrc, /scrollIntoView/);
  assert.doesNotMatch(billingSrc, /DEMO_PACKAGES/);
  assert.doesNotMatch(billingSrc, /DonutChart/);
  assert.match(billingSrc, /className="gx-billing-insights"/);
  assert.doesNotMatch(billingSrc, /marginBottom:\s*20/);

  assert.match(safetySrc, /className="gx-card-body"/);
  assert.doesNotMatch(safetySrc, /padding:\s*20,\s*display:\s*'grid'/);
});
