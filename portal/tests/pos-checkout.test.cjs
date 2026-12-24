const test = require('node:test');
const assert = require('node:assert/strict');
const { IDS, startPostgres, supabaseOn, fakeStripe, loadRoutes } = require('./helpers/pos-harness.cjs');

process.env.STRIPE_SECRET_KEY = 'sk_test_fixture';
process.env.CRM_WORKER_SECRET = 'worker-fixture';
process.env.RESEND_API_KEY = 're_fixture';
process.env.NEXT_PUBLIC_PORTAL_URL = 'http://portal.test';

let pg;
let stripe;
let api;
const mail = { sent: [], fail: false, async send(message) { if (this.fail) return { ok: false, error: 'Mailbox unavailable' }; this.sent.push(message); return { ok: true }; } };

test.before(() => {
  pg = startPostgres();
  stripe = fakeStripe();
  api = loadRoutes({ db: supabaseOn(pg.sql), fetch: (...args) => stripe.fetch(...args), mail });
});
test.after(() => pg?.stop());

const one = (query) => pg.sql(query);
const count = (query) => Number(one(`SELECT count(*) FROM ${query}`));
const stock = (id) => Number(one(`SELECT inventory_count FROM products WHERE id='${id}'`));
const used = () => Number(one(`SELECT redemptions_used FROM promo_codes WHERE id='${IDS.promo}'`));
const order = (key) => JSON.parse(one(`SELECT row_to_json(o) FROM pos_orders o WHERE idempotency_key='${key}'`));
const ledger = (key) => JSON.parse(one(`SELECT coalesce(json_agg(e ORDER BY e.created_at), '[]') FROM payment_events e JOIN pos_orders o ON o.id=e.pos_order_id WHERE o.idempotency_key='${key}'`));
const credits = (key) => JSON.parse(one(`SELECT coalesce(json_agg(m), '[]') FROM memberships m JOIN pos_order_items i ON i.id=m.pos_order_item_id JOIN pos_orders o ON o.id=i.pos_order_id WHERE o.idempotency_key='${key}'`));

const line = (product, quantity = 1) => ({ item_type: 'catalog', product_id: product, quantity });
const walkIn = (key, items, extra = {}) => ({ location_id: IDS.location, customer_type: 'walk_in', idempotency_key: key, items, part_no: 1, ...extra });
const family = (key, items, extra = {}) => ({ ...walkIn(key, items), customer_type: 'family', family_id: IDS.family, ...extra });

const post = (name, body) => api.call(api.route(name).POST, body);
const cash = (body) => post('owner/pos/record-tender', body);
const card = (body) => post('owner/pos/create-intent', body);
const link = (body) => post('owner/pos/send-link', body);
const confirm = (body) => post('owner/pos/confirm', body);
const status = (key) => api.call(api.route('owner/pos/sale').GET, null, { method: 'GET', query: `?sale_key=${key}` });
const reconcile = () => api.call(api.route('pos/reconcile').POST, {}, { headers: { authorization: 'Bearer worker-fixture' } });

test('a cash sale is one order: stock, promo use, one ledger row, one receipt, however often it is retried', async () => {
  const body = walkIn('cash-1', [line(IDS.gloves, 2)], { promo_code: 'ten', send_receipt: true, receipt_email: 'walk@example.test', expected_total_cents: 4500 });
  const first = await cash(body);
  assert.equal(first.status, 200, first.body.error);
  const again = await cash(body);
  assert.equal(again.body.already_recorded, true);
  assert.equal(order('cash-1').status, 'paid');
  assert.equal(order('cash-1').payment_mode, 'cash');
  assert.equal(stock(IDS.gloves), 8);
  assert.equal(used(), 1);
  const rows = ledger('cash-1');
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].amount_cents, rows[0].payment_method, rows[0].revenue_category], [4500, 'cash', 'retail']);
  assert.equal(mail.sent.length, 1);
  assert.match(mail.sent[0].text, /Payment Method: Cash/);
  assert.equal(first.body.sale.receipt, 'sent');
});

test('the receipt switch off sends nothing, for cash and for a saved card', async () => {
  const sent = mail.sent.length;
  assert.equal((await cash(walkIn('off-1', [line(IDS.dropIn)], { send_receipt: false, receipt_email: 'walk@example.test' }))).body.sale.receipt, 'off');
  const saved = await card(family('off-2', [line(IDS.dropIn)], { payment_mode: 'saved_card', send_receipt: false }));
  assert.equal(saved.body.sale.receipt, 'off', saved.body.error);
  assert.equal(mail.sent.length, sent);
  assert.equal(ledger('off-1')[0].revenue_category, 'drop_in');
});

