/**
 * Purchase success pop-ups, in a real browser against the real screens.
 * The card sheet is simulated and every server call is intercepted: nothing can be charged.
 * Run: npm run test:purchase-success
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright';

import { buildHarness } from './build.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.resolve(here, '../../screenshots/purchase-success');
const system = '/repl/tools/bin/chromium';
let browser;
let bundle;

before(async () => {
  fs.mkdirSync(shots, { recursive: true });
  bundle = await buildHarness();
  browser = await chromium.launch(fs.existsSync(system) ? { executablePath: system } : {});
});
after(async () => { await browser?.close(); });

const ENROLL_OPTIONS = {
  stripe_publishable_key: 'pk_test_x',
  plans: [{ id: 'plan-1', name: 'Youth Unlimited', amount_cents: 24900, plan_type: 'eft' }],
  locations: [{ id: 'loc-1', name: 'Frisco', stripe_onboarding_status: 'connected' }],
  waiver: { id: 'w1', version: 1, effective_date: '2026-01-01', body_text: 'Waiver' },
};

/** Opens one screen. `routes` maps a URL fragment to [status, body]; anything unlisted fails loudly. */
async function open(screen, { routes = {}, sheet = 'success', extra = '', init = {} } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const calls = [];
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript((values) => {
    for (const [key, value] of Object.entries(values)) window[key] = value;
    if (values.__theme) localStorage.setItem('owner-theme-v1', values.__theme);
    if (values.__draft) localStorage.setItem('staff-enrollment:u1', values.__draft);
  }, { __sheet: sheet, ...init });
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (url.host === 'app.test') {
      return url.pathname === '/bundle.js'
        ? route.fulfill({ contentType: 'text/javascript', body: bundle })
        : route.fulfill({
          contentType: 'text/html',
          body: '<meta charset="utf-8"><style>html,body,#root{height:100%;margin:0;display:flex;flex-direction:column}</style><div id="root"></div><script src="/bundle.js"></script>',
        });
    }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const key = Object.keys(routes).find((fragment) => url.pathname.endsWith(fragment));
    calls.push(url.pathname);
    const [status, body] = key ? routes[key] : [500, { error: `Not intercepted: ${url.pathname}` }];
    return route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto(`http://app.test/?screen=${screen}${extra}`);
  const id = (testId) => page.getByTestId(testId);
  const popups = page.locator('[data-testid$="-title"]').filter({ hasText: /complete|successful|redeemed|enrolled|renewed|activated|Billing started/i })
    .and(page.locator('[data-testid^="purchase-confirmation"],[data-testid^="payment-confirmation"],[data-testid^="store-success"],[data-testid^="reward-success"],[data-testid^="camp-success"],[data-testid^="staff-enrollment-success"]'));
  return {
    page, id, calls,
    /** Exactly one pop-up, holding each of these texts; then a screenshot. */
    async confirmed(prefix, texts, shot) {
      await id(prefix).waitFor();
      assert.equal(await popups.count(), 1);
      const text = await id(prefix).innerText();
      for (const expected of texts) assert.ok(text.includes(expected), `${prefix} is missing "${expected}": ${text}`);
      // Let the fade-in finish so the picture shows the settled pop-up.
      if (shot) await page.waitForTimeout(500);
      if (shot) await page.screenshot({ path: path.join(shots, `${shot}.png`) });
    },
    async done() {
      await id('success-confirm-done').click();
      await page.waitForFunction(() => !document.querySelector('[data-testid="success-confirm-done"]'));
    },
    /** Waits for the outcome text, then proves no paid pop-up came with it. */
    async unconfirmed(testId, text) {
      await (testId ? id(testId).filter({ hasText: text }) : page.getByText(text)).first().waitFor();
      await page.waitForTimeout(250);
      assert.equal(await popups.count(), 0);
    },
    async close() {
      assert.deepEqual(errors, []);
      await context.close();
    },
  };
}

async function scenario(name, screen, options, run) {
  test(name, async () => {
    const app = await open(screen, options);
    try { await run(app); } finally { await app.close(); }
  });
}

