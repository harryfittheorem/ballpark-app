/** The phone's point-of-sale rules and the way it takes money, run as the app runs them. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const repo = path.resolve(__dirname, '..');
const cache = new Map();
function load(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  cache.set(file, module);
  new Function('require', 'module', 'exports', source)(
    (id) => (id.startsWith('.') ? load(`${path.resolve(path.dirname(file), id)}.ts`) : require(id)),
    module,
    module.exports,
  );
  return module.exports;
}
const owner = (name) => load(path.join(repo, 'src/owner', `${name}.ts`));
const sale = owner('posSale');
const live = owner('posLive');
const money = owner('money');

const catalog = [
  { id: 'gloves', category: 'retail', name: 'Gloves', detail: '', priceCents: 2500, stock: 3 },
  { id: 'bat', category: 'retail', name: 'Bat', detail: '', priceCents: 9000, stock: 0 },
  { id: 'pack', category: 'pack', name: '4-Pack', detail: '', priceCents: 14900, isPack: true, packSessions: 4 },
  { id: 'bad', category: 'pack', name: 'Old pack', detail: '', priceCents: 5000, isPack: true, packSessions: null },
  { id: 'plan', category: 'membership', name: 'Unlimited', detail: '', priceCents: 22900 },
];
const maya = { id: 'maya', kidId: 'maya', familyId: 'fam', name: 'Maya', cardLabel: 'Visa •• 4242' };
const desk = (checkout) => ({
  catalog, promos: [], pointsPerDollar: 100, taxRateBps: 0,
  checkout: { ...money.blankCheckout('maya', ''), cart: [{ id: 'gloves', qty: 1 }], ...checkout },
});

test('nothing is in a sale until it is tapped', () => {
  assert.deepEqual(money.quoteCheckout(desk({ cart: [], itemId: 'gloves' }), 0).lines, []);
});

test('several items can be added, and stock and unsellable items are refused with the reason', () => {
  let cart = sale.addToCart(catalog, [], 'gloves').cart;
  cart = sale.addToCart(catalog, cart, 'pack').cart;
  cart = sale.setCartQty(catalog, cart, 'gloves', 3).cart;
  assert.deepEqual(cart, [{ id: 'gloves', qty: 3 }, { id: 'pack', qty: 1 }]);
  assert.match(sale.addToCart(catalog, cart, 'gloves').error, /Only 3/);
  assert.match(sale.addToCart(catalog, cart, 'bat').error, /out of stock/);
  assert.match(sale.addToCart(catalog, cart, 'bad').error, /number of sessions/);
  assert.deepEqual(sale.addToCart(catalog, cart, 'plan').cart, cart);
  assert.deepEqual(sale.setCartQty(catalog, cart, 'pack', 0).cart, [{ id: 'gloves', qty: 3 }]);
  assert.match(sale.cartProblem(catalog, [{ id: 'gloves', qty: 4 }]), /Only 3/);
  assert.match(sale.cartProblem(catalog, [{ id: 'gone', qty: 1 }]), /no longer sold/);
});

test('a missing customer is reported first, for every payment, and walk-in counts', () => {
  for (const method of ['saved-card', 'card', 'link', 'cash']) {
    assert.equal(sale.checkSale(desk({ memberId: '', cart: [] }), null, method), sale.POS_NO_CUSTOMER);
  }
  assert.equal(sale.checkSale(desk({ memberId: '', splitOn: true }), null, 'cash'), sale.POS_NO_CUSTOMER);
  assert.equal(sale.checkSale(desk({ memberId: 'walk-in' }), null, 'cash'), null);
  assert.equal(sale.checkSale(desk({ memberId: 'walk-in' }), null, 'link'), null);
});

test('packs need an athlete; card minimum, free total and split amounts are checked', () => {
  const pack = { cart: [{ id: 'pack', qty: 1 }] };
  assert.equal(sale.checkSale(desk({ memberId: 'walk-in', ...pack }), null, 'cash'), sale.POS_PACK_NEEDS_ATHLETE);
  assert.equal(sale.checkSale(desk(pack), { ...maya, familyId: null }, 'cash'), sale.POS_PACK_NEEDS_ATHLETE);
  assert.equal(sale.checkSale(desk(pack), maya, 'saved-card'), null);
  const free = desk({ promoCode: 'ALL' });
  free.promos = [{ code: 'ALL', discountType: 'percent', discountValue: 100 }];
  assert.match(sale.checkSale(free, maya, 'saved-card'), /\$0\.00/);
  assert.equal(sale.checkSale(free, maya, 'cash'), null);
  const split = (splitFirstCents, splitSecond = 'saved-card') => desk({ splitOn: true, splitFirst: 'cash', splitSecond, splitFirstCents });
  assert.match(sale.checkSale(split(2500), maya, 'cash'), /less than the total/);
  assert.match(sale.checkSale(split(2480), maya, 'cash'), /at least \$0\.50/);
  assert.match(sale.checkSale(split(1000), { ...maya, cardLabel: null }, 'cash'), /No saved card/);
  assert.match(sale.checkSale(split(1000, 'cash'), maya, 'cash'), /different/);
  assert.equal(sale.checkSale(split(1000, 'link'), maya, 'cash'), null);
});

/** A portal that keeps one record per sale key, the way the real one does. */
function portal() {
  const sales = new Map();
  const calls = [];
  const fail = [];
  const send = async (method, url, body) => {
    calls.push([method, url.split('?')[0], body]);
    const reply = (json) => ({ ok: true, status: 200, message: 'Saved.', json });
    const summary = (record) => {
      const collected = record.parts.filter((p) => p.status === 'paid').reduce((sum, p) => sum + p.amount_cents, 0);
      return {
        order_id: `order-${record.key}`, total_cents: record.total, collected_cents: collected,
        remaining_cents: record.total - collected, status: record.voided ? 'cancelled' : collected >= record.total ? 'paid' : 'pending',
        payments: record.parts, problems: [], receipt: 'off', receipt_email: null, transaction_id: null, card_last4: null,
      };
    };
    const failure = fail.findIndex((rule) => url.includes(rule.path));
    const rule = failure >= 0 ? fail.splice(failure, 1)[0] : null;
    if (rule && !rule.afterwards) return { ok: false, status: rule.status, message: rule.message, json: null };
    if (method === 'GET') {
      const record = sales.get(new URL(url, 'http://p').searchParams.get('sale_key'));
      return reply(record ? { found: true, sale: summary(record) } : { found: false });
    }
    if (url.endsWith('/pos/sale')) {
      const record = sales.get(body.sale_key);
      if (record && !record.parts.some((p) => p.status === 'paid')) record.voided = true;
      return reply(record ? { sale: summary(record) } : { found: false });
    }
    if (url.endsWith('/confirm')) {
      const record = [...sales.values()].find((row) => `order-${row.key}` === body.order_id);
      record.parts[0].status = 'paid';
      return reply({ sale: summary(record) });
    }
    const record = sales.get(body.idempotency_key) ?? { key: body.idempotency_key, total: body.expected_total_cents, parts: [] };
    sales.set(record.key, record);
    let part = record.parts.find((row) => row.part_no === body.part_no);
    if (part?.status !== 'paid') {
      const method_ = url.endsWith('record-tender') ? 'cash' : url.endsWith('send-link') ? 'link' : body.payment_mode;
      const next = {
        part_no: body.part_no, method: method_, amount_cents: body.amount_cents ?? record.total,
        status: method_ === 'link' || method_ === 'new_card' ? 'pending' : 'paid', url: method_ === 'link' ? 'https://pay/x' : null,
      };
      if (part) Object.assign(part, next);
      else record.parts.push(next);
      part = part ?? next;
    }
    if (rule) return { ok: false, status: rule.status, message: rule.message, json: null };
    if (part.method === 'link') return reply({ status: 'pending', payment_url: part.url, message: 'Payment link ready.', sale: summary(record) });
    if (part.method === 'new_card' && part.status !== 'paid') {
      return reply({ status: 'requires_payment_method', client_secret: 'secret', order_id: `order-${record.key}`, payment_intent_id: 'pi', total_cents: part.amount_cents });
    }
    return reply({ status: 'succeeded', sale: summary(record) });
  };
  const charges = () => [...sales.values()].flatMap((r) => r.parts.filter((p) => p.status === 'paid').map((p) => [p.method, p.amount_cents]));
  return { send, sales, calls, fail, charges };
}

