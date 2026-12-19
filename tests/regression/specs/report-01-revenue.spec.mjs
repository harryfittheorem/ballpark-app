/**
 * REPORT-01. The revenue report total for one day equals the paid
 * payment_events ledger for that day. No charge is created. Amounts
 * are not NaN. Frisco Stripe Connect fields are not written.
 */
import { expect, test } from '../fixtures.mjs';
import {
  assertFriscoStripeUnchanged,
  friscoStripeSnapshot,
  parseCollectedDollars,
  serviceAdmin,
  sumPaidCents,
  tenantForMemberFamily,
} from '../batch-2b.mjs';

function utcDay(iso) {
  return new Date(iso).toISOString().slice(0, 10);
}

test('REPORT-01 revenue report total matches the payments ledger', async ({ ownerPage }) => {
  test.setTimeout(90_000);
  const admin = serviceAdmin();
  test.skip(!admin, 'BLOCKED REPORT-01: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const stripeBefore = await friscoStripeSnapshot(admin);
  try {
    const { tenantId } = await tenantForMemberFamily(admin);
    const latest = await admin.from('payment_events')
      .select('created_at, amount_cents, status')
      .eq('tenant_id', tenantId)
      .eq('status', 'paid')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latest.error) throw new Error(`REPORT-01 ledger: ${latest.error.message}`);
    test.skip(!latest.data, 'BLOCKED REPORT-01: this tenant has no paid payment_events to compare.');
    const start = utcDay(latest.data.created_at);
    const endMs = new Date(`${start}T00:00:00.000Z`).getTime() + 86_400_000;
    const ledger = await admin.from('payment_events')
      .select('amount_cents, status')
      .eq('tenant_id', tenantId)
      .gte('created_at', `${start}T00:00:00.000Z`)
      .lt('created_at', new Date(endMs).toISOString());
    if (ledger.error) throw new Error(`REPORT-01 ledger: ${ledger.error.message}`);
    const cents = sumPaidCents(ledger.data);
    if (cents <= 0) throw new Error('REPORT-01: the ledger day has no paid cents');

    await ownerPage.goto(`/owner/revenue-reports?start=${start}&end=${start}`);
    await expect(ownerPage.getByRole('heading', { name: 'Revenue Reports' })).toBeVisible();
    const body = await ownerPage.locator('body').innerText();
    expect(body, 'REPORT-01: the report rendered NaN').not.toMatch(/\bNaN\b/);
    const summary = ownerPage.getByRole('region', { name: 'Filtered transaction summary' });
    await expect(summary).toBeVisible();
    const shown = parseCollectedDollars(await summary.innerText());
    if (shown === null) throw new Error('REPORT-01: Total Collected is missing or NaN');
    const shownCents = Math.round(shown * 100);
    if (shownCents !== cents) {
      throw new Error(`REPORT-01: report collected ${shownCents} cents and the payments ledger has ${cents} cents for ${start}`);
    }
  } finally {
    assertFriscoStripeUnchanged(stripeBefore, await friscoStripeSnapshot(admin));
  }
});