const saleOf = (status, extra = {}) => ({
  order_id: 'o1', status, total_cents: 24789, collected_cents: status === 'paid' ? 24789 : 0,
  remaining_cents: status === 'paid' ? 0 : 24789, payments: [], problems: [], receipt: 'sent',
  receipt_email: 'maya@example.com', transaction_id: 'txn-abcdef123456', card_last4: '4242', ...extra,
});
const part = (method, amount_cents = 24789, status = 'paid', part_no = 1) => ({ part_no, method, amount_cents, status, url: null });
const paid = { ok: true, status: 'succeeded', sale: saleOf('paid', { payments: [part('saved_card')] }) };
const intent = { ok: true, status: 'requires_payment_method', client_secret: 'pi_1_secret_x', order_id: 'o1', payment_intent_id: 'pi_123456789ABCDEF', total_cents: 24789 };
const cardPaid = { ok: true, status: 'succeeded', sale: saleOf('paid', { payments: [part('new_card')] }) };
const cashPaid = { ok: true, status: 'succeeded', sale: saleOf('paid', { card_last4: null, payments: [part('cash')] }) };
const linkSent = { ok: true, status: 'pending', payment_url: 'https://checkout.test/x', message: 'Payment link sent.', sale: saleOf('pending') };
/** Desk-ledger reply still used by member enrollment. */
const recorded = { ok: true, recorded: ['ledger-row-1234567890'] };
const posCalls = (app) => app.calls.filter((call) => /\/pos\/(create-intent|record-tender|send-link|confirm)$/.test(call));

// ── Take Payment ───────────────────────────────────────────────────────────
/** Nothing is preselected, so every sale starts with a tap on a product. */
const add = async (app) => {
  await app.id('category-retail').click();
  await app.id('catalog-gloves').click();
};
scenario('saved card: one pop-up with details, Done clears the sale', 'take', { routes: { '/pos/create-intent': [200, paid] } }, async (app) => {
  await add(app);
  await app.id('pay-primary').click();
  await app.confirmed('purchase-confirmation', ['Sale complete', 'Maya Chen', 'Batting gloves', 'Card •• 4242', 'TXN-TXNABCDE', '$247.89'], 'pos-saved-card');
  await app.done();
  assert.equal(await app.id('pay-primary').innerText(), 'Select a customer');
  assert.equal(await app.id('charge-receipt').count(), 0);
  assert.equal(await app.id('line-gloves').count(), 0);
  // The next tap with no customer says why, in the picker, and charges nothing.
  await app.id('pay-primary').click();
  await app.id('picker-error').filter({ hasText: 'Select a customer' }).waitFor();
  assert.equal(posCalls(app).length, 1);
});
scenario('saved card declined: no pop-up', 'take', { routes: { '/pos/create-intent': [402, { error: 'The card was declined.' }] } }, async (app) => {
  await add(app);
  await app.id('pay-primary').click();
  await app.unconfirmed('charge-error', 'declined');
  assert.equal(await app.id('line-gloves').count(), 1);
});
scenario('saved card still processing: no pop-up', 'take', { routes: { '/pos/create-intent': [200, { ok: true, status: 'processing' }] } }, async (app) => {
  await add(app);
  await app.id('pay-primary').click();
  await app.unconfirmed('charge-error', 'not be charged twice');
});
scenario('cash: pop-up, dark theme', 'take', { routes: { '/pos/record-tender': [200, cashPaid] }, init: { __theme: 'dark' } }, async (app) => {
  await add(app);
  await app.id('method-cash').click();
  await app.id('pay-primary').click();
  await app.confirmed('purchase-confirmation', ['Sale complete', 'Cash'], 'pos-cash-dark');
  await app.done();
});