function phone(server) {
  const saved = new Map();
  let keys = 0;
  return {
    saved,
    deps: {
      send: server.send,
      newKey: () => `key-${++keys}`,
      store: {
        read: async (id) => structuredClone(saved.get(id) ?? null),
        write: async (id, value) => { if (value) saved.set(id, structuredClone(value)); else saved.delete(id); },
      },
    },
  };
}
const request = (legs, extra = {}) => ({
  locationId: 'loc', draft: { ...money.blankCheckout('maya', ''), cart: [{ id: 'gloves', qty: 1 }] },
  customer: { familyId: 'fam', customerType: 'family', customerName: 'Maya', customerEmail: null },
  kidId: null, items: [{ item_type: 'catalog', product_id: 'gloves', quantity: 1 }], totalCents: 2500,
  legs: legs.map(([method, amountCents]) => ({ method, amountCents })), ...extra,
});

test('a lost reply is retried as the same sale: charged once', async () => {
  const server = portal();
  const app = phone(server);
  server.fail.push({ path: 'create-intent', status: 0, message: 'No connection.', afterwards: true });
  const first = await live.runPosSale(app.deps, request([['saved-card', 2500]]));
  assert.match(first.message, /not be charged twice/);
  assert.equal(app.saved.size, 1, 'the sale is remembered');
  const again = await live.runPosSale(app.deps, request([['saved-card', 2500]]));
  assert.equal(again.type, 'paid');
  assert.deepEqual(server.charges(), [['saved_card', 2500]]);
  assert.equal(app.saved.size, 0);
});

