import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDisputeBadgeLabel,
  getPaymentAdjustments,
  isMissingAdjustmentTableError,
  summarizeAdjustments,
  type BillingAdjustmentRow,
} from '../lib/billing/adjustments';
import { buildMemberTimeline } from '../lib/owner/member-timeline';

const TENANT = '00000000-0000-0000-0000-000000000001';

test('summarizeAdjustments aggregates partial refunds, full refunds, and dispute states accurately', () => {
  const rows: BillingAdjustmentRow[] = [
    {
      id: 'adj-ref-1',
      tenant_id: TENANT,
      payment_event_id: 'pay-1',
      stripe_account_id: 'acct_1',
      kind: 'refund',
      amount_cents: 4000,
      reason: 'Stripe refund: requested_by_customer',
      stripe_object_id: 're_1',
      state: 'succeeded',
      created_at: '2026-12-02T10:00:00.000Z',
      updated_at: '2026-12-02T10:01:00.000Z',
    },
    {
      id: 'adj-ref-2',
      tenant_id: TENANT,
      payment_event_id: 'pay-1',
      stripe_account_id: 'acct_1',
      kind: 'refund',
      amount_cents: 1500,
      reason: 'Stripe refund: duplicate',
      stripe_object_id: 're_2',
      state: 'succeeded',
      created_at: '2026-12-03T10:00:00.000Z',
      updated_at: '2026-12-03T10:01:00.000Z',
    },
    {
      id: 'adj-ref-failed',
      tenant_id: TENANT,
      payment_event_id: 'pay-1',
      stripe_account_id: 'acct_1',
      kind: 'refund',
      amount_cents: 2000,
      reason: 'Failed refund attempt',
      stripe_object_id: 're_3',
      state: 'failed',
      created_at: '2026-12-04T10:00:00.000Z',
      updated_at: '2026-12-04T10:01:00.000Z',
    },
    {
      id: 'adj-disp-open',
      tenant_id: TENANT,
      payment_event_id: 'pay-2',
      stripe_account_id: 'acct_1',
      kind: 'dispute',
      amount_cents: 12000,
      reason: 'Stripe dispute: fraudulent',
      stripe_object_id: 'dp_1',
      state: 'needs_response',
      created_at: '2026-12-05T10:00:00.000Z',
      updated_at: '2026-12-05T10:05:00.000Z',
    },
    {
      id: 'adj-disp-won',
      tenant_id: TENANT,
      payment_event_id: 'pay-3',
      stripe_account_id: 'acct_1',
      kind: 'dispute',
      amount_cents: 9900,
      reason: 'Stripe dispute: product_not_received',
      stripe_object_id: 'dp_2',
      state: 'won',
      created_at: '2026-12-06T10:00:00.000Z',
      updated_at: '2026-12-07T10:00:00.000Z',
    },
  ];

  const { byPaymentId, totals } = summarizeAdjustments(rows);

  const p1 = byPaymentId.get('pay-1')!;
  assert.equal(p1.refundedCents, 5500);
  assert.equal(p1.refundedDollars, 55);
  assert.equal(p1.disputeState, null);
  assert.equal(p1.disputedCents, 0);

  const p2 = byPaymentId.get('pay-2')!;
  assert.equal(p2.disputeState, 'needs_response');
  assert.equal(p2.disputedCents, 12000);
  assert.equal(p2.disputedDollars, 120);

  // Won disputes retain their display state ('won') but do NOT reduce Net / disputed totals
  const p3 = byPaymentId.get('pay-3')!;
  assert.equal(p3.disputeState, 'won');
  assert.equal(p3.disputedCents, 0);
  assert.equal(p3.disputedDollars, 0);

  assert.equal(totals.refundedCents, 5500);
  assert.equal(totals.refundedDollars, 55);
  assert.equal(totals.disputedCents, 12000);
  assert.equal(totals.disputedDollars, 120);
  assert.equal(totals.refundCount, 2);
  assert.equal(totals.disputeCount, 2);

  assert.equal(formatDisputeBadgeLabel('needs_response'), 'Disputed – needs response');
  assert.equal(formatDisputeBadgeLabel('under_review'), 'Disputed – under review');
  assert.equal(formatDisputeBadgeLabel('won'), 'Dispute won');
  assert.equal(formatDisputeBadgeLabel('lost'), 'Dispute lost');
});