const enterCard = async (app) => {
  await add(app);
  await app.id('method-link').click();
  await app.id('card-collect').click();
};
const cardRoutes = { '/pos/create-intent': [200, intent], '/pos/confirm': [200, cardPaid] };
scenario('entered card: pop-up after the card sheet closes', 'take', { routes: cardRoutes }, async (app) => {
  await enterCard(app);
  await app.confirmed('purchase-confirmation', ['Card •• 4242', '$247.89'], 'pos-entered-card');
  assert.equal(await app.id('card-sheet').count(), 0);
  await app.done();
});
for (const [sheet, message] of [['cancel', 'canceled'], ['fail', 'declined']]) {
  scenario(`entered card ${sheet}: no pop-up`, 'take', { routes: cardRoutes, sheet }, async (app) => {
    await enterCard(app);
    await app.unconfirmed('card-sheet-error', message);
  });
}
scenario('entered card not verified by the server: no pop-up', 'take', {
  routes: { ...cardRoutes, '/pos/confirm': [422, { error: 'Payment has not succeeded yet.' }] },
}, async (app) => {
  await enterCard(app);
  await app.unconfirmed('card-sheet-error', 'not succeeded');
});
scenario('payment link sent: pending, not a completed sale', 'take', { routes: { '/pos/send-link': [200, linkSent] } }, async (app) => {
  await add(app);
  await app.id('method-link').click();
  await app.id('card-link-send').click();
  await app.unconfirmed('charge-receipt', 'link sent');
  assert.equal(await app.id('share-payment-link').count(), 1);
  assert.equal(await app.id('line-gloves').count(), 1);
});

const split = async (app, second, prefix = '') => {
  await app.id(`${prefix}split-toggle`).click();
  await app.id(`${prefix}split-first-cash`).click();
  await app.id(`${prefix}split-second-${second}`).click();
  await app.id(`${prefix}split-confirm`).click();
};
const splitTake = async (app, second) => {
  await add(app);
  await split(app, second);
  await app.id('pay-primary').click();
};
const cardHalf = { ok: true, status: 'succeeded', sale: saleOf('pending', { collected_cents: 1400, remaining_cents: 1400, payments: [part('saved_card', 1400)] }) };
scenario('split cash and saved card: pop-up once both are collected', 'take', {
  routes: {
    '/pos/create-intent': [200, cardHalf],
    '/pos/record-tender': [200, { ok: true, sale: saleOf('paid', { payments: [part('saved_card', 1400), part('cash', 1400, 'paid', 2)] }) }],
  },
}, async (app) => {
  await splitTake(app, 'saved');
  await app.confirmed('purchase-confirmation', ['Cash $', '+', '4242'], 'pos-split');
  await app.done();
});
scenario('split with a card link is part paid: no pop-up', 'take', {
  routes: { '/pos/record-tender': [200, { ok: true, sale: saleOf('pending', { collected_cents: 1400, remaining_cents: 1400 }) }], '/pos/send-link': [200, linkSent] },
}, async (app) => {
  await splitTake(app, 'link');
  await app.unconfirmed('charge-receipt', 'Payment link sent');
});
scenario('split whose cash record fails: says what was collected, no pop-up', 'take', {
  routes: { '/pos/create-intent': [200, cardHalf], '/pos/record-tender': [500, { error: 'Ledger unavailable.' }] },
}, async (app) => {
  await splitTake(app, 'saved');
  await app.unconfirmed('charge-error', '$14.00 is collected. $14.00 is still due. Ledger unavailable');
});

scenario('session packs name the athlete, and a walk-in is asked to choose one', 'take', {}, async (app) => {
  await app.id('catalog-private-5').click();
  await app.id('athletes').filter({ hasText: 'Session credits go to Maya Chen' }).waitFor();
  await app.id('walk-in').click();
  await app.id('pack-note').waitFor();
  await app.id('method-cash').click();
  await app.id('pay-primary').click();
  await app.unconfirmed('charge-error', 'family and athlete');
  assert.equal(posCalls(app).length, 0);
});
scenario('several items stay in the sale across category tabs', 'take', {}, async (app) => {
  await add(app);
  await app.id('catalog-gloves').click();
  await app.id('category-pack').click();
  await app.id('catalog-private-5').click();
  await app.id('category-retail').click();
  assert.equal(await app.id('qty-gloves').innerText(), '2');
  assert.equal(await app.id('line-private-5').count(), 1);
  await app.id('remove-private-5').click();
  assert.equal(await app.id('line-private-5').count(), 0);
});
scenario('Memberships opens enrollment with the family filled in, and charges nothing', 'take', {}, async (app) => {
  await app.id('category-membership').click();
  await app.id('signup-athlete-first').waitFor();
  assert.equal(await app.id('signup-athlete-first').inputValue(), 'Maya');
  assert.equal(posCalls(app).length, 0);
});