test('an entered card is recorded once, with its receipt', async () => {
  const sent = mail.sent.length;
  const body = family('new-1', [line(IDS.gloves)], { payment_mode: 'new_card', send_receipt: true });
  const started = await card(body);
  assert.ok(started.body.client_secret, started.body.error);
  assert.equal(order('new-1').status, 'pending');
  // Card entry cancelled, then retried: the same PaymentIntent comes back.
  assert.equal((await card(body)).body.payment_intent_id, started.body.payment_intent_id);
  const early = await confirm({ order_id: started.body.order_id, payment_intent_id: started.body.payment_intent_id });
  assert.equal(early.status, 422);
  stripe.payIntent(started.body.payment_intent_id);
  for (let i = 0; i < 2; i += 1) {
    const done = await confirm({ order_id: started.body.order_id, payment_intent_id: started.body.payment_intent_id });
    assert.equal(done.body.status, 'succeeded', done.body.error);
  }
  assert.equal(ledger('new-1').length, 1);
  assert.equal(mail.sent.length, sent + 1);
});

test('a lost reply never charges a saved card twice', async () => {
  const before = stripe.succeeded().length;
  const body = family('lost-1', [line(IDS.gloves)], { payment_mode: 'saved_card' });
  stripe.loseReply = /confirm$/;
  assert.equal((await card(body)).status, 502);
  assert.equal(ledger('lost-1').length, 0);
  const retry = await card(body);
  assert.equal(retry.body.status, 'succeeded', retry.body.error);
  assert.equal(stripe.succeeded().length, before + 1);
  assert.equal(ledger('lost-1').length, 1);
});

test('declined and unverified saved cards record nothing and can be retried or paid in cash', async () => {
  const body = family('decline-1', [line(IDS.gloves)], { payment_mode: 'saved_card' });
  const units = stock(IDS.gloves);
  stripe.nextConfirm = 'decline';
  const declined = await card(body);
  assert.equal(declined.status, 402);
  assert.equal(order('decline-1').status, 'failed');
  stripe.nextConfirm = 'requires_action';
  const verify = await card(body);
  assert.equal(verify.status, 402);
  assert.match(verify.body.error, /Enter Card/);
  assert.equal(stock(IDS.gloves), units);
  const paid = await cash({ ...body, payment_mode: undefined });
  assert.equal(paid.status, 200, paid.body.error);
  assert.equal(order('decline-1').status, 'paid');
  assert.equal(ledger('decline-1').length, 1);
});

test('a pack needs a configured product and an athlete, and adds credits exactly once', async () => {
  const none = await cash(walkIn('pack-0', [line(IDS.pack)]));
  assert.equal(none.status, 422);
  assert.match(none.body.error, /athlete/);
  const bad = await cash(family('pack-bad', [line(IDS.badPack)], { kid_id: IDS.kid }));
  assert.match(bad.body.error, /session type and number of sessions/);
  // A published app sends no athlete.
  const old = await card({ ...family('pack-old', [line(IDS.pack)], { payment_mode: 'saved_card' }), part_no: undefined });
  assert.equal(old.status, 422);
  assert.equal(count(`pos_orders WHERE idempotency_key LIKE 'pack-%'`), 0);
  const tender = await post('owner/pos/record-tender', { description: '4-Lesson Pack ×2', legs: [{ method: 'cash', amountCents: 29800 }] });
  assert.equal(tender.status, 422);

  const body = family('pack-1', [line(IDS.pack)], { kid_id: IDS.kid, payment_mode: 'saved_card' });
  assert.equal((await card(body)).body.status, 'succeeded');
  await card(body);
  await post('owner/pos/sale', { action: 'retry', sale_key: 'pack-1' });
  const granted = credits('pack-1');
  assert.equal(granted.length, 1);
  assert.deepEqual(
    [granted[0].kid_id, granted[0].sessions_remaining, granted[0].plan_name, granted[0].plan_type, granted[0].status],
    [IDS.kid, 4, '4-Pack: Private lesson', 'otc', 'active'],
  );
  assert.equal(ledger('pack-1')[0].revenue_category, 'pack');
});

