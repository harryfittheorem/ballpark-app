/**
 * ENROLL-01. A duplicate parent and an inactive plan are rejected before
 * any family, Stripe customer, or charge exists. No card is submitted.
 * The inactive plan is an e2e- row and is deleted afterwards.
 */
import { expect, test } from '../fixtures.mjs';
import { fillKioskFamily } from '../kiosk-walk.mjs';
import {
  TINY_PNG_DATA_URL,
  assertFriscoStripeUnchanged,
  createInactivePlan,
  deletePlan,
  friscoStripeSnapshot,
  serviceAdmin,
  tenantForMemberFamily,
} from '../batch-2b.mjs';
import { regressionLocationId } from '../member-session.mjs';

test('ENROLL-01 duplicate email and inactive plan create no family and no charge', async ({ frontDeskPage }) => {
  test.setTimeout(120_000);
  const admin = serviceAdmin();
  test.skip(!admin, 'BLOCKED ENROLL-01: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const duplicateEmail = process.env.REGRESSION_MEMBER_EMAIL || 'e2e-parent-plano@ballpark.test';
  const freshEmail = `e2e-reject-${Date.now().toString(36)}@ballpark.test`;
  const stripeBefore = await friscoStripeSnapshot(admin);
  const before = await admin.from('families').select('id, stripe_connected_customer_id').eq('parent_email', duplicateEmail);
  if (before.error) throw new Error(`ENROLL-01 family lookup: ${before.error.message}`);
  if (!before.data?.length) {
    throw new Error(`ENROLL-01: ${duplicateEmail} is not an existing family, so the duplicate rejection cannot be checked`);
  }
  const paymentsBefore = await admin.from('payment_events').select('id', { count: 'exact', head: true }).in('family_id', before.data.map((row) => row.id));
  if (paymentsBefore.error) throw new Error(`ENROLL-01 payments: ${paymentsBefore.error.message}`);
  const tenant = await tenantForMemberFamily(admin);
  const plan = await createInactivePlan(admin, tenant.tenantId);
  const waiver = await admin.from('waivers').select('id').eq('tenant_id', tenant.tenantId).eq('is_active', true).limit(1).maybeSingle();
  if (waiver.error || !waiver.data?.id) throw new Error(`ENROLL-01 waiver: ${waiver.error?.message ?? 'none active'}`);
  try {
    await fillKioskFamily(frontDeskPage, {
      firstName: 'e2e-Reject',
      lastName: 'Parent',
      email: duplicateEmail,
      athlete: 'e2e-Reject',
    });
    await frontDeskPage.locator('.gx-kiosk-card').last().getByRole('button', { name: 'Continue: Review Selection' }).click();
    const duplicate = frontDeskPage.getByText(/Possible existing contact found|already exists|Existing customer matched/i);
    const review = frontDeskPage.getByRole('heading', { name: 'Review Selection' });
    await expect(duplicate.first().or(review), 'ENROLL-01: the kiosk did not show the duplicate-email warning').toBeVisible({ timeout: 20_000 });
    const legacy = await frontDeskPage.evaluate(async (email) => {
      const response = await fetch('/api/owner/enroll/check-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const body = await response.json().catch(() => ({}));
      return { status: response.status, error: body.error ?? '' };
    }, duplicateEmail);
    if (legacy.status !== 409 || !/already exists/i.test(legacy.error)) {
      throw new Error(`ENROLL-01: duplicate email check returned ${legacy.status} ${legacy.error}`);
    }
    await expect(frontDeskPage.getByRole('heading', { name: 'Payment' })).toHaveCount(0);
    await expect(frontDeskPage.getByText('Enrollment Complete!')).toHaveCount(0);
    await expect(frontDeskPage).toHaveURL(/\/owner\/enroll/);

    const inactive = await frontDeskPage.evaluate(async ({ planId, email, waiverId, locationId, signature }) => {
      const response = await fetch('/api/owner/enroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parent_first_name: 'e2e-Reject',
          parent_last_name: 'Inactive',
          parent_email: email,
          kid_first_name: 'e2e-Reject',
          plan_id: planId,
          waiver_id: waiverId,
          signature_image_data: signature,
          location_id: locationId,
        }),
      });
      const body = await response.json().catch(() => ({}));
      return { status: response.status, error: body.error ?? '' };
    }, {
      planId: plan.id,
      email: freshEmail,
      waiverId: waiver.data.id,
      locationId: regressionLocationId(),
      signature: TINY_PNG_DATA_URL,
    });
    if (inactive.status !== 404 || !/inactive|not found/i.test(inactive.error)) {
      throw new Error(`ENROLL-01: inactive plan returned ${inactive.status} ${inactive.error}`);
    }
    await expect(frontDeskPage.getByRole('heading', { name: 'Payment' })).toHaveCount(0);
    await expect(frontDeskPage).toHaveURL(/\/owner\/enroll/);

    const after = await admin.from('families').select('id, stripe_connected_customer_id').eq('parent_email', duplicateEmail);
    if (after.error) throw new Error(`ENROLL-01 family lookup: ${after.error.message}`);
    const beforeIds = (before.data ?? []).map((row) => row.id).sort();
    const afterIds = (after.data ?? []).map((row) => row.id).sort();
    if (beforeIds.join() !== afterIds.join()) {
      throw new Error('ENROLL-01: the duplicate email created or removed a family');
    }
    const beforeCustomers = (before.data ?? []).map((row) => row.stripe_connected_customer_id ?? '').sort();
    const afterCustomers = (after.data ?? []).map((row) => row.stripe_connected_customer_id ?? '').sort();
    if (beforeCustomers.join() !== afterCustomers.join()) {
      throw new Error('ENROLL-01: the duplicate email changed a Stripe customer');
    }
    const fresh = await admin.from('families').select('id').eq('parent_email', freshEmail);
    if (fresh.error) throw new Error(`ENROLL-01 fresh family: ${fresh.error.message}`);
    if (fresh.data?.length) throw new Error('ENROLL-01: the inactive plan created a family');
    const paymentsAfter = await admin.from('payment_events').select('id', { count: 'exact', head: true }).in('family_id', before.data.map((row) => row.id));
    if (paymentsAfter.error) throw new Error(`ENROLL-01 payments: ${paymentsAfter.error.message}`);
    if ((paymentsAfter.count ?? 0) !== (paymentsBefore.count ?? 0)) {
      throw new Error('ENROLL-01: a rejected enrollment created a payment_events row');
    }
  } finally {
    await deletePlan(admin, plan?.id);
    assertFriscoStripeUnchanged(stripeBefore, await friscoStripeSnapshot(admin));
  }
});