// ── Quick-sale POS ─────────────────────────────────────────────────────────
scenario('quick sale: pop-up, then cart and customer are cleared', 'money', { routes: { '/pos/create-intent': [200, paid] } }, async (app) => {
  await app.id('pos-product-gloves').click();
  await app.id('pos-member-maya').click();
  assert.equal(await app.id('pos-total').count(), 1);
  await app.id('pos-total').scrollIntoViewIfNeeded();
  await app.id('pos-cart').screenshot({ path: path.join(shots, 'pos-total-row.png') });
  await app.id('pos-charge-saved').click();
  await app.confirmed('purchase-confirmation', ['Batting gloves', 'Maya Chen'], 'quick-sale');
  await app.done();
  assert.equal(await app.id('pos-selected-family').count(), 0);
  assert.equal(await app.id('pos-line-gloves').count(), 0);
  assert.equal(await app.id('pos-receipt').count(), 0);
});
for (const button of ['pos-cash', 'pos-charge', 'pos-send-link']) {
  scenario(`quick sale ${button} without a customer: visible error, nothing charged`, 'money', {}, async (app) => {
    await app.id('pos-product-gloves').click();
    await app.id(button).click();
    await app.id('pos-error').filter({ hasText: 'Select a customer' }).waitFor();
    await app.page.waitForFunction(() => {
      const box = document.querySelector('[data-testid="pos-error"]').getBoundingClientRect();
      return box.top >= 0 && box.bottom <= window.innerHeight;
    });
    await app.page.screenshot({ path: path.join(shots, `no-customer-${button}.png`) });
    assert.equal(posCalls(app).length, 0);
  });
}
scenario('quick sale: walk-in cash and card link are both offered', 'money', { routes: { '/pos/send-link': [200, linkSent] } }, async (app) => {
  await app.id('pos-product-gloves').click();
  await app.id('pos-walk-in').click();
  assert.equal(await app.id('pos-cash').count(), 1);
  await app.id('pos-send-link').click();
  await app.id('pos-receipt').filter({ hasText: 'Payment link sent' }).waitFor();
  await app.id('pos-sale-status').scrollIntoViewIfNeeded();
  await app.page.screenshot({ path: path.join(shots, 'quick-sale-link-pending.png') });
  assert.equal(await app.id('pos-share-link').count(), 1);
});
scenario('quick sale split cash and link', 'money', {
  routes: { '/pos/record-tender': [200, { ok: true, sale: saleOf('pending', { collected_cents: 1400, remaining_cents: 1400 }) }], '/pos/send-link': [200, linkSent] },
}, async (app) => {
  await app.id('pos-product-gloves').click();
  await app.id('pos-member-maya').click();
  await split(app, 'link', 'pos-');
  await app.id('pos-charge-split').click();
  await app.id('pos-receipt').filter({ hasText: 'Payment link sent' }).waitFor();
  assert.equal(posCalls(app).length, 2);
});
scenario('quick sale entered card', 'money', { routes: cardRoutes }, async (app) => {
  await app.id('pos-product-gloves').click();
  await app.id('pos-member-maya').click();
  await app.id('pos-charge').click();
  await app.confirmed('purchase-confirmation', ['Card •• 4242'], 'quick-sale-card');
  await app.done();
});