test('buildMemberTimeline includes refund and chargeback entries next to the original payment', () => {
  const events = buildMemberTimeline({
    membership: { id: 'mem-1', planName: 'Unlimited Monthly', status: 'active' },
    payments: [
      {
        id: 'pay-1',
        amountCents: 20000,
        paymentMethod: 'card',
        status: 'paid',
        createdAt: '2026-12-01T12:00:00.000Z',
        adjustments: [
          {
            id: 'adj-ref',
            kind: 'refund',
            amountCents: 5000,
            state: 'succeeded',
            reason: 'Stripe refund: requested_by_customer',
            createdAt: '2026-12-02T12:00:00.000Z',
            updatedAt: '2026-12-02T12:05:00.000Z',
          },
          {
            id: 'adj-disp',
            kind: 'dispute',
            amountCents: 15000,
            state: 'lost',
            reason: 'Stripe dispute: fraudulent',
            createdAt: '2026-12-03T12:00:00.000Z',
            updatedAt: '2026-12-04T12:00:00.000Z',
          },
        ],
      },
    ],
  });

  assert.equal(events.length, 3);
  assert.equal(events[0].title, 'Dispute lost');
  assert.equal(events[0].status, 'disputed');
  assert.match(events[0].subtitle, /\$150\.00/);
  assert.match(events[0].subtitle, /fraudulent/);

  assert.equal(events[1].title, 'Partial refund recorded');
  assert.equal(events[1].status, 'refunded');
  assert.match(events[1].subtitle, /\$50\.00/);
  assert.match(events[1].subtitle, /requested_by_customer/);

  assert.equal(events[2].title, 'Payment received');
  assert.equal(events[2].status, 'paid');
});

test('getPaymentAdjustments returns empty summary when billing_adjustments table is not yet installed and throws on real errors', async () => {
  assert.equal(
    isMissingAdjustmentTableError({
      code: 'PGRST205',
      message: "Could not find the table 'public.billing_adjustments' in the schema cache",
    }),
    true,
  );
  assert.equal(isMissingAdjustmentTableError({ code: '42P01', message: 'relation "billing_adjustments" does not exist' }), true);
  assert.equal(isMissingAdjustmentTableError({ code: '42501', message: 'permission denied for table billing_adjustments' }), false);

  const makeMockClient = (error: { code: string; message: string }) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      order: () => chain,
      gte: () => chain,
      lt: () => chain,
      then: (resolve: (v: { data: null; error: { code: string; message: string } }) => void) =>
        Promise.resolve(resolve({ data: null, error })),
    };
    return { from: () => chain } as unknown as Parameters<typeof getPaymentAdjustments>[0];
  };

  const missingResult = await getPaymentAdjustments(
    makeMockClient({ code: 'PGRST205', message: "Could not find the table 'public.billing_adjustments' in the schema cache" }),
    TENANT,
    { startIso: '2026-12-01T00:00:00.000Z' },
  );
  assert.equal(missingResult.totals.refundedCents, 0);
  assert.equal(missingResult.totals.disputedCents, 0);
  assert.equal(missingResult.byPaymentId.size, 0);

  await assert.rejects(
    () =>
      getPaymentAdjustments(
        makeMockClient({ code: '42501', message: 'permission denied for table billing_adjustments' }),
        TENANT,
        { paymentEventIds: ['pay-1'] },
      ),
    /Unable to load refund and chargeback adjustments/,
  );
});
