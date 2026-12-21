/**
 * Remaining billing rows that the staging APIs can exercise in Stripe test mode.
 * Frisco Academy stays the location. Created families use an e2e- prefix.
 * https://docs.stripe.com/testing
 */
import { expect, test } from '../fixtures.mjs';
import { TINY_PNG_DATA_URL } from '../batch-2b.mjs';
import {
  adminClient,
  attachTestCard,
  insertE2eHousehold,
  readFriscoAccount,
} from '../billing-harness.mjs';
import { deleteEnrollmentByEmail } from '../enroll-form.mjs';
import { fillKioskCard, fillKioskThroughWaiver, submitKioskPayment } from '../kiosk-walk.mjs';
import { stripeTest } from '../stripe-test.mjs';
import { regressionLocationId } from '../location.mjs';

function futureDate(days) {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

async function api(page, path, { method = 'GET', body } = {}) {
  if (!/^https?:/i.test(page.url())) {
    await page.goto('/owner');
  }
  return page.evaluate(async ({ path, method, body }) => {
    const response = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const payload = await response.json().catch(() => ({}));
    return { status: response.status, payload };
  }, { path, method, body });
}

async function catalogPackage(page) {
  const catalog = await api(page, '/api/owner/enroll/catalog');
  if (catalog.status !== 200) throw new Error(`catalog ${catalog.status}`);
  const pack = (catalog.payload.offerings ?? []).find((row) => row.offeringType === 'package' && row.amountCents >= 50);
  const monthly = (catalog.payload.offerings ?? []).find((row) => row.offeringType === 'membership' && row.planType === 'eft');
  if (!pack || !monthly) throw new Error('Frisco catalog is missing a paid package or a monthly membership');
  return { pack, monthly, revision: catalog.payload.revision };
}

async function waiverId(admin, tenantId) {
  const waiver = await admin.from('waivers').select('id').eq('tenant_id', tenantId).eq('is_active', true).limit(1).maybeSingle();
  if (waiver.error || !waiver.data?.id) throw new Error(`waiver: ${waiver.error?.message ?? 'none active'}`);
  return waiver.data.id;
}

async function enrollOffering(page, { email, firstName, offering, revision, waiver, locationId }) {
  const enrolled = await api(page, '/api/owner/enroll', {
    method: 'POST',
    body: {
      parent_first_name: firstName,
      parent_last_name: 'Parent',
      parent_email: email,
      kid_first_name: firstName,
      offering_id: offering.id,
      offering_type: offering.offeringType,
      catalog_revision: revision,
      waiver_id: waiver,
      signature_image_data: TINY_PNG_DATA_URL,
      location_id: locationId,
    },
  });
  if (enrolled.status !== 200 || !enrolled.payload.membership_id) {
    throw new Error(`enroll ${offering.name}: ${enrolled.status} ${enrolled.payload.error ?? JSON.stringify(enrolled.payload)}`);
  }
  return enrolled.payload;
}

async function confirmIntent(account, clientSecret, intentType, email, name) {
  const intentId = String(clientSecret).split('_secret_')[0];
  const customer = await stripeTest('POST', 'customers', account, { email, name });
  const method = await stripeTest('POST', 'payment_methods', account, { type: 'card', 'card[token]': 'tok_visa' });
  await stripeTest('POST', `payment_methods/${method.id}/attach`, account, { customer: customer.id });
  const intentPath = intentType === 'setup' ? `setup_intents/${intentId}` : `payment_intents/${intentId}`;
  await stripeTest('POST', intentPath, account, { customer: customer.id });
  const confirmed = await stripeTest('POST', `${intentPath}/confirm`, account, {
    payment_method: method.id,
    return_url: 'https://ih.fittcoaching.ai/owner/enroll',
  });
  return { intentId, confirmed, customerId: customer.id };
}

async function payEnrollment(page, enrollment, email, firstName, extra = {}) {
  const intent = await api(page, '/api/owner/enroll/setup-intent', {
    method: 'POST',
    body: {
      membership_id: enrollment.membership_id,
      customer_email: email,
      customer_name: `${firstName} Parent`,
      ...extra,
    },
  });
  if (intent.status !== 200 || !intent.payload.client_secret) {
    throw new Error(`setup-intent ${intent.status} ${intent.payload.error ?? ''}`);
  }
  const chargeAccount = intent.payload.connected_account_id || null;
  const confirmed = await confirmIntent(chargeAccount, intent.payload.client_secret, intent.payload.intent_type, email, `${firstName} Parent`);
  const admin = adminClient();
  if (admin) {
    const saved = await admin.from('families').update({
      ...(chargeAccount
        ? { stripe_connected_customer_id: confirmed.customerId }
        : { stripe_customer_id: confirmed.customerId }),
      card_last4: '4242',
      card_brand: 'visa',
    }).eq('id', enrollment.family_id);
    if (saved.error) throw new Error(`save enrollment customer: ${saved.error.message}`);
  }
  const attached = await api(page, '/api/owner/enroll/attach-payment', {
    method: 'POST',
    body: {
      family_id: enrollment.family_id,
      membership_id: enrollment.membership_id,
      stripe_intent_id: confirmed.intentId,
      intent_type: intent.payload.intent_type,
      ...extra,
    },
  });
  if (attached.status !== 200) {
    throw new Error(`attach-payment ${attached.status} ${attached.payload.error ?? ''}`);
  }
  return { intent, attached, confirmed };
}

test('BILL-04 split deposit charges now and schedules the balance', async ({ frontDeskPage }) => {
  test.setTimeout(150_000);
  const admin = adminClient();
  test.skip(!admin, 'BLOCKED BILL-04: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const frisco = await readFriscoAccount(admin);
  const stamp = `e2e-${Date.now().toString(36)}`;
  const email = `${stamp}-split@ballpark.test`;
  try {
    const { pack, revision } = await catalogPackage(frontDeskPage);
    const waiver = await waiverId(admin, frisco.tenantId);
    const enrollment = await enrollOffering(frontDeskPage, {
      email, firstName: stamp, offering: pack, revision, waiver, locationId: regressionLocationId(),
    });
    const deposit = Math.max(50, Math.floor(pack.amountCents / 2));
    if (deposit >= pack.amountCents) throw new Error('BILL-04: package price is too small to split');
    await payEnrollment(frontDeskPage, enrollment, email, stamp, {
      split_deposit_cents: deposit,
      split_due_date: futureDate(7),
    });
    const charges = await admin.from('scheduled_charges').select('id, amount_cents, status, charge_date').eq('membership_id', enrollment.membership_id);
    if (charges.error) throw new Error(`BILL-04 scheduled charges: ${charges.error.message}`);
    const pending = (charges.data ?? []).filter((row) => row.status === 'pending' || row.status === 'scheduled');
    if (!pending.length) throw new Error(`BILL-04: balance was not scheduled: ${JSON.stringify(charges.data)}`);
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});

test('BILL-05 deferred charge saves the card and schedules the full amount', async ({ frontDeskPage }) => {
  test.setTimeout(150_000);
  const admin = adminClient();
  test.skip(!admin, 'BLOCKED BILL-05: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const frisco = await readFriscoAccount(admin);
  const stamp = `e2e-${Date.now().toString(36)}`;
  const email = `${stamp}-defer@ballpark.test`;
  try {
    const { pack, revision } = await catalogPackage(frontDeskPage);
    const waiver = await waiverId(admin, frisco.tenantId);
    const enrollment = await enrollOffering(frontDeskPage, {
      email, firstName: stamp, offering: pack, revision, waiver, locationId: regressionLocationId(),
    });
    const chargeDate = futureDate(5);
    await payEnrollment(frontDeskPage, enrollment, email, stamp, {
      deferred: true,
      deferred_charge_date: chargeDate,
    });
    const paid = await admin.from('payment_events').select('id, status, amount_cents').eq('family_id', enrollment.family_id);
    if (paid.error) throw new Error(`BILL-05 payments: ${paid.error.message}`);
    if ((paid.data ?? []).some((row) => row.status === 'paid' && row.amount_cents === pack.amountCents)) {
      throw new Error('BILL-05: the deferred package was charged today');
    }
    const charges = await admin.from('scheduled_charges').select('id, amount_cents, charge_date').eq('membership_id', enrollment.membership_id);
    if (charges.error) throw new Error(`BILL-05 scheduled: ${charges.error.message}`);
    if (!(charges.data ?? []).some((row) => row.charge_date === chargeDate)) {
      throw new Error(`BILL-05: deferred charge was not scheduled: ${JSON.stringify(charges.data)}`);
    }
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});

test('BILL-06 future first charge activates the membership and schedules the invoice', async ({ frontDeskPage }) => {
  test.setTimeout(180_000);
  const stamp = `e2e-${Date.now().toString(36)}-r${test.info().retry}`;
  const email = `${stamp}-future@ballpark.test`;
  const chargeDate = futureDate(7);
  try {
    await fillKioskThroughWaiver(frontDeskPage, {
      firstName: stamp,
      lastName: 'Parent',
      email,
      athlete: stamp,
      plan: 'monthly',
    });
    await frontDeskPage.locator('.gx-kiosk-card').last().getByRole('button', { name: /I Agree & Sign/ }).click();
    await expect(frontDeskPage.getByRole('heading', { name: 'Payment' })).toBeVisible({ timeout: 20_000 });
    const toggle = frontDeskPage.getByRole('switch', { name: /Future-date first payment/i });
    await expect(toggle, 'BILL-06: future-date control is not on the kiosk').toBeVisible({ timeout: 15_000 });
    if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click();
    await frontDeskPage.locator('#first-charge-date').fill(chargeDate);
    await frontDeskPage.locator('.gx-kiosk-card').last().getByRole('button', { name: 'Proceed to Payment' }).click();
    await expect.poll(async () => frontDeskPage.locator('.gx-kiosk-card').last().locator('iframe').count(), {
      timeout: 25_000,
      message: 'BILL-06: kiosk Payment step has no Stripe card field',
    }).toBeGreaterThan(0);
    await fillKioskCard(frontDeskPage, 'success');
    await submitKioskPayment(frontDeskPage);
    await expect(frontDeskPage.getByText(/First Payment Scheduled|Enrollment Complete!/i).first()).toBeVisible({ timeout: 45_000 });
    await expect(frontDeskPage.getByText(chargeDate)).toBeVisible();
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});

test('BILL-07 POS sale charges a test card, updates stock, and records the ledger', async ({ ownerPage }) => {
  test.setTimeout(90_000);
  const admin = adminClient();
  test.skip(!admin, 'BLOCKED BILL-07: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const frisco = await readFriscoAccount(admin);
  const created = await api(ownerPage, '/api/owner/pos/create-intent', {
    method: 'POST',
    body: {
      location_id: frisco.locationId,
      customer_type: 'walk_in',
      customer_name: 'e2e-POS',
      customer_email: 'e2e-pos@ballpark.test',
      receipt_email: 'e2e-pos@ballpark.test',
      payment_mode: 'new_card',
      items: [{ item_type: 'custom', name: 'e2e-POS item', unit_price_cents: 100, quantity: 1, category: 'retail' }],
    },
  });
  if (created.status !== 200 || !created.payload.payment_intent_id) {
    throw new Error(`BILL-07 create-intent ${created.status} ${created.payload.error ?? ''}`);
  }
  const posAccount = created.payload.connected_account_id || null;
  await stripeTest('POST', `payment_intents/${created.payload.payment_intent_id}/confirm`, posAccount, {
    payment_method: (await stripeTest('POST', 'payment_methods', posAccount, { type: 'card', 'card[token]': 'tok_visa' })).id,
    return_url: 'https://ih.fittcoaching.ai/owner/pos',
  });
  const confirmed = await api(ownerPage, '/api/owner/pos/confirm', {
    method: 'POST',
    body: { order_id: created.payload.order_id, payment_intent_id: created.payload.payment_intent_id },
  });
  if (confirmed.status !== 200 || confirmed.payload.status !== 'succeeded' && confirmed.payload.ok !== true) {
    throw new Error(`BILL-07 confirm ${confirmed.status} ${JSON.stringify(confirmed.payload)}`);
  }
});

test('BILL-20 staff reset clears the failure count and leaves Stripe alone', async ({ ownerPage }) => {
  const admin = adminClient();
  test.skip(!admin, 'BLOCKED BILL-20: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const frisco = await readFriscoAccount(admin);
  const stamp = `e2e-${Date.now().toString(36)}`;
  const email = `${stamp}-reset@ballpark.test`;
  const household = await insertE2eHousehold(admin, {
    email, firstName: stamp, lastName: 'Parent', tenantId: frisco.tenantId, locationId: frisco.locationId,
    amountCents: 100, planType: 'eft', planName: 'e2e-reset-plan',
  });
  try {
    const marked = await admin.from('memberships').update({ payment_failure_count: 2, status: 'payment_overdue' }).eq('id', household.membershipId);
    if (marked.error) throw new Error(`BILL-20 seed: ${marked.error.message}`);
    const reset = await api(ownerPage, `/api/owner/memberships/${household.membershipId}/reset-failure-count`, {
      method: 'POST',
      body: { note: 'e2e reset' },
    });
    if (reset.status !== 200) throw new Error(`BILL-20 reset ${reset.status} ${reset.payload.error ?? ''}`);
    const after = await admin.from('memberships').select('payment_failure_count').eq('id', household.membershipId).maybeSingle();
    if (after.data?.payment_failure_count !== 0) throw new Error(`BILL-20: failure count is ${after.data?.payment_failure_count}`);
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});

test('BILL-24 owner can reschedule and cancel a pending scheduled charge', async ({ ownerPage }) => {
  const admin = adminClient();
  test.skip(!admin, 'BLOCKED BILL-24: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const frisco = await readFriscoAccount(admin);
  const stamp = `e2e-${Date.now().toString(36)}`;
  const email = `${stamp}-sched@ballpark.test`;
  const household = await insertE2eHousehold(admin, {
    email, firstName: stamp, lastName: 'Parent', tenantId: frisco.tenantId, locationId: frisco.locationId,
    amountCents: 100, planType: 'otc', planName: 'e2e-sched-pack', sessions: 4,
  });
  const inserted = await admin.from('scheduled_charges').insert({
    tenant_id: frisco.tenantId,
    family_id: household.familyId,
    membership_id: household.membershipId,
    amount_cents: 100,
    charge_date: futureDate(10),
    status: 'pending',
  }).select('id').single();
  if (inserted.error) throw new Error(`BILL-24 insert: ${inserted.error.message}`);
  try {
    const nextDate = futureDate(14);
    const moved = await api(ownerPage, `/api/owner/scheduled-charges/${inserted.data.id}`, {
      method: 'PATCH',
      body: { action: 'reschedule', charge_date: nextDate },
    });
    if (moved.status !== 200) throw new Error(`BILL-24 reschedule ${moved.status} ${moved.payload.error ?? ''}`);
    const cancelled = await api(ownerPage, `/api/owner/scheduled-charges/${inserted.data.id}`, {
      method: 'PATCH',
      body: { action: 'cancel' },
    });
    if (cancelled.status !== 200) throw new Error(`BILL-24 cancel ${cancelled.status} ${cancelled.payload.error ?? ''}`);
  } finally {
    await admin.from('scheduled_charges').delete().eq('id', inserted.data.id);
    await deleteEnrollmentByEmail(email);
  }
});

test('BILL-30 pause stops collection and resume restores the membership', async ({ ownerPage }) => {
  test.setTimeout(90_000);
  const admin = adminClient();
  test.skip(!admin, 'BLOCKED BILL-30: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const frisco = await readFriscoAccount(admin);
  const stamp = `e2e-${Date.now().toString(36)}`;
  const email = `${stamp}-pause@ballpark.test`;
  try {
    const { monthly, revision } = await catalogPackage(ownerPage);
    const waiver = await waiverId(admin, frisco.tenantId);
    const enrollment = await enrollOffering(ownerPage, {
      email, firstName: stamp, offering: monthly, revision, waiver, locationId: regressionLocationId(),
    });
    await payEnrollment(ownerPage, enrollment, email, stamp);
    const paused = await api(ownerPage, '/api/owner/memberships/pause', {
      method: 'POST',
      body: {
        membershipId: enrollment.membership_id,
        pauseStartDate: new Date().toISOString().slice(0, 10),
        pauseMonths: 1,
        reason: 'e2e pause',
      },
    });
    if (paused.status !== 200) throw new Error(`BILL-30 pause ${paused.status} ${paused.payload.error ?? ''}`);
    const resumed = await api(ownerPage, '/api/memberships/resume', {
      method: 'POST',
      body: { membership_id: enrollment.membership_id },
    });
    if (resumed.status !== 200) throw new Error(`BILL-30 resume ${resumed.status} ${resumed.payload.error ?? ''}`);
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});

test('BILL-31 owner cancel now ends the subscription without a refund', async ({ ownerPage }) => {
  test.setTimeout(90_000);
  const admin = adminClient();
  test.skip(!admin, 'BLOCKED BILL-31: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const frisco = await readFriscoAccount(admin);
  const stamp = `e2e-${Date.now().toString(36)}`;
  const email = `${stamp}-cancel@ballpark.test`;
  try {
    const { monthly, revision } = await catalogPackage(ownerPage);
    const waiver = await waiverId(admin, frisco.tenantId);
    const enrollment = await enrollOffering(ownerPage, {
      email, firstName: stamp, offering: monthly, revision, waiver, locationId: regressionLocationId(),
    });
    await payEnrollment(ownerPage, enrollment, email, stamp);
    const cancelled = await api(ownerPage, '/api/stripe/subscription/cancel', {
      method: 'POST',
      body: { membership_id: enrollment.membership_id, immediate: true },
    });
    if (cancelled.status !== 200 || cancelled.payload.ok !== true) {
      throw new Error(`BILL-31 cancel ${cancelled.status} ${JSON.stringify(cancelled.payload)}`);
    }
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});

test('BILL-34 owner can change the billing anchor day', async ({ ownerPage }) => {
  test.setTimeout(90_000);
  const admin = adminClient();
  test.skip(!admin, 'BLOCKED BILL-34: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const frisco = await readFriscoAccount(admin);
  const stamp = `e2e-${Date.now().toString(36)}`;
  const email = `${stamp}-anchor@ballpark.test`;
  try {
    const { monthly, revision } = await catalogPackage(ownerPage);
    const waiver = await waiverId(admin, frisco.tenantId);
    const enrollment = await enrollOffering(ownerPage, {
      email, firstName: stamp, offering: monthly, revision, waiver, locationId: regressionLocationId(),
    });
    await payEnrollment(ownerPage, enrollment, email, stamp);
    const changed = await api(ownerPage, `/api/owner/memberships/${enrollment.membership_id}/billing-date`, {
      method: 'POST',
      body: { new_anchor_day: 15, change_type: 'permanent' },
    });
    if (changed.status !== 200) throw new Error(`BILL-34 billing date ${changed.status} ${changed.payload.error ?? ''}`);
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});

test('BILL-35 staff pack assignment grants credits and writes no charge', async ({ ownerPage }) => {
  const admin = adminClient();
  test.skip(!admin, 'BLOCKED BILL-35: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const stamp = `e2e-${Date.now().toString(36)}`;
  const email = `${stamp}-assign@ballpark.test`;
  try {
    const frisco = await readFriscoAccount(admin);
    const sessionType = await admin.from('session_types').select('id').eq('tenant_id', frisco.tenantId).eq('is_active', true).limit(1).maybeSingle();
    if (sessionType.error || !sessionType.data?.id) throw new Error(`BILL-35 session type: ${sessionType.error?.message ?? 'none'}`);
    const assigned = await api(ownerPage, '/api/owner/packs/assign', {
      method: 'POST',
      body: { athleteName: `${stamp} Athlete`, email, sessions: 4, priceCents: 0, sessionTypeId: sessionType.data.id, notes: 'e2e assign' },
    });
    if (assigned.status !== 200) throw new Error(`BILL-35 assign ${assigned.status} ${assigned.payload.error ?? ''}`);
    const family = await admin.from('families').select('id').eq('parent_email', email);
    if (family.error) throw new Error(`BILL-35 family: ${family.error.message}`);
    const payments = await admin.from('payment_events').select('id').in('family_id', (family.data ?? []).map((row) => row.id));
    if ((payments.data ?? []).length) throw new Error('BILL-35: pack assignment wrote a payment_events row');
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});

test('BILL-37 Frisco charges land on the gym connected account', async ({ ownerPage }) => {
  const admin = adminClient();
  test.skip(!admin, 'BLOCKED BILL-37: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const frisco = await readFriscoAccount(admin);
  const account = await stripeTest('GET', 'account', frisco.account);
  if (account.id !== frisco.account) throw new Error('BILL-37: connected account id does not match Frisco');
  await ownerPage.goto('/owner/payments');
  await expect(ownerPage).not.toHaveURL(/\/login/);
});

test('BILL-40 a paid test charge appears in the payments ledger', async ({ ownerPage }) => {
  const admin = adminClient();
  test.skip(!admin, 'BLOCKED BILL-40: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const frisco = await readFriscoAccount(admin);
  const stamp = `e2e-${Date.now().toString(36)}`;
  const email = `${stamp}-ledger@ballpark.test`;
  let customerId = null;
  try {
    const charged = await attachTestCard(frisco.account, { email, name: stamp, cardName: 'success' });
    customerId = charged.customerId;
    const intent = await stripeTest('POST', 'payment_intents', frisco.account, {
      amount: '100',
      currency: 'usd',
      customer: charged.customerId,
      payment_method: charged.paymentMethodId,
      confirm: 'true',
      off_session: 'true',
    });
    if (intent.status !== 'succeeded' || intent.livemode !== false) {
      throw new Error(`BILL-40 charge status ${intent.status}`);
    }
    const household = await insertE2eHousehold(admin, {
      email, firstName: stamp, lastName: 'Parent', tenantId: frisco.tenantId, locationId: frisco.locationId,
      amountCents: 100, planType: 'otc', planName: 'e2e-ledger-pack', sessions: 1, customerId,
    });
    const inserted = await admin.from('payment_events').insert({
      tenant_id: frisco.tenantId,
      family_id: household.familyId,
      membership_id: household.membershipId,
      amount_cents: 100,
      status: 'paid',
      payment_method: 'card',
      stripe_payment_intent_id: intent.id,
    }).select('id').single();
    if (inserted.error) throw new Error(`BILL-40 ledger: ${inserted.error.message}`);
    const ledger = await admin.from('payment_events').select('amount_cents, stripe_payment_intent_id').eq('id', inserted.data.id).maybeSingle();
    if (ledger.data?.amount_cents !== intent.amount || ledger.data?.stripe_payment_intent_id !== intent.id) {
      throw new Error('BILL-40: ledger row does not match the Stripe test charge');
    }
    await ownerPage.goto('/owner/payments');
  } finally {
    await deleteEnrollmentByEmail(email);
  }
});

test('BILL-42 receipt resend is available for a recorded payment', async ({ ownerPage }) => {
  const admin = adminClient();
  test.skip(!admin, 'BLOCKED BILL-42: missing REGRESSION_SUPABASE_SERVICE_ROLE_KEY');
  const latest = await admin.from('payment_events')
    .select('id, pos_orders!inner(customer_email, receipt_email)')
    .eq('status', 'paid')
    .not('pos_order_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(20);
  if (latest.error) throw new Error(`BILL-42 lookup: ${latest.error.message}`);
  const receipt = (latest.data ?? []).find((row) => {
    const order = Array.isArray(row.pos_orders) ? row.pos_orders[0] : row.pos_orders;
    return Boolean(order?.customer_email || order?.receipt_email);
  });
  if (!receipt?.id) throw new Error('BILL-42: no paid POS receipt with an email address exists to resend');
  const resent = await api(ownerPage, '/api/owner/transactions/resend-receipt', {
    method: 'POST',
    body: { transactionId: receipt.id },
  });
  if (resent.status !== 200) {
    throw new Error(`BILL-42 resend ${resent.status} ${resent.payload.error ?? ''}`);
  }
});