// ── New member ─────────────────────────────────────────────────────────────
async function fillSignup(app) {
  await app.id('signup-first-name').fill('Jordan');
  await app.id('signup-last-name').fill('Ellis');
  await app.id('signup-email').fill('jordan@example.com');
  await app.id('signup-phone').fill('5125550100');
  await app.id('signup-athlete-first').fill('Lucas');
  await app.id('signup-athlete-last').fill('Ellis');
  await app.id('signup-birthday').fill('2016-06-15');
  await app.id('signup-sport-baseball').click();
  await app.id('waiver-phone').click();
  const box = await app.id('waiver-sign').boundingBox();
  await app.page.mouse.move(box.x + 24, box.y + 48);
  await app.page.mouse.down();
  await app.page.mouse.move(box.x + 90, box.y + 70);
  await app.page.mouse.move(box.x + 140, box.y + 40);
  await app.page.mouse.up();
  await app.id('waiver-done').click();
}
const receipt = {
  receipt_id: 'R-1001', payment_event_id: 'pe1', amount_cents: 24900, tax_cents: 0, card_brand: 'visa', card_last4: '4242',
  plan_name: 'Youth Unlimited', plan_type: 'eft', next_billing_at: '2027-01-23T12:00:00Z', paid_at: '2026-12-23T12:00:00Z',
  email: { status: 'sent', to: 'jordan@example.com' },
};
const enrollRoutes = {
  '/api/mobile/enroll': [200, { ok: true, membership_id: 'm1', family_id: 'f1', kid_id: 'k1' }],
  '/enroll/charge-test-card': [200, { ok: true, receipt }],
  '/enroll/desk-settle': [200, { ok: true }],
  '/enroll/resend-link': [200, { ok: true, message: 'Card link sent.' }],
  '/pos/record-tender': [200, recorded],
};
const payByCard = async (app) => {
  await app.id('signup-pay').click();
  await app.id('signup-card-pan').fill('4242424242424242');
  await app.id('signup-card-exp').fill('12/30');
  await app.id('signup-card-cvc').fill('123');
  await app.id('signup-card-submit').click();
};
scenario('new member by card: receipt, both next steps, Done clears the form', 'member', { routes: enrollRoutes }, async (app) => {
  await fillSignup(app);
  await payByCard(app);
  await app.confirmed('payment-confirmation', ['Payment successful', 'Jordan Ellis', '$249.00', '4242', 'R-1001', 'Book first session', 'Enroll another member'], 'new-member-card');
  await app.done();
  assert.equal(await app.id('signup-first-name').inputValue(), '');
  assert.equal(await app.id('book-member-sheet').count(), 0);
});
scenario('new member: Book first session goes to the booking screen and books', 'member', {
  routes: enrollRoutes, init: { __locationId: '22222222-2222-4222-8222-222222222222' },
}, async (app) => {
  await fillSignup(app);
  await payByCard(app);
  await app.id('payment-confirmation-book').click();
  await app.id('book-member-sheet').waitFor();
  const sheetText = await app.id('book-member-sheet').innerText();
  assert.ok(sheetText.includes('Jordan Ellis'), `booking sheet shows: ${sheetText}`);
  assert.equal(await app.id('signup-pay').getAttribute('aria-disabled'), 'true');
  await app.id('book-calendar-select').click();
  await app.id('book-calendar-menu').getByText('Private lesson').click();
  await app.id('book-day-select').click();
  await app.page.locator('[data-testid^="book-day-option-"]').nth(1).click();
  await app.id('book-time-select').click();
  await app.page.locator('[data-testid^="book-slot-"]').first().click();
  await app.page.screenshot({ path: path.join(shots, 'book-first-session.png') });
  await app.id('book-confirm').click();
  await app.id('booking-confirmation-modal').waitFor();
  await app.done();
  assert.equal(await app.page.evaluate(() => window.__booked.length), 1);
  assert.equal(await app.id('book-member-sheet').count(), 0);
  assert.equal(await app.id('signup-first-name').inputValue(), '');
});
scenario('new member card declined: no pop-up', 'member', {
  routes: { ...enrollRoutes, '/enroll/charge-test-card': [402, { error: 'The card was declined.' }] },
}, async (app) => {
  await fillSignup(app);
  await payByCard(app);
  await app.unconfirmed('signup-card-error', 'declined');
});
scenario('new member by cash: pop-up, Enroll another member resets', 'member', { routes: enrollRoutes }, async (app) => {
  await fillSignup(app);
  await app.id('signup-cash').click();
  await app.confirmed('payment-confirmation', ['Cash (desk ledger)', 'Jordan Ellis'], 'new-member-cash');
  await app.id('payment-confirmation-another').click();
  assert.equal(await app.id('signup-first-name').inputValue(), '');
});
scenario('new member card link and split: no paid pop-up', 'member', { routes: enrollRoutes }, async (app) => {
  await fillSignup(app);
  await app.id('signup-split').click();
  await app.id('signup-split-confirm').click();
  await app.id('signup-pay').click();
  await app.unconfirmed('signup-created', 'Profile created');
});