test('split: what was collected stays collected, the remainder is paid once, credits wait for the full amount', async () => {
  const base = family('split-1', [line(IDS.pack)], { kid_id: IDS.sibling });
  const first = await cash({ ...base, amount_cents: 10000 });
  assert.equal(first.body.sale.remaining_cents, 4900, first.body.error);
  assert.equal(order('split-1').status, 'pending');
  assert.equal(credits('split-1').length, 0);
  stripe.nextConfirm = 'decline';
  const declined = await card({ ...base, part_no: 2, amount_cents: 4900, payment_mode: 'saved_card' });
  assert.equal(declined.status, 402);
  assert.equal(order('split-1').status, 'pending', 'money was collected, so the sale stays open');
  // Retrying the cash part records nothing new.
  assert.equal((await cash({ ...base, amount_cents: 10000 })).body.already_recorded, true);
  const changed = await cash({ ...base, items: [line(IDS.gloves)], part_no: 2, amount_cents: 4900 });
  assert.equal(changed.status, 409);
  assert.match(changed.body.error, /\$100\.00 was already collected/);
  const tooMuch = await card({ ...base, part_no: 2, amount_cents: 5000, payment_mode: 'saved_card' });
  assert.equal(tooMuch.status, 422);
  const rest = await card({ ...base, part_no: 2, amount_cents: 4900, payment_mode: 'saved_card' });
  assert.equal(rest.body.status, 'succeeded', rest.body.error);
  assert.equal(order('split-1').status, 'paid');
  assert.equal(order('split-1').payment_mode, 'split');
  assert.deepEqual(ledger('split-1').map((r) => [r.payment_method, r.amount_cents]), [['cash', 10000], ['card', 4900]]);
  assert.equal(credits('split-1').length, 1);
});

test('a card link is pending until paid, then recorded once by the reconcile job', async () => {
  const sent = mail.sent.length;
  const units = stock(IDS.gloves);
  const body = family('link-1', [line(IDS.gloves)], { send_receipt: true });
  const made = await link(body);
  assert.ok(made.body.payment_url, made.body.error);
  assert.equal((await link(body)).body.payment_url, made.body.payment_url);
  assert.equal(order('link-1').status, 'pending');
  assert.equal(stock(IDS.gloves), units);
  assert.equal(ledger('link-1').length, 0);
  assert.equal(mail.sent.length, sent + 1, 'only the link email');
  stripe.paySession(made.body.checkout_session_id);
  assert.equal((await reconcile()).status, 200);
  await reconcile();
  assert.equal(order('link-1').status, 'paid');
  assert.equal(stock(IDS.gloves), units - 1);
  assert.equal(ledger('link-1').length, 1);
  assert.equal(mail.sent.length, sent + 2);
  assert.equal((await status('link-1')).body.sale.status, 'paid');
});

test('an expired link changes nothing but the sale status', async () => {
  const made = await link(walkIn('link-2', [line(IDS.gloves)]));
  stripe.sessions.get(made.body.checkout_session_id).status = 'expired';
  await reconcile();
  await reconcile();
  assert.equal(order('link-2').status, 'cancelled');
  assert.equal(ledger('link-2').length, 0);
});

test('switching from a link to cash expires the link first; a link already paid is not collected again', async () => {
  const body = walkIn('switch-1', [line(IDS.gloves)]);
  const made = await link(body);
  assert.equal((await cash(body)).status, 200);
  assert.equal(stripe.sessions.get(made.body.checkout_session_id).status, 'expired');

  const other = walkIn('switch-2', [line(IDS.gloves)]);
  const second = await link(other);
  stripe.paySession(second.body.checkout_session_id);
  const late = await cash(other);
  assert.equal(late.body.already_recorded, true, late.body.error);
  assert.deepEqual(ledger('switch-2').map((r) => r.payment_method), ['card']);
});

test('abandoning an unpaid sale voids its link', async () => {
  const made = await link(walkIn('drop-1', [line(IDS.gloves)]));
  const gone = await post('owner/pos/sale', { action: 'abandon', sale_key: 'drop-1' });
  assert.equal(gone.body.sale.status, 'cancelled');
  assert.equal(stripe.sessions.get(made.body.checkout_session_id).status, 'expired');
});

test('stock, price, promo, minimum, free and no-Stripe cases', async () => {
  const over = await cash(walkIn('x-1', [line(IDS.bat, 2)]));
  assert.match(over.body.error, /Insufficient stock/);
  const price = await cash(walkIn('x-2', [line(IDS.gloves)], { expected_total_cents: 1 }));
  assert.equal(price.status, 409);
  assert.equal(price.body.code, 'sale_changed');
  assert.match((await cash(walkIn('x-3', [line(IDS.gloves)], { promo_code: 'GONE' }))).body.error, /redemption limit/);
  const tiny = [{ item_type: 'custom', name: 'Sticker', unit_price_cents: 25, quantity: 1 }];
  assert.match((await card(walkIn('x-4', tiny))).body.error, /at least \$0\.50/);
  assert.equal((await cash(walkIn('x-4b', tiny))).status, 200);
  one(`INSERT INTO promo_codes VALUES ('00000000-0000-4000-8000-000000000099','${IDS.tenant}','FREE','percent',100,NULL,0,NULL,true)`);
  assert.match((await link(walkIn('x-5', [line(IDS.gloves)], { promo_code: 'FREE' }))).body.error, /\$0\.00/);
  const free = await cash(walkIn('x-6', [line(IDS.gloves)], { promo_code: 'FREE' }));
  assert.equal(free.body.sale.status, 'paid', free.body.error);
  assert.equal(ledger('x-6').length, 0);
  const noStripe = { ...walkIn('x-7', [line(IDS.gloves)]), location_id: IDS.noStripe };
  assert.match((await card(noStripe)).body.error, /connected Stripe account/);
  assert.equal((await cash(noStripe)).status, 200);
  assert.equal(count(`pos_orders WHERE idempotency_key IN ('x-1','x-2','x-3','x-4','x-5')`), 0);
});

