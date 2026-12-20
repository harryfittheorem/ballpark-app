const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function loadTs(relPath) {
  const fullPath = path.join(root, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;
  const mod = { exports: {} };
  const localRequire = (spec) => {
    if (spec.startsWith('.')) {
      const candidate = path.resolve(path.dirname(fullPath), spec);
      if (fs.existsSync(`${candidate}.ts`)) return loadTs(path.relative(root, `${candidate}.ts`));
    }
    return require(spec);
  };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(localRequire, mod, mod.exports);
  return mod.exports;
}

const calc = loadTs('lib/pos/calculations.ts');

test('calculatePosTotals computes multi-item subtotal, percent promo, and flat tax', () => {
  const result = calc.calculatePosTotals(
    [
      { quantity: 2, unitPriceCents: 2500 }, // $50.00
      { quantity: 1, unitPriceCents: 1500 }, // $15.00 -> subtotal $65.00
    ],
    { discountType: 'percent', discountValue: 10 }, // -$6.50 -> $58.50 taxable
    700, // 7.00% -> $4.10 tax (409.5 -> 410 cents)
  );
  assert.equal(result.subtotalCents, 6500);
  assert.equal(result.discountCents, 650);
  assert.equal(result.taxableCents, 5850);
  assert.equal(result.taxRateBps, 700);
  assert.equal(result.taxCents, 410);
  assert.equal(result.totalCents, 6260);
});

test('calculatePosTotals caps fixed promo discount at subtotal and rejects invalid quantities', () => {
  const capped = calc.calculatePosTotals(
    [{ quantity: 1, unitPriceCents: 1000 }],
    { discountType: 'fixed', discountValue: 5000 },
    0,
  );
  assert.equal(capped.discountCents, 1000);
  assert.equal(capped.totalCents, 0);

  assert.throws(
    () => calc.calculatePosTotals([{ quantity: 0, unitPriceCents: 1000 }]),
    /positive integer/,
  );
  assert.throws(
    () => calc.calculatePosTotals([{ quantity: 1, unitPriceCents: -10 }]),
    /non-negative integer/,
  );
});

test('formatPosOrderSummary and derivePosRevenueCategory classify retail, drop-in, and misc sales', () => {
  assert.equal(
    calc.formatPosOrderSummary([
      { name: 'IH T-Shirt', quantity: 2 },
      { name: 'Batting Gloves', quantity: 1 },
    ]),
    'Retail · IH T-Shirt ×2, Batting Gloves',
  );
  assert.equal(
    calc.derivePosRevenueCategory([{ category: 'drop_in' }]),
    'drop_in',
  );
  assert.equal(
    calc.derivePosRevenueCategory([{ category: 'misc' }]),
    'misc',
  );
  assert.equal(
    calc.derivePosRevenueCategory([{ category: 'apparel' }, { category: 'drop_in' }]),
    'retail',
  );
});

test('normalizeProductCategory maps aliases and falls back to misc', () => {
  assert.equal(calc.normalizeProductCategory('Merchandise'), 'apparel');
  assert.equal(calc.normalizeProductCategory('Drop-In'), 'drop_in');
  assert.equal(calc.normalizeProductCategory('Experiences'), 'experience');
  assert.equal(calc.normalizeProductCategory('unknown-cat'), 'misc');
});

test('buildPosReceiptEmail escapes HTML and includes totals, promo, tax, and card details', () => {
  const receipt = calc.buildPosReceiptEmail({
    businessName: 'Infinite Hitting <Clearwater>',
    locationName: 'Clearwater Facility',
    customerName: 'Alex & Sam',
    orderId: '12345678-abcd-ef01-2345-67890abcdef0',
    items: [{ name: 'Batting Gloves', quantity: 2, unitPriceCents: 2000, lineTotalCents: 4000 }],
    subtotalCents: 4000,
    discountCents: 500,
    promoCode: 'SAVE5',
    taxCents: 245,
    totalCents: 3745,
    cardBrand: 'visa',
    cardLast4: '4242',
    paidAtIso: '2026-12-10T15:00:00.000Z',
  });
  assert.match(receipt.subject, /\$37\.45/);
  assert.match(receipt.text, /SAVE5/);
  assert.match(receipt.text, /VISA ending in 4242/);
  assert.match(receipt.html, /Infinite Hitting &lt;Clearwater&gt;/);
  assert.match(receipt.html, /Alex &amp; Sam/);
  assert.doesNotMatch(receipt.html, /<Clearwater>/);
});

test('POS pages and grouped navigation entries exist for both owner and admin', () => {
  assert.ok(fs.existsSync(path.join(root, 'app/owner/pos/page.tsx')));
  assert.ok(fs.existsSync(path.join(root, 'app/admin/pos/page.tsx')));
  const nav = loadTs('components/navigation/portalNavigation.ts');
  const ownerItems = nav.portalDestinations('owner');
  const adminItems = nav.portalDestinations('admin');
  assert.ok(ownerItems.some((i) => i.href === '/owner/pos' && i.label === 'Quick Sale (POS)'));
  assert.ok(adminItems.some((i) => i.href === '/admin/pos' && i.label === 'Quick Sale (POS)'));
});

test('POS context exposes tax and billing, and staff POS auth accepts a phone Bearer token', () => {
  const context = fs.readFileSync(path.join(root, 'app/api/owner/pos/context/route.ts'), 'utf8');
  const auth = fs.readFileSync(path.join(root, 'lib/pos/staffAuth.ts'), 'utf8');
  const createIntent = fs.readFileSync(path.join(root, 'app/api/owner/pos/create-intent/route.ts'), 'utf8');
  assert.match(context, /pos_tax_rate_bps/);
  assert.match(context, /stripe_payout_interval/);
  assert.match(context, /billing:/);
  assert.match(context, /requireStaffPosAuth\(req\)/);
  assert.match(auth, /authenticateStaffRequest/);
  assert.match(createIntent, /requireStaffPosAuth\(req\)/);
  assert.match(createIntent, /items/);
});

test('POS SQL migration includes required tables, nullable walk-in payment_events, and atomic stock RPCs', () => {
  const sqlPath = path.resolve(root, '..', 'supabase/migrations/20261217000000_pos_retail_sales.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.pos_orders/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.pos_order_items/);
  assert.match(sql, /ALTER COLUMN family_id DROP NOT NULL/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS revenue_category/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS pos_order_id/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.reserve_product_inventory_qty/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.restore_product_inventory_qty/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS sku text/);
});