// ── Member profile ─────────────────────────────────────────────────────────
const declined = { __detail: { hasDeclinedPayment: true, rawStatus: 'payment_overdue', status: 'payment_overdue', planType: 'eft' } };
const retry = async (app) => {
  await app.id('profile-retry-payment').click();
  await app.page.getByRole('button', { name: /retry/i }).last().click();
};
scenario('profile retry collected: pop-up with amount and invoice', 'profile', {
  init: declined,
  routes: { '/retry-payment': [200, { ok: true, status: 'paid', amount_cents: 24900, invoice_id: 'in_123', message: 'Paid.' }] },
}, async (app) => {
  await retry(app);
  await app.confirmed('purchase-confirmation', ['Payment successful', '$249.00', 'in_123'], 'payment-retry');
  await app.done();
});
scenario('profile retry still open: no pop-up', 'profile', {
  init: declined,
  routes: { '/retry-payment': [200, { ok: true, status: 'open', message: 'Retry initiated. Invoice status: open' }] },
}, async (app) => {
  await retry(app);
  await app.unconfirmed(null, /Retry initiated/);
});
const pending = { __detail: { rawStatus: 'pending_enrollment', status: 'pending_enrollment', subscriptionStatus: 'none', stripeSubscriptionId: null, planType: 'eft' } };
for (const [subscription, shown] of [['active', true], ['incomplete', false]]) {
  scenario(`completing a pending enrollment, subscription ${subscription}`, 'profile', {
    init: pending,
    routes: { '/memberships/activate': [200, { ok: true, subscription_status: subscription, next_billing_at: '2027-01-23T12:00:00Z' }] },
  }, async (app) => {
    await app.id('profile-activate').click();
    await app.id('activate-membership-sheet').getByRole('button', { name: /activate|confirm|start/i }).last().click();
    if (shown) await app.confirmed('purchase-confirmation', ['Membership activated', 'Youth Unlimited'], 'pending-enrollment');
    else await app.unconfirmed(null, /not confirmed yet/);
  });
}

const renew = async (app, amount) => {
  await app.id('profile-renew').click();
  if (amount) await app.id('renew-payment-amount').fill(amount);
  await app.page.getByText('Confirm Renewal').click();
};
for (const [amount, shown] of [['150.00', true], ['', false]]) {
  scenario(`renewal ${shown ? 'with a payment' : 'without a payment'}`, 'profile', {
    routes: { '/renew': [200, { ok: true, new_end_date: '2027-03-01', payment_event_id: amount ? 'pe-renew-123456789' : null }] },
  }, async (app) => {
    await renew(app, amount);
    if (shown) await app.confirmed('purchase-confirmation', ['Membership renewed', '$150.00', 'Cash'], 'renewal');
    else await app.unconfirmed(null, /renewed through/);
  });
}