test('when the last item sells elsewhere, the money is kept and staff can retry the stock step', async () => {
  const started = await card(walkIn('last-1', [line(IDS.bat)]));
  assert.equal((await cash(walkIn('last-2', [line(IDS.bat)]))).status, 200);
  stripe.payIntent(started.body.payment_intent_id);
  const done = await confirm({ order_id: started.body.order_id, payment_intent_id: started.body.payment_intent_id });
  assert.equal(done.body.sale.status, 'paid');
  assert.match(done.body.sale.problems.join(' '), /Stock for Bat was not reduced/);
  one(`UPDATE products SET inventory_count=1 WHERE id='${IDS.bat}'`);
  const retried = await post('owner/pos/sale', { action: 'retry', order_id: started.body.order_id });
  assert.deepEqual(retried.body.sale.problems, []);
  assert.equal(stock(IDS.bat), 0);
  assert.equal(ledger('last-1').length, 1);
});

test('a failed receipt is reported and resent without charging again', async () => {
  mail.fail = true;
  const before = stripe.succeeded().length;
  const sale = await card(family('mail-1', [line(IDS.dropIn)], { payment_mode: 'saved_card', send_receipt: true }));
  assert.equal(sale.body.sale.receipt, 'failed');
  assert.match(sale.body.sale.problems.join(' '), /Mailbox unavailable/);
  mail.fail = false;
  const retried = await post('owner/pos/sale', { action: 'retry', sale_key: 'mail-1' });
  assert.equal(retried.body.sale.receipt, 'sent');
  assert.equal(stripe.succeeded().length, before + 1);
});

test('database rules: only the server can complete sales, and published ledger writes stay unique', async () => {
  assert.throws(() => one(`SET ROLE authenticated; SELECT pos_record_payment(gen_random_uuid())`), /permission denied/);
  assert.throws(() => one(`SET ROLE authenticated; SELECT * FROM pos_order_payments`), /permission denied/);
  const insert = `INSERT INTO payment_events (tenant_id, pos_order_id, amount_cents, status, payment_method) VALUES ('${IDS.tenant}', '${order('cash-1').id}', 1, 'paid', 'card')`;
  one(insert);
  assert.throws(() => one(insert), /duplicate key/);
});

test('the reconcile job refuses callers without the worker secret', async () => {
  const refused = await api.call(api.route('pos/reconcile').POST, {}, { headers: { authorization: 'Bearer nope' } });
  assert.equal(refused.status, 403);
});

test('a saved-card sale links its ledger row, and the transaction receipt can be resent', async () => {
  const sent = mail.sent.length;
  const items = [{ item_type: 'custom', quantity: 1, unit_price_cents: 100, name: 'Demo', category: 'other' }];
  const body = family('resend-1', items, { payment_mode: 'saved_card', part_no: undefined });
  const sale = (await card(body)).body;
  const [tx] = ledger('resend-1');
  assert.ok(tx, sale.error);
  assert.equal(sale.transaction_id, tx.id);
  assert.equal(tx.revenue_category, 'misc');
  assert.deepEqual(sale.categories, ['other']);
  assert.deepEqual([order('resend-1').card_brand, order('resend-1').card_last4], ['visa', '4242']);
  // A published app gets its receipt at the family address, once.
  assert.equal((await card(body)).body.transaction_id, tx.id);
  assert.equal(mail.sent.length, sent + 1);
  assert.equal(mail.sent[sent].to, 'fixture@example.test');
  const resent = await post('owner/transactions/resend-receipt', { transactionId: tx.id });
  assert.equal(resent.status, 200, resent.body.error);
  assert.equal(mail.sent.length, sent + 2);
  assert.equal(mail.sent[sent + 1].to, 'fixture@example.test');
});