test('a half-finished split says what was collected and collects only the rest', async () => {
  const server = portal();
  const app = phone(server);
  const legs = [['cash', 1000], ['saved-card', 1500]];
  server.fail.push({ path: 'record-tender', status: 500, message: 'Ledger unavailable.' });
  const first = await live.runPosSale(app.deps, request(legs));
  assert.match(first.message, /\$15\.00 is collected\. \$10\.00 is still due\./);
  // The cart was edited: nothing more is charged until it is put back.
  const changed = await live.runPosSale(app.deps, request(legs, { totalCents: 5000 }));
  assert.match(changed.message, /\$15\.00 was already collected/);
  const done = await live.runPosSale(app.deps, request(legs));
  assert.equal(done.type, 'paid');
  assert.deepEqual(server.charges(), [['saved_card', 1500], ['cash', 1000]]);
});

test('changing the sale voids the earlier unpaid attempt first', async () => {
  const server = portal();
  const app = phone(server);
  assert.equal((await live.runPosSale(app.deps, request([['link', 2500]]))).type, 'pending');
  const other = await live.runPosSale(app.deps, request([['cash', 5000]], { totalCents: 5000 }));
  assert.equal(other.type, 'paid');
  assert.equal(server.sales.get('key-1').voided, true);
  assert.equal(other.sale.order_id, 'order-key-2');
});

test('entered card: the sheet, then one recording; a closed app finds the unfinished sale', async () => {
  const server = portal();
  const app = phone(server);
  const entry = await live.runPosSale(app.deps, request([['card', 2500]]));
  assert.equal(entry.type, 'card-entry');
  const resumed = await live.resumePosSale(app.deps, 'loc');
  assert.equal(resumed.draft.memberId, 'maya');
  assert.equal(resumed.sale.status, 'pending');
  const done = await live.confirmPosCard(app.deps, 'loc', entry.intent);
  assert.equal(done.type, 'paid');
  assert.equal(app.saved.size, 0);
});

test('the receipt switch and typed email travel with every payment method', async () => {
  for (const method of ['saved-card', 'card', 'cash', 'link']) {
    const server = portal();
    const app = phone(server);
    const draft = { ...money.blankCheckout('maya', ''), receiptOn: false, email: ' a@b.test ' };
    await live.runPosSale(app.deps, request([[method, 2500]], { draft }));
    const body = server.calls.at(-1)[2];
    assert.equal(body.send_receipt, false);
    assert.equal(body.receipt_email, 'a@b.test');
  }
});

test('leaving a sale behind voids it and forgets it', async () => {
  const server = portal();
  const app = phone(server);
  await live.runPosSale(app.deps, request([['link', 2500]]));
  assert.equal((await live.discardPosSale(app.deps, 'loc')).ok, true);
  assert.equal(server.sales.get('key-1').voided, true);
  assert.equal(app.saved.size, 0);
});