// ── Store and rewards ──────────────────────────────────────────────────────
const storeIntent = { client_secret: 'pi_9_secret', customer_id: 'cus', ephemeral_key_secret: 'ek', order_id: 'o9', redemption_code: 'QR4567', amount_cents: 4500 };
const storeRoutes = { '/stripe-create-payment-intent': [200, storeIntent] };
scenario('store card purchase: pop-up with code', 'store', { routes: storeRoutes }, async (app) => {
  await app.page.getByText('Pay $45.00 with Card').click();
  await app.confirmed('store-success', ['Payment successful', 'Maya', 'Team bat', '$45.00', 'QR4567'], 'store-card');
});
for (const [sheet, text] of [['cancel', 'Pay $45.00 with Card'], ['fail', 'Your card was declined.']]) {
  scenario(`store card ${sheet}: no pop-up`, 'store', { routes: storeRoutes, sheet }, async (app) => {
    await app.page.getByText('Pay $45.00 with Card').click();
    await app.page.waitForFunction(() => window.__sheetOpened === 1);
    await app.unconfirmed(null, text);
  });
}
scenario('store points redemption: pop-up', 'store', {}, async (app) => {
  await app.page.getByText('Pay 500 pts with Points').click();
  await app.confirmed('store-success', ['Reward redeemed', '500 pts', '400 pts', 'PTS789'], 'store-points');
});
scenario('reward redemption: pop-up', 'reward', {}, async (app) => {
  await app.page.getByText('Redeem', { exact: true }).click();
  await app.confirmed('reward-success', ['Reward redeemed', '500 pts', 'PTS789', 'My orders'], 'reward');
});
scenario('reward redemption refused: no pop-up', 'reward', { init: { __redeemFails: true } }, async (app) => {
  await app.page.getByText('Redeem', { exact: true }).click();
  await app.unconfirmed(null, 'After redemption');
});
scenario('opening an old reward code is not a new purchase', 'reward', { extra: '&order=old-order' }, async (app) => {
  await app.unconfirmed(null, 'OLD123');
});

// ── Camp ───────────────────────────────────────────────────────────────────
const campRoutes = {
  '/camps/checkout': [200, { checkout_intent_id: 'ci1', client_secret: 'pi_c_secret', customer_id: 'cus', ephemeral_key_secret: 'ek', publishable_key: 'pk_test_x', payment_intent_id: 'pi_123456789CAMP0001', payment_status: 'requires_payment_method' }],
  '/camps/confirm': [200, { booking_ids: ['b1'] }],
};
const enrollCamp = (app) => app.page.getByText('Pay $199.00 & Enroll').click();
scenario('camp registration: pop-up', 'camp', { routes: campRoutes }, async (app) => {
  await enrollCamp(app);
  await app.confirmed('camp-success', ['Maya', 'Winter Camp', '$199.00', 'PI-CAMP0001'], 'camp');
});
scenario('camp card canceled: no pop-up', 'camp', { routes: campRoutes, sheet: 'cancel' }, async (app) => {
  await enrollCamp(app);
  await app.page.waitForFunction(() => window.__sheetOpened === 1);
  await app.unconfirmed(null, 'Pay $199.00 & Enroll');
});
scenario('camp not confirmed by the server: no pop-up', 'camp', {
  routes: { ...campRoutes, '/camps/confirm': [500, { error: 'Could not confirm enrollment.' }] },
}, async (app) => {
  await enrollCamp(app);
  await app.unconfirmed(null, /Could not confirm|confirm enrollment/i);
});

// ── Staff family enrollment ────────────────────────────────────────────────
const draft = JSON.stringify({
  staffId: 'u1', requestId: 'r1',
  input: { parent_first_name: 'Jordan', parent_last_name: 'Ellis', parent_email: 'j@example.com', kid_first_name: 'Lucas', kid_last_name: 'Ellis', plan_id: 'plan-1', location_id: 'loc-1', waiver_id: 'w1', signature_image_data: 'data:image/png;base64,x' },
  result: { ok: true, family_id: 'f1', kid_id: 'k1', membership_id: 'm1' },
});
const staffRoutes = {
  '/api/mobile/enroll': [200, ENROLL_OPTIONS],
  '/enroll/setup-intent': [200, { client_secret: 'pi_s_secret', intent_type: 'payment', payment_confirmed: true }],
  '/enroll/attach-payment': [200, { ok: true, activated: true }],
};
scenario('staff family enrollment: pop-up', 'staff', { routes: staffRoutes, init: { __draft: draft } }, async (app) => {
  await app.confirmed('staff-enrollment-success', ['Family enrolled', 'Jordan Ellis', 'Lucas Ellis', '$249.00/mo'], 'staff-enrollment');
});
scenario('staff enrollment not activated: no pop-up', 'staff', {
  routes: { ...staffRoutes, '/enroll/attach-payment': [500, { error: 'Activation could not be saved.' }] },
  init: { __draft: draft },
}, async (app) => {
  await app.unconfirmed(null, /could not be confirmed/);
});
